import { savesWhenAsked } from '@/lib/storage/handOver'
import { nid } from '@/lib/id'
import { CreativeSession } from '../../../core/session'
import { creativeDocuments, DamagedPayloadError, type CreativeDocumentStore } from '../../../core/persistence'
import { creativeAssets } from '../../../services/assets'
import { projectPalettes, type ProjectPalettes } from '../../../services/projectPalette'
import { due, IDLE_AUTOSAVE, markChanged, markFailed, markQuota, markSaved, statusSlotState, type AutosaveState } from '../../../services/autosave'
import { commit, EMPTY_HISTORY, nextRedo, nextUndo, redo as redoHistory, undo as undoHistory, type HistoryEntry, type HistoryState } from '../../../services/history'
import type { StatusSnapshot } from '../../../shell/statusBar'
import { fluxMedia, type MediaLibrary } from '../media/library'
import { allClips, createFluxDocument, mediaOf, sequenceAt, sequenceLength, sequencesOf, sourceId, sourceLength, tracksOf, tracksOfKind } from '../model/document'
import type { Edge, Edited, Refusal } from '../model/edits'
import { applyFluxPatch, foldPatches, invertFluxPatch, patchBytes, touchedObjects, type FluxPatch } from '../model/patch'
import { FluxLoadError } from '../model/serialize'
import { painter } from '../model/swatches'
import type { TimeFormat } from '../model/time'
import { FLUX_DOCUMENT_KIND, FLUX_MODE_ID, FLUX_PAYLOAD_SCHEMA, isClip, isTrack, type ClipObject, type ClipSource, type FluxPayload, type SequenceObject, type TrackKind } from '../model/types'
import type { FluxTool } from './tools'
import { LEAST_ROW, MOST_ROW, readHeights, readPreferences, writeHeights, writePreferences, type FluxPreferences } from './preferences'
import { AgentStage } from './agent'
import { coloursOf } from './swatches'
import { applyShared, SharedProject } from './sharing'
import { ENGLISH_NAMES, ENGLISH_STEPS, type FluxNames, type FluxStep, type FluxSteps } from './words'

/**
 * The Flux editor (30.1): one open project — its session, its history, where the
 * playhead is — and every edit, as one undoable patch.
 *
 * Not React, so it is tested without a canvas, and so that the timeline, the
 * monitors, the panels and the keys all drive the same object. What is drawn is
 * `shown`: the project, or what the gesture under way would make of it.
 */

export type EditorPhase = { kind: 'opening' } | { kind: 'ready' } | { kind: 'refused'; reason: 'newer' | 'corrupt' | 'missing'; message: string }

export interface EditorOptions {
  store?: CreativeDocumentStore
  now?: () => number
  origin?: string
  media?: MediaLibrary
  palettes?: ProjectPalettes
}

/** A run of the same change — a dragged field — is one step while its parts are closer than this. */
const MERGE_MS = 1000
/** How many steps are kept once memory is critical. */
export const UNDO_UNDER_PRESSURE = 20
export const MIN_SCALE = 0.002
export const MAX_SCALE = 40

/** The timeline's window: pixels to a frame, and the frame at its left edge. */
export interface TimelineView {
  scale: number
  left: number
  width: number
}

/** What a trim or a move is doing, for the bar that says it. */
export interface EditFeedback {
  step: FluxStep
  /** Frames it goes, of the ones asked for. */
  by: number
  asked: number
  clipId: string
  held: readonly string[]
  refused: Refusal | null
}

export class FluxEditor {
  phase: EditorPhase = { kind: 'opening' }
  history: HistoryState = EMPTY_HISTORY
  autosave: AutosaveState = IDLE_AUTOSAVE
  text: FluxSteps = ENGLISH_STEPS
  names: FluxNames = ENGLISH_NAMES
  /** The sequence in the timeline and the program monitor. */
  sequenceId: string | null = null
  /** Its playhead. */
  frame = 0
  selected: ReadonlySet<string> = new Set()
  /** An outline being drawn on the program monitor, for the mask of a clip. */
  drawing: string | null = null
  /** The keyframes chosen, by the frame of their clip. */
  keys: readonly { clipId: string; name: string; at: number }[] = []
  /** How far the keys chosen are being dragged, in frames. */
  keyDrag = 0
  /** The twins whose mother has changed since they were made. */
  staleTwins: ReadonlySet<string> = new Set()
  /** An empty stretch of a track, clicked. */
  gap: { trackId: string; frame: number } | null = null
  /** The edge the precise trims are about. */
  editPoint: { clipId: string; edge: Edge } | null = null
  /** The tracks a source goes on. */
  targets: { video: string | null; audio: string | null } = { video: null, audio: null }
  /** What the source monitor shows, and where in it. */
  source: { of: ClipSource; frame: number } | null = null
  /** The chosen things of the project panel. */
  chosen: ReadonlySet<string> = new Set()
  /** Which monitor the transport keys and the in and out points are for. */
  focus: 'source' | 'program' = 'program'
  tool: FluxTool = 'select'
  view: TimelineView = { scale: 4, left: 0, width: 0 }
  preferences: FluxPreferences = readPreferences()
  /** The rows made taller or shorter than the others, by track. */
  heights: Readonly<Record<string, number>> = readHeights()
  feedback: EditFeedback | null = null
  /** Where something snapped, in frames. */
  snappedAt: number | null = null
  dialog: { kind: 'sequence'; id: string | null } | { kind: 'speed' } | null = null
  notice: { kind: string; detail?: string } | null = null
  /** Files being imported: how many, and how far. */
  importing: { name: string; done: number; total: number; part: number } | null = null
  openedInMs = 0
  /** An agent at work here, and what is shown of it. */
  readonly agent = new AgentStage(this)
  readonly media: MediaLibrary
  readonly palettes: ProjectPalettes
  /** The project in the colours its swatches have now. */
  private paint: ReturnType<typeof painter>
  private paintedLast: { of: FluxPayload; paint: unknown; made: FluxPayload } | null = null
  private rehearsing = false

  private session: CreativeSession<FluxPayload> | null = null
  private payloadValue: FluxPayload | null = null
  private previewValue: FluxPayload | null = null
  private shared: SharedProject | null = null
  private readonly listeners = new Set<() => void>()
  private version = 0
  private panelVersionValue = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private savedVersion = 0
  private disposed = false
  private readonly unasked = savesWhenAsked(() => (this.saving || this.autosave.dirtySince !== null ? this.saveNow() : undefined))
  private suspended = false
  private fitted = false
  private lastMerge: { key: string; entryId: string; at: number } | null = null
  private following: (() => void)[] = []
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
    this.media = options.media ?? fluxMedia
    this.palettes = options.palettes ?? projectPalettes
    this.paint = painter(coloursOf(this.palettes.get(projectId)))
  }

  /* -------------------------------- observing -------------------------------- */

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  getVersion(): number {
    return this.version
  }

  /** What a panel renders again on: everything but the playhead, the scrolling and the gesture under way. */
  panelVersion(): number {
    return this.panelVersionValue
  }

  touch(viewOnly = false): void {
    this.version++
    if (!viewOnly) {
      this.panelVersionValue++
      this.shared?.notice()
    }
    for (const fn of [...this.listeners]) fn()
  }

  get payload(): FluxPayload | null {
    return this.painted(this.payloadValue)
  }

  get shown(): FluxPayload | null {
    return this.painted(this.previewValue ?? this.payloadValue)
  }

  private painted(p: FluxPayload | null): FluxPayload | null {
    if (!p) return null
    const tree = this.paint(p.tree)
    if (tree === p.tree) return p
    if (this.paintedLast?.of !== p || this.paintedLast.paint !== this.paint) this.paintedLast = { of: p, paint: this.paint, made: { ...p, tree } }
    return this.paintedLast.made
  }

  get busy(): boolean {
    return !!this.previewValue
  }

  get documentId(): string | null {
    return this.session?.meta.id ?? null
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

  get peers() {
    return this.shared?.peers ?? []
  }

  /** The project's shared side, while it is open. */
  get company(): SharedProject | null {
    return this.shared
  }

  /** The sequence shown, as it is shown. */
  get sequence(): SequenceObject | null {
    const p = this.shown
    return p ? sequenceAt(p.tree, this.sequenceId) : null
  }

  get length(): number {
    const p = this.shown
    return p && this.sequenceId ? sequenceLength(p.tree, this.sequenceId) : 0
  }

  selection(): ClipObject[] {
    const p = this.shown
    return p ? [...this.selected].map((id) => p.tree.objects[id]).filter(isClip).sort((a, b) => a.domain.start - b.domain.start) : []
  }

  /* -------------------------------- lifecycle -------------------------------- */

  async open(documentId?: string, names: { title?: string; sequence?: string } = {}, options: { create?: boolean; initial?: FluxPayload } = {}): Promise<void> {
    const started = performance.now()
    try {
      let id = documentId
      if (!id && !options.create) id = (await this.docs.listProject(this.projectId)).filter((m) => m.kind === FLUX_DOCUMENT_KIND)[0]?.id
      const result = id
        ? await CreativeSession.open(id, { store: this.docs })
        : await CreativeSession.create({ kind: FLUX_DOCUMENT_KIND, modeId: FLUX_MODE_ID, projectId: this.projectId, title: names.title ?? this.names.untitled, payloadSchema: FLUX_PAYLOAD_SCHEMA }, { store: this.docs, now: this.now() })
      if (this.disposed) return
      if (!result.ok) {
        const { reason } = result.refusal
        this.phase = { kind: 'refused', reason: reason === 'newer-payload' || reason === 'newer-envelope' ? 'newer' : 'missing', message: reason }
        this.touch()
        return
      }
      this.session = result.session as CreativeSession<FluxPayload>
      this.session.activate()
      let payload = this.session.payload
      if (!id) {
        payload = options.initial ?? createFluxDocument({ sequence: names.sequence ?? `${this.names.sequence} 1` })
        this.session.commit(payload)
      }
      this.payloadValue = payload
      this.phase = { kind: 'ready' }
      void creativeAssets.activate(this.projectId).catch(() => undefined)
      this.following = [
        this.media.subscribe(() => !this.disposed && this.touch()),
        this.palettes.subscribe(this.projectId, (palette) => {
          if (this.disposed) return
          this.paint = painter(coloursOf(palette))
          this.touch()
        }),
      ]
      this.media.look(mediaOf(payload.tree).map((m) => m.domain.file.hash))
      this.openSequence(sequencesOf(payload.tree)[0]?.id ?? null)
      if (!id) await this.saveNow()
      if (this.disposed) return
      this.indexUsages()
      this.share(payload)
      this.openedInMs = performance.now() - started
      this.touch()
    } catch (error) {
      if (this.disposed) return
      this.phase = { kind: 'refused', reason: error instanceof FluxLoadError || error instanceof DamagedPayloadError ? 'corrupt' : 'missing', message: (error as Error)?.message ?? 'unknown' }
      this.touch()
    }
  }

  private share(opened: FluxPayload): void {
    const id = this.documentId
    if (!id || this.shared) return
    this.shared = new SharedProject(
      {
        projectId: this.projectId,
        documentId: id,
        current: () => (this.previewValue ? null : this.payloadValue),
        selection: () => [...this.selected],
        take: (next) => this.setPayload(next),
        onPeers: () => this.touch(),
        onAgent: (work, before) => this.agent.wrote(work, before),
      },
      opened,
      this.session?.meta.sync?.stateVector,
    )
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
        const seen = this.shared?.stateVector
        if (seen) session.recordSync(seen)
        await session.save(this.now())
        this.savedVersion++
        const saved = markSaved(this.savedVersion, this.now())
        // a change made while it was being written keeps the project unsaved
        this.autosave = this.autosave.lastChangeAt !== changedAt ? markChanged(saved, this.now()) : saved
        this.indexUsages()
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

  private scheduleSave(): void {
    // one timer, never pushed back: whoever works without a pause is saved too, by `due`'s longest wait
    if (this.disposed || !this.session || this.saveTimer) return
    const tick = () => {
      this.saveTimer = null
      if (this.disposed) return
      if (due(this.autosave, this.now())) void this.saveNow()
      else this.saveTimer = setTimeout(tick, 400)
    }
    this.saveTimer = setTimeout(tick, 1200)
  }

  /** Where each file of the library is used, for the ones who ask before deleting it. */
  private indexUsages(): void {
    const { documentId, payloadValue: p } = this
    if (!documentId || !p) return
    creativeAssets.forgetDocument(documentId)
    for (const m of mediaOf(p.tree)) if (m.domain.assetId) creativeAssets.recordUsage({ assetId: m.domain.assetId, documentId, objectId: m.id })
  }

  async suspend(): Promise<void> {
    if (this.disposed || this.suspended) return
    this.suspended = true
    this.agent.skip()
    this.setPreview(null)
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    if (this.suspended && !this.disposed) this.shared?.present(false)
  }

  resume(): void {
    if (this.disposed || !this.suspended) return
    this.suspended = false
    this.shared?.present(true)
    this.touch()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    if (this.saving) await this.saving
    this.agent.skip()
    this.disposed = true
    this.unasked()
    this.shared?.release()
    this.shared = null
    if (this.saveTimer) clearTimeout(this.saveTimer)
    for (const off of this.following) off()
    if (this.session?.state === 'active') this.session.deactivate()
    this.listeners.clear()
  }

  persistence(): StatusSnapshot['persistence'] {
    const s = statusSlotState(this.autosave)
    if (s !== 'saved') return { state: s }
    // it was shared and the connection is gone: what is done now is kept here, and nobody sees it yet
    const carried = this.shared?.status?.state
    return carried === 'offline' || carried === 'error' ? { state: 'realtime-down' } : { state: 'saved', version: this.savedVersion }
  }

  /** Files that are not on this device. The project is whole without them; it cannot be shown whole. */
  offline(): ReturnType<typeof mediaOf> {
    const p = this.payloadValue
    return p ? mediaOf(p.tree).filter((m) => this.media.status(m.domain.file.hash) === 'missing') : []
  }

  health(): { errors: number; warnings: number } {
    return { errors: 0, warnings: this.offline().length }
  }

  /* -------------------------------- edits -------------------------------- */

  /** The one way an edit enters. With `merge`, an edit that follows another of the same name closely is part of the same step. */
  apply(patch: FluxPatch | null, step: FluxStep, merge?: string): boolean {
    const p = this.payloadValue
    if (!patch || !p || !this.canEdit) return false
    const next = applyFluxPatch(p, patch)
    if (next === p) return false
    if (this.rehearsing) return this.setPreview(next), true
    const at = this.now()
    const last = this.history.past[this.history.past.length - 1]
    if (merge && last && this.lastMerge?.key === merge && this.lastMerge.entryId === last.id && at - this.lastMerge.at < MERGE_MS && !this.history.future.length) {
      const both = foldPatches(last.patch as FluxPatch, patch)
      const entry: HistoryEntry = { ...last, patch: both, inverse: invertFluxPatch(both), bytes: patchBytes(both) }
      this.history = { ...this.history, past: [...this.history.past.slice(0, -1), entry] }
      this.lastMerge.at = at
    } else {
      const id = nid('ctx')
      this.history = commit(this.history, { id, label: this.text[step], objectIds: [...touchedObjects(patch)], patch, inverse: invertFluxPatch(patch), origin: this.origin, at, bytes: patchBytes(patch) })
      this.lastMerge = merge ? { key: merge, entryId: id, at } : null
    }
    this.setPayload(next)
    return true
  }

  /** What an edit would do, shown and not done: `setPreview(null)` lets go of it. */
  rehearse(edit: () => void): void {
    this.previewValue = null
    this.rehearsing = true
    try {
      edit()
    } finally {
      this.rehearsing = false
    }
    if (!this.previewValue) this.touch()
  }

  /** A change nobody made: a copy that was waited for has come. It is no step of anybody's. */
  absorb(patch: FluxPatch | null): boolean {
    const p = this.payloadValue
    if (!patch || !p || !this.canEdit) return false
    this.setPayload(applyFluxPatch(p, patch))
    return true
  }

  /** An editing verb's answer: done as one step, or the reason it is not said. */
  edit(e: Edited, step: FluxStep, options: { select?: boolean; quiet?: boolean } = {}): boolean {
    if (!e.ok) {
      if (!options.quiet) this.say(`refused.${e.reason}`)
      this.setPreview(null)
      return false
    }
    const done = this.apply(e.patch, step)
    if (done && options.select) this.select(e.clips)
    if (done && e.held.length) this.say('held', e.held.map((id) => this.trackName(id)).join(', '))
    return done
  }

  /** What a track is called when one is told of it. */
  trackName(id: string): string {
    const p = this.payloadValue
    const t = p?.tree.objects[id]
    if (!p || !isTrack(t)) return ''
    const at = tracksOfKind(p.tree, t.parentId!, t.domain.kind).findIndex((x) => x.id === id) + 1
    return `${t.domain.kind === 'video' ? 'V' : 'A'}${at}`
  }

  private setPayload(next: FluxPayload): void {
    this.payloadValue = next
    this.previewValue = null
    this.feedback = null
    this.session?.commit(next)
    this.autosave = markChanged(this.autosave, this.now())
    this.tidy(next)
    this.scheduleSave()
    this.touch()
  }

  /** Let go of what is selected or open and no longer there. */
  private tidy(p: FluxPayload): void {
    const { objects } = p.tree
    if (!sequenceAt(p.tree, this.sequenceId)) this.openSequence(sequencesOf(p.tree)[0]?.id ?? null)
    const kept = [...this.selected].filter((id) => isClip(objects[id]))
    if (kept.length !== this.selected.size) this.selected = new Set(kept)
    const chosen = [...this.chosen].filter((id) => objects[id])
    if (chosen.length !== this.chosen.size) this.chosen = new Set(chosen)
    if (this.editPoint && !objects[this.editPoint.clipId]) this.editPoint = null
    if (this.gap && !objects[this.gap.trackId]) this.gap = null
    if (this.keys.length) {
      const there = this.keys.filter((k) => {
        const c = objects[k.clipId]
        return isClip(c) && c.domain.keys?.[k.name]?.some((x) => x.at === k.at)
      })
      if (there.length !== this.keys.length) this.keys = there
    }
    for (const kind of ['video', 'audio'] as const) if (this.targets[kind] && !objects[this.targets[kind]!]) this.targets = { ...this.targets, [kind]: this.firstTrack(p, kind) }
    const s = this.source
    if (s && !objects[sourceId(s.of) ?? '']) this.source = null
    this.media.look(mediaOf(p.tree).map((m) => m.domain.file.hash))
  }

  /** Show what a gesture would do, or with `null` the project again. */
  setPreview(next: FluxPayload | null, feedback: EditFeedback | null = null): void {
    if (next === this.previewValue && feedback === this.feedback) return
    this.previewValue = next
    this.feedback = feedback
    if (!next) this.snappedAt = null
    this.touch(!!next)
  }

  /** What a verb would do, shown: the timeline moves under the pointer and nothing is written. */
  tryOut(e: Edited, step: FluxStep, clipId: string, asked: number): void {
    const p = this.payloadValue
    if (!p) return
    this.setPreview(e.ok ? applyFluxPatch(p, e.patch) : p, { step, clipId, asked, by: e.ok ? e.by : 0, held: e.ok ? e.held : [], refused: e.ok || e.reason === 'nothing' ? null : e.reason })
  }

  get canUndo(): boolean {
    return !!nextUndo(this.history, this.origin)
  }

  get canRedo(): boolean {
    return !!nextRedo(this.history, this.origin)
  }

  undo(): boolean {
    return this.step(undoHistory(this.history, this.origin), 'inverse')
  }

  redo(): boolean {
    return this.step(redoHistory(this.history, this.origin), 'patch')
  }

  private step(step: { state: HistoryState; entry: HistoryEntry } | null, which: 'patch' | 'inverse'): boolean {
    if (!step || !this.canEdit) return false
    this.setPreview(null)
    this.history = step.state
    this.lastMerge = null
    this.setPayload((this.shared ? applyShared : applyFluxPatch)(this.payloadValue!, step.entry[which] as FluxPatch))
    return true
  }

  /** Make tracks' rows as tall as this, or with `null` as tall as they come. `keep`: it is not a drag still under way. */
  setHeight(trackIds: readonly string[], height: number | null, keep = true): void {
    const rest = Object.fromEntries(Object.entries(this.heights).filter(([id]) => !trackIds.includes(id)))
    const h = height === null ? null : Math.round(Math.min(MOST_ROW, Math.max(LEAST_ROW, height)))
    this.heights = h === null ? rest : { ...rest, ...Object.fromEntries(trackIds.map((id) => [id, h])) }
    if (keep) writeHeights(this.heights)
    this.touch(true)
  }

  trimHistory(keep: number): void {
    if (this.history.past.length <= keep) return
    this.history = { past: this.history.past.slice(-keep), future: [] }
    this.touch()
  }

  /* ------------------------------- looking at ------------------------------- */

  private firstTrack(p: FluxPayload, kind: TrackKind): string | null {
    return this.sequenceId ? (tracksOfKind(p.tree, this.sequenceId, kind)[0]?.id ?? null) : null
  }

  openSequence(id: string | null): void {
    const p = this.payloadValue
    if (!p || (id === this.sequenceId && id !== null)) return
    this.sequenceId = sequenceAt(p.tree, id)?.id ?? null
    this.frame = 0
    this.selected = new Set()
    this.gap = null
    this.editPoint = null
    this.targets = { video: this.firstTrack(p, 'video'), audio: this.firstTrack(p, 'audio') }
    this.view = { ...this.view, left: 0 }
    this.fitted = false
    this.fitIfReady()
    this.focus = 'program'
    this.touch()
  }

  openSource(of: ClipSource | null, frame = 0): void {
    this.source = of && { of, frame }
    this.focus = of ? 'source' : 'program'
    this.touch()
  }

  /** How long what the source monitor shows is, in frames of the sequence open. */
  get sourceSpan(): number {
    const { sequence, source, payloadValue: p } = this
    return sequence && source && p ? sourceLength(p.tree, source.of, sequence.domain.rate) : 0
  }

  select(ids: Iterable<string>): void {
    this.selected = new Set(ids)
    if (this.keys.length) this.keys = this.keys.filter((k) => this.selected.has(k.clipId))
    this.gap = null
    const [only] = this.selected
    if (this.editPoint && !this.selected.has(this.editPoint.clipId)) this.editPoint = null
    if (!this.editPoint && this.selected.size && only) this.editPoint = { clipId: only, edge: 'tail' }
    this.touch()
  }

  selectAll(): void {
    const p = this.payloadValue
    if (p && this.sequenceId) this.select(allClips(p.tree, this.sequenceId).filter((c) => !this.isLocked(c.parentId!)).map((c) => c.id))
  }

  selectGap(trackId: string, frame: number): void {
    this.selected = new Set()
    this.gap = { trackId, frame }
    this.touch()
  }

  choose(ids: Iterable<string>): void {
    this.chosen = new Set(ids)
    this.touch()
  }

  setEditPoint(clipId: string, edge: Edge): void {
    this.selected = new Set([clipId])
    this.gap = null
    this.editPoint = { clipId, edge }
    this.touch()
  }

  target(kind: TrackKind, trackId: string): void {
    this.targets = { ...this.targets, [kind]: this.targets[kind] === trackId ? null : trackId }
    this.touch()
  }

  setTool(tool: FluxTool): void {
    if (tool === this.tool) return
    this.tool = tool
    this.touch()
  }

  prefer(change: Partial<FluxPreferences>): void {
    this.preferences = { ...this.preferences, ...change }
    writePreferences(this.preferences)
    this.touch()
  }

  setTimeFormat(timeFormat: TimeFormat): void {
    this.prefer({ timeFormat })
  }

  isLocked(trackId: string): boolean {
    const o = this.payloadValue?.tree.objects[trackId]
    return !o || o.flags.locked
  }

  /** The playhead was last moved by a hand going over the film: what is there is heard too. */
  scrubbed = false

  /** Move the playhead of the sequence, or of the source when that is what is looked at. */
  goTo(frame: number, monitor: 'source' | 'program' = 'program', heard = false): void {
    const to = Math.max(0, Math.round(frame))
    this.scrubbed = heard
    if (monitor === 'source') {
      if (!this.source) return
      const most = this.sourceSpan === Infinity ? 0 : Math.max(0, this.sourceSpan - 1)
      const at = Math.min(most, to)
      if (at === this.source.frame) return
      this.source = { ...this.source, frame: at }
    } else {
      if (to === this.frame) return
      this.frame = to
    }
    this.touch(true)
  }

  /* -------------------------------- the view -------------------------------- */

  private fitIfReady(): void {
    if (this.fitted || this.view.width <= 0 || !this.sequenceId) return
    this.fitted = true
    this.fit()
  }

  /** The whole sequence in the timeline, or half a minute of an empty one. */
  fit(): void {
    const s = this.sequence
    if (!s || this.view.width <= 0) return
    const frames = this.length || (30 * s.domain.rate.num) / s.domain.rate.den
    this.view = { ...this.view, scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, (this.view.width - 48) / frames)), left: 0 }
    this.touch(true)
  }

  resizeView(width: number): void {
    if (width === this.view.width) return
    this.view = { ...this.view, width }
    this.fitIfReady()
    this.touch(true)
  }

  /** `at`: the frame that stays where it is; the playhead, when it is in view. */
  zoomBy(factor: number, at?: number): void {
    const { scale, left, width } = this.view
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor))
    const inView = this.frame >= left && this.frame <= left + width / scale
    const pivot = at ?? (inView ? this.frame : left + width / scale / 2)
    this.view = { ...this.view, scale: next, left: Math.max(0, pivot - ((pivot - left) * scale) / next) }
    this.touch(true)
  }

  scrollTo(left: number): void {
    const to = Math.max(0, Math.min(left, Math.max(0, this.length + this.view.width / this.view.scale / 2)))
    if (to === this.view.left) return
    this.view = { ...this.view, left: to }
    this.touch(true)
  }

  /** Bring a frame into the timeline's window, a page at a time as it plays. */
  reveal(frame: number): void {
    const { scale, left, width } = this.view
    const span = width / scale
    if (width > 0 && (frame < left || frame > left + span)) this.scrollTo(Math.max(0, frame - span * 0.1))
  }

  say(kind: string, detail?: string): void {
    this.notice = { kind, detail }
    this.touch()
  }

  /** The tracks of the sequence, as they are shown. */
  tracks() {
    const p = this.shown
    return p && this.sequenceId ? tracksOf(p.tree, this.sequenceId) : []
  }
}
