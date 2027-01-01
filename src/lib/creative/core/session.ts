import type { CreativeModeRuntime } from './capabilities'
import {
  createDocumentMeta,
  type CreativeDocumentMeta,
  type CreativeDocumentSeed,
  type CreativeOpenRefusal,
} from './document'
import type { CreativeModeId } from './ids'
import {
  applyLifecycle,
  type CreativeLifecycleEvent,
  type CreativeLifecycleState,
} from './lifecycle'
import { creativeModes } from './modeRegistry'
import { CreativeDocumentStore, creativeDocuments, gateSchemas } from './persistence'

/**
 * The Creative Core session (25.1) — the object that owns an open creative
 * document and is the only thing in the Core that talks to a mode runtime.
 *
 * Everything a document can have done to it goes through here: create, open,
 * activate, deactivate, save, close, dispose. What makes it the *Core* rather
 * than a fifth environment is that it contains **no mode-specific code at
 * all**. It resolves the owning environment from the document kind, loads its
 * runtime through the registry, and calls the MUST capabilities. Add a fifth
 * environment and this file does not change; that is the acceptance criterion
 * the whole phase is built around, and it is checkable by reading this file
 * for the string `trace`.
 *
 * ## Failure is a value, not an exception
 *
 * `open` returns a {@link CreativeOpenResult}. A document written by a newer
 * build, a kind nobody owns, an environment whose engine is a later phase and
 * a payload that is simply not there are all *expected* states with a sentence
 * a person can act on. Throwing for them would put four environments in the
 * business of catching and re-describing the same four errors.
 */

export type CreativeOpenResult<P = unknown> =
  | { ok: true; session: CreativeSession<P> }
  | { ok: false; refusal: CreativeOpenRefusal }

/** What the session tells its host after every change. */
export interface CreativeSessionSnapshot {
  documentId: string
  modeId: CreativeModeId
  state: CreativeLifecycleState
  title: string
  modifiedAt: number
  /** Unsaved changes exist. Drives the status bar and the close guard. */
  dirty: boolean
}

export class CreativeSession<P = unknown> {
  private lifecycle: CreativeLifecycleState = 'closed'
  private dirtyFlag = false
  private readonly listeners = new Set<(s: CreativeSessionSnapshot) => void>()

  private constructor(
    private metaValue: CreativeDocumentMeta,
    private payloadValue: P,
    readonly runtime: CreativeModeRuntime<P>,
    private readonly store: CreativeDocumentStore,
  ) {}

  get meta(): CreativeDocumentMeta {
    return this.metaValue
  }

  get payload(): P {
    return this.payloadValue
  }

  get state(): CreativeLifecycleState {
    return this.lifecycle
  }

  get dirty(): boolean {
    return this.dirtyFlag
  }

  snapshot(): CreativeSessionSnapshot {
    return {
      documentId: this.metaValue.id,
      modeId: this.runtime.modeId,
      state: this.lifecycle,
      title: this.metaValue.title,
      modifiedAt: this.metaValue.modifiedAt,
      dirty: this.dirtyFlag,
    }
  }

  subscribe(fn: (s: CreativeSessionSnapshot) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    const snap = this.snapshot()
    for (const fn of this.listeners) fn(snap)
  }

  private step(event: CreativeLifecycleEvent): void {
    this.lifecycle = applyLifecycle(this.lifecycle, event)
    this.emit()
  }

  /**
   * Replace the payload after a mode edited it, marking the document dirty.
   * The Core never inspects what changed — it records only that something did,
   * which is all autosave, the status bar and the close guard need.
   */
  commit(payload: P): void {
    if (this.lifecycle === 'disposed') {
      throw new Error('cannot edit a disposed creative document')
    }
    this.payloadValue = payload
    this.dirtyFlag = true
    this.emit()
  }

  /**
   * Record the shared state the next save is made from (26.13) — envelope,
   * not payload, and not an edit: the document is not made dirty by it.
   */
  recordSync(stateVector: string): void {
    this.metaValue = { ...this.metaValue, sync: { stateVector } }
  }

  /** Rename. Separate from `commit` because a title is envelope, not payload. */
  rename(title: string): void {
    this.metaValue = { ...this.metaValue, title }
    this.dirtyFlag = true
    this.emit()
  }

  activate(): void {
    this.step('activate')
  }

  /**
   * Leave the environment without closing the document (#98).
   * The payload stays; on-screen resources are the mode's to release, which it
   * is told to do by the shell unmounting, not by this transition.
   */
  deactivate(): void {
    this.step('deactivate')
  }

  /** Write envelope and payload. Returns the envelope actually stored. */
  async save(now: number = Date.now()): Promise<CreativeDocumentMeta> {
    const saved = this.runtime.save(this.payloadValue)
    this.metaValue = {
      ...this.metaValue,
      modifiedAt: now,
      payloadSchema: this.runtime.payloadSchema,
      assets: [...saved.assets],
      references: [...saved.references],
    }
    await this.store.put({ meta: this.metaValue, payload: saved.raw })
    this.dirtyFlag = false
    this.emit()
    return this.metaValue
  }

  /** Close: the payload is released, the document stays on disk. */
  close(): void {
    this.step('close')
  }

  /** Dispose: the runtime releases everything it holds. Terminal. */
  dispose(): void {
    if (this.lifecycle === 'disposed') return
    this.runtime.dispose(this.payloadValue)
    this.lifecycle = applyLifecycle(this.lifecycle, 'dispose')
    this.emit()
    this.listeners.clear()
  }

  /**
   * Create a document and open a session on it. The payload comes from the
   * mode; everything around it comes from the Core.
   */
  static async create(
    seed: CreativeDocumentSeed,
    opts: { store?: CreativeDocumentStore; now?: number } = {},
  ): Promise<CreativeOpenResult> {
    const def = creativeModes.get(seed.modeId)
    if (!def) return { ok: false, refusal: { reason: 'unknown-mode', kind: seed.kind } }
    if (def.kind === 'planned') {
      return { ok: false, refusal: { reason: 'unavailable-mode', modeId: seed.modeId } }
    }
    const runtime = await creativeModes.runtime(seed.modeId)
    const store = opts.store ?? creativeDocuments
    const meta = createDocumentMeta(
      { ...seed, payloadSchema: runtime.payloadSchema },
      opts.now,
    )
    const payload = runtime.create(seed)
    const session = new CreativeSession(meta, payload, runtime, store)
    session.step('open')
    session.dirtyFlag = true
    return { ok: true, session }
  }

  /**
   * Open an existing document by id. Resolves the owning environment from the
   * stored kind — never from whatever the caller happens to be looking at.
   */
  static async open(
    documentId: string,
    opts: { store?: CreativeDocumentStore } = {},
  ): Promise<CreativeOpenResult> {
    const store = opts.store ?? creativeDocuments
    const meta = await store.meta(documentId)
    if (!meta) return { ok: false, refusal: { reason: 'not-found', documentId } }

    const def = creativeModes.ownerOf(meta.kind)
    // a mode's other kinds have a format of their own, which its runtime does not read
    if (!def || def.documentKind !== meta.kind) return { ok: false, refusal: { reason: 'unknown-mode', kind: meta.kind } }
    if (def.kind === 'planned') {
      return { ok: false, refusal: { reason: 'unavailable-mode', modeId: def.id } }
    }

    const runtime = await creativeModes.runtime(def.id)
    const refusal = gateSchemas(meta, runtime.payloadSchema)
    if (refusal) return { ok: false, refusal }

    const stored = await store.payload(documentId)
    if (!stored) return { ok: false, refusal: { reason: 'not-found', documentId } }

    const payload = runtime.load(stored.raw, stored.schema)
    const session = new CreativeSession(meta, payload, runtime, store)
    session.step('open')
    return { ok: true, session }
  }
}
