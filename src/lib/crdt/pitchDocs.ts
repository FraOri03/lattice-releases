import type * as Y from 'yjs'
import { registerVersionTarget } from '@/lib/collab/VersionHistoryService'
import { unpackVersion } from '@/lib/collab/packedVersion'
import { hasRealtimeBackend } from '@/lib/env'
import { nid } from '@/lib/id'
import { readSession, swapSession, type AgentSession } from '@/lib/pitch/agentSession'
import { clearDeck, hasDeck, readDeck, readFiles, writeDeck, writeFiles, type DeckFiles } from '@/lib/pitch/deckDoc'
import { DECK_DOCUMENTS, DECK_TAG, deckIndex, readEntry, writeEntry } from '@/lib/pitch/deckIndex'
import { loadPitchBody } from '@/lib/pitch/load'
import { createScene, createStep, digestPitch, type PitchBody } from '@/lib/pitch/model'
import { normalizePitchBody } from '@/lib/pitch/sanitize'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import type { AssetDoc } from '@/types/model'
import { LOCAL_ORIGIN } from './ProjectRoom'
import { ProjectSubdocs } from './subdocs'
import { yjsManager } from './YjsManager'

/**
 * Decks on the project's room (44.2) — the app's side of `lib/pitch/deckDoc`.
 *
 * The room is the deck once the deck is in it. The body kept in this browser's
 * storage (`getDocument(deckId)`) is then a copy of it, for what reads a deck
 * without opening it: cards, exports, versions, the presenter's other decks.
 *
 * Nothing here is in the first load: the editor and the deck list import it.
 */

const subdocs = new ProjectSubdocs(DECK_DOCUMENTS, DECK_TAG)

export interface DeckRoom {
  /** The shared deck, repaired, or null when the room holds none (yet). */
  read(): PitchBody | null
  /** The project's list has this deck: another device put it there, and its content is somewhere. */
  listed(): boolean
  /** Write what changed between the two, or all of `to` when `from` is null. Returns the deck as it then is. */
  write(from: PitchBody | null, to: PitchBody): PitchBody
  /** What an agent did last in this deck (44.5). */
  agent(): AgentSession | null
  /** Take that back, or bring it back; `onRemote` tells of the change. Returns how many parts moved. */
  swapAgent(): number
  /** Somebody else wrote: another device, another tab, an agent, or another part of this page. */
  onRemote(fn: () => void): () => void
  whenSynced(timeoutMs: number): Promise<boolean>
  release(): void
}

/** Decks open in an editor here, which keeps its own copy in step. */
const editing = new Map<string, number>()
export const isEditing = (deckId: string): boolean => (editing.get(deckId) ?? 0) > 0

/* ---------------- the files a deck uses ---------------- */

/** What a device that has never seen the file needs to list it and fetch it. Not what is personal, nor its preview picture. */
const FILE_FIELDS = ['id', 'name', 'kind', 'ext', 'mime', 'size', 'sha256', 'remote', 'originalName', 'importedAt', 'assetPath', 'importPath', 'altText'] as const

function filesOf(body: PitchBody): DeckFiles {
  const assets = useStore.getState().assets
  const files: DeckFiles = {}
  for (const { assetId } of Object.values(body.assets)) {
    const doc = assetId ? assets[assetId] : undefined
    if (!doc || doc.deletedAt) continue
    files[doc.id] = Object.fromEntries(FILE_FIELDS.filter((f) => doc[f] !== undefined).map((f) => [f, doc[f]]))
  }
  return files
}

const isFile = (id: string, v: object): v is AssetDoc => {
  const f = v as Partial<AssetDoc>
  return f.id === id && [f.name, f.kind, f.ext, f.mime, f.originalName, f.assetPath, f.importPath].every((s) => typeof s === 'string') && typeof f.size === 'number' && typeof f.importedAt === 'number'
}

/** Add the deck's files this project does not list here, and where to fetch those it has no copy of. */
function adoptFiles(projectId: string, files: DeckFiles): void {
  const { assets } = useStore.getState()
  const news: Record<string, AssetDoc> = {}
  for (const [id, raw] of Object.entries(files)) {
    if (!isFile(id, raw)) continue
    const file = Object.fromEntries(FILE_FIELDS.filter((f) => raw[f] !== undefined).map((f) => [f, raw[f]])) as unknown as AssetDoc
    const mine = assets[id]
    if (!mine) news[id] = { ...file, projectId }
    else if (mine.projectId === projectId && !mine.remote && file.remote && (!mine.sha256 || mine.sha256 === file.remote.sha256)) news[id] = { ...mine, remote: file.remote }
  }
  if (Object.keys(news).length) useStore.setState((s) => ({ assets: { ...s.assets, ...news } }))
}

/* ---------------- pictures held inside the deck ---------------- */

const isInline = (src: string | undefined): src is string => !!src && src.startsWith('data:')
export const hasInline = (body: PitchBody): boolean => Object.values(body.assets).some((a) => !a.assetId && isInline(a.src))

function fileOf(src: string, name: string): File | null {
  const m = /^data:([^;,]*)([^,]*),([\s\S]*)$/.exec(src)
  if (!m) return null
  try {
    const text = m[2].includes('base64') ? atob(m[3]) : decodeURIComponent(m[3])
    // base64 is bytes; the other form is text, written as UTF-8
    const data = m[2].includes('base64') ? Uint8Array.from(text, (ch) => ch.charCodeAt(0)) : text
    return new File([data], name, { type: m[1] || 'text/plain' })
  } catch {
    return null
  }
}

/**
 * The deck with the media it held as `data:` moved to the project's files. In a
 * shared document they would travel to every device, whole, in every load.
 * Throws when one cannot be moved: the deck then stays on this device.
 */
export async function moveInlineOut(body: PitchBody): Promise<PitchBody> {
  const { importAsAsset } = await import('@/lib/import/ImportService')
  const assets = { ...body.assets }
  for (const [id, a] of Object.entries(assets)) {
    if (a.assetId || !isInline(a.src)) continue
    const ext = (/^data:[a-z]+\/([a-z0-9]+)/i.exec(a.src)?.[1] ?? 'bin').replace('jpeg', 'jpg')
    const file = fileOf(a.src, /\.[a-z0-9]{2,5}$/i.test(a.name) ? a.name : `${a.name || 'media'}.${ext}`)
    const stored = file ? await importAsAsset(file) : null
    if (!file || stored?.kind !== 'asset') throw new Error(`“${a.name}” could not become a project file`)
    const { src: _inline, ...rest } = a
    void _inline
    assets[id] = { ...rest, assetId: stored.asset.id, bytes: file.size }
  }
  return { ...body, assets }
}

/* ---------------- a deck, open ---------------- */

/** A deck whose scenes all went at once — two people each removed the other's — still shows a page. */
const withScene = (body: PitchBody): PitchBody =>
  body.scenes.length ? body : { ...body, scenes: [createScene('Scene', { id: 'scene_empty', components: [], steps: [createStep({ id: 'step_empty' })] })] }

export async function openDeck(projectId: string, deckId: string, opts: { editor?: boolean } = {}): Promise<DeckRoom> {
  const handle = await subdocs.open(projectId, deckId)
  const index = deckIndex(yjsManager.room(projectId).content)
  const origin = { deck: nid('w') }
  const listeners = new Set<() => void>()
  const onUpdate = (_u: Uint8Array, from: unknown) => {
    if (from === origin) return
    if (hasDeck(handle.doc)) adoptFiles(projectId, readFiles(handle.doc))
    for (const fn of [...listeners]) fn()
  }
  let doc: Y.Doc = handle.doc
  doc.on('update', onUpdate)
  const offReplaced = handle.onReplaced((next) => {
    doc.off('update', onUpdate)
    doc = next
    doc.on('update', onUpdate)
    for (const fn of [...listeners]) fn()
  })
  if (hasDeck(doc)) adoptFiles(projectId, readFiles(doc))
  if (opts.editor) editing.set(deckId, (editing.get(deckId) ?? 0) + 1)
  let released = false
  return {
    read() {
      const raw = readDeck(doc)
      return raw && normalizePitchBody(withScene(raw))
    },
    listed: () => !!readEntry(index, deckId),
    write(from, to) {
      const out = writeDeck(doc, from, to, origin)
      writeFiles(doc, filesOf(out), origin)
      return normalizePitchBody(withScene(out))
    },
    agent: () => readSession(doc),
    // not this session's own origin: the editor takes the change in as anybody else's
    swapAgent: () => swapSession(doc, { agent: 'swap' }),
    onRemote(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    whenSynced: (ms) => handle.whenSynced(ms),
    release() {
      if (released) return
      released = true
      doc.off('update', onUpdate)
      offReplaced()
      if (opts.editor) editing.set(deckId, Math.max(0, (editing.get(deckId) ?? 0) - 1))
      handle.release()
    },
  }
}

/** Whether the project's room lists this deck already. */
export async function isListed(projectId: string, deckId: string): Promise<boolean> {
  const room = yjsManager.room(projectId)
  await room.loaded
  return !!readEntry(deckIndex(room.content), deckId)
}

/**
 * Whether what this device sees of the room is all there is to see: there is no
 * backend to ask, or it has answered. Until then an empty deck may be one that
 * has not arrived, and writing this device's older copy into it would win over it.
 */
export async function roomAnswered(deck: DeckRoom, timeoutMs: number): Promise<boolean> {
  return !hasRealtimeBackend || (await deck.whenSynced(timeoutMs))
}

/**
 * Bring this device's deck into a room that has none. False when it stays here:
 * the room has one after all, or a picture inside it could not become a file.
 */
export async function shareDeck(projectId: string, deckId: string, deck: DeckRoom, body: PitchBody): Promise<boolean> {
  const ready = hasInline(body) ? await moveInlineOut(body).catch(() => null) : body
  if (!ready || deck.read()) return false
  // listed once it is there, never before: a listed deck is one that can be read
  const out = deck.write(null, ready)
  listDeck(projectId, deckId, out)
  return true
}

/** Put the deck in the project's list, from what this device knows of it. */
export function listDeck(projectId: string, deckId: string, body: PitchBody): void {
  const meta = useStore.getState().presentDocs[deckId]
  if (!meta) return
  const room = yjsManager.room(projectId)
  room.content.transact(() => {
    writeEntry(deckIndex(room.content), deckId, {
      digest: { createdAt: meta.createdAt, updatedAt: meta.updatedAt, ...digestPitch(body) },
      title: meta.title,
      trash: meta.deletedAt ? { at: meta.deletedAt, ...(meta.deletedBy ? { by: meta.deletedBy } : {}) } : null,
    })
  }, LOCAL_ORIGIN)
}

/**
 * A deck written whole outside its editor: a version restored, a file imported
 * over it. Only one the room already has: a deck joins the room when it is opened.
 * With `from`, only what differs from it is written.
 */
export async function replaceDeck(projectId: string, deckId: string, body: PitchBody, from: PitchBody | null = null): Promise<void> {
  const room = yjsManager.room(projectId)
  await room.loaded
  if (!readEntry(deckIndex(room.content), deckId)) return
  const deck = await openDeck(projectId, deckId)
  try {
    const next = hasInline(body) ? await moveInlineOut(body) : body
    // a deck's revision only goes up, also when an older version comes back
    deck.write(from, { ...next, revision: Math.max(deck.read()?.revision ?? 0, next.revision ?? 0) + 1 })
  } finally {
    deck.release()
  }
}

/**
 * A deck's versions: what is kept is this device's copy; what comes back goes to
 * the room too, wherever the deck is open. A slide deck from before 43.6 migrates
 * as it would on opening (43.14).
 */
registerVersionTarget('present', {
  unpack: unpackVersion,
  async capture(deckId) {
    const meta = useStore.getState().presentDocs[deckId]
    return meta ? { data: (await storage.getDocument(deckId)) ?? null, title: meta.title } : null
  },
  async restore(deckId, data) {
    const { presentDocs, persistPresentBody } = useStore.getState()
    const meta = presentDocs[deckId]
    if (!meta || !data) return false
    const deck = loadPitchBody(data)
    persistPresentBody(deckId, deck)
    if (meta.projectId) await replaceDeck(meta.projectId, deckId, deck)
    return true
  },
})

/** A deck deleted for good: its content goes, and every device lets go of its copy. */
export async function forgetDeck(projectId: string, deckId: string): Promise<void> {
  const room = yjsManager.room(projectId)
  await room.loaded
  const index = deckIndex(room.content)
  if (!readEntry(index, deckId)) return
  const handle = await subdocs.open(projectId, deckId)
  clearDeck(handle.doc, LOCAL_ORIGIN)
  handle.release()
  room.transactContent(() => writeEntry(index, deckId, { trash: { at: Date.now(), gone: true } }))
}
