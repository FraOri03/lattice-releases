import { savesWhenAsked } from '@/lib/storage/handOver'
import { Company, type CompanyOptions } from './company'
import { asReviewed } from './review'
import { versionDue, withVersions } from './versions'
import { movedBy, type TextMove } from '../../../services/sharedText'
import { OUTPUT_OFF, type OutputView, type PrintProblem } from './output'
import { PlatePictures } from './placedPlates'
import { CreativeSession } from '../../../core/session'
import { creativeDocuments, DamagedPayloadError, type CreativeDocumentStore } from '../../../core/persistence'
import type { Rect } from '../../../object/bounds'
import { transformRect, unionAll } from '../../../object/bounds'
import { compose, translation, type Matrix, type Point } from '../../../object/transform'
import { creativeAssets } from '../../../services/assets'
import { due, IDLE_AUTOSAVE, markChanged, markFailed, markQuota, markSaved, statusSlotState, type AutosaveState } from '../../../services/autosave'
import { shapingEpoch } from '../../../services/harfbuzz'
import { commit, EMPTY_HISTORY, nextRedo, nextUndo, redo as redoHistory, undo as undoHistory, type HistoryEntry, type HistoryState } from '../../../services/history'
import type { SpatialUnit } from '../../../services/rulers'
import type { SpanAttributes } from '../../../services/richText'
import type { StatusSnapshot } from '../../../shell/statusBar'
import { createViewport, fit, resize, toDocument, zoomStep, zoomTo, type Viewport } from '../../../shell/viewport'
import { nid } from '@/lib/id'
import { FolioLayout, type LayoutScope, type OnPage } from '../layout/layout'
import type { SpeechFacts } from '../layout/speech'
import type { GeneratedWords } from './generate'
import { settleAnchors } from '../model/anchors'
import { settleNotes } from '../model/long'
import { createFolioDocument, type NewDocumentOptions } from '../model/document'
import { resolveFrame, type PageItem } from '../model/masters'
import { applyFolioPatch, batch, foldPatches, invertFolioPatch, patchBytes, touchedObjects, type FolioPatch } from '../model/patch'
import { FolioLoadError } from '../model/serialize'
import type { PlacedPage } from '../model/spreads'
import { FOLIO_DOCUMENT_KIND, FOLIO_MODE_ID, FOLIO_PAYLOAD_SCHEMA, isFrame, isMaster, isPage, type FolioFrame, type FolioPayload, type FrameImage } from '../model/types'
import { folioProblems, type FolioProblem } from './checks'
import { folioFiles, followOriginals, placedPictures, type DocumentFacts, type FolioLink } from './links'
import { originalsReturned } from './live'
import type { CellSelection } from './tables'
import type { SourceState, TableSources } from './tableSource'
import { ENGLISH_STEPS, type FolioSteps } from './words'
import type { SnapMark } from './snap'
import { hasEdge, type EdgeEdit } from './shapeEdit'
import type { Anchor } from '../../trace/geometry/path'
import { creativeImages } from '../../../services/images'

/**
 * The Folio editor (29.1): one open publication — its session, its history, its
 * view, its text layout — and every edit, as one undoable patch.
 *
 * Not React, so it is tested without a canvas, and so the canvas, the panels
 * and the commands all drive the same object. What is drawn is `shown`: the
 * document, or the preview of a gesture in progress.
 */

export type EditorPhase = { kind: 'opening' } | { kind: 'ready' } | { kind: 'refused'; reason: 'newer' | 'corrupt' | 'missing'; message: string }

export interface TextEditState {
  storyId: string
  /** The frame it was entered through. */
  frameId: string
  caret: { anchor: number; focus: number }
  /** What the next characters typed are set in, chosen with nothing selected. */
  pending: SpanAttributes | null
}

/** A frame, where it is: on which page, and on the pasteboard. */
export interface Located {
  frame: FolioFrame
  placed: PlacedPage
  /** The frame's own space to the pasteboard. */
  matrix: Matrix
}

export interface EditorOptions extends CompanyOptions {
  store?: CreativeDocumentStore
  now?: () => number
  origin?: string
}

/** A run of the same change — typing, a dragged field — is one step while its parts are closer than this. */
const MERGE_MS = 1000
/** How long after a key the panels are read again, and at most how long after the first of many, ms. */
const PANELS_AFTER = 120
const PANELS_AT_MOST = 500
/** Columns composed at a time while nobody waits for them, and how long is spent on them before the screen has its turn. */
export const SETTLE_COLUMNS = 1
const SETTLE_MS = 8

/** How many steps are kept once memory is critical. */
export const UNDO_UNDER_PRESSURE = 20

export class FolioEditor {
  phase: EditorPhase = { kind: 'opening' }
  history: HistoryState = EMPTY_HISTORY
  autosave: AutosaveState = IDLE_AUTOSAVE
  viewport: Viewport = createViewport(0, 0)
  text: FolioSteps = ENGLISH_STEPS
  unit: SpatialUnit = 'mm'
  /** The document's pages, or one master's. */
  scope: LayoutScope = { kind: 'document' }
  selected: ReadonlySet<string> = new Set()
  /** The image frame whose picture, not itself, is what the tools move. */
  contentOf: string | null = null
  textEdit: TextEditState | null = null
  /** The cells of a table chosen, when no text is being edited. */
  cells: CellSelection | null = null
  /** The project's spreadsheets, given by whoever shows the editor (29.10). */
  sheets: TableSources | null = null
  /** How each linked table stands to its spreadsheet, by its story. */
  tableSources: ReadonlyMap<string, SourceState> = new Map()
  /** What the next text frame is set in. */
  textDefaults: SpanAttributes = {}
  /** The page commands act on, and the ones selected in the Pages panel. */
  currentPageId: string | null = null
  pageSelection: ReadonlySet<string> = new Set()
  guide: { pageId: string; guideId: string } | null = null
  /** The frame whose text is waiting to be put in another: the loaded text cursor. */
  threading: string | null = null
  /** The shape whose points are up to be moved, and the one chosen. */
  shapeOf: EdgeEdit | null = null
  /** What the pen has drawn, on the pasteboard, until it is closed. */
  pen: readonly Anchor[] = []
  /** The box that finds a style or a command by its name is open. */
  quickApply = false
  /** The page as it prints: no guides, no frame edges, the pasteboard dark. */
  preview = false
  /** Pictures waiting to be put on the pages: the loaded cursor, the next one first. */
  loaded: readonly FrameImage[] = []
  frameEdges = true
  /** The page as the press prints it: which plates, and what is pointed out (29.12). */
  output: OutputView = OUTPUT_OFF
  /** What the print profile found the last time it was run, and on which document. */
  printed: { payload: FolioPayload; list: readonly PrintProblem[]; pages: number; done: boolean } | null = null
  /** The ink on the pages whose plates are here, by page. */
  readonly pageInk = new Map<string, { max: number; overShare: number; approximate: boolean; reduced: boolean }>()
  readonly platePictures = new PlatePictures(() => !this.disposed && this.touch())
  showThreads = false
  marks: readonly SnapMark[] = []
  dialog: string | null = null
  notice: { kind: string; detail?: string } | null = null
  openedInMs = 0
  readonly layout = new FolioLayout()
  /** The others at the publication: what is shared, who is there, comments, versions (29.14). */
  readonly company: Company

  private session: CreativeSession<FolioPayload> | null = null
  private payloadValue: FolioPayload | null = null
  private previewValue: FolioPayload | null = null
  private readonly listeners = new Set<() => void>()
  private version = 0
  private panelVersionValue = 0
  private quiet = false
  private panelsTimer: { since: number; timer: ReturnType<typeof setTimeout> } | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private savedVersion = 0
  private disposed = false
  private readonly unasked = savesWhenAsked(() => (this.saving || this.autosave.dirtySince !== null ? this.saveNow() : undefined))
  private suspended = false
  private fitted = false
  /** Columns were set since the panels were last told. */
  private settled = false
  private lastMerge: { key: string; entryId: string; at: number } | null = null
  private problemsFor: { payload: FolioPayload; printed: unknown; list: FolioProblem[] } | null = null
  private filesFor: { tree: FolioPayload['tree']; setup: FolioPayload['setup']; list: FolioLink[] } | null = null
  private libraryRead = false
  private documentsKnown: DocumentFacts = new Map()
  private following: (() => void)[] = []
  private toldOf: ReturnType<typeof setTimeout> | null = null
  /** Texts made from the rest of the publication that are not as it is now (29.11). */
  outdated: ReadonlySet<string> = new Set()
  /** The words such texts say themselves, in the reader's language. */
  phrases: GeneratedWords = { see: 'See', symbols: 'Symbols' }
  /** Told when everything is laid out. */
  private readonly whenSettled = new Set<() => void>()
  private readonly docs: CreativeDocumentStore
  private readonly now: () => number
  readonly origin: string

  constructor(
    readonly projectId: string,
    options: EditorOptions = {},
  ) {
    this.docs = options.store ?? creativeDocuments
    this.now = options.now ?? (() => Date.now())
    this.origin = options.origin ?? 'local'
    this.company = new Company(this, options, this.now)
  }

  /* -------------------------------- observing -------------------------------- */

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /** The time, as this editor is told it. */
  clock(): number {
    return this.now()
  }

  getVersion(): number {
    return this.version
  }

  /** What a panel renders again on: everything but panning and zooming. */
  panelVersion(): number {
    return this.panelVersionValue
  }

  /** Say something changed that is not the document. `viewOnly`: nothing a panel shows. */
  touch(viewOnly = false): void {
    this.version++
    if (!viewOnly) {
      if (this.quiet) this.panelsLater()
      else this.panelsNow()
    }
    for (const fn of [...this.listeners]) fn()
  }

  /**
   * Do what a key in a text does: the page shows it at once, and the panels when the
   * keys stop, or a few times a second while they do not. All of them read again at
   * every key is as long again as the key itself (29.15).
   */
  quietly<T>(run: () => T): T {
    this.quiet = true
    try {
      return run()
    } finally {
      this.quiet = false
    }
  }

  private panelsNow(): void {
    if (this.panelsTimer) clearTimeout(this.panelsTimer.timer)
    this.panelsTimer = null
    this.panelVersionValue++
  }

  private panelsLater(): void {
    const since = this.panelsTimer?.since ?? this.now()
    if (this.panelsTimer) clearTimeout(this.panelsTimer.timer)
    const wait = Math.max(0, Math.min(PANELS_AFTER, since + PANELS_AT_MOST - this.now()))
    this.panelsTimer = { since, timer: setTimeout(() => !this.disposed && this.touch(), wait) }
  }

  get payload(): FolioPayload | null {
    return this.payloadValue
  }

  /** What is drawn: the document, or a gesture's preview of it. */
  get shown(): FolioPayload | null {
    return this.previewValue ?? this.payloadValue
  }

  get documentId(): string | null {
    return this.session?.meta.id ?? null
  }

  /** When it was last changed. */
  get modifiedAt(): number {
    return this.session?.meta.modifiedAt ?? 0
  }

  get title(): string {
    return this.session?.meta.title ?? ''
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  get canEdit(): boolean {
    return this.phase.kind === 'ready' && !!this.payloadValue && !this.disposed
  }

  /* -------------------------------- lifecycle -------------------------------- */

  async open(documentId?: string, names: { title?: string; layer?: string } = {}, options: { create?: boolean; document?: NewDocumentOptions; initial?: FolioPayload } = {}): Promise<void> {
    const started = performance.now()
    try {
      let id = documentId
      if (!id && !options.create) id = (await this.docs.listProject(this.projectId)).filter((m) => m.kind === FOLIO_DOCUMENT_KIND)[0]?.id
      const result = id
        ? await CreativeSession.open(id, { store: this.docs })
        : await CreativeSession.create({ kind: FOLIO_DOCUMENT_KIND, modeId: FOLIO_MODE_ID, projectId: this.projectId, title: names.title ?? 'Untitled publication', payloadSchema: FOLIO_PAYLOAD_SCHEMA }, { store: this.docs, now: this.now() })
      if (this.disposed) return
      if (!result.ok) {
        const { reason } = result.refusal
        this.phase = { kind: 'refused', reason: reason === 'newer-payload' || reason === 'newer-envelope' ? 'newer' : 'missing', message: reason }
        this.touch()
        return
      }
      this.session = result.session as CreativeSession<FolioPayload>
      this.session.activate()
      // a file read, gone or replaced changes what the links and the checks say
      this.following = [creativeImages.subscribe(() => this.filesChanged()), creativeAssets.subscribe(() => this.filesChanged()), this.docs.subscribe((c) => void this.documentChanged(c.kind === 'put' ? c.meta.id : c.id))]
      void creativeAssets
        .activate(this.projectId)
        .catch(() => undefined)
        .then(() => {
          this.libraryRead = true
          this.filesChanged()
        })
      let payload = this.session.payload
      if (!id) {
        payload = options.initial ?? createFolioDocument({ masterName: names.layer, folioName: this.text.pageNumber, ...options.document })
        this.session.commit(payload)
      }
      this.payloadValue = payload
      this.phase = { kind: 'ready' }
      void this.lookForDocuments().then(() => this.back())
      this.relayout()
      this.currentPageId = this.layout.pages.pages[0]?.page.id ?? null
      if (!id) await this.saveNow()
      if (this.disposed) return
      this.following.push(withVersions(this))
      this.company.start()
      this.openedInMs = performance.now() - started
      this.fitIfReady()
      this.touch()
    } catch (error) {
      if (this.disposed) return
      this.phase = { kind: 'refused', reason: error instanceof FolioLoadError || error instanceof DamagedPayloadError ? 'corrupt' : 'missing', message: (error as Error)?.message ?? 'unknown' }
      this.touch()
    }
  }

  rename(title: string): boolean {
    const name = title.trim()
    if (!this.session || !name || name === this.session.meta.title) return false
    this.session.rename(name)
    this.touch()
    void this.saveNow()
    return true
  }

  saveNow(): Promise<void> {
    if (this.saving) return this.saving.then(() => (this.autosave.dirtySince !== null ? this.saveNow() : undefined))
    const run = async () => {
      const { session, payloadValue: payload } = this
      if (!session || !payload) return
      if (this.saveTimer) clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.autosave = { ...this.autosave, save: { state: 'saving' } }
      this.touch(true)
      const changedAt = this.autosave.lastChangeAt
      try {
        session.commit(payload)
        const { stateVector } = this.company
        if (stateVector) session.recordSync(stateVector)
        await session.save(this.now())
        this.savedVersion++
        const saved = markSaved(this.savedVersion, this.now())
        // a change made while it was being written keeps the document unsaved
        this.autosave = this.autosave.lastChangeAt !== changedAt ? markChanged(saved, this.now()) : saved
      } catch (error) {
        this.autosave = (error as { name?: string })?.name === 'QuotaExceededError' ? markQuota(this.autosave) : markFailed(this.autosave, (error as Error)?.message ?? 'save failed', this.now())
      }
      this.touch(true)
    }
    this.saving = run().finally(() => {
      this.saving = null
    })
    return this.saving
  }

  /** Save again, though nothing in the publication changed. */
  keep(): void {
    this.autosave = markChanged(this.autosave, this.now())
    this.scheduleSave()
  }

  private scheduleSave(): void {
    // one timer, never pushed back: whoever types without a pause is saved too, by `due`'s longest wait
    if (this.disposed || !this.session || this.saveTimer) return
    const tick = () => {
      this.saveTimer = null
      if (this.disposed) return
      if (due(this.autosave, this.now())) void this.saveNow()
      else this.saveTimer = setTimeout(tick, 400)
    }
    this.saveTimer = setTimeout(tick, 1200)
  }

  async suspend(): Promise<void> {
    if (this.disposed || this.suspended) return
    this.suspended = true
    this.setPreview(null)
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    // come back to while it was being saved, there is nobody to take leave of
    if (this.suspended && !this.disposed) this.company.leave()
  }

  resume(): void {
    if (this.disposed || !this.suspended) return
    this.suspended = false
    this.company.enter()
    this.back()
    this.touch()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    if (this.saving) await this.saving
    this.disposed = true
    this.unasked()
    this.company.end()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    if (this.settleTimer) clearTimeout(this.settleTimer)
    if (this.panelsTimer) clearTimeout(this.panelsTimer.timer)
    this.platePictures.dispose()
    if (this.toldOf) clearTimeout(this.toldOf)
    for (const off of this.following) off()
    if (this.session?.state === 'active') this.session.deactivate()
    this.listeners.clear()
  }

  persistence(): StatusSnapshot['persistence'] {
    const s = statusSlotState(this.autosave)
    return s === 'saved' ? { state: 'saved', version: this.savedVersion } : { state: s }
  }

  /** The files the publication places, and how each stands. */
  files(): readonly FolioLink[] {
    const p = this.payloadValue
    if (!p) return []
    if (this.filesFor?.tree !== p.tree || this.filesFor.setup !== p.setup) {
      const { list } = (this.filesFor = { tree: p.tree, setup: p.setup, list: folioFiles(p, this.libraryRead, this.documentsKnown) })
      // one just placed has not been asked about
      if (list.some((l) => l.document && !this.documentsKnown.has(l.document.documentId))) void this.lookForDocuments()
    }
    return this.filesFor.list
  }

  /** What is wrong with the publication as it stands: the live preflight. */
  problems(): readonly FolioProblem[] {
    const p = this.payloadValue
    if (!p || this.scope.kind === 'master') return []
    const { printed } = this
    if (this.problemsFor?.payload !== p || this.problemsFor.printed !== printed) {
      // what was found for print stays until it is looked for again, less what is no longer there
      const print = printed?.done ? printed.list.filter((x) => !x.frameId || p.tree.objects[x.frameId]) : []
      this.problemsFor = { payload: p, printed, list: [...folioProblems(p, this.layout, this.files(), this.tableSources, this.outdated), ...print] }
    }
    return this.problemsFor.list
  }

  health(): { errors: number; warnings: number } {
    const list = this.problems()
    return { errors: list.filter((x) => x.severity === 'error').length, warnings: list.filter((x) => x.severity === 'warning').length }
  }

  /* -------------------------------- edits -------------------------------- */

  /**
   * The one way an edit enters. With `merge`, an edit that follows another of the
   * same name closely is part of the same step.
   */
  apply(patch: FolioPatch | null, label: string, merge?: string): boolean {
    if (!patch || !this.canEdit) return false
    const current = this.company.upToDate(patch)
    return this.applyAsIs(current && asReviewed(this, this.payloadValue!, current, this.now()), label, merge)
  }

  /** An edit that is not somebody's writing: a change accepted, a version put back. */
  applyAsIs(patch: FolioPatch | null, label: string, merge?: string): boolean {
    const p = this.payloadValue
    if (!patch || !p || !this.canEdit) return false
    let next = applyFolioPatch(p, patch)
    if (next === p) return false
    // frames in the text and the characters they stand on
    for (const settle of [settleNotes, settleAnchors]) {
      const settled = settle(p, next)
      if (!settled) continue
      next = applyFolioPatch(next, settled)
      patch = batch([patch, settled])!
    }
    const at = this.now()
    const last = this.history.past[this.history.past.length - 1]
    if (merge && last && this.lastMerge?.key === merge && this.lastMerge.entryId === last.id && at - this.lastMerge.at < MERGE_MS && !this.history.future.length) {
      const both = foldPatches(last.patch as FolioPatch, patch)
      const entry: HistoryEntry = { ...last, patch: both, inverse: invertFolioPatch(both), bytes: patchBytes(both) }
      this.history = { ...this.history, past: [...this.history.past.slice(0, -1), entry] }
      this.lastMerge.at = at
    } else {
      const id = nid('ctx')
      this.history = commit(this.history, { id, label, objectIds: [...touchedObjects(patch)], patch, inverse: invertFolioPatch(patch), origin: this.origin, at, bytes: patchBytes(patch) })
      this.lastMerge = merge ? { key: merge, entryId: id, at } : null
    }
    this.setPayload(this.company.write(p, patch, next))
    this.company.since.edits++
    versionDue(this, this.now())
    return true
  }

  /** A gesture is showing what it would do. */
  get busy(): boolean {
    return !!this.previewValue
  }

  /** What the shared state had seen of this copy when it was last saved. */
  get syncedAt(): string | null {
    return this.session?.meta.sync?.stateVector ?? null
  }

  /** The publication as others have made it. The caret stays with the words it was among, and the cells chosen are the ones they were. */
  receive(next: FolioPayload, moves: ReadonlyMap<string, readonly TextMove[]> = new Map()): void {
    const before = this.payloadValue
    const te = this.textEdit
    const own = te && moves.get(te.storyId)
    if (te && own) {
      const [a, b] = [te.caret.anchor, te.caret.focus].map((at) => movedBy(at, own, true))
      this.textEdit = { ...te, caret: { anchor: a, focus: b } }
    }
    const { cells } = this
    const [was, is] = [before, next].map((p) => cells && p?.stories[cells.tableId]?.table)
    if (cells && was && is && was !== is) {
      const at = (c: CellSelection['anchor']) => {
        const [row, column] = [is.rows.findIndex((r) => r.id === was.rows[c.row]?.id), is.columns.findIndex((x) => x.id === was.columns[c.column]?.id)]
        return { row: row < 0 ? c.row : row, column: column < 0 ? c.column : column }
      }
      this.cells = { ...cells, anchor: at(cells.anchor), focus: at(cells.focus) }
    }
    this.setPayload(next)
  }

  private setPayload(next: FolioPayload): void {
    this.payloadValue = next
    this.previewValue = null
    this.session?.commit(next)
    this.autosave = markChanged(this.autosave, this.now())
    this.tidy(next)
    this.relayout()
    this.scheduleSave()
    this.touch()
  }

  /** Let go of what is selected or open and no longer there. */
  private tidy(p: FolioPayload): void {
    const { objects } = p.tree
    const kept = [...this.selected].filter((id) => objects[id])
    if (kept.length !== this.selected.size) this.selected = new Set(kept)
    if (this.contentOf && !objects[this.contentOf]) this.contentOf = null
    if (this.shapeOf && !hasEdge(objects[this.shapeOf.id], this.shapeOf)) this.shapeOf = null
    if (this.threading && !objects[this.threading]) this.threading = null
    if (this.scope.kind === 'master' && !objects[this.scope.masterId]) this.scope = { kind: 'document' }
    if (this.textEdit) {
      const story = p.stories[this.textEdit.storyId]
      if (!story || !objects[this.textEdit.frameId]) this.textEdit = null
      else {
        const max = Math.max(0, story.content.reduce((n, s) => n + s.insert.length, 0) - 1)
        const { anchor, focus } = this.textEdit.caret
        if (anchor > max || focus > max) this.textEdit = { ...this.textEdit, caret: { anchor: Math.min(max, anchor), focus: Math.min(max, focus) } }
      }
    }
    if (this.cells) {
      const { tableId, frameId, anchor, focus } = this.cells
      const t = p.stories[tableId]?.table
      const within = (at: CellSelection['anchor']) => ({ row: Math.min(at.row, t!.rows.length - 1), column: Math.min(at.column, t!.columns.length - 1) })
      this.cells = t && objects[frameId] ? { tableId, frameId, anchor: within(anchor), focus: within(focus) } : null
    }
    if (this.guide) {
      const page = objects[this.guide.pageId]
      if (!isPage(page) || !page.domain.guides.some((g) => g.id === this.guide!.guideId)) this.guide = null
    }
    const pages = [...this.pageSelection].filter((id) => objects[id])
    if (pages.length !== this.pageSelection.size) this.pageSelection = new Set(pages)
  }

  /** Lay out what is shown now, and the rest of it when there is time. */
  private relayout(): void {
    const p = this.shown
    if (!p) return
    this.layout.update(p, this.scope)
    const { byId, pages } = this.layout.pages
    if (this.scope.kind === 'document' && (!this.currentPageId || !byId.has(this.currentPageId))) this.currentPageId = pages[0]?.page.id ?? null
    this.settleSoon()
  }

  private settleSoon(wait = 30): void {
    if (this.settleTimer || this.disposed) return
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      if (this.disposed || this.previewValue) return
      const { composed } = this.layout.stats
      const until = performance.now() + SETTLE_MS
      let more = true
      while (more && performance.now() < until) more = this.layout.settle(SETTLE_COLUMNS)
      this.settled ||= this.layout.stats.composed !== composed
      if (more) return this.settleSoon(8)
      // whether the last frame overflows is only known now; when nothing was behind, nothing is new
      if (!this.settled) return
      this.settled = false
      this.problemsFor = null
      for (const fn of this.whenSettled) fn()
      // while somebody writes, with what they write
      if (this.panelsTimer) this.quietly(() => this.touch())
      else this.touch()
    }, wait)
  }

  /** Show a gesture's preview, or with `null` the document again. */
  setPreview(next: FolioPayload | null): void {
    if (next === this.previewValue) return
    this.previewValue = next
    if (!next) this.company.resumeReading()
    this.relayout()
    this.touch(true)
  }

  /** What stands behind the documents placed, asked of the store: their names, when they changed, and whether they are this project's. */
  async lookForDocuments(): Promise<void> {
    const p = this.payloadValue
    if (!p) return
    const ids = new Set<string>()
    for (const q of placedPictures(p)) if (q.image.source.kind === 'document') ids.add(q.image.source.documentId)
    const known = new Map<string, { title: string; modifiedAt: number; readable: boolean } | null>()
    for (const id of ids) {
      const meta = await this.docs.meta(id).catch(() => undefined)
      known.set(id, meta ? { title: meta.title, modifiedAt: meta.modifiedAt, readable: meta.projectId === this.projectId } : null)
    }
    if (this.disposed) return
    this.documentsKnown = known
    this.filesChanged()
  }

  private async documentChanged(id: string): Promise<void> {
    const p = this.payloadValue
    if (!p || !placedPictures(p).some((q) => q.image.source.kind === 'document' && q.image.source.documentId === id)) return
    await this.lookForDocuments()
    // while the publication is not in front, what is being edited is left to be finished
    if (!this.suspended) await followOriginals(this, this.now())
  }

  /** The publication is in front again: what was opened from it to be edited is taken in as it is now. */
  private back(): void {
    if (!this.documentId || this.disposed) return
    originalsReturned(this.documentId, this.now())
    void this.lookForDocuments().then(() => followOriginals(this, this.now()))
  }

  /** Files are read many at a time: what shows their state is told once for all of them. */
  private filesChanged(): void {
    if (this.toldOf || this.disposed) return
    this.toldOf = setTimeout(() => {
      this.toldOf = null
      if (this.disposed) return
      this.problemsFor = null
      this.filesFor = null
      this.touch()
    }, 60)
  }

  onSettled(fn: () => void): () => void {
    this.whenSettled.add(fn)
    return () => void this.whenSettled.delete(fn)
  }

  /** Where the project's documents are kept. */
  get documents(): CreativeDocumentStore {
    return this.docs
  }

  /** What the pages say that is not in the document: its name, the day it is. */
  tell(facts: SpeechFacts): void {
    const { version } = this.layout.speech
    this.layout.tell(facts)
    if (this.layout.speech.version !== version) this.sourcesChanged(), this.settleSoon()
  }

  /** What linked tables are filled from is not what it was. */
  sourcesChanged(): void {
    this.problemsFor = null
    this.touch()
  }

  /** A font or its engine arrived: text set without it is set again. */
  fontsChanged(): void {
    this.fontEpoch = shapingEpoch()
    this.layout.forget()
    this.problemsFor = null
    this.relayout()
    this.touch()
  }
  fontEpoch = shapingEpoch()

  /** The words of a language divide otherwise than before. */
  recompose(): void {
    this.fontsChanged()
  }

  get canUndo(): boolean {
    return !!nextUndo(this.history, this.origin)
  }

  get canRedo(): boolean {
    return !!nextRedo(this.history, this.origin)
  }

  undo(): boolean {
    this.company.resumeReading()
    return this.step(undoHistory(this.history, this.origin), 'inverse')
  }

  redo(): boolean {
    this.company.resumeReading()
    return this.step(redoHistory(this.history, this.origin), 'patch')
  }

  private step(step: { state: HistoryState; entry: HistoryEntry } | null, which: 'patch' | 'inverse'): boolean {
    if (!step || !this.canEdit) return false
    this.history = step.state
    this.lastMerge = null
    const patch = this.company.onNow(step.entry[which] as FolioPatch)
    // what it changed is not there any more: the step is taken, and there is nothing to see of it
    if (!patch) return this.touch(), true
    const p = this.payloadValue!
    this.setPayload(this.company.write(p, patch, applyFolioPatch(p, patch)))
    return true
  }

  trimHistory(keep: number): void {
    if (this.history.past.length <= keep) return
    this.history = { past: this.history.past.slice(-keep), future: [] }
    this.touch()
  }

  /* -------------------------------- places -------------------------------- */

  /** The page a frame is on, and the frame as it reads there. */
  locate(id: string): Located | null {
    const p = this.shown
    const f = p?.tree.objects[id]
    if (!p || !isFrame(f)) return null
    if (f.domain.anchor) {
      const at = this.layout.anchorOf(id)
      return at && this.located(at)
    }
    if (!f.parentId) return null
    const placed = this.layout.pages.byId.get(f.parentId)
    if (!placed) return null
    const frame = resolveFrame(p.tree, f)
    return { frame, placed, matrix: compose(translation(placed.x, placed.y), frame.transform) }
  }

  /** A frame, or the part of one, where the layout says it is. */
  located(on: OnPage): Located {
    return { ...on, matrix: compose(translation(on.placed.x, on.placed.y), on.frame.transform) }
  }

  /** The selection, resolved, in the order it is drawn in. */
  selection(): Located[] {
    return [...this.selected]
      .map((id) => this.locate(id))
      .filter((x): x is Located => !!x)
      .sort((a, b) => a.placed.index - b.placed.index || (a.frame.order < b.frame.order ? -1 : a.frame.order > b.frame.order ? 1 : a.frame.id < b.frame.id ? -1 : 1))
  }

  /** The box around frames, on the pasteboard. */
  boundsOf(ids: Iterable<string>): Rect | null {
    const boxes = [...ids].map((id) => this.locate(id)).filter((x): x is Located => !!x).map((l) => transformRect(l.matrix, { x: 0, y: 0, width: l.frame.domain.width, height: l.frame.domain.height }))
    return boxes.length ? unionAll(boxes) : null
  }

  /** The items of a page, front to back. */
  itemsAbove(placed: PlacedPage): PageItem[] {
    return [...this.layout.items(placed)].reverse()
  }

  toDocument(screen: Point): Point {
    return toDocument(this.viewport, screen)
  }

  /* -------------------------------- selection -------------------------------- */

  select(ids: Iterable<string>): void {
    const next = new Set(ids)
    if (next.size === this.selected.size && [...next].every((id) => this.selected.has(id)) && !this.contentOf && !this.textEdit && !this.shapeOf && !this.cells) return
    this.selected = next
    this.cells = null
    this.contentOf = null
    this.shapeOf = null
    this.guide = null
    if (this.textEdit) {
      this.textEdit = null
      this.relayout()
    }
    const first = [...next][0]
    const page = first && this.locate(first)?.placed.page.id
    if (page && this.scope.kind === 'document') this.currentPageId = page
    this.touch()
  }

  setTextEdit(next: TextEditState | null): void {
    const story = this.textEdit?.storyId
    const [was, now] = [this.textEdit?.caret, next?.caret]
    // written somewhere else is another step, however soon after
    if (story !== next?.storyId || was?.anchor !== now?.anchor || was?.focus !== now?.focus) this.lastMerge = null
    this.textEdit = next
    if (next) {
      this.cells = null
      this.selected = new Set([next.frameId])
      this.contentOf = null
      this.shapeOf = null
    }
    if (story !== next?.storyId) this.relayout()
    this.touch()
  }

  setCurrentPage(id: string): void {
    if (this.currentPageId === id) return
    this.currentPageId = id
    this.touch()
  }

  /** The page now being worked on, as it is laid out. */
  get currentPage(): PlacedPage | null {
    const { byId, pages } = this.layout.pages
    return (this.currentPageId && byId.get(this.currentPageId)) || pages[0] || null
  }

  /* -------------------------------- masters -------------------------------- */

  /** Open a master's pages in place of the document's, or with `null` go back to them. */
  editMaster(masterId: string | null): void {
    const p = this.payloadValue
    if (!p) return
    if (masterId !== null && !isMaster(p.tree.objects[masterId])) return
    this.scope = masterId === null ? { kind: 'document' } : { kind: 'master', masterId }
    this.selected = new Set()
    this.contentOf = null
    this.textEdit = null
    this.cells = null
    this.threading = null
    this.loaded = []
    this.guide = null
    this.relayout()
    if (masterId === null) this.revealPage(this.currentPageId)
    else this.fitSpread()
    this.touch()
  }

  /* -------------------------------- the view -------------------------------- */

  setViewport(next: Viewport): void {
    if (next === this.viewport) return
    this.viewport = next
    this.company.following = null
    this.touch(true)
  }

  resizeView(width: number, height: number): void {
    if (width === this.viewport.width && height === this.viewport.height) return
    this.viewport = resize(this.viewport, width, height)
    this.fitIfReady()
    this.touch(true)
  }

  private fitIfReady(): void {
    if (this.fitted || this.phase.kind !== 'ready' || this.viewport.width <= 0 || this.viewport.height <= 0) return
    this.fitted = true
    this.fitSpread()
  }

  private spreadRect(): Rect | null {
    const { spreads } = this.layout.pages
    const at = this.scope.kind === 'document' ? this.currentPage?.spread : 0
    return spreads[at ?? 0]?.rect ?? null
  }

  fitSpread(): void {
    const rect = this.spreadRect()
    if (rect) this.setViewport(fit(this.viewport, rect, 56))
  }

  fitPage(): void {
    const p = this.currentPage
    if (p) this.setViewport(fit(this.viewport, p, 40))
  }

  fitSelection(): void {
    const rect = this.boundsOf(this.selected)
    if (rect) this.setViewport(fit(this.viewport, rect, 80))
    else this.fitSpread()
  }

  actualSize(): void {
    this.setViewport(zoomTo(this.viewport, 96 / 72))
  }

  zoomBy(direction: 1 | -1, anchor?: Point): void {
    this.setViewport(zoomStep(this.viewport, direction, anchor))
  }

  /** Bring a page to the middle of the view, at the zoom it is. */
  revealPage(id: string | null): void {
    const placed = id ? this.layout.pages.byId.get(id) : null
    if (!placed) return
    const { rect } = this.layout.pages.spreads[placed.spread]
    const v = this.viewport
    this.currentPageId = placed.page.id
    this.setViewport({ ...v, x: rect.x + rect.width / 2 - v.width / v.scale / 2, y: rect.y + rect.height / 2 - v.height / v.scale / 2 })
    this.touch()
  }

  /** Go some spreads on, or back. */
  turn(by: number): void {
    const { spreads } = this.layout.pages
    const at = this.currentPage?.spread ?? 0
    const to = spreads[Math.max(0, Math.min(spreads.length - 1, at + by))]
    if (to) this.revealPage(to.pages[0].page.id)
  }

  say(kind: string, detail?: string): void {
    this.notice = { kind, detail }
    this.touch()
  }
}

