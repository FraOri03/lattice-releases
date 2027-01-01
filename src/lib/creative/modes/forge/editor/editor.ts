import { savesWhenAsked } from '@/lib/storage/handOver'
import { mapSlices } from '../model/slices'
import { CreativeSession } from '../../../core/session'
import { creativeDocuments, DamagedPayloadError, type CreativeDocumentStore } from '../../../core/persistence'
import { orderBetween } from '../../../object/node'
import { effectiveFlags } from '../../../object/tree'
import { EMPTY_HISTORY, nextRedo, nextUndo, redo as redoHistory, undo as undoHistory, type HistoryEntry, type HistoryState } from '../../../services/history'
import { creativeAssets } from '../../../services/assets'
import { due, IDLE_AUTOSAVE, markChanged, markFailed, markQuota, markSaved, statusSlotState, type AutosaveState } from '../../../services/autosave'
import { createViewport, fit, resize, rotateTo, toDocument, zoomStep, zoomTo, type Viewport } from '../../../shell/viewport'
import type { StatusSnapshot } from '../../../shell/statusBar'
import type { RasterBlendMode, GroupBlendMode } from '../../../services/blendModes'
import type { StorageProvider } from '@/lib/storage/StorageProvider'
import { storage as defaultStorage } from '@/lib/storage/StorageProvider'
import { compositeRegion } from '../raster/composite'
import { MipPyramid } from '../raster/mip'
import { readRegion, shiftMap } from '../raster/region'
import { resampleMap, DEFAULT_RESAMPLING, type Resampling } from '../raster/resample'
import { maxValue, parseTileId, TILE, to16, to8, uniformTileId, type Depth, type TilePixels } from '../raster/tiles'
import { to8Dithered } from '../raster/dither'
import { DEFAULT_PROOF, readProof, writeProof, type ProofState } from './proof'
import { linearBlendAllowed } from './colorProfile'
import { compositeLoaded } from '../raster/compositeLoaded'
import { TileStore } from '../raster/tileStore'
import {
  backgroundTileId,
  childrenBottomUp,
  createDocument,
  documentTileIds,
  groupDomain,
  layerTileIds,
  newLayer,
  newMask,
  orderAbove,
  pixelDomain,
  stackTopDown,
  uniformMap,
  validSide,
  type NewDocumentOptions,
} from '../model/document'
import { ForgeLoadError } from '../model/document'
import { applyForgePatch, batch, invertForgePatch, patchTileIds, touchedLayers, type ForgePatch } from '../model/patch'
import {
  FORGE_DOCUMENT_KIND,
  FORGE_MODE_ID,
  FORGE_PAYLOAD_SCHEMA,
  isGroupLayer,
  isPixelLayer,
  isShapeLayer,
  isSmartLayer,
  isTextLayer,
  isTiledLayer,
  type ForgeLayer,
  type ForgeLayerDomain,
  type ForgePayload,
  type TileMap,
} from '../model/types'
import { commitCosted, newEntry, trimTo } from './history'
import { liftLayer, type Floating } from './floating'
import type { TransformState } from './transformSession'
import type { BrushSettings, Symmetry } from '../brush/brush'
import { loadToolState, saveToolState, withPresetId, type BrushToolState, type PaintTool } from '../brush/toolState'
import { checkOptions, type ToolOptions } from '../brush/tools'
import { loadRetouchState, saveRetouchState, type RetouchToolState } from '../retouch/toolState'
import type { CloneSlot } from '../retouch/cloneMath'
import type { PaintSession } from './painting'
import { withoutAdjustments } from './adjusting'
import { BLACK, WHITE, type CreativeColor } from '../../../services/color'
import { translation } from '../../../object/transform'
import type { SpanAttributes } from '../../../services/richText'
import type { TextEditState } from './textEditing'
import { moveShape, moveSmart, moveText, placeSmart, scaleFill, scaleH, scaleShape, scaleStyles, scaleText } from '../model/geometry'
import { vectorFollows } from './vectorMask'
import { applyShared, shareImage, type SharedImage } from './sharing'
import { stateVectorOf, type CollaborationStatus, type CreativePeer } from '../../../services/collaboration'

/**
 * The Forge editor (28.1): one open image — its session, its tiles, its
 * history, its view — and every edit, as one undoable patch.
 *
 * Not React, so it is tested without a canvas, and so the workbench, the
 * panels and the tools all drive the same object. The renderer reads
 * `shown` (the document, or the preview of a gesture in progress) and the
 * tile store; nothing else.
 */

export type EditorPhase =
  | { kind: 'opening' }
  | { kind: 'ready' }
  | { kind: 'refused'; reason: 'newer' | 'corrupt' | 'missing'; message: string }

/** The words an edit is called in the history, in the reader's language — handed in by the workbench. */
export interface HistoryWords {
  newLayer: string
  newGroup: string
  deleteLayers: string
  duplicate: string
  rename: string
  visibility: string
  lock: string
  layerProps: string
  reorder: string
  group: string
  ungroup: string
  mergeDown: string
  flatten: string
  canvasSize: string
  imageSize: string
  bleed: string
  depth: string
  move: string
  addMask: string
  deleteMask: string
  colorSettings: string
  layerName: (n: number) => string
  groupName: (n: number) => string
  copyName: (name: string) => string
}

export const ENGLISH_HISTORY: HistoryWords = {
  newLayer: 'New layer',
  newGroup: 'New group',
  deleteLayers: 'Delete layers',
  duplicate: 'Duplicate layers',
  rename: 'Rename layer',
  visibility: 'Layer visibility',
  lock: 'Lock layer',
  layerProps: 'Layer properties',
  reorder: 'Reorder layers',
  group: 'Group layers',
  ungroup: 'Ungroup',
  mergeDown: 'Merge down',
  flatten: 'Flatten image',
  canvasSize: 'Canvas size',
  imageSize: 'Image size',
  bleed: 'Bleed',
  depth: 'Bit depth',
  move: 'Move',
  addMask: 'Add mask',
  deleteMask: 'Delete mask',
  colorSettings: 'Colour settings',
  layerName: (n) => `Layer ${n}`,
  groupName: (n) => `Group ${n}`,
  copyName: (name) => `${name} copy`,
}

/** The undo steps kept when memory is critical (25.7's "trim undo history"). */
export const UNDO_UNDER_PRESSURE = 20

/** Unsaved tile bytes past which the editor saves at once, so they can be let go. */
const SAVE_EARLY_BYTES = 96 * 1024 * 1024
/** How often, at most, the workbench hears that tiles arrived from storage. */
const TILES_NOTICE_MS = 250

export interface EditorOptions {
  store?: CreativeDocumentStore
  /** Where tiles are written; the project's storage by default, `null` for memory only (tests). */
  storage?: StorageProvider | null
  now?: () => number
  /** Who this client is, for the history's per-origin undo. */
  origin?: string
  tileBudget?: number
}

export type CanvasAnchor = readonly [0 | 0.5 | 1, 0 | 0.5 | 1]

/** What the eyedropper reads (28.6): the active layer; it and what is beneath it; every layer as it shows; every layer without its adjustments. */
export type SampleFrom = 'layer' | 'below' | 'merged' | 'raw'

export class ForgeEditor {
  phase: EditorPhase = { kind: 'opening' }
  readonly store: TileStore
  readonly pyramid: MipPyramid
  history: HistoryState = EMPTY_HISTORY
  autosave: AutosaveState = IDLE_AUTOSAVE
  viewport: Viewport = createViewport(0, 0)
  pixelGrid = true
  /** Layers selected in the panel; the active one is the payload's `activeLayerId`. */
  selectedLayers: ReadonlySet<string> = new Set()
  text: HistoryWords = ENGLISH_HISTORY
  /** Something to tell the person — a refusal, a warning — until dismissed. */
  notice: { kind: string; detail?: string } | null = null
  /** Milliseconds the last open took, for the 25.7 open budget. */
  openedInMs = 0
  /** Set by the workbench: what to do after each save (thumbnails, snapshots). */
  afterSave: (() => void) | null = null
  /** The text layer being edited on the canvas (28.11; `textEditing.ts`), and what the next new text is set in. */
  textEdit: TextEditState | null = null
  textDefaults: SpanAttributes = {}
  /** A layer lifted for a gesture in progress (move, transform): drawn from a texture until it is let go. */
  floating: Floating | null = null
  /**
   * Quick mask (28.4): the selection — or an alpha channel — being edited as a
   * paintable overlay. View state; what it edits is the document's.
   */
  quickMask: { source: 'selection' | { channel: string }; color: string; opacity: number } | null = null
  /** A smart object, a shape or a text being moved (28.3): drawn through a matrix that changes with the pointer; no pixel is lifted. */
  smartMove: { layerId: string; dx: number; dy: number } | null = null
  /**
   * The image this editor is inside of while it edits a smart object's content
   * (28.3): the document as it was, its history and its view, kept to come back
   * to. Null while it edits the image itself. Everything that edits (the tools,
   * the panels, undo) edits the content meanwhile, because the content is what
   * `payload` is; the image it came from is what gets saved.
   */
  private outer: { payload: ForgePayload; history: HistoryState; selected: ReadonlySet<string>; viewport: Viewport; layerId: string; name: string } | null = null
  /** The painting colours: foreground and background, as every raster editor keeps them. Not part of the document. */
  colors: { fg: CreativeColor; bg: CreativeColor } = { fg: BLACK, bg: WHITE }
  /** What the next new image is made with — the New image dialogue's answer, read by `open`. */
  pendingImage: Partial<NewDocumentOptions> | null = null
  /** A Free transform in progress (28.2; see `transformSession.ts`). */
  transform: TransformState | null = null
  /** The crop the Crop tool has drawn and not yet applied (28.2). */
  cropRect: { x: number; y: number; width: number; height: number } | null = null
  /**
   * The painting tools' brushes (28.5): the brush's and the eraser's own
   * settings, the presets they came from, and the symmetry both paint with.
   * Tool state, not the document's.
   */
  brushes: BrushToolState = loadToolState()
  /** A stroke being painted (28.5; `painting.ts`). */
  stroke: PaintSession | null = null
  /** The retouching tools' state (28.7; `retouch/toolState.ts`). */
  retouch: RetouchToolState = loadRetouchState()
  /** The panel's "Set source" was pressed: the next click on the picture sets the clone source. */
  cloneArmed = false
  /** Show the picture without its adjustment layers: the "before" of a before/after (28.8). */
  beforeAdjustments = false
  /** Show where the picture clips at black or white (28.8). */
  clipWarnings = false
  /** The soft proof's setup (28.10): a way of looking, kept for the project on this machine, never in the document. */
  proof: ProofState = DEFAULT_PROOF
  /** The last frame drew a filtered layer from a proxy — its filters at a reduced resolution (28.9). */
  filterProxy = false
  /** A long whole-image operation under way, and how far it has got (28.15): shown on the canvas. */
  busy: { fraction: number } | null = null
  /** Curves' on-canvas adjustment: a drag on the picture moves this layer's curve, on this channel (28.8). */
  targetedCurves: { layerId: string; channel: 'master' | 'red' | 'green' | 'blue' } | null = null
  /**
   * Layers whose mask, not their pixels, is what the tools edit (28.4). View
   * state, like the layer selection: not the document's, not an undo step, and
   * gone with the mask.
   */
  private readonly maskTargets = new Set<string>()
  /** The step a run of changes is merged into: a dragged slider is one undo step. */
  private lastMerge: { key: string; entryId: string; at: number } | null = null
  /** Where the last stroke ended: Shift-click draws a straight line from there. */
  lastStrokeEnd: { x: number; y: number } | null = null
  /** Pointer-to-mark latencies measured on screen, ms (the 25.7 budget's samples), newest last. */
  readonly latency: number[] = []
  /** Who draws frames: told when a frame is wanted without anything a panel shows having changed. */
  private readonly frameListeners = new Set<() => void>()

  private session: CreativeSession<ForgePayload> | null = null
  /** The image as everybody has it (45.1); null until it is open, and with nowhere to share it. */
  private shared: SharedImage | null = null
  /** What the status bar says of it. */
  collaboration: CollaborationStatus | null = null
  private payloadValue: ForgePayload | null = null
  private previewValue: ForgePayload | null = null
  private readonly listeners = new Set<() => void>()
  private version = 0
  /** Moves with the document, the layer selection and the colours — not with the view. */
  private panelVersionValue = 0
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private tilesTimer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  private savedVersion = 0
  private disposed = false
  private readonly unasked = savesWhenAsked(() => (this.saving || this.autosave.dirtySince !== null ? this.saveNow() : undefined))
  private suspended = false
  private fitted = false
  private readonly docs: CreativeDocumentStore
  private readonly tileStorage: StorageProvider | null
  /** An editor given its own stores is a job of its own — an export, a test — not the image people have open. */
  private readonly isShared: boolean
  private readonly now: () => number
  private readonly origin: string
  private readonly unsubscribeTiles: () => void

  constructor(
    readonly projectId: string,
    options: EditorOptions = {},
  ) {
    this.docs = options.store ?? creativeDocuments
    this.now = options.now ?? (() => Date.now())
    this.origin = options.origin ?? 'local'
    this.isShared = options.storage === undefined && !options.store
    this.tileStorage = options.storage === undefined ? defaultStorage : options.storage
    this.store = new TileStore({ storage: this.tileStorage, budgetBytes: options.tileBudget })
    this.pyramid = new MipPyramid(this.store)
    this.unsubscribeTiles = this.store.subscribe(() => this.tilesArrived())
    this.proof = readProof(projectId)
  }

  /* ---------------------------------------------------------------- */
  /* Observing                                                         */
  /* ---------------------------------------------------------------- */

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  getVersion(): number {
    return this.version
  }

  /**
   * Change the brush or the eraser (a panel, a key, the options bar). A
   * change to the settings leaves the preset they came from named, as the
   * reference editors do, until another preset is chosen.
   */
  setBrush(tool: PaintTool, change: Partial<BrushSettings>, preset?: string): void {
    const current = this.brushes[tool]
    const next = { ...this.brushes, [tool]: { ...current, ...change } }
    this.brushes = preset ? withPresetId(next, tool, preset) : next
    saveToolState(this.brushes)
    this.emit()
  }

  /** Change the numbers that are a painting tool's own (28.6): a blur's strength, a dodge's range, a mixer's wetness. */
  setToolOptions(change: Partial<ToolOptions>): void {
    this.brushes = { ...this.brushes, options: checkOptions({ ...this.brushes.options, ...change }) }
    saveToolState(this.brushes)
    this.emit()
  }

  setSymmetry(symmetry: Symmetry, radial = this.brushes.radial): void {
    this.brushes = { ...this.brushes, symmetry, radial: Math.min(32, Math.max(2, Math.round(radial))) }
    saveToolState(this.brushes)
    this.emit()
  }

  /** Change the retouching tools' state (a panel, the options bar, a click that sets a source). */
  setRetouch(change: Partial<RetouchToolState>): void {
    this.retouch = { ...this.retouch, ...change }
    saveRetouchState(this.retouch)
    this.emit()
  }

  /** Change one clone source (the one in use when no index is given). */
  setCloneSlot(change: Partial<CloneSlot>, index = this.retouch.slot): void {
    const slots = this.retouch.slots.map((s, i) => (i === index ? { ...s, ...change } : s))
    this.setRetouch({ slots })
  }

  /**
   * Insert a layer made elsewhere — a retouch's new layer with its pixels —
   * above the active one's place, make it active: one step.
   */
  insertLayer(layer: ForgeLayer, label: string): boolean {
    return this.insertLayers([layer], label)
  }

  /** Insert several layers made elsewhere as one step; the last becomes active. */
  insertLayers(layers: readonly ForgeLayer[], label: string): boolean {
    const p = this.payloadValue
    const last = layers[layers.length - 1]
    if (!p || !last || !this.canEdit) return false
    const ok = this.apply(batch([{ op: 'insert', objects: layers }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: last.id } }]), label)
    if (ok) this.selectedLayers = new Set([last.id])
    return ok
  }

  /** Where a new layer above the active one goes: its parent and its order. */
  placeAboveActive(): { parentId: string | null; order: string } {
    return this.insertionPoint()
  }

  /** The painting tool the panels edit — the one last chosen. */
  setPaintTarget(target: PaintTool): void {
    if (this.brushes.target === target) return
    this.brushes = { ...this.brushes, target }
    saveToolState(this.brushes)
    this.emit()
  }

  /** Ask for a frame — a stroke grew — without telling the panels anything changed. */
  requestFrame(): void {
    for (const fn of [...this.frameListeners]) fn()
  }

  onFrameRequest(fn: () => void): () => void {
    this.frameListeners.add(fn)
    return () => void this.frameListeners.delete(fn)
  }

  /** One pointer-to-mark latency, ms; the newest 500 are kept. */
  recordLatency(ms: number): void {
    this.latency.push(ms)
    if (this.latency.length > 500) this.latency.splice(0, this.latency.length - 500)
  }

  /** Abandon a stroke in progress: its temporary tiles go and nothing is written. */
  abandonStroke(): void {
    const s = this.stroke
    if (!s) return
    for (const [key, id] of Object.entries(s.preview)) if (id !== s.original[key]) this.store.dropTemp(id)
    this.stroke = null
    this.setPreview(null)
  }

  /**
   * Tiles arriving from storage change what can be drawn, so each asks for a
   * frame; frames are one per display refresh however many ask. The panels hear
   * of it a few times a second: an image at the raster target brings thousands
   * of tiles, and the whole workbench rendering for each was most of the cost of
   * opening one (28.15), and enough nested renders for React to call it a loop.
   */
  private tilesArrived(): void {
    this.requestFrame()
    if (this.tilesTimer) return
    this.tilesTimer = setTimeout(() => {
      this.tilesTimer = null
      if (!this.disposed) this.emit(true)
    }, TILES_NOTICE_MS)
  }

  /** Say that something a helper module changed (a transform, a tool's state) should be drawn. */
  touch(viewOnly = false): void {
    this.emit(viewOnly)
  }

  /** What a panel re-renders on: everything except panning and zooming. */
  panelVersion(): number {
    return this.panelVersionValue
  }

  protected emit(viewOnly = false): void {
    if (!viewOnly) this.shared?.notice()
    this.version++
    if (!viewOnly) this.panelVersionValue++
    for (const fn of [...this.listeners]) fn()
  }

  /** The committed document. */
  get payload(): ForgePayload | null {
    return this.payloadValue
  }

  /** What to draw: the preview of a gesture in progress, or the document. */
  get shown(): ForgePayload | null {
    const base = this.previewValue ?? this.payloadValue
    return base && this.beforeAdjustments ? withoutAdjustments(base) : base
  }

  /** Before/after: hold to see the picture without its adjustments. A view, not an edit. */
  setBeforeAdjustments(before: boolean): void {
    if (this.beforeAdjustments === before) return
    this.beforeAdjustments = before
    this.emit()
  }

  setTargetedCurves(target: { layerId: string; channel: 'master' | 'red' | 'green' | 'blue' } | null): void {
    this.targetedCurves = target
    this.emit()
  }

  setClipWarnings(on: boolean): void {
    if (this.clipWarnings === on) return
    this.clipWarnings = on
    this.emit()
  }

  /** Change the soft proof: what the screen shows, and nothing else — it is not a step and not in the file. */
  setProof(change: Partial<ProofState>): void {
    const next = { ...this.proof, ...change }
    if (JSON.stringify(next) === JSON.stringify(this.proof)) return
    this.proof = next
    writeProof(this.projectId, next)
    this.emit()
  }

  /**
   * Apply an update that may continue the previous one — the same key, a
   * moment later, nothing in between: then the two are one step, from where
   * the first began to where this one ends. A slider dragged through a
   * hundred values is one undo, as everywhere.
   */
  applyMerging(patch: ForgePatch, label: string, key: string): boolean {
    const top = this.history.past[this.history.past.length - 1]
    const now = this.now()
    let next = patch
    if ((patch.op === 'update' || patch.op === 'doc') && top && this.lastMerge && this.lastMerge.key === key && this.lastMerge.entryId === top.id && now - this.lastMerge.at < 1500 && !this.history.future.length) {
      const prev = top.patch as ForgePatch
      if (prev.op === 'update' && patch.op === 'update') {
        this.history = { past: this.history.past.slice(0, -1), future: this.history.future }
        this.releaseEntries([top])
        next = { op: 'update', before: prev.before, after: patch.after }
      } else if (prev.op === 'doc' && patch.op === 'doc') {
        // typing into a field (28.12's metadata): the letters of one word are one step
        this.history = { past: this.history.past.slice(0, -1), future: this.history.future }
        this.releaseEntries([top])
        next = { op: 'doc', before: prev.before, after: patch.after }
      }
    }
    const ok = this.apply(next, label)
    const added = this.history.past[this.history.past.length - 1]
    this.lastMerge = ok && added ? { key, entryId: added.id, at: now } : null
    return ok
  }

  /** The next merging change starts a step of its own. */
  breakMerge(): void {
    this.lastMerge = null
  }

  /**
   * Show a gesture's preview instead of the document. `quiet` replaces it
   * without announcing a change: what a frame does to itself as it is drawn.
   */
  setPreview(payload: ForgePayload | null, quiet = false): void {
    this.previewValue = payload
    if (!quiet) this.emit()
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

  get isSuspended(): boolean {
    return this.suspended
  }

  /* ---------------------------------------------------------------- */
  /* Opening and saving                                                */
  /* ---------------------------------------------------------------- */

  /**
   * Open an image by id, or make a new one. A new image is written before it
   * is shown, so it is a project citizen — listed, reopenable — from its
   * first frame.
   */
  async open(
    documentId?: string,
    names: { title?: string; layer?: string } = {},
    options: {
      create?: boolean
      image?: Partial<NewDocumentOptions>
      initial?: ForgePayload
      /** An imported image (28.12): makes the new document, its pixels interned into this editor's tiles. */
      imported?: (store: TileStore) => Promise<ForgePayload>
    } = {},
  ): Promise<void> {
    const started = typeof performance !== 'undefined' ? performance.now() : 0
    try {
      let id = documentId
      if (!id && !options.create) {
        const existing = (await this.docs.listProject(this.projectId)).filter((m) => m.kind === FORGE_DOCUMENT_KIND)
        id = existing[0]?.id
      }
      const result = id
        ? await CreativeSession.open(id, { store: this.docs })
        : await CreativeSession.create(
            { kind: FORGE_DOCUMENT_KIND, modeId: FORGE_MODE_ID, projectId: this.projectId, title: names.title ?? 'Untitled image', payloadSchema: FORGE_PAYLOAD_SCHEMA },
            { store: this.docs, now: this.now() },
          )
      if (this.disposed) return
      if (!result.ok) {
        const r = result.refusal
        this.phase = r.reason === 'newer-payload' || r.reason === 'newer-envelope' ? { kind: 'refused', reason: 'newer', message: r.reason } : { kind: 'refused', reason: 'missing', message: r.reason }
        this.emit()
        return
      }
      this.session = result.session as CreativeSession<ForgePayload>
      this.session.activate()
      this.store.setNamespace(this.session.meta.id)
      // the project's library of files is loaded, so a linked file's status can be answered (25.5): a drawing does the same when it opens
      void creativeAssets.activate(this.projectId).catch(() => undefined)
      let payload = this.session.payload
      if (!id) {
        payload = options.imported ? await options.imported(this.store) : (options.initial ?? createDocument({ width: 1920, height: 1080, backgroundName: names.layer, ...(options.image ?? this.pendingImage ?? {}) }))
        if (this.disposed) return
        this.pendingImage = null
        this.session.commit(payload)
      } else {
        // what the stored document names is in storage: known, loaded when drawn
        this.store.adoptStored(documentTileIds(payload))
      }
      this.payloadValue = payload
      this.selectedLayers = new Set(payload.activeLayerId ? [payload.activeLayerId] : [])
      if (!id) {
        // the tiles a new image was made with (an import) are written with it
        this.store.retain([])
        await this.saveNow()
      }
      if (this.disposed) return
      this.openedInMs = typeof performance !== 'undefined' ? performance.now() - started : 0
      this.phase = { kind: 'ready' }
      this.share(payload)
      this.fitted = false
      this.fitIfReady()
      this.emit()
    } catch (error) {
      if (this.disposed) return
      this.phase = {
        kind: 'refused',
        reason: error instanceof ForgeLoadError || error instanceof DamagedPayloadError ? 'corrupt' : 'missing',
        message: (error as Error)?.message ?? 'unknown',
      }
      this.emit()
    }
  }

  /** Who else has the image open (45.1). */
  get peers(): readonly CreativePeer[] {
    return this.shared?.peers ?? []
  }

  /** Join the image's shared state: what is on screen is this device's copy until the others' arrives. */
  private share(opened: ForgePayload): void {
    const id = this.session?.meta.id
    if (!id || !this.isShared) return
    this.shared = shareImage(
      {
        projectId: this.projectId,
        documentId: id,
        store: this.store,
        storage: this.tileStorage,
        // inside a smart object, or while a gesture is deciding, what others do waits
        current: () => (this.outer || this.previewValue || this.stroke || this.transform || this.floating || this.smartMove ? null : this.payloadValue),
        take: (next) => this.setPayload(next),
        onStatus: (status) => {
          this.collaboration = status
          if (!this.disposed) this.emit(true)
        },
        onPeers: () => {
          if (!this.disposed) this.emit(true)
        },
      },
      opened,
      this.session?.meta.sync?.stateVector,
    )
  }

  /** Name the image (its tab, the project's lists). The envelope's: not an undo step. */
  renameImage(title: string): boolean {
    const name = title.trim()
    if (!this.session || !name || name === this.session.meta.title) return false
    this.session.rename(name)
    this.emit()
    void this.saveNow()
    return true
  }

  /**
   * Write the image: its tiles first, then the envelope and payload — so a
   * stored payload never names a tile that is not stored — then let go of
   * the tiles nothing names any more.
   */
  saveNow(): Promise<void> {
    if (this.saving) return this.saving.then(() => (this.autosave.dirtySince !== null ? this.saveNow() : undefined))
    const run = (async () => {
      const session = this.session
      // inside a smart object's content, the image is what is written; the content is written when it is returned
      const payload = this.outer?.payload ?? this.payloadValue
      if (!session || !payload) return
      if (this.saveTimer) clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.autosave = { ...this.autosave, save: { state: 'saving' } }
      this.emit()
      const changedAt = this.autosave.lastChangeAt
      try {
        const ids = documentTileIds(payload)
        // the content's tiles are written too, so a long session inside it does not hold them all in memory
        if (this.outer && this.payloadValue) for (const id of documentTileIds(this.payloadValue)) ids.add(id)
        const persisted = await this.store.persist(ids)
        if (persisted.lost.length) this.notice = { kind: 'tilesLost', detail: String(persisted.lost.length) }
        session.commit(payload)
        // what the shared state had seen of it, so another device can tell what it has not
        if (this.shared?.doc) session.recordSync(stateVectorOf(this.shared.doc))
        await session.save(this.now())
        this.savedVersion++
        // a change made while the save was being written keeps the document dirty
        this.autosave = this.autosave.lastChangeAt !== changedAt ? markChanged(markSaved(this.savedVersion, this.now()), this.now()) : markSaved(this.savedVersion, this.now())
        await this.collectGarbage()
        this.afterSave?.()
      } catch (error) {
        const quota = (error as { name?: string })?.name === 'QuotaExceededError'
        this.autosave = quota ? markQuota(this.autosave) : markFailed(this.autosave, (error as Error)?.message ?? 'save failed', this.now())
      }
      this.emit()
    })()
    this.saving = run.finally(() => {
      this.saving = null
    })
    return this.saving
  }

  /** Let go of tiles nothing names: not the document, not its history, not the preview. */
  private async collectGarbage(): Promise<void> {
    const keep = this.payloadValue ? documentTileIds(this.payloadValue) : new Set<string>()
    if (this.previewValue) for (const id of documentTileIds(this.previewValue)) keep.add(id)
    // inside a smart object's content, the image it is in is still the document
    if (this.outer) for (const id of documentTileIds(this.outer.payload)) keep.add(id)
    await this.store.collect(keep)
  }

  private scheduleSave(): void {
    if (this.disposed || !this.session) return
    if (this.saveTimer) clearTimeout(this.saveTimer)
    // a lot of pixels held only here: save now, so they can be let go
    if (this.store.unsavedBytes > SAVE_EARLY_BYTES) {
      void this.saveNow()
      return
    }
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
    // work inside a smart object is returned to the image before it can be left: it is written nowhere else
    if (this.outer) await this.finishSmartEdit()
    this.suspended = true
    this.shared?.present(false)
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
  }

  resume(): void {
    if (this.disposed || !this.suspended) return
    this.suspended = false
    this.shared?.present(true)
    this.emit()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    if (this.outer) await this.finishSmartEdit()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    if (this.saving) await this.saving
    this.disposed = true
    this.unasked()
    this.shared?.release()
    this.shared = null
    if (this.tilesTimer) clearTimeout(this.tilesTimer)
    this.abandonStroke()
    this.frameListeners.clear()
    this.unsubscribeTiles()
    if (this.session?.state === 'active') this.session.deactivate()
    this.store.dispose()
    this.pyramid.clear()
    this.listeners.clear()
  }

  /* ---------------------------------------------------------------- */
  /* Status                                                            */
  /* ---------------------------------------------------------------- */

  persistence(): StatusSnapshot['persistence'] {
    const s = statusSlotState(this.autosave)
    if (s === 'saved') return { state: 'saved', version: this.savedVersion }
    return { state: s }
  }

  /** Tiles the document names that could not be read: what "damaged" means for an image. */
  health(): { errors: number; warnings: number } {
    const p = this.payloadValue
    if (!p) return { errors: 0, warnings: 0 }
    let missing = 0
    for (const id of documentTileIds(p)) if (this.store.isMissing(id)) missing++
    return { errors: missing, warnings: 0 }
  }

  /* ---------------------------------------------------------------- */
  /* Edits                                                             */
  /* ---------------------------------------------------------------- */

  get canEdit(): boolean {
    return this.phase.kind === 'ready' && !!this.payloadValue && !this.disposed
  }

  /** What an entry keeps alive that the document does not name: the cost undo pays for it. */
  private entryBytes(patch: ForgePatch, after: ForgePayload): number {
    const named = documentTileIds(after)
    let bytes = 0
    for (const id of patchTileIds(patch)) {
      if (named.has(id)) continue
      const info = parseTileId(id)
      if (info) bytes += TILE * TILE * info.channels * (info.depth === 16 ? 2 : 1)
    }
    return bytes
  }

  /**
   * The one way an edit enters: applied, held in the history with what it
   * keeps alive, marked for saving. Returns false when nothing was applied.
   */
  apply(patch: ForgePatch | null, label: string): boolean {
    const payload = this.payloadValue
    if (!patch || !payload || !this.canEdit) return false
    const next = applyForgePatch(payload, patch)
    if (next === payload) return false
    const ids = patchTileIds(patch)
    this.store.retain(ids)
    const entry = newEntry(label, patch, invertForgePatch(patch), [...touchedLayers(patch)], this.origin)
    const { state, dropped } = commitCosted(this.history, entry, this.entryBytes(patch, next))
    this.history = state
    this.releaseEntries(dropped)
    this.setPayload(next)
    return true
  }

  private releaseEntries(entries: readonly HistoryEntry[]): void {
    for (const e of entries) this.store.release(patchTileIds(e.patch as ForgePatch))
  }

  private setPayload(next: ForgePayload): void {
    this.payloadValue = next
    this.previewValue = null
    if (!this.outer) this.session?.commit(next)
    // the selection keeps only layers that still exist
    const kept = [...this.selectedLayers].filter((id) => next.tree.objects[id])
    if (kept.length !== this.selectedLayers.size) this.selectedLayers = new Set(kept)
    if (next.activeLayerId && !next.tree.objects[next.activeLayerId]) this.payloadValue = { ...next, activeLayerId: null }
    this.autosave = markChanged(this.autosave, this.now())
    this.scheduleSave()
    this.emit()
  }

  get canUndo(): boolean {
    return !!nextUndo(this.history, this.origin)
  }

  get canRedo(): boolean {
    return !!nextRedo(this.history, this.origin)
  }

  private replay(patch: ForgePatch): ForgePayload {
    return (this.shared ? applyShared : applyForgePatch)(this.payloadValue as ForgePayload, patch)
  }

  undo(): boolean {
    if (!this.canEdit) return false
    this.abandonStroke()
    const step = undoHistory(this.history, this.origin)
    if (!step) return false
    this.history = step.state
    this.setPayload(this.replay(step.entry.inverse as ForgePatch))
    return true
  }

  redo(): boolean {
    if (!this.canEdit) return false
    this.abandonStroke()
    const step = redoHistory(this.history, this.origin)
    if (!step) return false
    this.history = step.state
    this.setPayload(this.replay(step.entry.patch as ForgePatch))
    return true
  }

  /** Under critical memory: keep only the newest steps. Returns how many were dropped. */
  trimHistory(keep: number): number {
    const { state, dropped } = trimTo(this.history, this.origin, keep)
    if (!dropped.length) return 0
    this.history = state
    this.releaseEntries(dropped)
    this.emit()
    return dropped.length
  }

  /** Under pressure: tiles and mip levels that can come back are let go; a save makes the rest evictable. */
  relieve(critical: boolean): void {
    this.pyramid.clear()
    if (critical) {
      this.store.relieve()
      if (this.store.unsavedBytes > 0) void this.saveNow()
    } else this.store.evict(this.store.budgetBytes / 2)
  }

  /* ---------------------------------------------------------------- */
  /* Layers                                                            */
  /* ---------------------------------------------------------------- */

  get activeLayerId(): string | null {
    return this.payloadValue?.activeLayerId ?? null
  }

  get activeLayer(): ForgeLayer | null {
    const p = this.payloadValue
    return p && p.activeLayerId ? (p.tree.objects[p.activeLayerId] ?? null) : null
  }

  /** Select layers in the panel; the last one named becomes the active layer. Not an undo step. */
  selectLayers(ids: readonly string[]): void {
    const p = this.payloadValue
    if (!p) return
    const valid = ids.filter((id) => p.tree.objects[id])
    this.selectedLayers = new Set(valid)
    const active = valid[valid.length - 1] ?? p.activeLayerId
    if (active !== p.activeLayerId) {
      this.payloadValue = { ...p, activeLayerId: active ?? null }
      if (!this.outer) this.session?.commit(this.payloadValue)
    }
    this.emit()
  }

  private layerCount(prefix: 'layer' | 'group'): number {
    const p = this.payloadValue
    if (!p) return 1
    return Object.values(p.tree.objects).filter((o) => (prefix === 'group' ? isGroupLayer(o) : isPixelLayer(o))).length + 1
  }

  /** Where a new layer goes: above the active one, in its group. */
  private insertionPoint(): { parentId: string | null; order: string } {
    const p = this.payloadValue as ForgePayload
    const active = this.activeLayer
    const parentId = active ? (isGroupLayer(active) && !active.domain.collapsed ? active.id : active.parentId) : null
    const below = active && active.parentId === parentId ? active.id : null
    return { parentId, order: orderAbove(p.tree, below, parentId) }
  }

  addPixelLayer(name?: string, tiles: TileMap = {}): string | null {
    if (!this.canEdit) return null
    const { parentId, order } = this.insertionPoint()
    const layer = newLayer(name ?? this.text.layerName(this.layerCount('layer')), pixelDomain(tiles), order, parentId)
    const p = this.payloadValue as ForgePayload
    const ok = this.apply(batch([{ op: 'insert', objects: [layer] }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: layer.id } }]), this.text.newLayer)
    if (ok) this.selectedLayers = new Set([layer.id])
    return ok ? layer.id : null
  }

  addGroup(): string | null {
    if (!this.canEdit) return null
    const { parentId, order } = this.insertionPoint()
    const group = newLayer(this.text.groupName(this.layerCount('group')), groupDomain(), order, parentId)
    const p = this.payloadValue as ForgePayload
    const ok = this.apply(batch([{ op: 'insert', objects: [group] }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: group.id } }]), this.text.newGroup)
    if (ok) this.selectedLayers = new Set([group.id])
    return ok ? group.id : null
  }

  /** The selected layers, without those inside another selected one (a group carries its children). */
  selectedTop(): ForgeLayer[] {
    const p = this.payloadValue
    if (!p) return []
    const ids = new Set(this.selectedLayers.size ? this.selectedLayers : p.activeLayerId ? [p.activeLayerId] : [])
    const out: ForgeLayer[] = []
    for (const id of ids) {
      const layer = p.tree.objects[id]
      if (!layer) continue
      let parent = layer.parentId
      let inside = false
      while (parent) {
        if (ids.has(parent)) inside = true
        parent = p.tree.objects[parent]?.parentId ?? null
      }
      if (!inside) out.push(layer)
    }
    return out
  }

  subtreeOf(id: string): ForgeLayer[] {
    const p = this.payloadValue as ForgePayload
    const out: ForgeLayer[] = []
    const visit = (lid: string) => {
      const layer = p.tree.objects[lid]
      if (!layer) return
      out.push(layer)
      for (const child of childrenBottomUp(p.tree, lid)) visit(child.id)
    }
    visit(id)
    return out
  }

  deleteLayers(ids?: readonly string[]): boolean {
    if (!this.canEdit) return false
    const p = this.payloadValue as ForgePayload
    const targets = ids ? ids.map((id) => p.tree.objects[id]).filter((l): l is ForgeLayer => !!l) : this.selectedTop()
    if (!targets.length) return false
    // the last layer of an image stays: an image with no layers has nothing to show or paint on
    const all = new Set(targets.flatMap((t) => this.subtreeOf(t.id).map((l) => l.id)))
    if (all.size >= Object.keys(p.tree.objects).length) return false
    const removed = targets.flatMap((t) => this.subtreeOf(t.id))
    const survivors = stackTopDown(p.tree).map((e) => e.layer).filter((l) => !all.has(l.id))
    const nextActive = survivors.find((l) => isPixelLayer(l))?.id ?? survivors[0]?.id ?? null
    return this.apply(batch([{ op: 'remove', objects: removed }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: nextActive } }]), this.text.deleteLayers)
  }

  duplicateLayers(): boolean {
    if (!this.canEdit) return false
    const p = this.payloadValue as ForgePayload
    const targets = this.selectedTop()
    if (!targets.length) return false
    const inserted: ForgeLayer[] = []
    let lastTop: string | null = null
    for (const t of targets) {
      const idMap = new Map<string, string>()
      const subtree = this.subtreeOf(t.id)
      for (const l of subtree) idMap.set(l.id, newLayer(l.name, l.domain, l.order).id)
      for (const l of subtree) {
        const copy: ForgeLayer = {
          ...l,
          id: idMap.get(l.id) as string,
          parentId: l.id === t.id ? t.parentId : (idMap.get(l.parentId as string) ?? l.parentId),
          order: l.id === t.id ? orderAbove(p.tree, t.id, t.parentId) : l.order,
          name: l.id === t.id ? this.text.copyName(l.name) : l.name,
        }
        inserted.push(copy)
      }
      lastTop = idMap.get(t.id) as string
    }
    const ok = this.apply(batch([{ op: 'insert', objects: inserted }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: lastTop } }]), this.text.duplicate)
    if (ok && lastTop) this.selectedLayers = new Set([lastTop])
    return ok
  }

  /** Change layers' fields in one step: name, flags, or domain fields. */
  updateLayers(ids: readonly string[], change: (layer: ForgeLayer) => ForgeLayer | null, label: string): boolean {
    if (!this.canEdit) return false
    const p = this.payloadValue as ForgePayload
    const before: ForgeLayer[] = []
    const after: ForgeLayer[] = []
    for (const id of ids) {
      const layer = p.tree.objects[id]
      if (!layer) continue
      const next = change(layer)
      if (!next || next === layer) continue
      before.push(layer)
      after.push(next)
    }
    if (!after.length) return false
    return this.apply({ op: 'update', before, after }, label)
  }

  renameLayer(id: string, name: string): boolean {
    const n = name.trim()
    if (!n) return false
    return this.updateLayers([id], (l) => (l.name === n ? null : { ...l, name: n }), this.text.rename)
  }

  setHidden(ids: readonly string[], hidden: boolean): boolean {
    return this.updateLayers(ids, (l) => (l.flags.hidden === hidden ? null : { ...l, flags: { ...l.flags, hidden } }), this.text.visibility)
  }

  setLocked(ids: readonly string[], locked: boolean): boolean {
    return this.updateLayers(ids, (l) => (l.flags.locked === locked ? null : { ...l, flags: { ...l.flags, locked } }), this.text.lock)
  }

  setLayerDomain(ids: readonly string[], change: Partial<{ blend: RasterBlendMode | GroupBlendMode; opacity: number; fill: number; clip: boolean; locks: ForgeLayerDomain['locks']; collapsed: boolean }>): boolean {
    return this.updateLayers(
      ids,
      (l) => {
        const d = l.domain
        const next = { ...d, ...change } as ForgeLayerDomain
        // a pixel layer cannot pass through: that is a group's
        if (d.type !== 'forge.group' && next.blend === 'pass-through') return null
        if ('collapsed' in change && d.type !== 'forge.group') return null
        const same = Object.keys(change).every((k) => JSON.stringify((d as unknown as Record<string, unknown>)[k]) === JSON.stringify((next as unknown as Record<string, unknown>)[k]))
        return same ? null : { ...l, domain: next }
      },
      this.text.layerProps,
    )
  }

  /** What the tools edit on a layer: its mask, when it has one and the mask was chosen; else its pixels. */
  activeTarget(id: string | null = this.activeLayerId): 'content' | 'mask' {
    const layer = id ? this.payloadValue?.tree.objects[id] : undefined
    return layer?.domain.mask && this.maskTargets.has(layer.id) ? 'mask' : 'content'
  }

  /** Choose what the tools edit on a layer. False when there is no such mask, or it already is. */
  setEditTarget(target: 'content' | 'mask', id: string | null = this.activeLayerId): boolean {
    const layer = id ? this.payloadValue?.tree.objects[id] : undefined
    if (!layer || (target === 'mask' && !layer.domain.mask)) return false
    if ((target === 'mask') === this.maskTargets.has(layer.id)) return false
    if (target === 'mask') this.maskTargets.add(layer.id)
    else this.maskTargets.delete(layer.id)
    this.emit()
    return true
  }

  /** The other one: the key that swaps between a layer and its mask. */
  toggleEditTarget(id: string | null = this.activeLayerId): boolean {
    return this.setEditTarget(this.activeTarget(id) === 'mask' ? 'content' : 'mask', id)
  }

  /** Can this layer's mask be painted: it has one, and the layer is neither locked nor hidden. */
  canPaintMask(id: string | null = this.activeLayerId): boolean {
    const p = this.payloadValue
    const layer = p && id ? p.tree.objects[id] : undefined
    if (!p || !layer?.domain.mask || !this.canEdit) return false
    // a path cannot be painted on: it is rasterised first, as a step of its own
    if (layer.domain.mask.vector) return false
    const flags = effectiveFlags(p.tree, layer.id)
    return !flags.locked && !flags.hidden
  }

  /** Is this layer's content editable: it exists, is a pixel layer, and nothing locks it. */
  canPaint(id: string | null = this.activeLayerId): boolean {
    const p = this.payloadValue
    if (!p || !id) return false
    const layer = p.tree.objects[id]
    if (!isPixelLayer(layer)) return false
    const flags = effectiveFlags(p.tree, id)
    return !flags.locked && !flags.hidden && !layer.domain.locks.pixels
  }

  /**
   * Move layers in the stack, as the panel's drag or a nudge does: before,
   * after or inside a target, in the panel's terms (top first). Refuses a
   * group dropped into itself.
   */
  moveLayers(ids: readonly string[], targetId: string, position: 'above' | 'below' | 'inside'): boolean {
    if (!this.canEdit) return false
    const p = this.payloadValue as ForgePayload
    const target = p.tree.objects[targetId]
    if (!target) return false
    const moving = ids.map((id) => p.tree.objects[id]).filter((l): l is ForgeLayer => !!l && l.id !== targetId)
    if (!moving.length) return false
    // nothing may move into its own subtree
    for (const m of moving) {
      let cur: string | null = position === 'inside' ? target.id : target.parentId
      while (cur) {
        if (cur === m.id) return false
        cur = p.tree.objects[cur]?.parentId ?? null
      }
    }
    if (position === 'inside' && !isGroupLayer(target)) return false
    const parentId = position === 'inside' ? target.id : target.parentId
    const movingIds = new Set(moving.map((m) => m.id))
    const siblings = childrenBottomUp(p.tree, parentId).filter((s) => !movingIds.has(s.id))
    // panel "above" is stack "after"
    let lo: string | null
    let hi: string | null
    if (position === 'inside') {
      lo = siblings.length ? siblings[siblings.length - 1].order : null
      hi = null
    } else {
      const i = siblings.findIndex((s) => s.id === target.id)
      if (position === 'above') {
        lo = target.order
        hi = siblings[i + 1]?.order ?? null
      } else {
        lo = siblings[i - 1]?.order ?? null
        hi = target.order
      }
    }
    // the moving layers keep their own order among themselves, bottom first
    const ordered = [...moving].sort((a, b) => stackIndex(p, a.id) - stackIndex(p, b.id))
    const after: ForgeLayer[] = []
    let prev = lo
    for (const m of ordered) {
      const order = orderBetween(prev, hi)
      after.push({ ...m, parentId, order })
      prev = order
    }
    return this.apply({ op: 'update', before: moving, after }, this.text.reorder)
  }

  /** One step up or down the stack, among siblings. */
  nudgeLayers(direction: 'up' | 'down'): boolean {
    const p = this.payloadValue
    const layer = this.activeLayer
    if (!p || !layer) return false
    const siblings = childrenBottomUp(p.tree, layer.parentId)
    const i = siblings.findIndex((s) => s.id === layer.id)
    const target = direction === 'up' ? siblings[i + 1] : siblings[i - 1]
    if (!target) return false
    return this.moveLayers([layer.id], target.id, direction === 'up' ? 'above' : 'below')
  }

  groupSelected(): string | null {
    if (!this.canEdit) return null
    const p = this.payloadValue as ForgePayload
    const targets = this.selectedTop()
    if (!targets.length) return null
    const parentId = targets[0].parentId
    if (targets.some((t) => t.parentId !== parentId)) return null
    const topmost = [...targets].sort((a, b) => stackIndex(p, b.id) - stackIndex(p, a.id))[0]
    const group = newLayer(this.text.groupName(this.layerCount('group')), groupDomain(), orderAbove(p.tree, topmost.id, parentId), parentId)
    const ordered = [...targets].sort((a, b) => stackIndex(p, a.id) - stackIndex(p, b.id))
    let prev: string | null = null
    const moved = ordered.map((t) => {
      const order = orderBetween(prev, null)
      prev = order
      return { ...t, parentId: group.id, order }
    })
    const ok = this.apply(batch([{ op: 'insert', objects: [group] }, { op: 'update', before: targets, after: moved }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: group.id } }]), this.text.group)
    if (ok) this.selectedLayers = new Set([group.id])
    return ok ? group.id : null
  }

  ungroup(id: string | null = this.activeLayerId): boolean {
    if (!this.canEdit || !id) return false
    const p = this.payloadValue as ForgePayload
    const group = p.tree.objects[id]
    if (!isGroupLayer(group)) return false
    const kids = childrenBottomUp(p.tree, group.id)
    const siblings = childrenBottomUp(p.tree, group.parentId)
    const i = siblings.findIndex((s) => s.id === group.id)
    const lo = siblings[i - 1]?.order ?? null
    const hi = group.order
    let prev = lo
    const moved = kids.map((k) => {
      const order = orderBetween(prev, hi)
      prev = order
      return { ...k, parentId: group.parentId, order }
    })
    const nextActive = moved[moved.length - 1]?.id ?? null
    return this.apply(batch([{ op: 'update', before: kids, after: moved }, { op: 'remove', objects: [group] }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: nextActive } }]), this.text.ungroup)
  }

  /** Add a mask to the active layer: white (reveal all) or black (hide all). */
  addMask(background: 0 | 1 = 1, id: string | null = this.activeLayerId): boolean {
    const ok = this.updateLayers(id ? [id] : [], (l) => (l.domain.mask ? null : { ...l, domain: { ...l.domain, mask: newMask(background) } }), this.text.addMask)
    // what is painted next is the mask: a layer given one is not about to have its pixels painted over
    if (ok && id) this.setEditTarget('mask', id)
    return ok
  }

  deleteMask(id: string | null = this.activeLayerId): boolean {
    const ok = this.updateLayers(id ? [id] : [], (l) => (l.domain.mask ? { ...l, domain: { ...l.domain, mask: null } } : null), this.text.deleteMask)
    if (ok && id) this.maskTargets.delete(id)
    return ok
  }

  /* ---------------------------------------------------------------- */
  /* Pixels across the whole document                                  */
  /* ---------------------------------------------------------------- */

  /** Load every tile a set of layers names, so a whole-layer operation can read them. */
  async ensureLayers(layers: readonly ForgeLayer[]): Promise<void> {
    const ids = new Set<string>()
    for (const l of layers) layerTileIds(l, ids)
    await this.store.ensure(ids)
  }

  private readonly intern = (px: TilePixels, depth: Depth, channels: 1 | 4) => this.store.intern(px, depth, channels)

  /**
   * Move a layer by whole pixels — the Move tool's commit. Exact: pixels are
   * copied, never resampled. A linked mask moves with it.
   */
  async moveLayerBy(id: string, dx: number, dy: number): Promise<boolean> {
    const p = this.payloadValue
    const layer = p?.tree.objects[id]
    if (!p || !layer || !(isPixelLayer(layer) || isSmartLayer(layer) || isShapeLayer(layer) || isTextLayer(layer)) || (!dx && !dy)) return false
    if (layer.domain.locks.position || effectiveFlags(p.tree, id).locked) return false
    // a smart object, a shape and a text are placed by a number: moving one reads and writes no pixel
    if (isSmartLayer(layer) || isShapeLayer(layer) || isTextLayer(layer)) return this.movePlacedBy(layer, Math.round(dx), Math.round(dy))
    await this.ensureLayers([layer])
    const bounds = boundsOf(p)
    const tiles = shiftMap(layer.domain.tiles, Math.round(dx), Math.round(dy), bounds, p.depth, 4, this.store, this.intern)
    if (!tiles) return false
    let mask = layer.domain.mask
    if (mask && mask.linked) {
      // a vector mask's path moves and its tiles are drawn from it again: sharp where moving the tiles would not be
      const followed = vectorFollows(this, mask, translation(Math.round(dx), Math.round(dy)))
      if (followed) mask = followed
      else {
        const bg = Math.round(mask.background * maxValue(p.depth))
        const moved = shiftMap(mask.tiles, Math.round(dx), Math.round(dy), bounds, p.depth, 1, this.store, this.intern, bg)
        if (!moved) return false
        mask = { ...mask, tiles: moved }
      }
    }
    const current = this.payloadValue?.tree.objects[id]
    if (!current || current !== layer) return false
    return this.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...layer.domain, tiles, mask } }] }, this.text.move)
  }

  /** A smart object, a shape or a text moved: its placement and its linked mask change, no pixel is read or written (28.3, 28.11). */
  private async movePlacedBy(layer: ForgeLayer, dx: number, dy: number): Promise<boolean> {
    const p = this.payloadValue as ForgePayload
    const d = layer.domain
    if (d.type !== 'forge.smart' && d.type !== 'forge.shape' && d.type !== 'forge.text') return false
    let mask = d.mask
    if (mask && mask.linked) {
      const followed = vectorFollows(this, mask, translation(dx, dy))
      if (followed) mask = followed
      else {
        await this.store.ensure(Object.values(mask.tiles))
        const bg = Math.round(mask.background * maxValue(p.depth))
        const moved = shiftMap(mask.tiles, dx, dy, boundsOf(p), p.depth, 1, this.store, this.intern, bg)
        if (!moved) return false
        mask = { ...mask, tiles: moved }
      }
    }
    if (this.payloadValue?.tree.objects[layer.id] !== layer) return false
    const moved: ForgeLayer['domain'] =
      d.type === 'forge.smart' ? { ...d, smart: moveSmart(d.smart, dx, dy), mask } : d.type === 'forge.shape' ? { ...d, shape: moveShape(d.shape, dx, dy), mask } : { ...d, text: moveText(d.text, dx, dy), mask }
    return this.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: moved }] }, this.text.move)
  }

  /**
   * Canvas size: the picture keeps every pixel's value; the canvas grows or
   * shrinks around it from `anchor`. A background that was one colour
   * everywhere stays one colour on the new canvas; everything else extends
   * transparent.
   */
  async resizeCanvas(width: number, height: number, anchor: CanvasAnchor | readonly [number, number] = [0.5, 0.5], bleed?: readonly [number, number, number, number], label?: string, keepSelection = true): Promise<boolean> {
    const p = this.payloadValue
    if (!p || !validSide(width) || !validSide(height)) return false
    if (width === p.canvas.width && height === p.canvas.height) return false
    const dx = Math.round((width - p.canvas.width) * anchor[0])
    const dy = Math.round((height - p.canvas.height) * anchor[1])
    const layers = Object.values(p.tree.objects)
    await this.ensureLayers(layers)
    const bounds = { x: 0, y: 0, width, height }
    const max = maxValue(p.depth)
    const objects: Record<string, ForgeLayer> = {}
    for (const layer of layers) {
      const d = layer.domain
      let next: ForgeLayer = layer
      if (d.type === 'forge.pixel') {
        const uniform = coversUniformly(d.tiles, p.canvas.width, p.canvas.height)
        const tiles = uniform ? uniformMap(width, height, uniform) : shiftMap(d.tiles, dx, dy, bounds, p.depth, 4, this.store, this.intern)
        if (!tiles) return false
        next = { ...next, domain: { ...d, tiles } }
      }
      // a smart object is moved by its matrix: its rendition is not in document space
      if (d.type === 'forge.smart') next = { ...next, domain: { ...d, smart: moveSmart(d.smart, dx, dy) } }
      // a shape and a text are placed by a number too (28.11)
      if (d.type === 'forge.shape') next = { ...next, domain: { ...d, shape: moveShape(d.shape, dx, dy) } }
      if (d.type === 'forge.text') next = { ...next, domain: { ...d, text: moveText(d.text, dx, dy) } }
      if (d.mask) {
        const followed = vectorFollows(this, d.mask, translation(dx, dy))
        const moved = followed ? followed.tiles : shiftMap(d.mask.tiles, dx, dy, bounds, p.depth, 1, this.store, this.intern, Math.round(d.mask.background * max))
        if (!moved) return false
        next = { ...next, domain: { ...next.domain, mask: followed ?? { ...d.mask, tiles: moved } } }
      }
      if ((d.type === 'forge.pixel' || d.type === 'forge.smart') && d.filters?.mask) {
        const fm = d.filters.mask
        const moved = shiftMap(fm.tiles, dx, dy, bounds, p.depth, 1, this.store, this.intern, Math.round(fm.background * max))
        if (!moved) return false
        next = { ...next, domain: { ...next.domain, filters: { ...d.filters, mask: { ...fm, tiles: moved } } } as ForgeLayer['domain'] }
      }
      objects[layer.id] = next
    }
    const channels = []
    for (const c of p.channels) {
      const moved = shiftMap(c.tiles, dx, dy, bounds, p.depth, 1, this.store, this.intern)
      if (!moved) return false
      channels.push({ ...c, tiles: moved })
    }
    const selection = p.selection && keepSelection ? shiftMap(p.selection, dx, dy, bounds, p.depth, 1, this.store, this.intern) : null
    const canvas = { ...p.canvas, width, height, ...(bleed ? { bleed } : {}) }
    const after: ForgePayload = { ...p, ...mapSlices(p.slices, { sx: 1, sy: 1, dx, dy }, canvas), canvas, tree: { objects }, channels, selection: selection && Object.keys(selection).length ? selection : null }
    return this.replace(after, label ?? this.text.canvasSize)
  }

  /**
   * The bleed — pagina al vivo — in pixels, inside the canvas. `extend` grows
   * the canvas by it, so the trim keeps the size the picture has now and the
   * bleed is new pixels round it (transparent, or the background's colour);
   * without, the bleed is taken from the picture's own edge. One undo step.
   */
  async setBleed(bleed: readonly [number, number, number, number], extend: boolean): Promise<boolean> {
    const p = this.payloadValue
    if (!p) return false
    const next = bleed.map((v) => Math.max(0, Math.round(v))) as [number, number, number, number]
    const old = p.canvas.bleed ?? [0, 0, 0, 0]
    if (next.every((v, i) => v === old[i])) return false
    const value = next.some((v) => v > 0) ? next : undefined
    if (extend) {
      const width = p.canvas.width + (next[1] + next[3]) - (old[1] + old[3])
      const height = p.canvas.height + (next[0] + next[2]) - (old[0] + old[2])
      if (width !== p.canvas.width || height !== p.canvas.height) {
        // the picture moves by what the left and top sides grew
        const ax = width === p.canvas.width ? 0.5 : (next[3] - old[3]) / (width - p.canvas.width)
        const ay = height === p.canvas.height ? 0.5 : (next[0] - old[0]) / (height - p.canvas.height)
        const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5)
        return this.resizeCanvas(width, height, [clamp(ax), clamp(ay)], value ?? [0, 0, 0, 0], this.text.bleed)
      }
    }
    // a bleed may not swallow the picture: the trim keeps at least a pixel each way
    if (next[1] + next[3] >= p.canvas.width || next[0] + next[2] >= p.canvas.height) return false
    const canvas = { ...p.canvas }
    if (value) canvas.bleed = value
    else delete canvas.bleed
    return this.replace({ ...p, canvas }, this.text.bleed)
  }

  /**
   * Image size: every layer, mask and channel resampled to the new pixel
   * size by `method`. `ppi` changes what "actual size" means and resamples
   * nothing by itself.
   */
  async resizeImage(width: number, height: number, method: Resampling = DEFAULT_RESAMPLING.imageSize, ppi?: number, progress?: (fraction: number) => void): Promise<boolean> {
    const p = this.payloadValue
    if (!p || !validSide(width) || !validSide(height)) return false
    const sameSize = width === p.canvas.width && height === p.canvas.height
    if (sameSize && (ppi === undefined || ppi === p.canvas.ppi)) return false
    if (sameSize) return this.replace({ ...p, canvas: { ...p.canvas, ppi: ppi as number } }, this.text.imageSize)
    const layers = Object.values(p.tree.objects)
    const W = p.canvas.width
    const H = p.canvas.height
    const max = maxValue(p.depth)
    const objects: Record<string, ForgeLayer> = {}
    let done = 0
    const release = this.store.holdCollection()
    try {
      for (const layer of layers) {
        // a layer at a time: all of them together can be more than the tile budget holds
        await this.ensureLayers([layer])
        const d = layer.domain
        let next: ForgeLayer = layer
        if (d.type === 'forge.pixel') {
          const uniform = coversUniformly(d.tiles, W, H)
          const tiles = uniform ? uniformMap(width, height, uniform) : resampleMap(d.tiles, p.depth, 4, W, H, width, height, method, this.store, this.intern)
          if (!tiles) return false
          next = { ...next, domain: { ...d, tiles } }
        }
        // a smart object is scaled by its matrix, from the original rendition, not resampled: scaling it back restores it
        if (d.type === 'forge.smart') next = { ...next, domain: { ...d, smart: placeSmart(d.smart, scaleH(width / W, height / H)) } }
        if (d.mask) {
          // a vector mask is drawn again from its scaled path; a painted one is resampled
          const followed = vectorFollows(this, d.mask, [width / W, 0, 0, height / H, 0, 0])
          const tiles = followed ? followed.tiles : resampleMap(d.mask.tiles, p.depth, 1, W, H, width, height, method, this.store, this.intern, Math.round(d.mask.background * max))
          if (!tiles) return false
          next = { ...next, domain: { ...next.domain, mask: followed ?? { ...d.mask, tiles } } }
        }
        if ((d.type === 'forge.pixel' || d.type === 'forge.smart') && d.filters?.mask) {
          const fm = d.filters.mask
          await this.store.ensure(Object.values(fm.tiles))
          const tiles = resampleMap(fm.tiles, p.depth, 1, W, H, width, height, method, this.store, this.intern, Math.round(fm.background * max))
          if (!tiles) return false
          next = { ...next, domain: { ...next.domain, filters: { ...d.filters, mask: { ...fm, tiles } } } as ForgeLayer['domain'] }
        }
        // lengths follow the image: a stroke of 4 px on a picture halved is a stroke of 2
        const k = Math.sqrt((width / W) * (height / H))
        if (d.styles) next = { ...next, domain: { ...next.domain, styles: scaleStyles(d.styles, k) } as ForgeLayer['domain'] }
        if (d.type === 'forge.fill') next = { ...next, domain: { ...next.domain, paint: scaleFill(d.paint, k) } as ForgeLayer['domain'] }
        if (d.type === 'forge.shape') next = { ...next, domain: { ...next.domain, shape: scaleShape(d.shape, width / W, height / H) } as ForgeLayer['domain'] }
        if (d.type === 'forge.text') next = { ...next, domain: { ...next.domain, text: scaleText(d.text, width / W, height / H) } as ForgeLayer['domain'] }
        objects[layer.id] = next
        progress?.(++done / (layers.length + p.channels.length))
        // the page's turn between layers, so what the progress says can be drawn
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      const channels = []
      if (p.selection) await this.store.ensure(Object.values(p.selection))
      for (const c of p.channels) {
        await this.store.ensure(Object.values(c.tiles))
        const tiles = resampleMap(c.tiles, p.depth, 1, W, H, width, height, method, this.store, this.intern)
        if (!tiles) return false
        channels.push({ ...c, tiles })
        progress?.(++done / (layers.length + p.channels.length))
      }
      const selection = p.selection ? resampleMap(p.selection, p.depth, 1, W, H, width, height, method, this.store, this.intern) : null
      // the bleed is resampled with the picture: the same share of it on each side
      const bleed = p.canvas.bleed
        ? ([p.canvas.bleed[0] * (height / p.canvas.height), p.canvas.bleed[1] * (width / p.canvas.width), p.canvas.bleed[2] * (height / p.canvas.height), p.canvas.bleed[3] * (width / p.canvas.width)].map(Math.round) as [number, number, number, number])
        : undefined
      const after: ForgePayload = { ...p, ...mapSlices(p.slices, { sx: width / W, sy: height / H, dx: 0, dy: 0 }, { width, height }), canvas: { width, height, ppi: ppi ?? p.canvas.ppi, ...(bleed ? { bleed } : {}) }, tree: { objects }, channels, selection: selection && Object.keys(selection).length ? selection : null }
      // edited while it ran: what was resized is not what is there any more
      if (this.disposed || this.payloadValue !== p) return false
      const ok = this.replace(after, this.text.imageSize)
      if (ok) this.fitView()
      return ok
    } finally {
      release()
    }
  }

  /**
   * 8 ↔ 16 bits per channel, every tile converted. 16 → 8 rounds, and the
   * dialogue says so before it runs; with `dither` the rounding is ordered-dithered
   * (`raster/dither.ts`, 28.10), so a smooth ramp does not become bands.
   */
  async setDepth(depth: Depth, options: { dither?: boolean } = {}): Promise<boolean> {
    const p = this.payloadValue
    if (!p || p.depth === depth) return false
    const total = documentTileIds(p).size || 1
    const made = new Set<string>()
    let done = 0
    let last = typeof performance !== 'undefined' ? performance.now() : 0
    let lost = false
    const convertId = async (id: string, channels: 1 | 4): Promise<string | null> => {
      const info = parseTileId(id)
      if (!info) return null
      if (info.uniform) return uniformTileId(depth, channels, (info.value ?? []).map((v) => (depth === 16 ? v * 257 : Math.round(v / 257))))
      // tile by tile: a document can hold more than the tile budget, and at twice the depth, twice that
      await this.store.ensure([id])
      const px = this.store.pixels(id)
      if (!px) {
        lost = true
        return null
      }
      const converted = depth === 16 ? to16(px as Uint8ClampedArray) : options.dither ? to8Dithered(px as Uint16Array, channels) : to8(px as Uint16Array)
      const next = this.store.intern(converted, depth, channels)
      if (next) made.add(next)
      done++
      if (this.store.unsavedBytes > SAVE_EARLY_BYTES) await this.store.persist(made, undefined, { partial: true })
      if (typeof performance !== 'undefined' && performance.now() - last > 48) {
        this.busy = { fraction: Math.min(1, done / total) }
        this.touch(true)
        await new Promise((resolve) => setTimeout(resolve, 0))
        last = performance.now()
      }
      return next
    }
    const convertMap = async (map: TileMap, channels: 1 | 4): Promise<TileMap> => {
      const out: Record<string, string> = {}
      for (const [k, id] of Object.entries(map)) {
        const next = await convertId(id, channels)
        if (next) out[k] = next
      }
      return out
    }
    const release = this.store.holdCollection()
    try {
      const objects: Record<string, ForgeLayer> = {}
      for (const layer of Object.values(p.tree.objects)) {
        const d = layer.domain
        let next: ForgeLayer = layer
        if (d.type === 'forge.pixel') next = { ...next, domain: { ...d, tiles: await convertMap(d.tiles, 4) } }
        // a smart object's rendition is drawn into this document: it is at its depth
        if (d.type === 'forge.smart') next = { ...next, domain: { ...d, smart: { ...d.smart, raster: await convertMap(d.smart.raster, 4) } } }
        if (d.mask) next = { ...next, domain: { ...next.domain, mask: { ...d.mask, tiles: await convertMap(d.mask.tiles, 1) } } }
        if ((d.type === 'forge.pixel' || d.type === 'forge.smart') && d.filters?.mask) {
          const fm = d.filters.mask
          next = { ...next, domain: { ...next.domain, filters: { ...d.filters, mask: { ...fm, tiles: await convertMap(fm.tiles, 1) } } } as ForgeLayer['domain'] }
        }
        objects[layer.id] = next
      }
      const channels = []
      for (const c of p.channels) channels.push({ ...c, tiles: await convertMap(c.tiles, 1) })
      const selection = p.selection ? await convertMap(p.selection, 1) : null
      // a tile that could not be read is not converted to nothing; and if the image was edited meanwhile, this is not it any more
      if (lost || this.disposed || this.payloadValue !== p) return false
      return this.replace({ ...p, depth, tree: { objects }, channels, selection }, this.text.depth)
    } finally {
      release()
      if (this.busy) {
        this.busy = null
        this.touch(true)
      }
    }
  }

  setColorSettings(change: Partial<ForgePayload['color']>): boolean {
    const p = this.payloadValue
    if (!p) return false
    const color = { ...p.color, ...change }
    // linear-light blending decodes through sRGB's curve: it is not offered in a space with another (28.10)
    if (!linearBlendAllowed(color.rgb)) color.linearBlend = false
    if (color.rgb === p.color.rgb && color.linearBlend === p.color.linearBlend) return false
    return this.apply({ op: 'doc', before: { color: p.color }, after: { color } }, this.text.colorSettings)
  }

  /**
   * Flatten: every visible layer composited into one, at the document's
   * depth. Hidden layers are discarded, as they are in the reference editors —
   * the dialogue says so before it runs.
   */
  async flatten(): Promise<boolean> {
    const p = this.payloadValue
    if (!p) return false
    const tiles = await this.compositeToMap(p)
    // edited while it ran: what was flattened is not what is there any more
    if (!tiles || this.payloadValue !== p) return false
    const layer = newLayer(this.text.layerName(1), pixelDomain(tiles), orderBetween(null, null))
    const after: ForgePayload = { ...p, tree: { objects: { [layer.id]: layer } }, activeLayerId: layer.id }
    const ok = this.replace(after, this.text.flatten)
    if (ok) this.selectedLayers = new Set([layer.id])
    return ok
  }

  /** Merge the active layer into the one below it: the two composited, in that order, into the lower one. */
  /** The layer and the pixels right under it, when it can be merged into them. */
  private mergePair(id: string | null) {
    const p = this.payloadValue
    const upper = p && id ? p.tree.objects[id] : undefined
    if (!p || !upper || !isPixelLayer(upper)) return null
    const siblings = childrenBottomUp(p.tree, upper.parentId)
    const lower = siblings[siblings.findIndex((s) => s.id === id) - 1]
    return lower && isPixelLayer(lower) ? { p, upper, lower } : null
  }

  /** Whether *Merge down* would do anything: its control is off when it would not. */
  canMergeDown(id: string | null = this.activeLayerId): boolean {
    return this.mergePair(id) !== null
  }

  async mergeDown(id: string | null = this.activeLayerId): Promise<boolean> {
    const pairOf = this.mergePair(id)
    if (!pairOf) return false
    const { p, upper, lower } = pairOf
    // the two alone, the lower one as the base at full strength
    const pair: ForgePayload = {
      ...p,
      tree: {
        objects: {
          [lower.id]: { ...lower, parentId: null, flags: { ...lower.flags, hidden: false }, domain: { ...lower.domain, opacity: 1, fill: 1, blend: 'normal', clip: false } },
          [upper.id]: { ...upper, parentId: null, domain: { ...upper.domain, clip: upper.domain.clip } },
        },
      },
    }
    const keys = new Set([...Object.keys(upper.domain.tiles), ...Object.keys(lower.domain.tiles)])
    const tiles = await this.compositeToMap(pair, keys)
    if (!tiles || this.payloadValue !== p) return false
    const merged: ForgeLayer = { ...lower, domain: { ...lower.domain, tiles, mask: null } }
    const nextActive = lower.id
    return this.apply(batch([{ op: 'update', before: [lower], after: [merged] }, { op: 'remove', objects: [upper] }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: nextActive } }]), this.text.mergeDown)
  }

  /**
   * The flattened picture of a payload as a tile map at its depth, of every
   * tile or only `keys`. Tiles must be resident. At the raster target this is
   * more than a minute of arithmetic, so it gives the page its turn every few
   * frames and says how far it has got through `busy`.
   */
  async compositeToMap(p: ForgePayload, keys?: ReadonlySet<string>): Promise<TileMap | null> {
    const map: Record<string, string> = {}
    const across = Math.ceil(p.canvas.width / TILE)
    const down = Math.ceil(p.canvas.height / TILE)
    const total = keys?.size ?? across * down
    let done = 0
    let last = typeof performance !== 'undefined' ? performance.now() : 0
    const release = this.store.holdCollection()
    try {
      for (let ty = 0; ty < down; ty++) {
        for (let tx = 0; tx < across; tx++) {
          const key = `${tx},${ty}`
          if (keys && !keys.has(key)) continue
          const rect = { x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }
          const region = await compositeLoaded(p, this.store, rect)
          if (region.missing) return null
          const id = this.store.intern(region.pixels, p.depth, 4)
          if (id) map[key] = id
          done++
          // what it has made can leave memory once written, so it is not held to the end
          if (this.store.unsavedBytes > SAVE_EARLY_BYTES) await this.store.persist(Object.values(map), undefined, { partial: true })
          if (typeof performance !== 'undefined' && performance.now() - last > 48) {
            this.busy = { fraction: done / total }
            this.touch(true)
            await new Promise((resolve) => setTimeout(resolve, 0))
            if (this.disposed) return null
            last = performance.now()
          }
        }
      }
      return map
    } finally {
      release()
      if (this.busy) {
        this.busy = null
        this.touch(true)
      }
    }
  }

  /** A whole-document change as one step. */
  private replace(after: ForgePayload, label: string): boolean {
    const before = this.payloadValue
    if (!before) return false
    return this.apply({ op: 'replace', before, after }, label)
  }

  /* ---------------------------------------------------------------- */
  /* Moving a layer                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * Lift a layer for a move: its tiles loaded, its pixels in one texture,
   * drawn from there while the pointer moves. Returns false when the layer
   * cannot move (locked, empty, not pixels).
   */
  async beginMove(layerId: string | null = this.activeLayerId): Promise<boolean> {
    const p = this.payloadValue
    const layer = layerId ? p?.tree.objects[layerId] : undefined
    if (!p || !layer || !(isPixelLayer(layer) || isSmartLayer(layer) || isShapeLayer(layer) || isTextLayer(layer)) || !this.canEdit) return false
    if (layer.domain.locks.position || effectiveFlags(p.tree, layer.id).locked) {
      this.notice = { kind: 'positionLocked' }
      this.emit()
      return false
    }
    if (!isPixelLayer(layer)) {
      // nothing to lift: a smart object, a shape or a text is placed by a number, and moving it changes the number
      this.smartMove = { layerId: layer.id, dx: 0, dy: 0 }
      this.emit()
      return true
    }
    await this.ensureLayers([layer])
    const source = liftLayer(layer.domain.tiles, p.depth, this.store, p.canvas)
    if (!source) return false
    this.floating = { layerId: layer.id, source, matrix: translation(0, 0) }
    this.emit()
    return true
  }

  /** Where the floating layer is shown: moved by whole pixels. */
  moveFloatTo(dx: number, dy: number): void {
    const sm = this.smartMove
    if (sm) {
      const p = this.payloadValue
      const layer = p?.tree.objects[sm.layerId]
      if (!p || !layer) return
      this.smartMove = { ...sm, dx: Math.round(dx), dy: Math.round(dy) }
      const { dx: mx, dy: my } = this.smartMove
      const d = layer.domain
      const moved = d.type === 'forge.smart' ? { ...d, smart: moveSmart(d.smart, mx, my) } : d.type === 'forge.shape' ? { ...d, shape: moveShape(d.shape, mx, my) } : d.type === 'forge.text' ? { ...d, text: moveText(d.text, mx, my) } : d
      this.setPreview({ ...p, tree: { objects: { ...p.tree.objects, [layer.id]: { ...layer, domain: moved } } } }, true)
      this.emit(true)
      return
    }
    if (!this.floating) return
    this.floating = { ...this.floating, matrix: translation(Math.round(dx), Math.round(dy)) }
    this.emit(true)
  }

  /** Let the floating layer go where it is shown: the tiles rewritten once, exactly. */
  async commitMove(): Promise<boolean> {
    const sm = this.smartMove
    if (sm) {
      this.smartMove = null
      this.setPreview(null, true)
      const moved = sm.dx || sm.dy ? await this.moveLayerBy(sm.layerId, sm.dx, sm.dy) : false
      this.emit()
      return moved
    }
    const f = this.floating
    if (!f) return false
    const dx = f.matrix[4]
    const dy = f.matrix[5]
    const ok = dx || dy ? await this.moveLayerBy(f.layerId, dx, dy) : false
    this.floating = null
    this.emit()
    return ok
  }

  cancelMove(): void {
    if (this.smartMove) {
      this.smartMove = null
      this.setPreview(null, true)
      this.emit()
      return
    }
    if (!this.floating) return
    this.floating = null
    this.emit()
  }

  /**
   * The topmost visible pixel layer with a pixel at a document point — what
   * Auto-select picks. Layers whose tiles are not resident yet are passed over.
   */
  layerAt(x: number, y: number): string | null {
    const p = this.payloadValue
    if (!p || x < 0 || y < 0 || x >= p.canvas.width || y >= p.canvas.height) return null
    const at = { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 }
    for (const { layer } of stackTopDown(p.tree)) {
      if (!isTiledLayer(layer) || effectiveFlags(p.tree, layer.id).hidden) continue
      if (isPixelLayer(layer)) {
        const px = readRegion(layer.domain.tiles, at, p.depth, 4, this.store)
        if (px && px[3] > 0) return layer.id
        continue
      }
      // a fill or a smart object has no tiles to read: it is drawn alone, at that pixel
      const region = compositeRegion(this.isolatedLayer(p, layer), this.store, at)
      if (!region.missing && region.pixels[3] > 0) return layer.id
    }
    return null
  }

  /** One layer by itself — its own pixels, filters and mask, none of its styles — as a document: what a hit test or a sample of a computed layer reads. */
  isolatedLayer(p: ForgePayload, layer: ForgeLayer): ForgePayload {
    const { styles: _s, ...domain } = layer.domain as ForgeLayer['domain'] & { styles?: unknown }
    const alone = { ...layer, parentId: null, flags: { ...layer.flags, hidden: false }, domain: { ...domain, blend: 'normal', opacity: 1, fill: 1, clip: false } } as ForgeLayer
    return { ...p, tree: { objects: { [layer.id]: alone } } }
  }

  /* ---------------------------------------------------------------- */
  /* Editing a smart object's content (28.3)                           */
  /* ---------------------------------------------------------------- */

  /** The smart object whose content is open, or null when the image itself is. */
  get editingSmart(): { layerId: string; name: string } | null {
    return this.outer ? { layerId: this.outer.layerId, name: this.outer.name } : null
  }

  /**
   * Open an embedded smart object's content as an image of its own: its layers
   * are layers, the tools work on them, undo is its own. Returned, the content
   * is drawn once into a new rendition and the smart object shows it, as one
   * step of the image's history. A linked one has no content here: it is opened
   * where its source is edited.
   */
  async beginSmartEdit(layerId: string | null = this.activeLayerId): Promise<boolean> {
    const p = this.payloadValue
    const layer = layerId ? p?.tree.objects[layerId] : undefined
    if (!p || !layer || !isSmartLayer(layer) || !this.canEdit || this.outer) return false
    const source = layer.domain.smart.source
    if (source.kind !== 'embedded' || layer.flags.locked) return false
    // a gesture still going is finished first, not carried into another document
    if (this.stroke || this.transform || this.floating || this.smartMove) return false
    await this.ensureLayers(Object.values(source.content.tree.objects))
    if (this.payloadValue !== p || this.outer) return false
    this.outer = { payload: p, history: this.history, selected: this.selectedLayers, viewport: this.viewport, layerId: layer.id, name: layer.name }
    this.history = EMPTY_HISTORY
    this.lastMerge = null
    this.payloadValue = source.content
    this.previewValue = null
    this.selectedLayers = new Set(source.content.activeLayerId ? [source.content.activeLayerId] : [])
    this.viewport = fit(this.viewport, boundsOf(source.content))
    this.emit()
    return true
  }

  /** Put the image back as it was before its smart object was opened; returns the content as it was left. */
  private leaveSmartEdit(): ForgePayload | null {
    const o = this.outer
    if (!o) return null
    const content = this.payloadValue
    // the tiles an undo step named are no longer held by it
    this.releaseEntries([...this.history.past, ...this.history.future])
    this.outer = null
    this.payloadValue = o.payload
    this.previewValue = null
    this.history = o.history
    this.selectedLayers = o.selected
    this.viewport = o.viewport
    this.lastMerge = null
    this.floating = null
    this.transform = null
    this.cropRect = null
    return content
  }

  /**
   * Return to the image, with what was done. If nothing was, the smart object
   * is left as it was; if something was, its content is drawn into a new
   * rendition at its own size, and the smart object takes both. Stays inside
   * when the content cannot be drawn (a tile that cannot be read), so nothing
   * done there is lost.
   */
  async finishSmartEdit(label = 'Edit smart object'): Promise<boolean> {
    const o = this.outer
    const content = this.payloadValue
    if (!o || !content) return false
    this.abandonStroke()
    const edited = this.history.past.length > 0
    let raster: TileMap | null = null
    if (edited) {
      await this.ensureLayers(Object.values(content.tree.objects))
      raster = await this.compositeToMap(content)
      if (!raster) return false
      // changed while it was drawn: what was drawn is not what is there
      if (this.outer !== o || this.payloadValue !== content) return false
    }
    const done = this.leaveSmartEdit()
    this.emit()
    if (!raster || !done) return true
    const layer = o.payload.tree.objects[o.layerId]
    if (!layer || layer.domain.type !== 'forge.smart') return false
    const d = layer.domain
    const smart = { ...d.smart, source: { kind: 'embedded' as const, name: d.smart.source.kind === 'embedded' ? d.smart.source.name : o.name, content: done }, raster, width: done.canvas.width, height: done.canvas.height }
    return this.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...d, smart } }] }, label)
  }

  /** Return to the image and throw away what was done inside. */
  cancelSmartEdit(): boolean {
    if (!this.outer) return false
    this.abandonStroke()
    this.leaveSmartEdit()
    this.emit()
    return true
  }

  /* ---------------------------------------------------------------- */
  /* Colours                                                           */
  /* ---------------------------------------------------------------- */

  setForeground(color: CreativeColor): void {
    this.colors = { ...this.colors, fg: color }
    this.emit()
  }

  setBackground(color: CreativeColor): void {
    this.colors = { ...this.colors, bg: color }
    this.emit()
  }

  swapColors(): void {
    this.colors = { fg: this.colors.bg, bg: this.colors.fg }
    this.emit()
  }

  resetColors(): void {
    this.colors = { fg: BLACK, bg: WHITE }
    this.emit()
  }

  /* ---------------------------------------------------------------- */
  /* Sampling                                                          */
  /* ---------------------------------------------------------------- */

  /** The picture with every layer above the active one hidden — except the groups it is in, which it needs. */
  private layersFromActiveDown(p: ForgePayload): ForgePayload {
    const active = p.activeLayerId
    if (!active) return p
    const order = stackTopDown(p.tree)
    const at = order.findIndex((e) => e.layer.id === active)
    if (at < 0) return p
    const keep = new Set<string>()
    let cur = p.tree.objects[active]?.parentId ?? null
    while (cur) {
      keep.add(cur)
      cur = p.tree.objects[cur]?.parentId ?? null
    }
    const objects = { ...p.tree.objects }
    for (const e of order.slice(0, at)) if (!keep.has(e.layer.id)) objects[e.layer.id] = { ...e.layer, flags: { ...e.layer.flags, hidden: true } }
    return { ...p, tree: { objects } }
  }

  /**
   * The colour at a document pixel: of the picture as composited, or of one
   * layer. Straight RGBA, 0..1. Null outside the canvas or while tiles load.
   */
  sample(x: number, y: number, from: SampleFrom = 'merged', size = 1): [number, number, number, number] | null {
    const p = this.shown
    if (!p) return null
    const half = Math.floor(size / 2)
    const rect = { x: Math.floor(x) - half, y: Math.floor(y) - half, width: size, height: size }
    if (rect.x < 0 || rect.y < 0 || rect.x + size > p.canvas.width || rect.y + size > p.canvas.height) return null
    let px: TilePixels | null
    if (from === 'layer') {
      const layer = this.activeLayer
      if (!layer || !isTiledLayer(layer)) return null
      if (isPixelLayer(layer)) px = readRegion(layer.domain.tiles, rect, p.depth, 4, this.store)
      else {
        const region = compositeRegion(this.isolatedLayer(p, layer), this.store, rect)
        px = region.missing ? null : region.pixels
      }
    } else {
      // all layers as they show; without the adjustment layers (the picture as it was); or the active layer and what is beneath it (28.6)
      const picture = from === 'raw' ? withoutAdjustments(p) : from === 'below' ? this.layersFromActiveDown(p) : p
      const region = compositeRegion(picture, this.store, rect)
      px = region.missing ? null : region.pixels
    }
    if (!px) return null
    const max = maxValue(p.depth)
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    for (let i = 0; i < px.length; i += 4) {
      const al = px[i + 3]
      r += px[i] * al
      g += px[i + 1] * al
      b += px[i + 2] * al
      a += al
    }
    if (a === 0) return [0, 0, 0, 0]
    return [r / a / max, g / a / max, b / a / max, a / (px.length / 4) / max]
  }

  /* ---------------------------------------------------------------- */
  /* View                                                              */
  /* ---------------------------------------------------------------- */

  setViewport(next: Viewport): void {
    this.viewport = next
    this.emit(true)
  }

  /** The surface was laid out or resized. The first time there is a document, fit it. */
  resizeView(width: number, height: number): void {
    if (width === this.viewport.width && height === this.viewport.height) return
    this.viewport = this.viewport.width && this.viewport.height ? resize(this.viewport, width, height) : { ...this.viewport, width, height }
    this.fitIfReady()
    this.emit(true)
  }

  private fitIfReady(): void {
    if (this.fitted || !this.payloadValue || !this.viewport.width || !this.viewport.height) return
    this.fitted = true
    this.viewport = fit(this.viewport, boundsOf(this.payloadValue))
  }

  fitView(): void {
    if (!this.payloadValue) return
    this.viewport = fit(this.viewport, boundsOf(this.payloadValue))
    this.emit(true)
  }

  /** 100 %: one image pixel per screen pixel, about the centre. */
  actualPixels(dpr = 1): void {
    this.viewport = zoomTo(this.viewport, 1 / dpr)
    this.emit(true)
  }

  zoomBy(direction: 1 | -1, anchor?: { x: number; y: number }): void {
    this.viewport = zoomStep(this.viewport, direction, anchor)
    this.emit(true)
  }

  rotateView(radians: number): void {
    this.viewport = rotateTo(this.viewport, radians)
    this.emit(true)
  }

  flipView(): void {
    this.viewport = { ...this.viewport, flip: !this.viewport.flip }
    this.emit()
  }

  togglePixelGrid(): void {
    this.pixelGrid = !this.pixelGrid
    this.emit()
  }

  toDocument(screen: { x: number; y: number }): { x: number; y: number } {
    return toDocument(this.viewport, screen)
  }
}

/** The canvas as a rectangle. */
export function boundsOf(p: ForgePayload): { x: number; y: number; width: number; height: number } {
  return { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
}

/** A layer's position in paint order across the whole tree. */
function stackIndex(p: ForgePayload, id: string): number {
  const order = stackTopDown(p.tree)
  return order.length - order.findIndex((e) => e.layer.id === id)
}

/** The one uniform id a map holds at every tile of a canvas, if it does. */
function coversUniformly(map: TileMap, width: number, height: number): string | null {
  const across = Math.ceil(width / TILE)
  const down = Math.ceil(height / TILE)
  const first = map['0,0']
  if (!first || first.charCodeAt(0) !== 117) return null
  if (Object.keys(map).length !== across * down) return null
  for (const id of Object.values(map)) if (id !== first) return null
  return first
}

export { backgroundTileId }
