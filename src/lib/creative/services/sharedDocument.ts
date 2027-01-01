import type * as Y from 'yjs'
import { creativeSync, hasSeen, type CollaborationStatus, type CreativeSyncHandle, type CreativeSyncProvider } from './collaboration'
import { creativeFiles, type CreativeFiles, type CreativeFilesProvider } from './sharedFiles'
import { carryOver, changedKeys, SharedRecords, type Records } from './sharedRecords'

/**
 * An open document, kept in step with everybody else's (45.1).
 *
 * What an environment whose structure is records (`sharedRecords.ts`) and whose
 * bulk is files (`sharedFiles.ts`) needs to be edited by several people. It says
 * how its payload is flattened and built back; this does the rest: who starts
 * the shared state, what of this device's copy the shared state lacks, sending
 * what changes here and taking in what changes elsewhere, and moving content.
 *
 * Two rules keep a change whole. What arrives while a gesture is under way
 * waits for its end. And a record that names content this device does not have
 * yet is not taken in until it has it: the picture goes from what it was to what
 * it becomes, never through a hole.
 */
export interface SharedDocumentHost<P> {
  projectId: string
  documentId: string
  /** The root the records are under, in the document's shared state. */
  name: string
  /** What is on screen, or null while a gesture is deciding what it becomes. */
  current(): P | null
  flatten(payload: P): Records
  /** The payload these records are; what no record says — a selection — as in `before`. Null when they are not one. */
  build(records: Records, before: P, changed: ReadonlySet<string>): P | null
  /** Show it: what somebody else did, not a step of this person's history. */
  take(next: P, from: Records, to: Records): void
  /** The content a record's value names. */
  contentOf(value: unknown): readonly string[]
  /** Whether this device has it, bringing it to hand if so. */
  has(id: string): Promise<boolean>
  local(id: string): Promise<Blob | null>
  keep(id: string, blob: Blob): Promise<void>
  /**
   * Content the document no longer names is let go of, once per opening. Only for
   * a kind nothing else names content of: a saved version of a scene does.
   */
  letsGo?: boolean
  onStatus?(status: CollaborationStatus): void
  /** The shared state is here, or is another one: before anything is taken from it. */
  onDoc?(doc: Y.Doc): void
}

/** How long the backend is given to say what it has, before this device's copy starts the shared state. */
const SYNC_WAIT_MS = 4_000
const SEND_MS = 400
const AGAIN_MS = 5_000

export class SharedDocument<P> {
  private handle: CreativeSyncHandle | null = null
  private records: SharedRecords | null = null
  /** What is on screen, as records: what the next change here is told apart from. */
  private base: Records = new Map()
  private readonly origin = {}
  private waiting = false
  private released = false
  private offStatus: (() => void) | null = null
  private files: CreativeFiles | null = null
  private offFiles: (() => void) | null = null
  private readonly here = new Set<string>()
  private readonly missing = new Set<string>()
  private fetching = false
  private fetchAgain = false
  /** The backend said what it has: only then is what nobody names known. */
  private synced = false
  private sendTimer: ReturnType<typeof setTimeout> | null = null
  private sending: Promise<void> | null = null

  /** `opened`: the payload as it was when it was last the shared state's. `seen`: the state it was saved from. */
  constructor(
    private readonly host: SharedDocumentHost<P>,
    private readonly opened: P,
    private readonly seen?: string,
    private readonly sync: CreativeSyncProvider | null = creativeSync(),
    private readonly filesOf: CreativeFilesProvider = creativeFiles,
  ) {}

  async start(): Promise<void> {
    const { sync, host } = this
    if (!sync || this.released) return
    host.onStatus?.(sync.status(host.projectId))
    this.offStatus = sync.subscribe(() => {
      const status = sync.status(host.projectId)
      host.onStatus?.(status)
      if (status.state === 'live') this.later(SEND_MS)
    })
    const handle = await sync.open(host.projectId, host.documentId)
    this.synced = await handle.whenSynced(SYNC_WAIT_MS)
    if (this.released) return handle.release()
    this.handle = handle
    handle.onReplaced((doc) => !this.released && this.attach(doc))
    this.attach(handle.doc)
  }

  /** The shared state this device has, for the envelope of a save. */
  get doc(): Y.Doc | null {
    return this.records && this.handle ? this.handle.doc : null
  }

  private get readOnly(): boolean {
    return this.sync?.readOnly?.(this.host.projectId) ?? false
  }

  private attach(doc: Y.Doc): void {
    const { host } = this
    this.records?.destroy()
    const records = new SharedRecords(doc, host.name, this.origin)
    const opened = host.flatten(this.opened)
    const now = host.current()
    const mine = now ? host.flatten(now) : opened
    if (records.isEmpty) {
      if (!this.readOnly) records.write(null, mine)
    } else if (!this.readOnly) {
      const shared = records.read()
      const next = carryOver(shared, opened, mine)
      if (this.seen && !hasSeen(doc, this.seen)) {
        // the stored copy has work the shared state never saw. It goes in; what it
        // lacks may be somebody's addition, and is left
        for (const key of changedKeys(shared, mine)) if (mine.has(key)) next.set(key, mine.get(key))
      }
      records.write(shared, next)
    }
    this.records = records
    this.base = mine
    host.onDoc?.(doc)
    records.onRemote(() => this.pull())
    this.pull()
    // a copy that came with the project names content nobody has asked for yet
    void this.wantOf(mine)
    this.later(0)
  }

  /** Whether something of somebody else's waits for a gesture to end. */
  get behind(): boolean {
    return this.waiting
  }

  /** The document changed here, or a gesture ended. */
  changed(): void {
    const { host, records } = this
    const now = host.current()
    if (!records || !now) return
    const next = host.flatten(now)
    if (!this.readOnly && records.write(this.base, next).length) this.later(SEND_MS)
    this.base = next
    if (this.waiting) this.pull()
  }

  /** Take in what the shared state has and the screen does not. */
  private pull(): void {
    const { host, records } = this
    if (!records || this.released) return
    const now = host.current()
    if (!now) {
      this.waiting = true
      return
    }
    this.waiting = false
    const next = records.read()
    const keys = new Set(changedKeys(this.base, next))
    for (const key of [...keys]) {
      const lacking = host.contentOf(next.get(key)).filter((id) => !this.here.has(id))
      if (!lacking.length) continue
      for (const id of lacking) this.missing.add(id)
      keys.delete(key)
      if (this.base.has(key)) next.set(key, this.base.get(key))
      else next.delete(key)
    }
    if (keys.size) {
      const built = host.build(next, now, keys)
      if (built) {
        const from = this.base
        this.base = host.flatten(built)
        host.take(built, from, this.base)
      }
    }
    // asked again each time: a tile let go of since is not here any more
    this.here.clear()
    if (this.missing.size) void this.fetchMissing()
  }

  private async wantOf(records: Records): Promise<void> {
    for (const value of records.values()) for (const id of this.host.contentOf(value)) if (!(await this.host.has(id))) this.missing.add(id)
    if (this.missing.size && !this.released) void this.fetchMissing()
  }

  private async fetchMissing(): Promise<void> {
    if (this.fetching) {
      // what arrives meanwhile may be what was just looked for
      this.fetchAgain = true
      return
    }
    this.fetching = true
    let got = 0
    try {
      await this.openFiles()
      for (const id of [...this.missing]) {
        if (this.released) return
        if (!(await this.host.has(id))) {
          const blob = await this.files?.get(id)
          if (!blob) continue
          await this.host.keep(id, blob)
        }
        this.missing.delete(id)
        this.here.add(id)
        got++
      }
    } catch (error) {
      // asked for again when more arrives, or the connection comes back
      console.warn('[creative] content not fetched:', error)
    } finally {
      this.fetching = false
    }
    if (this.fetchAgain) {
      this.fetchAgain = false
      if (this.missing.size) void this.fetchMissing()
    }
    if (got && !this.released) this.pull()
  }

  /** How many pieces of content are named and have not arrived. */
  get arriving(): number {
    return this.missing.size
  }

  private async openFiles(): Promise<void> {
    if (this.files || this.released) return
    const files = await this.filesOf(this.host.projectId).catch((error: unknown) => {
      console.warn('[creative] the room’s files cannot be opened:', error)
      return null
    })
    if (!files || this.released || this.files) return
    this.files = files
    this.offFiles = files.onArrive(() => {
      if (this.missing.size) void this.fetchMissing()
    })
  }

  private later(ms: number): void {
    if (this.released || this.sendTimer) return
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null
      void this.send()
    }, ms)
  }

  /** Put what the shared state names, this device has and nobody can get yet. */
  send(): Promise<void> {
    this.sending ??= this.sendNow().finally(() => (this.sending = null))
    return this.sending
  }

  private async sendNow(): Promise<void> {
    const { host, records } = this
    await this.openFiles()
    const { files } = this
    if (!records) return
    if (!files) {
      // connected, and its files not to be had yet
      if (this.sync?.status(host.projectId).state === 'live') this.later(AGAIN_MS)
      return
    }
    if (this.missing.size) void this.fetchMissing()
    if (this.readOnly) return
    const named = new Set<string>()
    for (const value of records.read().values()) for (const id of host.contentOf(value)) named.add(id)
    const out = new Map<string, Blob>()
    for (const id of named) {
      if (files.has(id) || this.missing.has(id)) continue
      const blob = await host.local(id)
      if (blob) out.set(id, blob)
    }
    try {
      if (out.size) await files.put(host.documentId, out)
      if (host.letsGo && this.synced && !this.released) {
        this.synced = false
        await files.keepOnly(host.documentId, named)
      }
    } catch (error) {
      console.warn('[creative] content not sent, trying again:', error)
      this.later(AGAIN_MS)
    }
  }

  release(): void {
    if (this.released) return
    // what the last seconds made goes out with the document's own save, or on its next opening
    void this.send().catch(() => undefined)
    this.released = true
    if (this.sendTimer) clearTimeout(this.sendTimer)
    this.offStatus?.()
    this.offFiles?.()
    this.records?.destroy()
    this.records = null
    this.handle?.release()
    this.handle = null
  }
}
