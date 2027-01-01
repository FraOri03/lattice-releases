import type { LiveFile, Room } from '@liveblocks/client'
import { nid } from '@/lib/id'
import type { CreativeFiles } from '@/lib/creative/services/sharedFiles'
import { FILE_PART_BYTES } from './roomFilePart'

/**
 * Files of a project's room (45.1): Liveblocks' own file storage, beside the
 * document that names them and under the same access rules, so an image drawn
 * together needs no second service.
 *
 * What is stored is a **pack**: many small pieces — a tile is a few KB — in one
 * file, because each file is a request to put and one to get. Two keys at the
 * root of the room's Storage describe each: the file, and what is in it. The
 * root and not a map inside it, which two people starting one at the same time
 * would each make, one losing theirs.
 */

const FILE = 'file:'
const LIST = 'pack:'
/** A pack is closed once it holds this much. */
const PACK_BYTES = 4 * 1024 * 1024
/** A pack this young may name what its sender has not written to the document yet. */
const YOUNG_MS = 60 * 60 * 1000
/** Packs kept once fetched: neighbours are asked for one after the other. */
const KEPT = 6

interface Pack {
  doc: string
  ids: string[]
  sizes: number[]
  at?: number
}

/** The app's own server handing over part `n` of a file, or null when it will not. */
export type FilePart = (fileId: string, n: number) => Promise<Blob | null>

type Root = {
  keys(): Iterable<string>
  get(key: string): unknown
  update(patch: Record<string, unknown>): void
  delete(key: string): void
}
type AnyRoom = Room & { uploadFile(file: File): Promise<LiveFile>; getFileUrl(file: LiveFile): Promise<string> }

const isPack = (v: unknown): v is Pack => {
  const p = v as Partial<Pack> | null
  return !!p && typeof p.doc === 'string' && Array.isArray(p.ids) && Array.isArray(p.sizes) && p.ids.length === p.sizes.length
}

export class RoomFiles implements CreativeFiles {
  private readonly where = new Map<string, { pack: string; at: number; size: number }>()
  private readonly packs = new Map<string, Pack>()
  private readonly fetched = new Map<string, Promise<Blob | null>>()
  private readonly listeners = new Set<() => void>()
  private readonly off: () => void

  constructor(
    private readonly room: AnyRoom,
    private readonly root: Root,
    private readonly part: FilePart = async () => null,
  ) {
    this.index()
    this.off = room.subscribe(root as never, (() => {
      if (this.index()) for (const fn of [...this.listeners]) fn()
    }) as never)
  }

  static async open(room: Room, part?: FilePart): Promise<RoomFiles> {
    const { root } = await room.getStorage()
    return new RoomFiles(room as AnyRoom, root as unknown as Root, part)
  }

  /** Read what is there; whether there is more of it than before. */
  private index(): boolean {
    const now = new Set(this.root.keys())
    let more = false
    for (const key of now) {
      if (!key.startsWith(LIST)) continue
      const id = key.slice(LIST.length)
      if (this.packs.has(id) || !now.has(FILE + id)) continue
      const value = this.root.get(key)
      if (!isPack(value)) continue
      this.packs.set(id, value)
      let at = 0
      value.ids.forEach((content, i) => {
        this.where.set(content, { pack: id, at, size: value.sizes[i] })
        at += value.sizes[i]
      })
      more = true
    }
    for (const id of [...this.packs.keys()]) {
      if (now.has(LIST + id)) continue
      this.packs.delete(id)
      this.fetched.delete(id)
      for (const [content, w] of this.where) if (w.pack === id) this.where.delete(content)
    }
    return more
  }

  has(id: string): boolean {
    return this.where.has(id)
  }

  async get(id: string): Promise<Blob | null> {
    const w = this.where.get(id)
    if (!w) return null
    const pack = await this.fetchPack(w.pack)
    return pack && pack.size >= w.at + w.size ? pack.slice(w.at, w.at + w.size) : null
  }

  private fetchPack(id: string): Promise<Blob | null> {
    let pack = this.fetched.get(id)
    if (!pack) {
      pack = (async () => {
        const file = this.root.get(FILE + id) as LiveFile | undefined
        if (!file) return null
        return (await this.direct(file)) ?? (await this.relayed(file))
      })().catch(() => null)
      this.fetched.set(id, pack)
      // one that failed is asked for again
      void pack.then((blob) => !blob && this.fetched.delete(id))
      while (this.fetched.size > KEPT) this.fetched.delete(this.fetched.keys().next().value as string)
    }
    return pack
  }

  private async direct(file: LiveFile): Promise<Blob | null> {
    try {
      const res = await fetch(await this.room.getFileUrl(file))
      return res.ok ? await res.blob() : null
    } catch {
      // the storage's host is Liveblocks' to choose: a page that may not reach it asks its own server
      return null
    }
  }

  private async relayed(file: LiveFile): Promise<Blob | null> {
    const parts: Blob[] = []
    for (let n = 0; n * FILE_PART_BYTES < file.size; n++) {
      const part = await this.part(file.id, n)
      if (!part) return null
      parts.push(part)
    }
    return new Blob(parts)
  }

  async put(documentId: string, files: ReadonlyMap<string, Blob>): Promise<void> {
    let batch: [string, Blob][] = []
    let bytes = 0
    const send = async () => {
      if (!batch.length) return
      const sent = batch
      batch = []
      bytes = 0
      const id = nid('pk')
      const file = await this.room.uploadFile(new File(sent.map(([, b]) => b), `${id}.bin`, { type: 'application/octet-stream' }))
      this.root.update({ [FILE + id]: file, [LIST + id]: { doc: documentId, ids: sent.map(([k]) => k), sizes: sent.map(([, b]) => b.size), at: Date.now() } satisfies Pack })
      this.index()
    }
    for (const entry of files) {
      if (this.has(entry[0])) continue
      batch.push(entry)
      bytes += entry[1].size
      if (bytes >= PACK_BYTES) await send()
    }
    await send()
  }

  async keepOnly(documentId: string, ids: ReadonlySet<string>): Promise<void> {
    for (const [id, pack] of [...this.packs]) {
      if (pack.doc !== documentId || Date.now() - (pack.at ?? 0) < YOUNG_MS || pack.ids.some((content) => ids.has(content))) continue
      this.root.delete(LIST + id)
      this.root.delete(FILE + id)
    }
    this.index()
  }

  onArrive(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  close(): void {
    this.off()
    this.listeners.clear()
  }
}
