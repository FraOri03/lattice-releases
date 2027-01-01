import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { EMPTY_PALETTE, type Palette, type Swatch } from './swatches'

/**
 * The project palette, live (26.5).
 *
 * `swatches.ts` is the palette as a value and the operations on it; this is
 * where one project's palette *lives* while the suite is open: loaded once,
 * held in memory, persisted beside the project's documents, and announced to
 * everything that paints from it.
 *
 * ## Propagation is a subscription, and nothing more elaborate
 *
 * Objects refer to a global swatch by id and resolve it at paint time
 * (`swatches.ts`). So "a swatch edited at project level updates every object
 * using it, in every environment" is: the palette changes here, every
 * environment that subscribed to this project is told, and each repaints with
 * the new value. No environment copies swatch colours into its documents, so
 * none has anything to update — which is also why a document opened later
 * sees the edit without being touched.
 *
 * Other windows of the same browser are told through a `BroadcastChannel`
 * once the new palette is stored, and re-read it from storage rather than
 * trusting the message — the message says *that* it changed, storage says
 * *what* it is.
 *
 * ## What it does not do
 *
 * It is not merged swatch by swatch. Since 26.13 the palette — like every
 * project record — is carried by the project's room ({@link RecordShare}), so
 * an edit reaches every machine in the project as it happens; but it is one
 * value, so two people editing two swatches at the same moment keep the last
 * writer's palette, as `docs/limitations.md` says.
 */

export const PALETTE_KEY_PREFIX = 'creative:palette:'
const CHANNEL = 'lattice.creative.palette'

export type PaletteListener = (palette: Palette) => void

function isPalette(value: unknown): value is Palette {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<Palette>
  return Array.isArray(p.global) && !!p.local && typeof p.local === 'object'
}

/**
 * A project's records, shared with everyone in it (26.13).
 *
 * The app hands this a view of the project's CRDT room: every record is one
 * value under its key there, so a swatch, a symbol, a linked file or a preset
 * edited on one machine reaches every other machine in the project as it
 * happens — the "shared libraries" this module's own note promised. A record
 * is replaced whole, last writer wins, as it was with storage alone; what
 * changes is that the last write now reaches everyone at once instead of at
 * the next sync. Without a room (a test, a build that registers none) records
 * live in storage only, as before.
 */
export interface SharedRecords {
  get(key: string): unknown
  set(key: string, value: unknown): void
  /** Called with the key of every record somebody else changed. */
  observe(fn: (key: string) => void): () => void
}

export interface RecordShare {
  /**
   * The project's shared records, once the room has loaded what this machine
   * holds of it — a value read before then would be seeded over a newer one.
   */
  open(projectId: string): SharedRecords | null | Promise<SharedRecords | null>
}

let recordShare: RecordShare | null = null

export function setRecordShare(share: RecordShare | null): void {
  recordShare = share
}

const sameJson = (a: unknown, b: unknown): boolean => {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * One project's record of some kind, live: loaded once, held in memory,
 * persisted under `<prefix><projectId>`, announced to every subscriber in the
 * window at once and to other windows once stored. The project palette is one
 * (26.5); an environment's project-scoped libraries are others (26.6). Shared
 * with the project's other machines through its room when the app provides
 * one (26.13, {@link RecordShare}).
 */
export class ProjectRecords<T> {
  private readonly shared = new Map<string, Promise<SharedRecords | null>>()
  private readonly sharedNow = new Map<string, SharedRecords>()
  private readonly values = new Map<string, T>()
  private readonly loading = new Map<string, Promise<T>>()
  private readonly listeners = new Map<string, Set<(value: T) => void>>()
  private readonly writes = new Map<string, Promise<void>>()
  private channel: BroadcastChannel | null = null

  constructor(
    private readonly prefix: string,
    private readonly empty: T,
    private readonly isValid: (value: unknown) => value is T,
    private readonly storage: StorageProvider = defaultStorage,
    private readonly channelName: string | null = null,
  ) {}

  /** The channel to other windows, opened with the first subscription — not at import. */
  private openChannel(): BroadcastChannel | null {
    if (this.channel || !this.channelName || typeof BroadcastChannel === 'undefined') return this.channel
    const channel = new BroadcastChannel(this.channelName)
    // outside a browser a channel keeps the process alive; a record should not
    ;(channel as unknown as { unref?: () => void }).unref?.()
    channel.addEventListener('message', (e: MessageEvent) => {
      const projectId = (e.data as { projectId?: unknown } | null)?.projectId
      if (typeof projectId !== 'string' || !this.listeners.get(projectId)?.size) return
      this.loading.delete(projectId)
      this.values.delete(projectId)
      void this.load(projectId)
    })
    this.channel = channel
    return channel
  }

  /** The value as last loaded — empty until {@link load} has resolved once. */
  get(projectId: string): T {
    return this.values.get(projectId) ?? this.empty
  }

  /** The project's shared records, opened once — `null` without a room. */
  private sharedFor(projectId: string): Promise<SharedRecords | null> {
    const known = this.shared.get(projectId)
    if (known) return known
    const key = this.prefix + projectId
    const opening = Promise.resolve(recordShare ? recordShare.open(projectId) : null)
      .catch(() => null)
      .then((records) => {
        if (!records) return null
        records.observe((changed) => {
          if (changed !== key) return
          const value = records.get(key)
          if (!this.isValid(value) || sameJson(value, this.values.get(projectId))) return
          // somebody else's edit: held, announced, and kept on this machine too
          this.values.set(projectId, value)
          this.notify(projectId, value)
          void this.storage.putDocument(key, value).catch(() => {})
        })
        this.sharedNow.set(projectId, records)
        return records
      })
    this.shared.set(projectId, opening)
    return opening
  }

  /** Read the project's value from storage, once; later calls share the read. */
  load(projectId: string): Promise<T> {
    const known = this.values.get(projectId)
    if (known) return Promise.resolve(known)
    let pending = this.loading.get(projectId)
    if (!pending) {
      pending = this.storage
        .getDocument(this.prefix + projectId)
        .catch(() => undefined)
        .then(async (raw) => {
          const records = await this.sharedFor(projectId)
          // an edit made while the read was in flight wins over what was stored
          const current = this.values.get(projectId)
          if (current) return current
          // the room's copy is everyone's: it wins over this machine's; this
          // machine's seeds the room when the room has none yet
          const shared = records?.get(this.prefix + projectId)
          const value = this.isValid(shared) ? shared : this.isValid(raw) ? raw : this.empty
          if (records && !this.isValid(shared) && this.isValid(raw)) records.set(this.prefix + projectId, raw)
          this.values.set(projectId, value)
          this.notify(projectId, value)
          return value
        })
      this.loading.set(projectId, pending)
    }
    return pending
  }

  /**
   * Change the value. Every subscriber in this window sees the new value
   * before this returns; storage and other windows follow.
   */
  update(projectId: string, change: (value: T) => T): T {
    const next = change(this.get(projectId))
    this.values.set(projectId, next)
    this.notify(projectId, next)
    // everyone in the project, at once (26.13)
    const records = this.sharedNow.get(projectId)
    if (records) records.set(this.prefix + projectId, next)
    else void this.sharedFor(projectId).then((r) => r?.set(this.prefix + projectId, this.values.get(projectId)))
    const previous = this.writes.get(projectId) ?? Promise.resolve()
    const write = previous
      .then(() => this.storage.putDocument(this.prefix + projectId, next))
      .then(() => this.channel?.postMessage({ projectId }))
      .catch(() => {
        // kept in memory for this session; the next edit tries again
      })
    this.writes.set(projectId, write)
    return next
  }

  /** Resolves when every change made so far is stored. */
  flushed(projectId: string): Promise<void> {
    return this.writes.get(projectId) ?? Promise.resolve()
  }

  /** Be told about every change to one project's value. */
  subscribe(projectId: string, listener: (value: T) => void): () => void {
    let set = this.listeners.get(projectId)
    if (!set) {
      set = new Set()
      this.listeners.set(projectId, set)
    }
    set.add(listener)
    this.openChannel()
    void this.load(projectId)
    return () => {
      set!.delete(listener)
    }
  }

  private notify(projectId: string, value: T): void {
    for (const listener of [...(this.listeners.get(projectId) ?? [])]) listener(value)
  }
}

/** The project palette: {@link ProjectRecords} of a {@link Palette}. */
export class ProjectPalettes extends ProjectRecords<Palette> {
  constructor(storage: StorageProvider = defaultStorage, channelName: string | null = CHANNEL) {
    super(PALETTE_KEY_PREFIX, EMPTY_PALETTE, isPalette, storage, channelName)
  }
}

/** The palette every environment in this window reads. */
export const projectPalettes = new ProjectPalettes()

/** The swatches a document can use: its own, then the project's. */
export function swatchesFor(palette: Palette, documentId: string | null): { local: Swatch[]; global: Swatch[] } {
  return { local: documentId ? (palette.local[documentId] ?? []) : [], global: palette.global }
}
