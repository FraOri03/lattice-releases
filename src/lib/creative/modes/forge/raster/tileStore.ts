import type { StorageProvider } from '@/lib/storage/StorageProvider'
import { hashBytes } from './hash'
import {
  contentTileId,
  fillTile,
  parseTileId,
  TILE,
  uniformTileId,
  uniformValue,
  type Channels,
  type Depth,
  type TilePixels,
} from './tiles'

/**
 * Where a document's pixels live (28.1).
 *
 * Every tile a Forge document has ever shown — in its layers, its masks, its
 * saved selections and its undo history — is an immutable, content-addressed
 * value in this store. The document's payload holds only tile *ids*; the
 * store resolves an id to pixels, synchronously when they are resident and by
 * loading them from the project's blob storage when they are not.
 *
 * ## What the store guarantees
 *
 * - **Pixels never go through the CRDT or the payload JSON.** A tile is a blob
 *   under `forge:<document>:<tile id>`; the payload carries the id. #159's rule
 *   ("pixel data is emphatically not CRDT-synced") is this split.
 * - **Deduplication.** Two identical tiles have one id and are stored once. A
 *   uniform tile (a white background, a fully opaque mask) has an id that *is*
 *   its value and is never stored at all.
 * - **Bounded residency.** Decoded tiles are held up to a byte budget and the
 *   least recently used stored ones are let go beyond it — they come back from
 *   storage when they are needed again. Tiles that exist nowhere else (made by
 *   an edit not yet saved) cannot be let go; the store reports their bytes as
 *   `unsavedBytes`, and the editor saves when that grows, which is what makes
 *   them evictable. Nothing is dropped silently.
 * - **Integrity.** A tile read back is hashed again; bytes that do not match
 *   their id are reported missing — a damaged document is shown with the
 *   tiles it lost, never with someone else's.
 *
 * Tiles are stored per document, never shared between documents: deleting a
 * tile that no longer belongs to *this* document can then never break
 * another, and the collection rule stays a set difference rather than a
 * project-wide reference count.
 */

export interface TileStoreOptions {
  /** Where tiles are written. `null` keeps everything in memory (tests, a document not yet created). */
  storage?: StorageProvider | null
  /** Decoded bytes held before the least recently used stored tiles are let go. */
  budgetBytes?: number
}

interface Entry {
  id: string
  pixels: TilePixels | null
  bytes: number
  refs: number
  stored: boolean
  pinned: boolean
  lastUsed: number
  loading: Promise<TilePixels | null> | null
  missing: boolean
  /** Made from other tiles (a mip level): let go whenever room is needed, never written. */
  derived: boolean
  /**
   * Not written, and left out by the last save because the document does not
   * name it: only an undo step does. Held here, counted apart from what a save
   * still owes, written if the document names it again.
   */
  held?: boolean
}

const MAGIC = 0x31305446 // 'FT01', little-endian

const isUniformIdFast = (id: string) => id.charCodeAt(0) === 117 /* u */
const HEADER = 16

/** Default residency: a quarter of the 25.7 total, leaving room for textures and history. */
export const DEFAULT_TILE_BUDGET = 192 * 1024 * 1024

function tileBytes(depth: Depth, channels: Channels): number {
  return TILE * TILE * channels * (depth === 16 ? 2 : 1)
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** The blob a tile is written as: a 16-byte header, then its bytes, deflated where the platform can. */
export async function encodeTile(px: TilePixels, depth: Depth, channels: Channels): Promise<Blob> {
  const raw = new Uint8Array(px.buffer, px.byteOffset, px.byteLength)
  const packed = await deflate(raw)
  const body = packed && packed.byteLength < raw.byteLength ? packed : raw
  const header = new DataView(new ArrayBuffer(HEADER))
  header.setUint32(0, MAGIC, true)
  header.setUint8(4, depth)
  header.setUint8(5, channels)
  header.setUint8(6, body === raw ? 0 : 1)
  header.setUint16(8, TILE, true)
  header.setUint16(10, TILE, true)
  header.setUint32(12, raw.byteLength, true)
  return new Blob([header.buffer, body as BlobPart], { type: 'application/octet-stream' })
}

export class TileDecodeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TileDecodeError'
  }
}

export async function decodeTile(blob: Blob): Promise<{ pixels: TilePixels; depth: Depth; channels: Channels }> {
  const all = new Uint8Array(await blob.arrayBuffer())
  if (all.byteLength < HEADER) throw new TileDecodeError('tile blob too short')
  const view = new DataView(all.buffer, all.byteOffset, HEADER)
  if (view.getUint32(0, true) !== MAGIC) throw new TileDecodeError('not a Forge tile')
  const depth = view.getUint8(4) as Depth
  const channels = view.getUint8(5) as Channels
  const deflated = view.getUint8(6) === 1
  const rawLength = view.getUint32(12, true)
  if ((depth !== 8 && depth !== 16) || (channels !== 1 && channels !== 4) || rawLength !== tileBytes(depth, channels)) {
    throw new TileDecodeError('tile header does not describe a tile')
  }
  const body = all.subarray(HEADER)
  const raw = deflated ? await inflate(body) : body.slice()
  if (raw.byteLength !== rawLength) throw new TileDecodeError('tile body has the wrong length')
  const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
  const pixels = depth === 16 ? new Uint16Array(buffer) : new Uint8ClampedArray(buffer)
  return { pixels, depth, channels }
}

/** Where a document's tile is stored. */
export const tileKey = (documentId: string, id: string): string => `forge:${documentId}:${id}`

export class TileStore {
  private readonly entries = new Map<string, Entry>()
  private readonly uniforms = new Map<string, TilePixels>()
  private readonly listeners = new Set<() => void>()
  private storage: StorageProvider | null
  private namespace: string | null = null
  private budget: number
  private clock = 0
  private resident = 0
  private unsaved = 0
  private held = 0
  private collectionHolds = 0
  private leases = 0
  private closing = false
  /** Tiles `ensure` has promised for the moment, and by how many callers. */
  private readonly guarded = new Map<string, number>()
  private readonly idle: (() => void)[] = []
  private loadsInFlight = 0
  private disposed = false
  private epochValue = 0

  constructor(options: TileStoreOptions = {}) {
    this.storage = options.storage ?? null
    this.budget = options.budgetBytes ?? DEFAULT_TILE_BUDGET
  }

  /** The document the tiles belong to. Set once the document has an id. */
  setNamespace(documentId: string, storage?: StorageProvider | null): void {
    this.namespace = documentId
    if (storage !== undefined) this.storage = storage
  }

  get documentId(): string | null {
    return this.namespace
  }

  /** Moves whenever tiles arrive from storage: what a renderer's caches key on. */
  get epoch(): number {
    return this.epochValue
  }

  get residentBytes(): number {
    return this.resident
  }

  /** Bytes held only here — made by edits not yet written. They cannot be evicted until they are. */
  get unsavedBytes(): number {
    return this.unsaved
  }

  /** Pixels only an undo step names: resident, not written, and no save would write them. */
  get heldBytes(): number {
    return this.held
  }

  get size(): number {
    return this.entries.size
  }

  get loading(): number {
    return this.loadsInFlight
  }

  get budgetBytes(): number {
    return this.budget
  }

  setBudget(bytes: number): void {
    this.budget = bytes
    this.evict()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed(): void {
    this.epochValue++
    for (const fn of [...this.listeners]) fn()
  }

  private key(id: string): string {
    return tileKey(this.namespace!, id)
  }

  /**
   * Name a tile, taking ownership of its pixels. A uniform tile is named by its
   * value and nothing is kept; a tile identical to one already here is the
   * same tile, and the copy is dropped.
   */
  intern(px: TilePixels, depth: Depth, channels: Channels): string | null {
    const value = uniformValue(px, channels)
    if (value) {
      // a transparent RGBA tile is no tile at all: the map keeps no key for it
      if (channels === 4 && value[3] === 0) return null
      return uniformTileId(depth, channels, value)
    }
    const id = contentTileId(depth, channels, hashBytes(px))
    const existing = this.entries.get(id)
    if (existing) {
      if (existing.derived) {
        // a mip tile that turned out to be document content: it must be kept until written now
        existing.derived = false
        if (existing.pixels && !existing.stored) this.unsaved += existing.bytes
      }
      if (existing.held) {
        // the same pixels made again: owed by the next save
        existing.held = false
        this.held -= existing.bytes
        this.unsaved += existing.bytes
      }
      if (!existing.pixels) {
        existing.pixels = px
        existing.missing = false
        this.resident += existing.bytes
      }
      existing.lastUsed = ++this.clock
      this.evict()
      return id
    }
    const bytes = px.byteLength
    this.entries.set(id, { id, pixels: px, bytes, refs: 0, stored: false, pinned: false, lastUsed: ++this.clock, loading: null, missing: false, derived: false })
    this.resident += bytes
    this.unsaved += bytes
    this.evict()
    return id
  }

  /**
   * Keep a tile made from other tiles — a mip level. It is named like any tile,
   * but it is never written and is the first thing let go: it can always be
   * made again from what it was made of.
   */
  internDerived(px: TilePixels, depth: Depth, channels: Channels): string | null {
    const value = uniformValue(px, channels)
    if (value) {
      if (channels === 4 && value[3] === 0) return null
      return uniformTileId(depth, channels, value)
    }
    const id = contentTileId(depth, channels, hashBytes(px))
    const existing = this.entries.get(id)
    if (existing) {
      if (!existing.pixels) {
        existing.pixels = px
        existing.missing = false
        this.resident += existing.bytes
      }
      existing.lastUsed = ++this.clock
      return id
    }
    this.entries.set(id, { id, pixels: px, bytes: px.byteLength, refs: 0, stored: false, pinned: false, lastUsed: ++this.clock, loading: null, missing: false, derived: true })
    this.resident += px.byteLength
    this.evict()
    return id
  }

  private tempSerial = 0
  /** Temporary tiles let go since the renderer last asked: their textures can go too. */
  private dropped: string[] = []

  /**
   * Keep a tile that exists only for a moment — a stroke's preview, redrawn
   * every frame. Named by a counter rather than by a hash (hashing 256 KB per
   * frame would be the frame), never written, and dropped when the gesture
   * ends. The id has the content-tile shape so every reader takes it as one.
   */
  internTemp(px: TilePixels, depth: Depth, channels: Channels): string {
    const id = contentTileId(depth, channels, 'f0' + (++this.tempSerial).toString(16).padStart(30, '0'))
    this.entries.set(id, { id, pixels: px, bytes: px.byteLength, refs: 0, stored: false, pinned: false, lastUsed: ++this.clock, loading: null, missing: false, derived: true })
    this.resident += px.byteLength
    return id
  }

  /** Let a temporary tile go. */
  dropTemp(id: string): void {
    const entry = this.entries.get(id)
    if (!entry || !entry.derived) return
    if (entry.pixels) this.resident -= entry.bytes
    this.entries.delete(id)
    this.dropped.push(id)
  }

  /** The temporary tiles let go since the last call (the renderer drops their textures). */
  takeDropped(): string[] {
    const out = this.dropped
    this.dropped = []
    return out
  }

  /** Is there an entry for this id — a uniform value always, a content tile when it is known here. */
  has(id: string): boolean {
    if (isUniformIdFast(id)) return true
    const entry = this.entries.get(id)
    return !!entry && (!!entry.pixels || entry.stored || !!entry.loading)
  }

  /** The pixels of a tile, if they are here; if not, they are sent for and `null` is returned. */
  pixels(id: string): TilePixels | null {
    const info = parseTileId(id)
    if (!info) return null
    if (info.uniform) {
      let px = this.uniforms.get(id)
      if (!px) {
        px = fillTile(info.depth, info.channels, info.value ?? [])
        // a handful of uniform tiles exist in practice (white, black, clear masks); keep a few
        if (this.uniforms.size > 64) this.uniforms.clear()
        this.uniforms.set(id, px)
      }
      return px
    }
    const entry = this.entries.get(id)
    if (entry?.pixels) {
      entry.lastUsed = ++this.clock
      return entry.pixels
    }
    if (entry?.missing) return null
    void this.load(id)
    return null
  }

  /** Like `pixels`, but for code that ensured the tile first: a tile that is not here is an error. */
  require(id: string): TilePixels {
    const px = this.pixels(id)
    if (!px) throw new Error(`tile ${id} is not resident`)
    return px
  }

  /** Is the tile's content available now, without waiting? */
  isReady(id: string): boolean {
    const info = parseTileId(id)
    if (!info) return false
    return info.uniform || !!this.entries.get(id)?.pixels
  }

  isMissing(id: string): boolean {
    return !!this.entries.get(id)?.missing
  }

  /**
   * Every tile among `ids` resident, loading what is not. Missing tiles stay
   * missing. They stay resident through the caller's next synchronous stretch,
   * whatever the budget says — a layer can hold more than the budget, and a
   * tile let go while its neighbours load would read as transparent. Work that
   * gives the page its turn in between asks again for what it reads next.
   */
  async ensure(ids: Iterable<string>): Promise<void> {
    const guarded: string[] = []
    const waits: Promise<unknown>[] = []
    for (const id of ids) {
      if (id.charCodeAt(0) !== 99) continue
      guarded.push(id)
      this.guarded.set(id, (this.guarded.get(id) ?? 0) + 1)
      if (!this.isReady(id)) waits.push(this.load(id))
    }
    if (waits.length) await Promise.all(waits)
    if (!guarded.length) return
    setTimeout(() => {
      for (const id of guarded) {
        const n = (this.guarded.get(id) ?? 1) - 1
        if (n > 0) this.guarded.set(id, n)
        else this.guarded.delete(id)
      }
      this.evict()
    }, 0)
  }

  /**
   * Hold collection off while work is making tiles nothing names yet. Work that
   * gives the page its turn — a flatten, a bit depth, filters applied — can have
   * an autosave run in the middle of it, and what that save collects would be
   * the tiles this work has just made. Returns the release; the next save
   * collects what was left over.
   */
  holdCollection(): () => void {
    this.collectionHolds++
    let released = false
    return () => {
      if (released) return
      released = true
      this.collectionHolds--
    }
  }

  /** Loads under way. */
  get pendingLoads(): number {
    return this.loadsInFlight
  }

  /** Resolves when no load is under way. */
  settled(): Promise<void> {
    if (!this.loadsInFlight) return Promise.resolve()
    return new Promise((resolve) => this.idle.push(resolve))
  }

  /** Load one stored tile. Resolves with its pixels, or null when it cannot be had. */
  load(id: string): Promise<TilePixels | null> {
    let entry = this.entries.get(id)
    if (entry?.pixels) return Promise.resolve(entry.pixels)
    if (entry?.loading) return entry.loading
    if (!entry) {
      // a tile the payload names and nothing here has seen: it must be in storage
      const info = parseTileId(id)
      if (!info || info.uniform) return Promise.resolve(this.pixels(id))
      entry = { id, pixels: null, bytes: tileBytes(info.depth, info.channels), refs: 0, stored: true, pinned: false, lastUsed: ++this.clock, loading: null, missing: false, derived: false }
      this.entries.set(id, entry)
    }
    const target = entry
    if (!this.storage || !this.namespace || !target.stored) {
      target.missing = true
      return Promise.resolve(null)
    }
    const storage = this.storage
    const key = this.key(id)
    this.loadsInFlight++
    target.loading = (async () => {
      try {
        const blob = await storage.getBlob(key)
        if (!blob) throw new TileDecodeError('tile not in storage')
        const { pixels, depth, channels } = await decodeTile(blob)
        // the bytes must be the tile the id names — a damaged blob is a missing tile, not a different one
        if (contentTileId(depth, channels, hashBytes(pixels)) !== id) throw new TileDecodeError('tile bytes do not match their id')
        if (this.disposed) return null
        if (!target.pixels) {
          target.pixels = pixels
          this.resident += target.bytes
        }
        target.missing = false
        target.lastUsed = ++this.clock
        return target.pixels
      } catch {
        target.missing = true
        return null
      } finally {
        target.loading = null
        this.loadsInFlight--
        if (!this.disposed) {
          this.evict()
          this.changed()
        }
        if (!this.loadsInFlight) for (const resolve of this.idle.splice(0)) resolve()
      }
    })()
    return target.loading
  }

  /* ---------------------------------------------------------------- */
  /* References                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Hold tiles: the document, its history and anything else that names a tile
   * retains it, so collection knows what is still wanted. Uniform ids are not
   * counted — they are values, not storage.
   */
  retain(ids: Iterable<string>): void {
    for (const id of ids) {
      if (id.charCodeAt(0) !== 99 /* c */) continue
      let entry = this.entries.get(id)
      if (!entry) {
        const info = parseTileId(id)
        if (!info) continue
        entry = { id, pixels: null, bytes: tileBytes(info.depth, info.channels), refs: 0, stored: true, pinned: false, lastUsed: ++this.clock, loading: null, missing: false, derived: false }
        this.entries.set(id, entry)
      }
      entry.refs++
    }
  }

  /**
   * Let go of a hold. Nothing is dropped here, even at zero: the document
   * itself names tiles without holding them, so only `collect` — which is
   * told what the document names — may decide a tile is garbage.
   */
  release(ids: Iterable<string>): void {
    for (const id of ids) {
      const entry = this.entries.get(id)
      if (!entry || entry.refs === 0) continue
      entry.refs--
    }
  }

  refsOf(id: string): number {
    return this.entries.get(id)?.refs ?? 0
  }

  private drop(entry: Entry): void {
    if (entry.pixels) this.resident -= entry.bytes
    // a derived tile (a mip level, a filtered tile) was never counted as unsaved: it is never written
    if (!entry.stored && !entry.derived && entry.pixels) this.settle(entry)
    this.entries.delete(entry.id)
  }

  /** Only what is on screen may be pinned (25.7): pinning replaces the previous set. */
  pinOnly(ids: Iterable<string>): void {
    for (const entry of this.entries.values()) entry.pinned = false
    for (const id of ids) {
      const entry = this.entries.get(id)
      if (entry) entry.pinned = true
    }
  }

  /* ---------------------------------------------------------------- */
  /* Persistence                                                       */
  /* ---------------------------------------------------------------- */

  /** Tiles a previous save wrote: known to be in storage, loaded when needed. */
  adoptStored(ids: Iterable<string>): void {
    for (const id of ids) {
      if (id.charCodeAt(0) !== 99) continue
      const entry = this.entries.get(id)
      if (entry) {
        if (!entry.stored) {
          entry.stored = true
          if (entry.pixels && !entry.derived) this.settle(entry)
          entry.derived = false
        }
        continue
      }
      const info = parseTileId(id)
      if (!info) continue
      this.entries.set(id, { id, pixels: null, bytes: tileBytes(info.depth, info.channels), refs: 0, stored: true, pinned: false, lastUsed: 0, loading: null, missing: false, derived: false })
    }
  }

  /** A tile that was not here is in storage now: somebody else made it, and it has arrived (45.1). */
  arrived(id: string): void {
    this.adoptStored([id])
    const entry = this.entries.get(id)
    if (!entry) return
    const found = () => {
      if (!entry.missing || this.disposed) return
      entry.missing = false
      this.changed()
    }
    // asked for just before it was written: that asking comes back empty
    if (entry.loading) void entry.loading.then(found)
    else found()
  }

  /** The content tiles written to storage, as far as this store knows. */
  storedIds(): string[] {
    const out: string[] = []
    for (const entry of this.entries.values()) if (entry.stored) out.push(entry.id)
    return out
  }

  /**
   * Write every tile among `ids` that is not stored yet. Returns the bytes
   * written. A tile whose pixels are gone (it was never resident here) cannot
   * be written and is reported, never skipped silently.
   */
  async persist(ids: Iterable<string>, signal?: AbortSignal, options: { partial?: boolean } = {}): Promise<{ written: number; bytes: number; lost: string[] }> {
    const storage = this.storage
    if (!storage || !this.namespace) return { written: 0, bytes: 0, lost: [] }
    let written = 0
    let bytes = 0
    const lost: string[] = []
    const wanted = [...new Set(ids)]
    for (const id of wanted) {
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
      if (id.charCodeAt(0) !== 99) continue
      const entry = this.entries.get(id)
      if (!entry) {
        lost.push(id)
        continue
      }
      if (entry.stored) continue
      if (!entry.pixels) {
        lost.push(id)
        continue
      }
      const info = parseTileId(id)
      if (!info) continue
      const blob = await encodeTile(entry.pixels, info.depth, info.channels)
      await storage.putBlob(this.key(id), blob)
      // marked only after the write resolved: a failed write leaves it unsaved and unevictable
      entry.stored = true
      if (!entry.derived) this.settle(entry)
      entry.derived = false
      written++
      bytes += blob.size
    }
    // what is left was not asked for: only undo steps name it, and no save will write it. Counted as
    // owed it would keep the early save firing on every edit, and read as work not yet safe.
    // (A partial write, in the middle of work that is still making tiles, says nothing about the rest.)
    if (!options.partial) {
      const named = new Set(wanted)
      for (const entry of this.entries.values()) {
        if (entry.pixels && !entry.stored && !entry.derived && !entry.held && !named.has(entry.id)) {
          entry.held = true
          this.unsaved -= entry.bytes
          this.held += entry.bytes
        }
      }
    }
    this.evict()
    return { written, bytes, lost }
  }

  /** A tile no longer owed: it was written, or let go. */
  private settle(entry: Entry): void {
    if (entry.held) this.held -= entry.bytes
    else this.unsaved -= entry.bytes
    entry.held = false
  }

  /**
   * Delete stored tiles nothing wants: stored, unreferenced, and not in `keep`.
   * `keep` is what the saved document names; references are what the open
   * document and its history still hold. Returns how many were deleted.
   */
  async collect(keep: ReadonlySet<string>): Promise<number> {
    const storage = this.storage
    let deleted = 0
    if (this.collectionHolds) return 0
    for (const entry of [...this.entries.values()]) {
      // work that began while this was deleting: what it makes or reads is not garbage
      if (this.collectionHolds) return deleted
      if (entry.refs > 0 || entry.pinned || keep.has(entry.id)) continue
      if (entry.stored && storage && this.namespace) {
        const used = entry.lastUsed
        try {
          await storage.deleteBlob(this.key(entry.id))
        } catch {
          // left in storage: harmless, and the next collection tries again
          continue
        }
        deleted++
        // the same pixels made again, or asked for, while that was going on:
        // `keep` was written before it, so this may be what the document names by now
        if (entry.pixels && (entry.lastUsed !== used || entry.refs > 0 || entry.pinned)) {
          entry.stored = false
          this.unsaved += entry.bytes
          continue
        }
      }
      this.drop(entry)
    }
    return deleted
  }

  /** Delete every stored tile of this document — the document itself is being deleted. */
  async deleteAll(ids: Iterable<string>): Promise<void> {
    const storage = this.storage
    if (!storage || !this.namespace) return
    for (const id of new Set(ids)) {
      if (id.charCodeAt(0) !== 99) continue
      try {
        await storage.deleteBlob(this.key(id))
      } catch {
        // nothing else to do: it is unreferenced either way
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Memory                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * Let go of the least recently used stored, unpinned tiles until the budget
   * is met. Returns the bytes released. Unsaved tiles are never let go here.
   */
  evict(budget = this.budget): number {
    if (this.resident <= budget) return 0
    const candidates: Entry[] = []
    for (const entry of this.entries.values()) {
      if (entry.pixels && (entry.stored || entry.derived) && !entry.pinned && !entry.loading && !this.guarded.has(entry.id)) candidates.push(entry)
    }
    // the least recently used, derived or not: a level costs more to make again than a
    // stored tile does to read, four tiles' reading and more, and letting levels go first
    // meant a view larger than the budget made and lost them over and over (28.15)
    candidates.sort((a, b) => a.lastUsed - b.lastUsed)
    let released = 0
    for (const entry of candidates) {
      if (this.resident <= budget) break
      this.resident -= entry.bytes
      released += entry.bytes
      if (entry.derived && !entry.stored && entry.refs === 0) this.entries.delete(entry.id)
      else entry.pixels = null
    }
    return released
  }

  /**
   * Nothing is going to read this soon: when room is needed, it goes before
   * anything still in use. What a level was made from, once it has been: the
   * level is what a view reads now, and it is the level that would be slow to
   * have again.
   */
  letGoFirst(id: string): void {
    const entry = this.entries.get(id)
    if (entry) entry.lastUsed = 0
  }

  /** Under critical pressure (25.7): drop everything that can come back, and the uniform cache. */
  relieve(): number {
    this.uniforms.clear()
    return this.evict(0)
  }

  /**
   * Keep the store readable while work that outlives its editor reads it (28.13):
   * an export goes on after the person has left the environment, and what it has
   * still to read must not be let go when the editor closes. Collection is held
   * too. Returns the release; a store whose editor has closed is disposed of with
   * the last one.
   */
  lease(): () => void {
    this.leases++
    const collect = this.holdCollection()
    let released = false
    return () => {
      if (released) return
      released = true
      collect()
      this.leases--
      if (!this.leases && this.closing) this.dispose()
    }
  }

  dispose(): void {
    if (this.leases) {
      this.closing = true
      this.listeners.clear()
      return
    }
    this.disposed = true
    this.entries.clear()
    this.uniforms.clear()
    this.listeners.clear()
    this.resident = 0
    this.unsaved = 0
    this.held = 0
  }
}
