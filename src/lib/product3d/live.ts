import { savesWhenAsked } from '@/lib/storage/handOver'
import { SharedDocument } from '@/lib/creative/services/sharedDocument'
import { creativeImages } from '@/lib/creative/services/images'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { readProductDocument, writeProductDocument } from './document'
import { followWork, onWork, readWork, swapWork, type AgentWork } from '@/lib/creative/services/agentRecords'
import { changedKeys } from '@/lib/creative/services/sharedRecords'
import { healthOf, isWanted, linksOf, looksLike, openPair, revise, type PlacedLink, type ProductDoc, type SourceAnswer } from './model'
import { buildProduct, flattenProduct, objectOfRecord, PRODUCT_RECORDS } from './records'
import { pictureFile } from './share'
import { askSources, takeAgain } from './sources'

/**
 * A product being worked on (28.18): one for all that show it — Folio's view of
 * it and Forge's are the same object — with its history, its saving, how its
 * sources stand, and what others in the project do to it.
 */

const SAVE_MS = 500
const STEPS = 100

export interface ProductState {
  doc: ProductDoc
  title: string
  answers: ReadonlyMap<string, SourceAnswer>
  /** Its sources have been asked for at least once. */
  asked: boolean
  /** Surfaces are being drawn. */
  taking: boolean
  save: 'saved' | 'saving' | 'failed'
  canUndo: boolean
  canRedo: boolean
  /** What an agent did to it last (28.18). */
  work: AgentWork | null
}

export class LiveProduct {
  state: ProductState
  readOnly = false
  private past: ProductDoc[] = []
  private future: ProductDoc[] = []
  private readonly listeners = new Set<() => void>()
  private held: ProductDoc | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private writing: Promise<void> | null = null
  private saved: ProductDoc
  private shared: SharedDocument<ProductDoc> | null = null
  private users = 0
  private offWork: (() => void) | undefined
  private release: (() => void)[] = []

  constructor(readonly projectId: string, readonly id: string, doc: ProductDoc, title: string) {
    this.saved = doc
    this.state = { doc, title, answers: new Map(), asked: false, taking: false, save: 'saved', canUndo: false, canRedo: false, work: null }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  snapshot = (): ProductState => this.state

  private set(patch: Partial<ProductState>): void {
    this.state = { ...this.state, ...patch, canUndo: this.past.length > 0, canRedo: this.future.length > 0 }
    for (const fn of [...this.listeners]) fn()
  }

  /** Someone shows it. The release is called when they no longer do. */
  open(): () => void {
    if (this.users++ === 0) this.start()
    return () => {
      if (--this.users === 0) this.stop()
    }
  }

  private start(): void {
    void this.ask()
    const off = creativeDocuments.subscribe((change) => {
      const id = change.kind === 'put' ? change.meta.id : change.id
      if (id === this.id && change.kind === 'put' && change.meta.title !== this.state.title) this.set({ title: change.meta.title })
      if (this.state.answers.has(id)) void this.ask()
    })
    const hide = () => document.visibilityState === 'hidden' && void this.flush()
    document.addEventListener('visibilitychange', hide)
    this.release = [off, savesWhenAsked(() => this.flush()), () => document.removeEventListener('visibilitychange', hide)]
    const shared = new SharedDocument<ProductDoc>(
      {
        projectId: this.projectId,
        documentId: this.id,
        name: PRODUCT_RECORDS,
        current: () => (this.held ? null : this.state.doc),
        flatten: flattenProduct,
        build: buildProduct,
        take: (doc) => {
          // whoever only looks does not write what others did
          const follows = this.readOnly && this.state.doc === this.saved
          this.rebase(this.state.doc, doc)
          this.set({ doc })
          void this.ask()
          if (follows) this.saved = doc
          else this.later()
        },
        onDoc: (doc) => {
          this.offWork?.()
          const tell = () => this.set({ work: readWork(doc) })
          this.offWork = onWork(doc, tell)
          tell()
        },
        contentOf: (value) => (value && typeof value === 'object' ? picturesIn(value) : []),
        has: async (id) => !!(await pictureFile(id)),
        local: pictureFile,
        keep: async (id, blob) => void (await creativeImages.receive(id, blob)),
      },
      this.state.doc,
    )
    this.shared = shared
    void shared.start().catch(() => undefined)
  }

  private stop(): void {
    void this.flush()
    for (const off of this.release) off()
    this.release = []
    this.offWork?.()
    this.offWork = undefined
    this.shared?.release()
    this.shared = null
  }

  /** What others changed is in every step of this person's history: undoing takes back what they did, and not what somebody else has. */
  private rebase(from: ProductDoc, to: ProductDoc): void {
    if (!this.past.length && !this.future.length) return
    const now = flattenProduct(to)
    const changed = changedKeys(flattenProduct(from), now)
    const onto = (step: ProductDoc): ProductDoc => {
      const records = new Map(flattenProduct(step))
      for (const key of changed) {
        if (now.has(key)) records.set(key, now.get(key))
        else records.delete(key)
      }
      return buildProduct(records) ?? step
    }
    this.past = this.past.map(onto)
    this.future = this.future.map(onto)
  }

  /** Take back what an agent did last, or bring it back: for everybody. What somebody changed since stays. */
  swapAgent(): number {
    const doc = this.shared?.doc
    if (!doc || this.readOnly) return 0
    // without an origin of this side, the shared document takes it in as it does what others write
    return swapWork(doc, PRODUCT_RECORDS, objectOfRecord, {})
  }

  /** A step of the history. */
  edit(change: (doc: ProductDoc) => ProductDoc): void {
    if (this.readOnly) return
    const before = this.held ?? this.state.doc
    const doc = change(this.state.doc)
    if (doc === before) return
    this.held = null
    this.past = [...this.past, before].slice(-STEPS)
    this.future = []
    this.set({ doc })
    this.later()
    this.shared?.changed()
  }

  /** What is seen while a slider or the product is held: one step when it is let go (`edit`). */
  preview(change: (doc: ProductDoc) => ProductDoc): void {
    if (this.readOnly) return
    this.held ??= this.state.doc
    this.set({ doc: change(this.state.doc) })
  }

  /** The held change becomes a step. */
  settle(): void {
    if (this.held) this.edit((d) => d)
  }

  undo(): void {
    const doc = this.past.pop()
    if (!doc) return
    this.future.push(this.state.doc)
    this.moved(doc)
  }

  redo(): void {
    const doc = this.future.pop()
    if (!doc) return
    this.past.push(this.state.doc)
    this.moved(doc)
  }

  private moved(doc: ProductDoc): void {
    this.held = null
    this.set({ doc })
    this.later()
    this.shared?.changed()
    void this.ask()
  }

  /* ------------------------------ sources ------------------------------ */

  private asking = 0
  /** More was wanted while surfaces were being drawn. */
  private more = false

  /** How the documents it takes from stand now; what follows them by itself is taken again. */
  async ask(): Promise<void> {
    const turn = ++this.asking
    const answers = await askSources(this.projectId, this.state.doc)
    if (turn !== this.asking) return
    this.set({ answers, asked: true })
    if (this.readOnly) return
    const { doc } = this.state
    const wanted = linksOf(doc).filter((p) => isWanted(p, answers.get(p.link.documentId)))
    if (doc.live && healthOf(doc, answers).changed.length) await this.update()
    // put on it by somebody who could not draw it: that is no decision to be asked for again
    else if (wanted.length) await this.fetch(wanted, true)
  }

  /** Take again what has changed, or what has never been taken. The number that could not be. */
  async update(): Promise<number> {
    if (this.readOnly) return 0
    const { doc, answers } = this.state
    const { changed } = healthOf(doc, answers)
    return changed.length ? this.fetch(changed) : 0
  }

  /** `quietly`: not a step of this person's history, who has done nothing. */
  private async fetch(which: readonly PlacedLink[], quietly = false): Promise<number> {
    if (this.state.taking) {
      this.more = true
      return 0
    }
    this.set({ taking: true })
    try {
      const { apply, failed } = await takeAgain(which, this.state.answers)
      const next = apply(this.state.doc)
      // the same picture as before is no step either: only what it was taken from is another
      const same = looksLike(next) === looksLike(this.state.doc)
      if ((quietly || same) && !this.held && !this.readOnly && next !== this.state.doc) {
        const doc = revise(next, Date.now())
        const before = flattenProduct(this.state.doc)
        this.rebase(this.state.doc, doc)
        this.set({ doc })
        this.later()
        this.shared?.changed()
        if (this.shared?.doc) followWork(this.shared.doc, PRODUCT_RECORDS, before)
      } else if (!quietly && !same) this.edit(() => revise(next, Date.now()))
      return failed
    } finally {
      this.set({ taking: false })
      if (this.more) {
        this.more = false
        void this.ask()
      }
    }
  }

  /**
   * A book was leafed to here and left. Not a step of the history, and not a
   * revision: it is the same book. Its pair is taken before it is shown, and
   * where it cannot be, the book stays as it was kept.
   */
  async leave(openAt: number, opening: number): Promise<void> {
    if (this.readOnly) return
    const { doc, answers } = this.state
    const answer = doc.inside && answers.get(doc.inside.documentId)
    // pages that cannot be read now are not what it is left at
    if (doc.inside && doc.inside.openAt !== openAt && answer?.state !== 'here') return
    const to = (d: ProductDoc): ProductDoc => ({ ...(d.inside && d.inside.openAt !== openAt ? openPair(d, answer?.state === 'here' ? answer.source : null, openAt) : d), build: { ...d.build, opening } })
    const bare = linksOf(to(doc)).filter((p) => p.role === 'inside' && !p.link.blobId)
    const { apply, failed } = await takeAgain(bare, answers)
    if (failed || this.held || this.readOnly) return
    this.set({ doc: apply(to(this.state.doc)) })
    this.later()
    this.shared?.changed()
  }

  /** Say that a picture of it is being taken: what it is now is a revision. Saved before the picture is. */
  async revise(): Promise<number> {
    if (!this.readOnly) this.edit((d) => revise(d, Date.now()))
    await this.flush()
    return this.state.doc.revision
  }

  /* ------------------------------ saving ------------------------------ */

  private later(): void {
    if (this.state.save !== 'saving') this.set({ save: 'saving' })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), SAVE_MS)
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer)
    if (this.writing) await this.writing
    const { doc } = this.state
    if (doc === this.saved || this.held) {
      if (!this.held && this.state.save === 'saving') this.set({ save: 'saved' })
      return
    }
    this.writing = writeProductDocument(this.id, doc).then(
      () => {
        this.saved = doc
        this.set({ save: this.state.doc === doc ? 'saved' : 'saving' })
      },
      () => this.set({ save: 'failed' }),
    )
    await this.writing
    this.writing = null
  }
}

/** The pictures a record names: a link, or the pair of them inside. */
function picturesIn(value: object): string[] {
  const links = (Array.isArray(value) ? value : [value]) as ({ blobId?: unknown; finishing?: unknown } | null)[]
  return links.flatMap((l) => {
    if (!l || typeof l !== 'object') return []
    const plates = Array.isArray(l.finishing) ? (l.finishing as { blobId?: unknown }[]) : []
    return [l, ...plates].flatMap((x) => (typeof x?.blobId === 'string' && x.blobId ? [x.blobId] : []))
  })
}

const open = new Map<string, LiveProduct>()
const opening = new Map<string, Promise<LiveProduct | 'not-found' | 'newer' | 'damaged'>>()

/** The product, open: the same one for whoever asks, with its history, while it is among the last few. */
export function liveProduct(projectId: string, id: string): Promise<LiveProduct | 'not-found' | 'newer' | 'damaged'> {
  const here = open.get(id)
  if (here) return Promise.resolve(here)
  let made = opening.get(id)
  if (!made) {
    made = readProductDocument(id)
      .then((read) => {
        if (!read.ok) return read.reason
        const product = new LiveProduct(projectId, id, read.doc, read.meta.title)
        open.set(id, product)
        while (open.size > 8) open.delete(open.keys().next().value as string)
        return product
      })
      .finally(() => opening.delete(id))
    opening.set(id, made)
  }
  return made
}

export const openedProduct = (id: string): LiveProduct | undefined => open.get(id)
/** For tests. */
export const forgetProducts = (): void => open.clear()
