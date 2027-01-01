import { savesWhenAsked } from '@/lib/storage/handOver'
import { nid } from '@/lib/id'
import type { ConstructionReviewView } from './construction'
import { CreativeSession } from '../../../core/session'
import { creativeDocuments, DamagedPayloadError, type CreativeDocumentStore } from '../../../core/persistence'
import { EMPTY_RECT, isEmpty, union, type Rect } from '../../../object/bounds'
import { changedBetween, childrenOf, effectiveFlags, nextOrderIn, worldTransform } from '../../../object/tree'
import { applyToPoint, compose, IDENTITY, invert, matrixEquals, translation, type Matrix, type Point } from '../../../object/transform'
import {
  commit as commitHistory,
  EMPTY_HISTORY,
  estimateBytes,
  nextRedo,
  nextUndo,
  redo as redoHistory,
  undo as undoHistory,
  type HistoryState,
} from '../../../services/history'
import {
  due,
  IDLE_AUTOSAVE,
  markChanged,
  markFailed,
  markQuota,
  markSaved,
  statusSlotState,
  type AutosaveState,
} from '../../../services/autosave'
import {
  createViewport,
  fit,
  resize,
  rotateTo,
  toDocument,
  visibleRect,
  zoomTo,
  type Viewport,
} from '../../../shell/viewport'
import type { StatusSnapshot } from '../../../shell/statusBar'
import { nudgeDistance } from '../../../shell/precision'
import { projectPalettes, type ProjectPalettes } from '../../../services/projectPalette'
import { EMPTY_PALETTE, type Palette } from '../../../services/swatches'
import { engineFor, iccProfiles, type ColorEngine, type DocumentColor } from '../../../services/colorManagement'
import { projectProfiles, type ProjectProfiles } from '../../../services/projectProfiles'
import { colorChangePatch, planColorChange, type ColorChange, type ColorRefusal } from './colorConvert'
import { DEFAULT_OUTPUT, DEFAULT_PROOF, type OutputStats, type OutputView, type ProofView } from './output'
import type { SeparationResult } from '../render/separations'
import { basicAppearance } from '../model/appearance'
import type { Appearance, TraceTree } from '../model/types'
import type { PaintContext } from '../render/displayList'
import { copyAppearance, paintTargets, type PaintSlot } from './paint'
import { traceEn, type TraceCatalog } from '../i18n/messages'
import { layersOf, sortedArtboards } from '../model/document'
import {
  applyTracePatch,
  applyTracePatchStep,
  batch,
  bindDocument,
  invertTracePatch,
  joined,
  touchedIds,
  type TracePatch,
} from '../model/patch'
import { isInstanceContent, onSymbolLibraryChanged, resolveSymbol, setSymbolLibrary } from '../model/symbols'
import { projectSymbols, publishChanged, refreshedSymbols, symbolUsage, type SymbolRecords, type SymbolUsage } from './symbolLibrary'
import { DEFAULT_SNAP_TARGETS, SNAP_TOLERANCE_PX, type SnapOptions, type SnapTargets } from './snap'
import {
  activeArtboard,
  addArtboard,
  deleteArtboards,
  duplicateArtboard,
  fitArtboard,
  moveArtboard,
  renameArtboard,
  reorderArtboard,
  updateArtboard,
  setBleedEverywhere,
} from './artboards'
import { addGuides, guidesFromSelection, moveGuide, newGuide, removeGuides, updateGuide } from './guides'
import { alignSelection, centerSelection, distributeSelection, type AlignEdge, type AlignTo, type DistributeKind } from './align'
import { visualBounds } from '../render/bounds'
import { breakLinks, createComponent, createSymbol, placeSymbol, pushOverrides, restoreMain, swapInstances, type SymbolNotice } from './symbols'
import { combineAsVariants, setComponentPropertyValue, setPropertyDefault, switchVariant } from './componentProperties'
import { mainsOf, mainSymbolOf, syncMains } from '../model/components'
import { SceneIndex } from '../model/scene'
import {
  EMPTY_SELECTION,
  isEmptySelection,
  normalizeSelection,
  objectSelection,
  parseSelection,
  partCount,
  partOwners,
  sameSelection,
  selectionLevel,
  serializeSelection,
  touchedObjects,
  type SelectionLevel,
  type TraceSelection,
} from '../model/selection'
import { lastLoadReport, TraceLoadError, type LoadReport } from '../model/serialize'
import type { PathGeometry } from '../geometry/path'
import { deleteAnchors, type Edit, type PenState } from './pathOps'
import { touchesLocked } from './structure'
import { commonAttributes, formatParagraphs, formatRich, plainText, richFromPlain, type SpanAttributes, type TextSpan } from '../../../services/richText'
import type { CharacterAttributes, ParagraphAttributes } from '../../../services/typeStyles'
import { onFontsChanged, pathSampler, textShapeIn, type TextShape } from '../model/text'
import { creativeImages } from '../../../services/images'
import { textObject } from '../model/document'
import { nearestOnGeometry, transformGeometry } from '../geometry/path'
import { drawingParent } from './pathOps'
import { clipboardPayload, clipOf, copyTargets, pasteClip, readClipboard } from './clipboard'
import { creativeClipboard, type ClipboardPayload } from '../../../services/clipboard'
import {
  clampCaret,
  collapsed,
  deleteText,
  formatSelection,
  formatSelectionParagraphs,
  maxOffset,
  moveCaret,
  typeText,
  type Motion,
  type TextCaret,
  type TextEditResult,
} from './textEdit'
import {
  DEFAULT_GRID,
  TRACE_DOCUMENT_KIND,
  TRACE_MODE_ID,
  type Artboard,
  type MainPlace,
  type TextDomain,
  type TraceGuide,
  type TraceObject,
  type TracePayload,
  type TraceSettings,
  type TraceSymbol,
} from '../model/types'
import type { ViewMode } from '../render/gl/glRenderer'
import type * as Y from 'yjs'
import {
  creativePresence,
  creativeSync,
  followView,
  hasSeen,
  peersIn,
  selectionPresence,
  stateVectorOf,
  type CollaborationStatus,
  type CreativePeer,
  type CreativePresence,
  type CreativePresenceChannel,
  type CreativeSyncHandle,
  type CreativeSyncProvider,
} from '../../../services/collaboration'
import { TraceCrdt, type RemoteChange } from '../model/crdt'
import { creativeComments, type CreativeCommentAnchor, type CreativeCommentChannel } from '../../../services/comments'
import type { CommentThread, VersionEntry } from '@/types/collab'
import { creativeVersions, provideVersionSource, type CapturedVersion, type CreativeVersionChannel } from '../../../services/versions'
import { changeCounts } from '../model/diff'
import { drawingInventory, drawingPreview, TRACE_VERSION_POLICY, versionData, versionDrawing } from './versions'
import { embedImages, keepSymbolLocal, relinkImages, traceLinks, updateLinks, type TraceLink } from './links'
import { creativeAssets } from '../../../services/assets'
import { imageObject } from '../model/document'
import { diffPayloads } from '../model/diff'
import { rebaseStep } from '../model/rebase'
import { mapCaret } from './collab'
import {
  duplicateObjects,
  fieldTransform,
  framePoint,
  readout,
  recordOf,
  reflectInFrame,
  replay,
  rotateAbout,
  selectionFrame,
  transformPatch,
  transformTargets,
  type BoundsMode,
  type FrameField,
  type FrameReadout,
  type SelectionFrame,
  type TransformRecord,
} from './transform'

/**
 * The Trace editor (26.1): one open document, its view, its history and its
 * persistence, as a plain object the React workbench subscribes to.
 *
 * It is deliberately not React. The Core's session, history and autosave are
 * pure values and functions, and the editor is the place they meet — so the
 * whole of "edit, undo, save" is testable without a DOM, and the workbench is
 * a thin view over it.
 *
 * ## One transaction per user action
 *
 * `commit` takes one patch and records one history entry, with its inverse
 * computed against the document before it (25.1). A drag shows its progress
 * through `setPreview` — the renderer draws the preview, nothing is recorded —
 * and commits once at the end. That is how one drag is one undo step however
 * many frames it took.
 *
 * ## Undo is your own, and so is the selection it restores (26.2)
 *
 * History entries carry this editor's origin, and undo walks only those
 * (25.5). Each entry also remembers the selection before and after it, so an
 * undo puts back what was selected when the step was taken — undoing a move
 * leaves the moved thing selected, undoing a delete selects what came back —
 * normalised against the document it lands on.
 */

export type EditorPhase =
  | { kind: 'opening' }
  | { kind: 'ready' }
  | { kind: 'refused'; reason: 'newer' | 'corrupt' | 'missing'; message: string }

export interface EditorOptions {
  store?: CreativeDocumentStore
  /** Autosave debounce, ms. Tests pass 0 and drive saving by hand. */
  autosaveMs?: number
  now?: () => number
  /**
   * Where the person's preferences and the last selection of each drawing are
   * remembered. Defaults to this device's `localStorage`; `null` remembers
   * nothing, which is what a test wants.
   */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  /** Where the project palette comes from (26.5). Tests pass their own. */
  palettes?: ProjectPalettes
  /** Where the project's symbols come from (26.9). Tests pass their own. */
  symbols?: SymbolRecords
  /** Where the project's ICC profiles come from (26.11). Tests pass their own. */
  profiles?: ProjectProfiles
  /**
   * The document's shared state (26.13): the app's provider by default, an
   * in-memory network in a test, `null` for a drawing edited alone.
   */
  sync?: CreativeSyncProvider | null
  /** Who else is in the document (26.13): the app's presence by default. */
  presence?: CreativePresenceChannel | null
  /** Where the document's comments are kept (26.13): the app's comment service by default. */
  comments?: CreativeCommentChannel | null
  /** Where the document's versions are kept (26.13): the app's version history by default. */
  versions?: CreativeVersionChannel | null
  /**
   * Up to how many objects a drawing joins its shared state on opening, with
   * nobody else in it (26.14; see `BIND_ALONE`). A test of collaboration at
   * scale passes `Infinity`.
   */
  bindAlone?: number
}

/** How long a document waits for the backend's copy before binding to what this device has. */
const SYNC_WAIT_MS = 2500

/**
 * Past this many objects a drawing does not join its shared state while it is
 * edited alone (26.14). Joining decodes the whole shared state on the main
 * thread — at 50,000 paths, a 50 MB Yjs state, seconds of it, measured — which
 * is a freeze right after the drawing appeared, paid for nobody. It joins the
 * moment someone else opens it; what was drawn meanwhile is brought in then,
 * as edits made before binding always are (26.13).
 */
const BIND_ALONE = 10_000

/** The undo steps an editor keeps when memory is critical (26.14; see `trimHistory`). */
export const UNDO_UNDER_PRESSURE = 20

/**
 * A step of a drawing's opening on the page's performance timeline (26.14) —
 * `trace:open`, `trace:ready`, then the canvas's `trace:first-frame` and
 * `trace:drawn` — so the 25.7 open budget is read in a browser, in any build,
 * from where the drawing starts opening to where it is on screen.
 */
export function markOpen(step: 'open' | 'ready' | 'first-frame' | 'drawn'): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(`trace:${step}`)
}
/** Presence is announced at most this often while the pointer moves or the view pans. */
const PRESENCE_MS = 50
/** How far a paste steps aside from what it would land on, in screen pixels. */
const PASTE_STEP = 16

/**
 * Editing a symbol's definition (26.9). The definition is the document shown
 * and edited — every tool works on it, with a history of its own — until Done
 * commits it to the drawing as one step, or Cancel leaves it as it was.
 */
/**
 * The person's transform preferences (26.2). Theirs, not the document's: two
 * people editing one drawing can each prefer visual bounds or not.
 */
export interface TracePreferences {
  /** Which box the frame, the panel and snapping measure. */
  boundsMode: BoundsMode
  /** Scale stroke widths along with the objects. */
  scaleStrokes: boolean
  /** Snap moving objects to other objects and the artboards. */
  snapping: boolean
  /** The reference point, as a frame point: `(0,0)` top-left to `(1,1)` bottom-right. */
  reference: Point
  /** Width and height scale together when either is typed. */
  proportional: boolean
  /**
   * How closely the Pencil follows the hand, in *screen* pixels (26.3): the
   * fitted curve stays within this of every point the pointer passed. A fixed
   * tolerance is always wrong for someone, so it is the person's to set.
   */
  pencilTolerance: number
  /** Simplify's tolerance, in document units. */
  simplifyTolerance: number
  /** Points being drawn snap to whole document units. */
  pixelGrid: boolean
  /** Offset Path's distance, in document units (26.4). Negative shrinks. */
  offsetDistance: number
  /** Offset Path's joins. */
  offsetJoin: 'miter' | 'round' | 'bevel'
  /**
   * What the Eyedropper takes (26.5): the colour under the pointer — the
   * shared tool's behaviour in every environment — or the whole appearance
   * of the object there.
   */
  eyedropper: 'color' | 'appearance'
  /** What snaps to what (26.10). */
  snapTargets: SnapTargets
  /** How close is close enough to snap, in screen pixels. */
  snapTolerance: number
  /** Alignment and spacing lines, and measurements, while dragging (26.10). */
  smartGuides: boolean
  showRulers: boolean
  showGuides: boolean
  /** Guides cannot be dragged while this is on, whatever each one's own lock. */
  lockGuides: boolean
  showGrid: boolean
  /**
   * Where the rulers and every x/y field count from (26.10): the document's
   * origin, or the active artboard's top-left.
   */
  rulerOrigin: 'document' | 'artboard'
  /** What Align aligns to. */
  alignTo: AlignTo
  /** The Artboard tool moves the artwork lying on an artboard with it. */
  moveArtwork: boolean
}

export const DEFAULT_PREFERENCES: TracePreferences = {
  boundsMode: 'geometric',
  scaleStrokes: false,
  snapping: true,
  reference: { x: 0.5, y: 0.5 },
  proportional: false,
  pencilTolerance: 2,
  simplifyTolerance: 0.5,
  pixelGrid: false,
  offsetDistance: 10,
  offsetJoin: 'miter',
  eyedropper: 'color',
  snapTargets: DEFAULT_SNAP_TARGETS,
  snapTolerance: SNAP_TOLERANCE_PX,
  smartGuides: true,
  showRulers: true,
  showGuides: true,
  lockGuides: false,
  showGrid: false,
  rulerOrigin: 'artboard',
  alignTo: 'selection',
  moveArtwork: true,
}

const PREFS_KEY = 'lattice.trace.preferences'
const SELECTION_KEY = 'lattice.trace.selection.'

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function positive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function readPreferences(storage: Pick<Storage, 'getItem'> | null): TracePreferences {
  try {
    const raw = storage?.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_PREFERENCES }
    const v = JSON.parse(raw) as Partial<TracePreferences>
    const ref = v.reference
    const validRef =
      !!ref &&
      Number.isFinite(ref.x) &&
      Number.isFinite(ref.y) &&
      ref.x >= 0 &&
      ref.x <= 1 &&
      ref.y >= 0 &&
      ref.y <= 1
    return {
      boundsMode: v.boundsMode === 'visual' ? 'visual' : 'geometric',
      scaleStrokes: v.scaleStrokes === true,
      snapping: v.snapping !== false,
      reference: validRef ? { x: ref!.x, y: ref!.y } : { ...DEFAULT_PREFERENCES.reference },
      proportional: v.proportional === true,
      pencilTolerance: positive(v.pencilTolerance, DEFAULT_PREFERENCES.pencilTolerance),
      simplifyTolerance: positive(v.simplifyTolerance, DEFAULT_PREFERENCES.simplifyTolerance),
      pixelGrid: v.pixelGrid === true,
      offsetDistance:
        typeof v.offsetDistance === 'number' && Number.isFinite(v.offsetDistance) ? v.offsetDistance : DEFAULT_PREFERENCES.offsetDistance,
      offsetJoin: v.offsetJoin === 'round' || v.offsetJoin === 'bevel' ? v.offsetJoin : 'miter',
      eyedropper: v.eyedropper === 'appearance' ? 'appearance' : 'color',
      snapTargets: readTargets(v.snapTargets),
      snapTolerance: typeof v.snapTolerance === 'number' && v.snapTolerance >= 1 && v.snapTolerance <= 30 ? v.snapTolerance : SNAP_TOLERANCE_PX,
      smartGuides: v.smartGuides !== false,
      showRulers: v.showRulers !== false,
      showGuides: v.showGuides !== false,
      lockGuides: v.lockGuides === true,
      showGrid: v.showGrid === true,
      rulerOrigin: v.rulerOrigin === 'document' ? 'document' : 'artboard',
      alignTo: v.alignTo === 'key' || v.alignTo === 'artboard' ? v.alignTo : 'selection',
      moveArtwork: v.moveArtwork !== false,
    }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

function readTargets(raw: unknown): SnapTargets {
  const out = { ...DEFAULT_SNAP_TARGETS }
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(out) as (keyof SnapTargets)[]) {
      const v = (raw as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out[k] = v
    }
  }
  return out
}

/** What the selection is, for the context bar and the announcement. */
export interface SelectionSummary {
  level: SelectionLevel
  /** Objects selected whole. */
  objects: number
  /** Anchors and segments selected. */
  parts: number
  /** Paths with parts selected. */
  partPaths: number
  /** The name of the one selected object, when there is one. */
  name: string | null
  /** The entered group's name, when inside one. */
  scopeName: string | null
}

/** Did a patch turn a live shape into a plain path? */
function expandedShapes(before: TracePayload, after: TracePayload, patch: TracePatch): boolean {
  for (const id of touchedIds(patch)) {
    const a = before.tree.objects[id]
    const b = after.tree.objects[id]
    if (a?.domain.type === 'trace.path' && a.domain.shape && b?.domain.type === 'trace.path' && !b.domain.shape) return true
  }
  return false
}

function isSelectionValue(value: unknown): value is TraceSelection {
  return !!value && !Array.isArray(value) && typeof value === 'object' && 'objects' in (value as object)
}

export class TraceEditor {
  phase: EditorPhase = { kind: 'opening' }
  payload: TracePayload | null = null
  /** A document being shown instead of `payload` — a drag in progress. */
  preview: TracePayload | null = null
  scene: SceneIndex | null = null
  viewport: Viewport = createViewport(800, 600)
  viewMode: ViewMode = 'preview'
  selection: TraceSelection = EMPTY_SELECTION
  /**
   * The selection a gesture in progress is showing — the copies an alt-drag is
   * moving, before they exist in the document. Drawn instead of `selection`.
   */
  gestureSelection: TraceSelection | null = null
  preferences: TracePreferences
  /** A pivot the person dragged somewhere, until the selection changes. */
  origin: Point | null = null
  /** The transforms since the selection last changed, oldest first — what "again" repeats. */
  transforms: TransformRecord[] = []
  /** Words for history labels, set by the workbench to the reader's language. */
  text: TraceCatalog = traceEn
  /** The path the Pen or Curvature pen is drawing, or null (26.3). */
  pen: PenState | null = null
  /**
   * The keyboard's pen point, in document space: where Enter places an anchor
   * when the Pen is driven without a pointer (26.3).
   */
  keyboardCursor: Point | null = null
  /**
   * A sentence the context bar owes the person once (26.4): that a live shape
   * became a plain path because its geometry was edited directly.
   */
  /**
   * A sentence the context bar owes the person: parameters lost as a side
   * effect (26.4), or an edit refused because it would change something
   * locked (26.7).
   */
  notice:
    | 'expanded'
    | 'locked'
    | 'needsTwo'
    | 'clipNotPath'
    | 'instanceContent'
    | 'pasteLoss'
    // the clipboard's own: a copy or a paste that did nothing says why, so Ctrl+C and Ctrl+V are never silent
    | 'copyNothing'
    | 'pasteEmpty'
    | 'pasteNowhere'
    | null = null
  /** Why a symbol operation was refused (26.9), said in the context bar until dismissed. */
  symbolNotice: SymbolNotice | null = null
  /** The artboard being worked on (26.10): the Artboard tool's, what the rulers count from. */
  activeArtboardId: string | null = null
  /** The object the others align to (26.10), one of the selection. */
  keyObject: string | null = null
  /** The guide last grabbed, which Delete removes (26.10). */
  selectedGuide: string | null = null
  /** Bumped when the suite's Align tool asks for the Align menu; the context bar opens it. */
  alignMenuRequests = 0
  /** Soft proofing (26.11): this window's way of looking, not the document. */
  proof: ProofView = { ...DEFAULT_PROOF }
  /** The output preview — overprint, separations, ink coverage (26.11). */
  output: OutputView = { ...DEFAULT_OUTPUT }
  /** The ink amounts under the pointer while the output preview is on, plate by plate. */
  inkReadout: number[] | null = null
  /** What the output preview last measured: the most ink, how much is over the limit, how it was made. */
  outputStats: OutputStats | null = null
  /** The output preview is rendering its plates. */
  outputBusy = false
  /**
   * The plates the output preview last rendered, where and how finely — read
   * by the canvas for the readout under the pointer. Not state anyone redraws on.
   */
  outputFrame: { result: SeparationResult; region: Rect; pixelsPerUnit: number } | null = null
  /** The project's ICC profiles this editor reads (26.11). */
  readonly profileRecords: ProjectProfiles
  private readonly unsubscribeProfiles: () => void
  /** What a Pathfinder button would produce, in document space, while it is hovered. */
  resultPreview: PathGeometry | null = null
  /**
   * The Construction panel's guided review (26.17), as the canvas draws it —
   * the candidate references, the decisions, the anchors protected or forced.
   * Not part of the drawing: nobody else sees it and nothing undoes it.
   */
  constructionReview: ConstructionReviewView | null = null
  /** The project palette global swatches resolve through (26.5), kept current by subscription. */
  palette: Palette = EMPTY_PALETTE
  /** Which of fill and stroke the Colors panel, swatches and the Eyedropper put paint into. */
  paintSlot: PaintSlot = 'fill'
  /** The gradient stop selected on the canvas and in the Gradient panel, by index. */
  gradientStop: number | null = null
  /**
   * The appearance new objects are drawn with, once the person has chosen
   * one (26.5): the last paint they set, as every vector editor keeps a
   * current fill and stroke. Null keeps each tool's own default.
   */
  currentAppearance: Appearance | null = null
  /** The text being edited and its caret (26.8); `typing` is what the next keystroke is set in. */
  textEdit: (TextCaret & { id: string; typing: SpanAttributes | null }) | null = null
  /** What a new text is set in: the last formatting chosen with no text selected (26.8). */
  textDefaults: SpanAttributes = {}
  /** The run of steps that typing folds into: the key and the history entry. */
  private lastCoalesce: { key: string; id: string } | null = null
  /** The last paste: what was pasted and where the window's middle was, so pasting it again steps aside instead of stacking the copies on one another. */
  private lastPaste: { copied: ClipboardPayload | null; at: Point; times: number } | null = null
  private unsubscribeFonts: (() => void) | null = null
  private unsubscribeImages: (() => void) | null = null
  private readonly palettes: ProjectPalettes
  private readonly unsubscribePalette: () => void
  /** The project's symbol library this editor reads and publishes to (26.9). */
  readonly symbolRecords: SymbolRecords
  private readonly unsubscribeSymbols: () => void
  private readonly unsubscribeLibrary: () => void
  /** A publish is in progress: the library's change is this editor's own, and the next step redraws. */
  private publishing = false
  private expandedNoticeShown = false
  history: HistoryState = EMPTY_HISTORY
  autosave: AutosaveState = IDLE_AUTOSAVE
  loadReport: LoadReport = { repairedOrphans: [], wrappedTopLevel: [], unknownTypes: [] }
  savedVersion = 0
  /** How long `open` took, for the 25.7 document-open budget. */
  openedInMs = 0
  /** Bumped on every change anyone should redraw for. */
  version = 0
  /** Bumped only when document content changes — what the renderer's cache keys on. */
  contentVersion = 0
  /** Bumped when the selection or the preferences that shape it change. */
  selectionVersion = 0
  /** This editor's history origin: undo walks only these entries (25.5). */
  readonly author = nid('origin')
  /**
   * Collaboration (26.13): the shared state this drawing is bound to, what
   * carries a change made here right now, and who else is in it. The binding
   * is `null` until the shared state has loaded — the drawing is shown and
   * editable from its stored copy meanwhile, and what was done before the
   * binding is replayed onto the shared state when it arrives.
   */
  collaboration: CollaborationStatus | null = null
  peers: CreativePeer[] = []
  /** The person whose view this one follows, by session. */
  following: string | null = null
  /** Committed steps since the last version was taken — what the version policy weighs. */
  editsSinceVersion = 0
  private binding: { crdt: TraceCrdt; handle: CreativeSyncHandle; offRemote: () => void; offReplaced: () => void } | null = null
  private readonly syncProvider: CreativeSyncProvider | null
  private readonly bindAlone: number
  /** Waiting for someone else before joining the shared state (26.14). */
  private standby = false
  private readonly presenceChannel: CreativePresenceChannel | null
  private readonly syncOrigin = {}
  private openedPayload: TracePayload | null = null
  private unsubscribeSync: (() => void) | null = null
  private unsubscribePresence: (() => void) | null = null
  private cursorAt: Point | null = null
  /** The drawing's comment threads, oldest first — their pins' numbers (26.13). */
  comments: readonly CommentThread[] = []
  /** The thread opened in the Comments panel and ringed on the canvas. */
  focusedComment: string | null = null
  showResolvedComments = false
  private readonly commentChannel: CreativeCommentChannel | null
  private unsubscribeComments: (() => void) | null = null
  /** The drawing's versions, newest first (26.13). */
  versions: readonly VersionEntry[] = []
  private readonly versionChannel: CreativeVersionChannel | null
  private unsubscribeVersions: (() => void) | null = null
  private withdrawVersionSource: (() => void) | null = null
  /** The drawing as the last version taken here had it — what the next one counts changes against. */
  private versionBase: TracePayload | null = null
  private lastVersionAt = 0
  private unsubscribeAssets: (() => void) | null = null
  private linksCache: { key: unknown[]; links: TraceLink[] } | null = null
  private presenceTimer: ReturnType<typeof setTimeout> | null = null
  private presenceSentAt = 0

  private session: CreativeSession<TracePayload> | null = null
  private readonly listeners = new Set<() => void>()
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private readonly unasked = savesWhenAsked(() => (this.autosave.dirtySince !== null ? this.saveNow() : undefined))
  /** Left with the drawing kept (26.14): see `suspend`. */
  private suspended = false
  private readonly store: CreativeDocumentStore
  private readonly autosaveMs: number
  private readonly now: () => number
  private fitted = false
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null
  /** The selection before and after each of this editor's history entries. */
  private readonly selectionAt = new Map<string, { before: TraceSelection; after: TraceSelection }>()
  private frameCache: { key: string; frame: SelectionFrame | null } | null = null

  constructor(readonly projectId: string, options: EditorOptions = {}) {
    this.store = options.store ?? creativeDocuments
    this.syncProvider = options.sync === undefined ? creativeSync() : options.sync
    this.bindAlone = options.bindAlone ?? BIND_ALONE
    this.presenceChannel = options.presence === undefined ? creativePresence() : options.presence
    this.commentChannel = options.comments === undefined ? creativeComments() : options.comments
    this.versionChannel = options.versions === undefined ? creativeVersions() : options.versions
    this.autosaveMs = options.autosaveMs ?? 1200
    this.now = options.now ?? (() => Date.now())
    this.storage = options.storage === undefined ? defaultStorage() : options.storage
    this.preferences = readPreferences(this.storage)
    this.palettes = options.palettes ?? projectPalettes
    this.palette = this.palettes.get(projectId)
    // a profile arriving — this project's, read from its storage — repaints CMYK through it (26.11)
    this.profileRecords = options.profiles ?? projectProfiles
    this.unsubscribeProfiles = iccProfiles.subscribe(() => {
      if (this.disposed) return
      this.frameCache = null
      this.contentVersion++
      this.emit()
    })
    void this.profileRecords.activate(projectId).catch(() => {})
    // a swatch edited anywhere — another panel, another environment — repaints here
    // a face or HarfBuzz arriving lays every text out again (26.8)
    this.unsubscribeFonts = onFontsChanged(() => {
      this.index()
      this.frameCache = null
      this.contentVersion++
      this.emit()
    })
    // a placed image's pixels arriving replace its placeholder (26.12)
    this.unsubscribeImages = creativeImages.subscribe(() => {
      if (this.disposed) return
      this.frameCache = null
      this.contentVersion++
      this.emit()
    })
    this.unsubscribePalette = this.palettes.subscribe(projectId, (palette) => {
      if (palette === this.palette) return
      this.palette = palette
      this.contentVersion++
      this.emit()
    })
    // a project symbol edited anywhere — this document, another, another window — redraws its instances here (26.9)
    this.symbolRecords = options.symbols ?? projectSymbols
    setSymbolLibrary(this.symbolRecords.get(projectId))
    this.unsubscribeSymbols = this.symbolRecords.subscribe(projectId, (list) => setSymbolLibrary(list))
    this.unsubscribeLibrary = onSymbolLibraryChanged(() => {
      if (this.publishing || this.disposed) return
      this.index()
      this.frameCache = null
      this.contentVersion++
      this.emit()
    })
  }

  /* -------------------------------------------------------------- */
  /* Paint (26.5)                                                   */
  /* -------------------------------------------------------------- */

  /** What paint resolution needs: the palette, this document, its patterns. */
  paintContext(): PaintContext {
    return { palette: this.palette, documentId: this.documentId, patterns: this.shown?.patterns }
  }

  /** The project palette service this editor reads — for the Swatches panel to edit. */
  get paletteService(): ProjectPalettes {
    return this.palettes
  }

  /* -------------------------------------------------------------- */
  /* Colour management (26.11)                                      */
  /* -------------------------------------------------------------- */

  /** The document's colour engine: its settings over the profiles this window has. */
  get colorEngine(): ColorEngine {
    return engineFor((this.drawing ?? this.payload)?.settings.color)
  }

  /** The document's colour settings, defaults filled in. */
  get documentColor(): DocumentColor {
    return this.colorEngine.settings
  }

  /**
   * Plan a change to the document's colour — counted and compared, nothing
   * changed yet — or say why it cannot be made. `assign` keeps the numbers.
   */
  planColor(next: DocumentColor, assign = false): ColorChange | { refused: ColorRefusal } | null {
    if (!this.payload) return null
    return planColorChange(this.payload, next, { assign })
  }

  /** Make a planned change: the settings and every converted colour, as one step. */
  applyColorChange(change: ColorChange): boolean {
    if (!this.payload) return false
    const h = this.text.history
    // a change that converts nothing and reads nothing differently is a setting, and is called one
    const kind = change.plan.kind
    const label = kind === 'mode' ? h.colorMode : kind === 'assign' ? (change.plan.colors ? h.colorAssign : h.colorSettings) : change.patch ? h.colorConvert : h.colorSettings
    return this.commit(colorChangePatch(change, this.payload), label)
  }

  /**
   * Change colour settings that convert nothing — the intent, black point
   * compensation, the space new RGB colours are made in. One step.
   */
  setColorSettings(change: Partial<Pick<DocumentColor, 'intent' | 'bpc' | 'rgb'>>): boolean {
    if (!this.payload) return false
    const color = { ...this.documentColor, ...change }
    return this.commit({ op: 'setSettings', settings: { ...this.payload.settings, color } }, this.text.history.colorSettings)
  }

  setProof(change: Partial<ProofView>): void {
    this.proof = { ...this.proof, ...change }
    this.selectionVersion++
    this.emit()
  }

  setOutput(change: Partial<OutputView>): void {
    this.output = { ...this.output, ...change }
    if (this.output.mode === 'off') this.inkReadout = null
    this.selectionVersion++
    this.emit()
  }

  /** The output preview reports what it rendered and measured. */
  setOutputStats(stats: OutputStats | null, busy = false): void {
    this.outputStats = stats
    this.outputBusy = busy
    this.selectionVersion++
    this.emit()
  }

  /** The canvas reports the inks under the pointer; the Output panel reads them. */
  setInkReadout(inks: number[] | null): void {
    const same = inks === this.inkReadout || (!!inks && !!this.inkReadout && inks.length === this.inkReadout.length && inks.every((v, i) => Math.abs(v - this.inkReadout![i]) < 0.005))
    if (same) return
    this.inkReadout = inks
    this.selectionVersion++
    this.emit()
  }

  setPaintSlot(slot: PaintSlot): void {
    if (this.paintSlot === slot) return
    this.paintSlot = slot
    this.selectionVersion++
    this.emit()
  }

  setGradientStop(index: number | null): void {
    if (this.gradientStop === index) return
    this.gradientStop = index
    this.selectionVersion++
    this.emit()
  }

  /**
   * Commit a paint edit, and make what it painted the current appearance —
   * the next object drawn looks like the last one painted.
   */
  applyPaint(edit: Edit, label: string): boolean {
    const ok = this.applyEdit(edit, label)
    if (ok && this.payload) {
      const first = paintTargets(this.payload, this.selection)[0]
      const o = first ? this.payload.tree.objects[first] : undefined
      if (o?.domain.type === 'trace.path') this.currentAppearance = copyAppearance(o.domain.appearance)
    }
    return ok
  }

  /** Change the current appearance itself — paint chosen with nothing selected. */
  setCurrentAppearance(appearance: Appearance | null): void {
    this.currentAppearance = appearance
    this.selectionVersion++
    this.emit()
  }

  /** The appearance a new object is drawn with: the current one, or the tool's default. */
  newAppearance(fallback: () => Appearance = () => basicAppearance()): Appearance {
    return this.currentAppearance ? copyAppearance(this.currentAppearance) : fallback()
  }

  /**
   * Show a patch's result without committing it — a colour slider while it is
   * dragged, a gradient handle while it moves. `null` goes back to the document.
   */
  previewPatch(patch: TracePatch | null): void {
    if (!patch || !this.payload) {
      if (this.preview) this.setPreview(null)
      return
    }
    try {
      this.setPreview(applyTracePatch(this.payload, patch, { preview: true }), this.selection)
    } catch {
      this.setPreview(null)
    }
  }


  /* -------------------------------------------------------------- */
  /* Text (26.8)                                                    */
  /* -------------------------------------------------------------- */

  /** Whether a text object is being edited, and where its caret is. */
  get textEditing(): boolean {
    return this.textEdit !== null
  }

  /** The text object being edited, with its current shape. */
  editedText(): { id: string; domain: TextDomain; shape: TextShape } | null {
    const payload = this.shown
    const te = this.textEdit
    if (!payload || !te) return null
    const o = payload.tree.objects[te.id]
    if (!o || o.domain.type !== 'trace.text') return null
    return { id: te.id, domain: o.domain, shape: textShapeIn(payload.tree, o.domain) }
  }

  /** Start editing a text object, with the caret at `offset` (its end by default). */
  beginTextEdit(id: string, offset?: number, focus?: number): boolean {
    const o = this.payload?.tree.objects[id]
    if (!o || o.domain.type !== 'trace.text') return false
    const caret = clampCaret(o.domain.content, { anchor: offset ?? maxOffset(o.domain.content), focus: focus ?? offset ?? maxOffset(o.domain.content) })
    this.textEdit = { id, ...caret, typing: null }
    const scope = this.selection.scope
    this.selection = normalizeSelection(this.payload!, objectSelection([id], scope))
    this.selectionChanged(true)
    this.lastCoalesce = null
    this.emit()
    return true
  }

  /**
   * Stop editing. A text left empty is removed, as every editor removes an
   * empty text frame — folded into the step that made it, when that was the
   * last one.
   */
  endTextEdit(): void {
    const te = this.textEdit
    if (!te) return
    this.textEdit = null
    const o = this.payload?.tree.objects[te.id]
    if (o?.domain.type === 'trace.text' && plainText(o.domain.content) === '\n' && !effectiveFlags(this.payload!.tree, o.id).locked) {
      this.commit({ op: 'remove', ids: [o.id] }, this.text.history.delete, { selection: { ...EMPTY_SELECTION, scope: this.selection.scope }, coalesce: `text:${o.id}` })
    }
    this.lastCoalesce = null
    this.selectionVersion++
    this.emit()
  }

  /** Move the caret or the selection inside the edited text. */
  setTextCaret(anchor: number, focus: number = anchor): void {
    const te = this.textEdit
    const edited = this.editedText()
    if (!te || !edited) return
    const next = clampCaret(edited.domain.content, { anchor, focus })
    if (next.anchor === te.anchor && next.focus === te.focus) return
    this.textEdit = { ...te, ...next, typing: null }
    // moving the caret ends a run of typing: the next keystroke is a new step
    this.lastCoalesce = null
    this.selectionVersion++
    this.emit()
  }

  moveTextCaret(motion: Motion, extend: boolean): void {
    const te = this.textEdit
    const edited = this.editedText()
    if (!te || !edited) return
    const next = moveCaret(edited.domain.content, edited.shape, te, motion, extend)
    this.setTextCaret(next.anchor, next.focus)
  }

  /** Replace the edited text's content, as one step (typing folds into the last one). */
  private editContent(change: (content: TextSpan[], caret: TextCaret) => TextEditResult, label: string, coalesce: string | null): boolean {
    const te = this.textEdit
    const edited = this.editedText()
    if (!te || !edited || !this.payload) return false
    const o = this.payload.tree.objects[te.id]
    if (!o || o.domain.type !== 'trace.text') return false
    const result = change(o.domain.content, te)
    const domain: TextDomain = { ...o.domain, content: result.content }
    const ok = this.commit({ op: 'setDomain', entries: [{ id: o.id, domain }] }, label, coalesce ? { coalesce: `text:${o.id}:${coalesce}` } : {})
    if (ok) {
      this.textEdit = { id: o.id, ...clampCaret(result.content, result.caret), typing: te.typing }
      this.selectionVersion++
      this.emit()
    }
    return ok
  }

  /** Type at the caret, over the selection. */
  typeText(text: string): boolean {
    if (!text) return false
    const typing = this.textEdit?.typing ?? undefined
    const ok = this.editContent((content, caret) => typeText(content, caret, text, typing ?? undefined), this.text.history.type, 'type')
    return ok
  }

  deleteText(dir: -1 | 1, unit: 'char' | 'word' = 'char'): boolean {
    return this.editContent((content, caret) => deleteText(content, caret, dir, unit), this.text.history.type, 'delete')
  }

  /**
   * Set character attributes. Editing with a selection: on it. Editing with a
   * caret: on what is typed next. Not editing, with text objects selected: on
   * all of their text, one step. Nothing selected: on the next text made.
   */
  formatText(change: { [K in keyof CharacterAttributes]?: CharacterAttributes[K] | null } & { cs?: string | null }, label = this.text.history.textFormat): boolean {
    const te = this.textEdit
    if (te) {
      if (collapsed(te)) {
        const typing = { ...(this.textEdit!.typing ?? commonAttributes(this.editedText()!.domain.content, te.anchor, te.anchor).attributes) } as Record<string, unknown>
        for (const [k, v] of Object.entries(change)) if (v === null) delete typing[k]
        else if (v !== undefined) typing[k] = v
        this.textEdit = { ...te, typing: typing as SpanAttributes }
        this.selectionVersion++
        this.emit()
        return true
      }
      return this.editContent((content, caret) => ({ content: formatSelection(content, caret, change), caret }), label, null)
    }
    const targets = this.selectedTexts()
    if (!targets.length || !this.payload) {
      const next = { ...this.textDefaults } as Record<string, unknown>
      for (const [k, v] of Object.entries(change)) if (v === null) delete next[k]
      else if (v !== undefined) next[k] = v
      this.textDefaults = next as SpanAttributes
      this.selectionVersion++
      this.emit()
      return true
    }
    const entries = targets.map((o) => {
      const d = o.domain as TextDomain
      return { id: o.id, domain: { ...d, content: formatRich(d.content, 0, plainText(d.content).length, change) } as TextDomain }
    })
    return this.commit({ op: 'setDomain', entries }, label)
  }

  /** Set paragraph attributes (or a paragraph style) — on the selection's paragraphs, or on the selected texts. */
  formatParagraph(change: { p?: Partial<ParagraphAttributes>; ps?: string | null; clearP?: boolean }, label = this.text.history.textFormat): boolean {
    const te = this.textEdit
    if (te) return this.editContent((content, caret) => ({ content: formatSelectionParagraphs(content, caret, change), caret }), label, null)
    const targets = this.selectedTexts()
    if (!targets.length || !this.payload) {
      if (change.p) this.textDefaults = { ...this.textDefaults, p: { ...(this.textDefaults.p ?? {}), ...change.p } }
      if (change.ps !== undefined) this.textDefaults = { ...this.textDefaults, ps: change.ps ?? undefined }
      this.selectionVersion++
      this.emit()
      return true
    }
    const entries = targets.map((o) => {
      const d = o.domain as TextDomain
      return { id: o.id, domain: { ...d, content: formatParagraphs(d.content, 0, plainText(d.content).length, change) } as TextDomain }
    })
    return this.commit({ op: 'setDomain', entries }, label)
  }

  /** The text objects the selection holds, whole. */
  selectedTexts(): TraceObject[] {
    const payload = this.payload
    if (!payload) return []
    return this.selection.objects.map((id) => payload.tree.objects[id]).filter((o): o is TraceObject => !!o && o.domain.type === 'trace.text')
  }

  /** The characters a new text starts with, before anything is typed. */
  private newTextContent(): TextSpan[] {
    const { p, ps, ...chars } = this.textDefaults
    return richFromPlain('', Object.keys(chars).length ? chars : undefined, p || ps ? { ...(p ? { p } : {}), ...(ps ? { ps } : {}) } : undefined)
  }

  /** Place a point text at a document point and start editing it. */
  createPointText(at: Point): string | null {
    return this.createText('point', at, null)
  }

  /** Draw a text area and start editing it. */
  createAreaText(rect: { x: number; y: number; width: number; height: number }): string | null {
    return this.createText('area', { x: rect.x, y: rect.y }, { width: Math.max(4, rect.width), height: Math.max(4, rect.height) })
  }

  private createText(kind: 'point' | 'area', at: Point, frame: { width: number; height: number } | null): string | null {
    const payload = this.payload
    if (!payload) return null
    const parent = drawingParent(payload, this.selection)
    if (!parent) return null
    const inverse = invert(worldTransform(payload.tree, parent)) ?? IDENTITY
    const object = textObject({
      parentId: parent,
      order: nextOrderIn(payload.tree, parent),
      kind,
      content: this.newTextContent(),
      ...(frame ? { frame } : {}),
      // upright in the page, whatever the layer's own transform: the parent's inverse, then the point
      transform: compose(inverse, translation(at.x, at.y)) as Matrix,
      name: this.text.doc.text,
    })
    if (!this.commit({ op: 'insert', objects: [object] }, this.text.history.type, { selection: objectSelection([object.id]), coalesce: `text:${object.id}` })) return null
    this.beginTextEdit(object.id, 0)
    // the next keystroke continues the step that made the text
    this.lastCoalesce = { key: `text:${object.id}:type`, id: this.history.past[this.history.past.length - 1].id }
    return object.id
  }

  /**
   * Type on a path: the path becomes the text's path — the text takes its
   * place, and the path's own paint goes, as in every editor.
   */
  createPathText(pathId: string, at: Point): string | null {
    const payload = this.payload
    const path = payload?.tree.objects[pathId]
    if (!payload || !path || path.domain.type !== 'trace.path' || !path.parentId || effectiveFlags(payload.tree, pathId).locked) return null
    const geometry = transformGeometry(path.domain.geometry, path.transform)
    const sampler = pathSampler(geometry, false)
    let start = 0
    if (sampler) {
      const parentInverse = invert(worldTransform(payload.tree, path.parentId)) ?? IDENTITY
      const local = applyToPoint(parentInverse, at)
      const near = nearestOnGeometry(geometry, local)
      if (near) {
        // the fraction of the length at the nearest point, sampled
        let best = 0
        let bestD = Infinity
        for (let k = 0; k <= 200; k++) {
          const q = sampler.at((k / 200) * sampler.length)
          const d = Math.hypot(q.x - near.point.x, q.y - near.point.y)
          if (d < bestD) (bestD = d), (best = k / 200)
        }
        start = best
      }
    }
    const object = textObject({
      parentId: path.parentId,
      order: path.order,
      kind: 'path',
      content: this.newTextContent(),
      path: { geometry, start, end: 1, align: 'baseline', flip: false, spacing: 0, offset: 0 },
      name: this.text.doc.text,
    })
    const ok = this.commit(
      batch([{ op: 'remove', ids: [pathId] }, { op: 'insert', objects: [object] }])!,
      this.text.history.type,
      { selection: objectSelection([object.id]), coalesce: `text:${object.id}` },
    )
    if (!ok) return null
    this.beginTextEdit(object.id, 0)
    this.lastCoalesce = { key: `text:${object.id}:type`, id: this.history.past[this.history.past.length - 1].id }
    return object.id
  }

  /* -------------------------------------------------------------- */
  /* Subscription                                                   */
  /* -------------------------------------------------------------- */

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion(): number {
    return this.version
  }

  /**
   * What a panel re-renders on: content and selection, not the camera. A
   * string, so `useSyncExternalStore` compares it by value.
   */
  panelVersion(): string {
    // and why a symbol operation was refused (26.9)
    return `${this.contentVersion}:${this.selectionVersion}:${this.history.past.length}:${this.symbolNotice?.kind ?? ''}`
  }

  private emit(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }

  /* -------------------------------------------------------------- */
  /* Selection                                                      */
  /* -------------------------------------------------------------- */

  /**
   * Change the selection. Accepts a selection, or object ids (kept in the
   * current scope). Normalised against the document — what does not exist or
   * is hidden is dropped — and a change that changes nothing does nothing, so
   * an announcement is only made for a real change.
   */
  setSelection(next: TraceSelection | readonly string[]): void {
    const wanted = isSelectionValue(next) ? next : objectSelection(next as readonly string[], this.selection.scope)
    const normal = this.payload ? normalizeSelection(this.payload, wanted) : wanted
    // selecting anything else ends editing a text (26.8)
    if (this.textEdit && !(normal.objects.length === 1 && normal.objects[0] === this.textEdit.id)) this.endTextEdit()
    if (sameSelection(normal, this.selection)) return
    this.selection = normal
    // "nothing is selected to copy" is out of date the moment something is
    if (this.notice === 'copyNothing' && (normal.objects.length || Object.keys(normal.parts).length)) this.notice = null
    this.selectionChanged(true)
    this.emit()
  }

  private selectionChanged(fromPerson: boolean): void {
    this.selectionVersion++
    this.frameCache = null
    // the key object is one of the selection, or none (26.10)
    if (this.keyObject && !this.selection.objects.includes(this.keyObject)) this.keyObject = null
    if (fromPerson) {
      // a new selection is a new sequence: "again" repeats what was done to
      // *this* selection, and a dragged pivot belonged to the last one
      this.transforms = []
      this.origin = null
    }
    this.persistSelection()
    // a selection is an event, not a motion: said at once, as the presence service does
    this.announce(true)
  }

  /** Object ids selected whole — what most commands act on. */
  get selectedIds(): readonly string[] {
    return this.selection.objects
  }

  /** The selection drawn on the canvas: a gesture's, while one runs. */
  get shownSelection(): TraceSelection {
    return this.gestureSelection ?? this.selection
  }

  summary(): SelectionSummary {
    const payload = this.shown
    const sel = this.shownSelection
    const objects = payload?.tree.objects ?? {}
    const owners = partOwners(sel)
    const single = sel.objects.length === 1 && !owners.length ? objects[sel.objects[0]] : undefined
    const partPath = owners.length === 1 && !sel.objects.length ? objects[owners[0]] : undefined
    return {
      level: payload ? selectionLevel(payload, sel) : 'none',
      objects: sel.objects.length,
      parts: partCount(sel),
      partPaths: owners.length,
      name: single?.name ?? partPath?.name ?? null,
      scopeName: sel.scope ? (objects[sel.scope]?.name ?? null) : null,
    }
  }

  private persistSelection(): void {
    const id = this.documentId
    if (!id || !this.storage) return
    try {
      this.storage.setItem(SELECTION_KEY + id, serializeSelection(this.selection) ?? '')
    } catch {
      // storage refused: the selection is simply not remembered
    }
  }

  private restoreSelection(): void {
    const id = this.documentId
    if (!id || !this.storage || !this.payload) return
    let raw: string | null = null
    try {
      raw = this.storage.getItem(SELECTION_KEY + id)
    } catch {
      raw = null
    }
    const restored = normalizeSelection(this.payload, parseSelection(raw))
    if (!sameSelection(restored, this.selection)) {
      this.selection = restored
      this.selectionVersion++
    }
  }

  /* -------------------------------------------------------------- */
  /* Preferences and settings                                       */
  /* -------------------------------------------------------------- */

  setPreferences(patch: Partial<TracePreferences>): void {
    this.preferences = { ...this.preferences, ...patch }
    if (patch.reference) this.origin = null
    this.frameCache = null
    try {
      this.storage?.setItem(PREFS_KEY, JSON.stringify(this.preferences))
    } catch {
      // kept for this session
    }
    this.selectionVersion++
    this.emit()
  }

  /** The document's settings — the unit every readout shows. One undoable step. */
  setSettings(settings: TraceSettings): boolean {
    return this.commit({ op: 'setSettings', settings }, this.text.history.settings)
  }

  /** Commit what a path operation computed (26.3), with the selection it leaves. */
  applyEdit(edit: Edit, label: string): boolean {
    return this.commit(edit.patch, label, edit.selection ? { selection: edit.selection } : {})
  }

  dismissNotice(): void {
    this.notice = null
    this.emit()
  }

  /** Say why a command did nothing (26.7). */
  /**
   * A dialogue the workbench is asked to open — Document Setup, Image Trace —
   * from a key, a menu or the context bar alike: the editor holds the request,
   * the workbench (which owns the dialogues) answers it and clears it.
   */
  dialogRequest: 'documentSetup' | 'imageTrace' | null = null

  requestDialog(kind: 'documentSetup' | 'imageTrace' | null): void {
    if (this.dialogRequest === kind) return
    this.dialogRequest = kind
    this.emit()
  }

  setNotice(notice: NonNullable<TraceEditor['notice']>): void {
    this.notice = notice
    this.emit()
  }

  setResultPreview(g: PathGeometry | null): void {
    this.resultPreview = g
    this.emit()
  }

  setConstructionReview(view: ConstructionReviewView | null): void {
    this.constructionReview = view
    this.emit()
  }

  /** Start, continue or stop drawing a path with the Pen. */
  setPen(pen: PenState | null): void {
    this.pen = pen
    this.emit()
  }

  setKeyboardCursor(p: Point | null): void {
    this.keyboardCursor = p
    this.emit()
  }

  /* -------------------------------------------------------------- */
  /* Lifecycle                                                      */
  /* -------------------------------------------------------------- */

  /**
   * Open the project's most recent drawing, or create one — or, with
   * `create`, a new one beside the others (37.23). A drawing written by a
   * newer build is refused with a sentence — never opened, because the next
   * save would strip what that build added (25.1).
   */
  async open(
    documentId?: string,
    names: { title?: string; layer?: string } = {},
    options: { create?: boolean } = {},
  ): Promise<void> {
    const title = names.title ?? 'Untitled drawing'
    const started = typeof performance !== 'undefined' ? performance.now() : 0
    markOpen('open')
    try {
      let id = documentId
      if (!id && !options.create) {
        const existing = (await this.store.listProject(this.projectId)).filter(
          (m) => m.kind === TRACE_DOCUMENT_KIND,
        )
        id = existing[0]?.id
      }
      const result = id
        ? await CreativeSession.open(id, { store: this.store })
        : await CreativeSession.create(
            { kind: TRACE_DOCUMENT_KIND, modeId: TRACE_MODE_ID, projectId: this.projectId, title, payloadSchema: 1 },
            { store: this.store, now: this.now() },
          )
      if (this.disposed) return
      if (!result.ok) {
        const refusal = result.refusal
        this.phase =
          refusal.reason === 'newer-payload' || refusal.reason === 'newer-envelope'
            ? { kind: 'refused', reason: 'newer', message: refusal.reason }
            : { kind: 'refused', reason: 'missing', message: refusal.reason }
        this.emit()
        return
      }
      this.session = result.session as CreativeSession<TracePayload>
      this.session.activate()
      this.loadReport = id ? lastLoadReport() : { repairedOrphans: [], wrappedTopLevel: [], unknownTypes: [] }
      let payload = this.session.payload
      if (!id && names.layer) {
        // a new document's first layer is named in the reader's language; the
        // model cannot know it, so the editor names it before the first save
        const layer = layersOf(payload.tree)[0]
        if (layer) {
          payload = applyTracePatch(payload, { op: 'setMeta', entries: [{ id: layer.id, name: names.layer }] })
          this.session.commit(payload)
        }
      }
      this.setPayload(payload, true)
      this.openedPayload = payload
      // a new drawing is written before it is shown, so it is a project
      // citizen — listed, searchable, reopenable — from its first frame
      if (!id) await this.saveNow()
      if (this.disposed) return
      this.openedInMs = typeof performance !== 'undefined' ? performance.now() - started : 0
      // what was selected when this drawing was last open, where it still exists
      this.restoreSelection()
      this.phase = { kind: 'ready' }
      markOpen('ready')
      this.emit()
      // the shared state loads behind the drawing: it is shown from its stored copy at once (26.13);
      // a large one waits for someone to share it with (26.14)
      if (this.objectCount <= this.bindAlone) void this.bind()
      else if (this.syncProvider) {
        this.standby = true
        this.collaboration = { state: 'standby', pending: 0, detail: null }
      }
      this.joinPresence()
      this.joinComments()
      this.joinVersions()
      this.joinAssets()
    } catch (error) {
      if (this.disposed) return
      this.phase = {
        kind: 'refused',
        // a document that does not read is said to be damaged and left as it is (26.14)
        reason: error instanceof TraceLoadError || error instanceof DamagedPayloadError ? 'corrupt' : 'missing',
        message: (error as Error)?.message ?? 'unknown',
      }
      this.emit()
    }
  }

  get documentId(): string | null {
    return this.session?.meta.id ?? null
  }

  get title(): string {
    return this.session?.meta.title ?? ''
  }

  /**
   * Name the drawing (37.23) — what its tab, the context bar and the project's
   * lists call it. The envelope's, not the payload's, so not an undo step; and
   * written at once, so the tab is renamed now and not at the next autosave.
   */
  renameDrawing(title: string): boolean {
    const name = title.trim()
    if (!this.session || !name || name === this.session.meta.title) return false
    this.session.rename(name)
    this.emit()
    void this.saveNow()
    return true
  }

  /** Has this editor been disposed — a kept one is, once it is let go. */
  get isDisposed(): boolean {
    return this.disposed
  }

  /** Is this editor kept while its environment is not shown (26.14). */
  get isSuspended(): boolean {
    return this.suspended
  }

  /**
   * Leaving the environment with the drawing kept (26.14): the 25.7 budget for
   * switching environments (400 ms) is with both documents retained, and
   * reopening a drawing at the scale target takes seconds. The pending save is
   * written and this person leaves the drawing's presence; the shared state, the
   * autosave and the libraries go on, so coming back is showing it again.
   */
  async suspend(): Promise<void> {
    if (this.disposed || this.suspended) return
    this.suspended = true
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    // shown again while the save was being written — Trace left and come back to
    // at once — or let go meanwhile: either way there is no presence to leave now
    if (this.disposed || !this.suspended) return
    if (this.presenceTimer) clearTimeout(this.presenceTimer)
    this.presenceTimer = null
    this.presenceChannel?.publish(null)
    this.unsubscribePresence?.()
    this.unsubscribePresence = null
    this.peers = []
    this.following = null
  }

  /** Back in the environment: in the drawing's presence again, as it was left. */
  resume(): void {
    if (this.disposed || !this.suspended) return
    this.suspended = false
    if (this.phase.kind === 'ready') this.joinPresence()
    this.emit()
  }

  /** Leaving the environment: flush the pending save, release the session's hold. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    if (this.saveTimer) clearTimeout(this.saveTimer)
    if (this.session && this.autosave.dirtySince !== null) await this.saveNow()
    this.disposed = true
    this.unasked()
    this.unsubscribePalette()
    this.unsubscribeSymbols()
    this.unsubscribeLibrary()
    this.unsubscribeFonts?.()
    this.unsubscribeImages?.()
    this.unsubscribeProfiles()
    this.unbind()
    if (this.session?.state === 'active') this.session.deactivate()
    this.listeners.clear()
  }

  /* -------------------------------------------------------------- */
  /* Document                                                       */
  /* -------------------------------------------------------------- */

  /** The document to draw: the preview while a gesture runs, the document otherwise. */
  get shown(): TracePayload | null {
    return this.preview ?? this.payload
  }

  /**
   * The scene is the index of what is shown — of the preview, while a gesture
   * runs. An index takes its predecessor's entries and retires it, so there is
   * one in use at a time: a collaborator's change arriving in the middle of a
   * drag indexed the document while the canvas went on drawing the preview,
   * and the gesture ended on a retired index, losing what it had drawn.
   */
  private index(): void {
    const shown = this.shown
    if (shown) this.scene = SceneIndex.forPayload(shown, this.scene)
  }

  private setPayload(payload: TracePayload, contentChanged: boolean): void {
    this.payload = payload
    this.index()
    if (contentChanged) this.contentVersion++
  }

  /**
   * Show `payload` in place of the document until the gesture commits or
   * cancels, with `selection` drawn in place of the selection — the copies an
   * alt-drag is moving are selected before they exist.
   */
  setPreview(payload: TracePayload | null, selection: TraceSelection | null = null): void {
    this.preview = payload
    this.gestureSelection = payload ? selection : null
    this.frameCache = null
    this.index()
    this.contentVersion++
    this.emit()
  }

  /** The scene of what is shown — the preview's during a gesture. */
  get shownScene(): SceneIndex | null {
    this.index()
    return this.shown ? this.scene : null
  }

  /**
   * Apply one patch as one undoable transaction. Returns false when there is
   * no document or the patch was refused by the model (a cycle, a missing
   * parent), in which case nothing changed.
   *
   * `selection` is the selection the step leaves behind — the copies after a
   * duplicate, nothing after a delete; `record` is the transform, for "again".
   */
  commit(
    patch: TracePatch | null,
    label: string,
    options: { selection?: TraceSelection; record?: TransformRecord; coalesce?: string } = {},
  ): boolean {
    if (!patch || !this.payload || !this.session) return false
    const before = this.payload
    if (touchedIds(patch).some(isInstanceContent)) {
      // an instance's content is its symbol's: it changes by an override, or in the symbol (26.9)
      this.notice = 'instanceContent'
      this.emit()
      return false
    }
    if (touchesLocked(before, patch)) {
      // locked means not mutable (25.4), for every edit from anywhere: say so
      // rather than do nothing silently
      this.notice = 'locked'
      this.emit()
      return false
    }
    let after: TracePayload
    let inverse: TracePatch
    try {
      after = applyTracePatch(before, patch)
      // 37.10: an edit inside a main component redefines the component, in the
      // same step — every instance follows it, and an undo takes both back
      const synced = syncMains(before, after, touchedIds(patch), this.now(), this.documentId)
      if (synced.refused) return this.refuseSymbol(synced.refused)
      if (synced.patch) {
        patch = batch([patch, synced.patch])!
        after = applyTracePatch(after, synced.patch)
      }
      inverse = invertTracePatch(before, patch)
    } catch {
      return false
    }
    // shared (26.13): written to the shared state, and shown as the shared state projects it
    if (this.binding) after = this.binding.crdt.commitLocal(before, patch, after)
    this.editsSinceVersion++
    this.versionDue(after)
    this.preview = null
    this.gestureSelection = null
    const last = this.history.past[this.history.past.length - 1]
    // typing folds into one step (26.8): a keystroke that continues the run
    // the last step began extends that step instead of adding one
    const folds =
      !!options.coalesce &&
      !!last &&
      last.origin === this.author &&
      this.lastCoalesce?.id === last.id &&
      (this.lastCoalesce.key === options.coalesce || options.coalesce.startsWith(`${this.lastCoalesce.key.split(':').slice(0, 2).join(':')}`)) &&
      !this.history.future.some((e) => e.origin === this.author)
    const id = folds ? last.id : nid('ctx')
    if (folds) {
      const whole = foldPatches(last.patch as TracePatch, patch)
      const merged = {
        ...last,
        patch: whole,
        inverse: foldPatches(inverse, last.inverse as TracePatch, true),
        objectIds: touchedIds(whole),
        at: this.now(),
      }
      this.history = { past: [...this.history.past.slice(0, -1), { ...merged, bytes: estimateBytes(merged.patch) + estimateBytes(merged.inverse) }], future: this.history.future }
    } else {
      this.history = commitHistory(this.history, {
        id,
        label,
        objectIds: touchedIds(patch),
        patch,
        inverse,
        at: this.now(),
        origin: this.author,
      })
    }
    this.lastCoalesce = options.coalesce ? { key: options.coalesce, id } : null
    if (!this.expandedNoticeShown && label !== this.text.history.expand && expandedShapes(before, after, patch)) {
      // parameters were lost as a side effect of an edit: say so, once a session
      this.expandedNoticeShown = true
      this.notice = 'expanded'
    }
    const selectionAfter = normalizeSelection(after, options.selection ?? this.selection)
    this.selectionAt.set(id, { before: folds ? (this.selectionAt.get(id)?.before ?? this.selection) : this.selection, after: selectionAfter })
    this.pruneSelectionHistory()
    if (options.record) this.transforms = [...this.transforms, options.record]
    this.apply(after, selectionAfter)
    return true
  }

  /**
   * Keep only the latest `keep` of this editor's own undo steps (26.14) — the
   * degradation policy's `trim-undo-history`, when memory is critical. Each
   * step holds its patch and its inverse, so at the scale target the oldest
   * are where most of the history's bytes are. Says how many went.
   */
  trimHistory(keep: number): number {
    const mine = this.history.past.filter((e) => e.origin === this.author)
    if (mine.length <= keep) return 0
    const drop = new Set(mine.slice(0, mine.length - keep).map((e) => e.id))
    this.history = { past: this.history.past.filter((e) => !drop.has(e.id)), future: this.history.future }
    for (const id of drop) this.selectionAt.delete(id)
    this.emit()
    return drop.size
  }

  private pruneSelectionHistory(): void {
    if (this.selectionAt.size <= this.history.past.length + this.history.future.length + 8) return
    const live = new Set([...this.history.past, ...this.history.future].map((e) => e.id))
    for (const key of this.selectionAt.keys()) if (!live.has(key)) this.selectionAt.delete(key)
  }

  private apply(after: TracePayload, selection?: TraceSelection): void {
    const before = this.payload
    // a project symbol's definition changed here — edited, or put back by an
    // undo: every document of the project draws it from the library (26.9)
    this.publishing = true
    try {
      publishChanged(this.symbolRecords, this.projectId, before, after)
    } finally {
      this.publishing = false
    }
    this.setPayload(after, true)
    if (this.textEdit) {
      // an undo can take the edited text away, or shorten it under the caret
      const o = after.tree.objects[this.textEdit.id]
      if (!o || o.domain.type !== 'trace.text') this.textEdit = null
      else this.textEdit = { ...this.textEdit, ...clampCaret(o.domain.content, this.textEdit) }
    }
    this.session?.commit(after)
    // the selection the history recorded, or what is left of the current one
    const next = normalizeSelection(after, selection ?? this.selection)
    if (!sameSelection(next, this.selection)) {
      this.selection = next
      this.selectionChanged(false)
    }
    this.frameCache = null
    // a path being drawn that an undo took away is no longer being drawn
    if (this.pen && !after.tree.objects[this.pen.pathId]) this.pen = null
    this.autosave = markChanged(this.autosave, this.now())
    this.scheduleSave()
    this.emit()
  }

  /* -------------------------------------------------------------- */
  /* Artboards, guides, rulers, grid, align (26.10)                 */
  /* -------------------------------------------------------------- */

  /** What a gesture snaps to, from the person's preferences and this document. */
  snapOptions(payload: TracePayload | null = this.shown): SnapOptions {
    const p = this.preferences
    return {
      targets: { ...p.snapTargets, pixel: p.pixelGrid || p.snapTargets.pixel },
      tolerancePx: p.snapTolerance,
      guides: p.showGuides ? (payload?.guides ?? []) : [],
      grid: payload?.settings.grid ?? DEFAULT_GRID,
    }
  }

  /** The artboard being worked on, resolved against the document. */
  get activeArtboard(): Artboard | null {
    return this.payload ? activeArtboard(this.payload, this.activeArtboardId, this.selection) : null
  }

  setActiveArtboard(id: string | null): void {
    if (id === this.activeArtboardId) return
    this.activeArtboardId = id
    this.frameCache = null
    this.selectionVersion++
    this.emit()
  }

  /** Where the rulers and the x/y fields count from, in document space. */
  rulerOrigin(): Point {
    const a = this.preferences.rulerOrigin === 'artboard' ? this.activeArtboard : null
    return a ? { x: a.x, y: a.y } : { x: 0, y: 0 }
  }

  setKeyObject(id: string | null): void {
    const next = id && this.selection.objects.includes(id) ? id : null
    if (next === this.keyObject) return
    this.keyObject = next
    this.selectionVersion++
    this.emit()
  }

  newArtboard(rect: { x: number; y: number; width: number; height: number }, name?: string): string | null {
    if (!this.payload) return null
    const edit = addArtboard(this.payload, rect, name ?? this.text.artboards.defaultName(this.payload.artboards.length + 1))
    if (!this.applyEdit(edit, this.text.history.artboardNew)) return null
    this.setActiveArtboard(edit.id)
    return edit.id
  }

  duplicateArtboardById(id: string, withArtwork = true): string | null {
    const payload = this.payload
    if (!payload) return null
    const copy = (ids: string[], m: Matrix): TracePatch | null => {
      const dup = duplicateObjects(payload, ids)
      if (!dup.patch) return null
      const after = applyTracePatchStep(payload, dup.patch)
      return batch([dup.patch, transformPatch(after, objectSelection(dup.roots), m)])
    }
    const edit = duplicateArtboard(payload, id, this.text.artboards.defaultName(payload.artboards.length + 1), withArtwork, copy)
    if (!edit.id || !this.applyEdit(edit, this.text.history.artboardDuplicate)) return null
    this.setActiveArtboard(edit.id)
    return edit.id
  }

  deleteArtboardsById(ids: readonly string[]): boolean {
    if (!this.payload) return false
    return this.applyEdit(deleteArtboards(this.payload, ids), this.text.history.artboardDelete)
  }

  renameArtboardTo(id: string, name: string): boolean {
    return !!this.payload && this.applyEdit(renameArtboard(this.payload, id, name), this.text.history.artboardRename)
  }

  setArtboard(id: string, change: Parameters<typeof updateArtboard>[2]): boolean {
    return !!this.payload && this.applyEdit(updateArtboard(this.payload, id, change), this.text.history.artboardResize)
  }

  /** The document's bleed — pagina al vivo — on every artboard, one undo step. */
  setDocumentBleed(bleed: readonly [number, number, number, number]): boolean {
    return !!this.payload && this.applyEdit(setBleedEverywhere(this.payload, bleed), this.text.history.bleed)
  }

  moveArtboardBy(id: string, dx: number, dy: number, withArtwork = this.preferences.moveArtwork): boolean {
    const payload = this.payload
    if (!payload) return false
    const moveObjects = (ids: string[], m: Matrix) => (ids.length ? transformPatch(payload, objectSelection(ids), m) : null)
    return this.applyEdit(moveArtboard(payload, id, dx, dy, withArtwork, moveObjects), this.text.history.artboardMove)
  }

  reorderArtboardBy(id: string, delta: -1 | 1): boolean {
    return !!this.payload && this.applyEdit(reorderArtboard(this.payload, id, delta), this.text.history.artboardReorder)
  }

  fitArtboardTo(id: string, to: 'artwork' | 'selection'): boolean {
    if (!this.payload) return false
    return this.applyEdit(fitArtboard(this.payload, id, to === 'selection' ? this.selection : null), this.text.history.artboardResize)
  }

  addGuide(axis: 'x' | 'y', at: number, artboardId: string | null = null): string | null {
    if (!this.payload) return null
    const g = newGuide(axis, at, artboardId)
    if (!this.applyEdit(addGuides(this.payload, [g]), this.text.history.guideAdd)) return null
    this.selectedGuide = g.id
    return g.id
  }

  moveGuideTo(id: string, at: number): boolean {
    if (!this.payload || this.preferences.lockGuides) return false
    return this.applyEdit(moveGuide(this.payload, id, at), this.text.history.guideMove)
  }

  setGuide(id: string, change: Partial<Pick<TraceGuide, 'locked' | 'color' | 'artboardId' | 'at'>>): boolean {
    return !!this.payload && this.applyEdit(updateGuide(this.payload, id, change), this.text.history.guideEdit)
  }

  deleteGuides(ids: readonly string[] | 'all'): boolean {
    if (!this.payload) return false
    const done = this.applyEdit(removeGuides(this.payload, ids), this.text.history.guideDelete)
    if (done && (ids === 'all' || (this.selectedGuide && ids.includes(this.selectedGuide)))) this.selectedGuide = null
    return done
  }

  guidesFromSelection(axes: readonly ('x' | 'y')[] = ['x', 'y'], centres = true): boolean {
    if (!this.payload) return false
    const board = this.activeArtboard
    return this.applyEdit(guidesFromSelection(this.payload, this.selection, { axes, centres, artboardId: board?.id ?? null }), this.text.history.guideAdd)
  }

  selectGuide(id: string | null): void {
    if (id === this.selectedGuide) return
    this.selectedGuide = id
    this.selectionVersion++
    this.emit()
  }

  /** The box Align measures an object by: the frame's — geometric or visual. */
  private alignBox = (id: string) => {
    const scene = this.scene
    if (!scene) return EMPTY_RECT
    const e = scene.get(id)
    if (!e) return EMPTY_RECT
    if (this.preferences.boundsMode === 'visual') {
      const v = visualBounds(scene, id)
      if (v !== EMPTY_RECT) return v
    }
    return e.geometric
  }

  private alignOptions() {
    const to = this.preferences.alignTo
    const board = this.activeArtboard
    return {
      to,
      keyId: this.keyObject ?? (to === 'key' ? (this.selection.objects[this.selection.objects.length - 1] ?? null) : null),
      artboard: board ? { x: board.x, y: board.y, width: board.width, height: board.height } : null,
      boxOf: this.alignBox,
    }
  }

  /** The rail's Align tool: open the Align menu where the person can see it. */
  requestAlignMenu(): void {
    this.alignMenuRequests++
    this.emit()
  }

  align(edge: AlignEdge): boolean {
    if (!this.payload) return false
    return this.applyEdit(alignSelection(this.payload, this.selection, edge, this.alignOptions()), this.text.history.align)
  }

  /** Centre on both axes, as one step (36.21). */
  alignCenter(): boolean {
    if (!this.payload) return false
    return this.applyEdit(centerSelection(this.payload, this.selection, this.alignOptions()), this.text.history.align)
  }

  distribute(kind: DistributeKind, spacing: number | null = null): boolean {
    if (!this.payload) return false
    return this.applyEdit(distributeSelection(this.payload, this.selection, kind, { ...this.alignOptions(), spacing }), this.text.history.distribute)
  }

  /* -------------------------------------------------------------- */
  /* Symbols (26.9)                                                 */
  /* -------------------------------------------------------------- */

  /** The drawing: the document being edited (26.9's editing session, which a definition waited in, is gone since 37.10). */
  get drawing(): TracePayload | null {
    return this.payload
  }

  private refuseSymbol(refusal: SymbolNotice | undefined): false {
    if (refusal) {
      this.symbolNotice = refusal
      this.emit()
    }
    return false
  }

  dismissSymbolNotice(): void {
    this.symbolNotice = null
    this.emit()
  }

  /** Say why a symbol operation did nothing — or what a swap could not keep (37.11). */
  setSymbolNotice(refusal: SymbolNotice): void {
    this.refuseSymbol(refusal)
  }

  /**
   * Make the selection a symbol, in its place an instance of it — 26.9's way,
   * kept for code that wants a definition with no main. The person makes a
   * component ({@link makeComponent}).
   */
  makeSymbol(name: string, scope: 'document' | 'project'): boolean {
    if (!this.payload) return false
    const edit = createSymbol(this.payload, this.selection, name, scope, this.now())
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.symbolNew)
  }

  /**
   * Make the selection a component, in place (37.10): the same objects, where
   * they were, become its main, and every copy of it — duplicated, placed —
   * an instance that follows each edit made to the main.
   */
  makeComponent(name: string, scope: 'document' | 'project'): boolean {
    if (!this.payload) return false
    const edit = createComponent(this.payload, this.selection, name, scope, this.now(), this.documentId)
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.componentNew)
  }

  /** The main of a component, when it is in this drawing (37.10). */
  mainOf(symbolId: string): string | null {
    return this.payload ? (mainsOf(this.payload.tree).get(symbolId)?.id ?? null) : null
  }

  /**
   * Go to a component's main (37.10): selected and brought into view — in the
   * drawing it is in, which {@link openDrawing} opens when it is another.
   * False when it is nowhere this drawing knows: then it can be restored.
   */
  goToMain(symbolId: string): boolean {
    const payload = this.payload
    if (!payload) return false
    const main = mainsOf(payload.tree).get(symbolId)
    if (main) {
      this.setSelection(objectSelection([main.id]))
      const box = this.scene?.get(main.id)?.geometric
      if (box && !isEmpty(box) && this.viewport.width > 0) {
        const pad = Math.max(box.width, box.height) * 0.25 + 24
        this.viewport = fit(this.viewport, { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 })
        this.frameCache = null
        this.emit()
      }
      return true
    }
    // another drawing of the project holds it — unless it was deleted there
    const symbol = resolveSymbol(payload.tree, symbolId)
    if (symbol?.home && symbol.home !== this.documentId && !symbol.lastMain && this.openDrawing) {
      this.openDrawing(symbol.home, symbolId)
      return true
    }
    return false
  }

  /** Set by the workbench: open another drawing of the project, and go to a component's main there. */
  openDrawing: ((documentId: string, mainOf: string) => void) | null = null

  /**
   * Put a component's main back (37.10) — where it was deleted from, or, for
   * one that never had a main on this canvas, beside the selected instance.
   */
  restoreMainComponent(symbolId: string): boolean {
    const payload = this.payload
    if (!payload) return false
    const id = this.selection.objects.length === 1 ? this.selection.objects[0] : null
    const instance = id ? payload.tree.objects[id] : undefined
    let fallback: MainPlace | null = null
    if (instance?.parentId) {
      const box = this.scene?.get(instance.id)?.geometric
      const step = box && !isEmpty(box) ? box.width + 40 : 40
      fallback = { parentId: instance.parentId, order: instance.order, transform: compose(translation(step, 0), instance.transform) as Matrix }
    } else {
      // in the middle of the view
      const parent = drawingParent(payload, this.selection)
      const at = this.toDocument(this.viewport.width / 2, this.viewport.height / 2)
      if (parent) fallback = { parentId: parent, order: nextOrderIn(payload.tree, parent), transform: compose(invert(worldTransform(payload.tree, parent)) ?? IDENTITY, translation(at.x, at.y)) as Matrix }
    }
    return this.applyEdit(restoreMain(payload, symbolId, fallback), this.text.history.componentRestore)
  }

  /** Place an instance of a symbol, centred on `at` — the centre of the view when not given. */
  placeSymbolAt(symbolId: string, at?: Point): boolean {
    if (!this.payload) return false
    const point = at ?? this.toDocument(this.viewport.width / 2, this.viewport.height / 2)
    const parent = drawingParent(this.payload, this.selection)
    if (!parent) return false
    // placed inside a main, the component's own content is checked for a cycle as it is redefined (37.10)
    const edit = placeSymbol(this.payload, symbolId, point, parent)
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.symbolPlace)
  }

  /** Detach the selected instances (26.9's Break link; 37.11's name, Figma's — Ctrl+Alt+B). */
  breakSelectedLinks(): boolean {
    if (!this.payload) return false
    return this.applyEdit(breakLinks(this.payload, this.selection.objects), this.text.history.symbolBreak)
  }

  /**
   * Swap the component the selected instances show (37.11), keeping what
   * they change of the objects that match by name. What the new component
   * had nowhere to keep is said, by the objects' names.
   */
  swapSelectedInstances(symbolId: string): boolean {
    if (!this.payload) return false
    const edit = swapInstances(this.payload, this.selection.objects, symbolId)
    if (!this.applyEdit(edit, this.text.history.symbolSwap)) return false
    if (edit.dropped.length) this.refuseSymbol({ kind: 'swapDropped', names: edit.dropped })
    return true
  }

  /**
   * Combine the selected mains' components as variants of one set (37.12) —
   * a new one, or the set one of them is already in.
   */
  combineSelectedAsVariants(): boolean {
    const payload = this.payload
    if (!payload) return false
    const symbolIds = this.selection.objects.map((id) => mainSymbolOf(payload.tree.objects[id])).filter((s): s is string => !!s)
    const edit = combineAsVariants(payload, symbolIds, this.text.symbols.firstVariantProperty, this.now())
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.variantsCombine)
  }

  /**
   * Switch the selected instances to the variant with `property` set to
   * `value` (37.12), keeping what they change of the objects that match by
   * name; what found no place is said.
   */
  switchSelectedVariant(property: string, value: string): boolean {
    if (!this.payload) return false
    const edit = switchVariant(this.payload, this.selection.objects, property, value)
    if (!this.applyEdit(edit, this.text.history.variantSwitch)) return false
    if (edit.dropped.length) this.refuseSymbol({ kind: 'swapDropped', names: edit.dropped })
    return true
  }

  /** Give an instance's component property a value (37.12) — `undefined` follows the main again. */
  setInstanceProperty(instanceId: string, propertyId: string, value: boolean | string | undefined): boolean {
    if (!this.payload) return false
    const edit = setComponentPropertyValue(this.payload, instanceId, propertyId, value)
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.propertyValue)
  }

  /** Change a component property's default (37.12): the main's own value, which instances that have not set it follow. */
  setComponentPropertyDefault(symbolId: string, propertyId: string, value: boolean | string): boolean {
    if (!this.payload) return false
    const edit = setPropertyDefault(this.payload, symbolId, propertyId, value, this.now(), this.documentId)
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.propertyDefault)
  }

  /**
   * Push what the selected instance changes to its main component (37.11):
   * one step, after which every instance draws it and this one follows the
   * main again. Refused, and said, when the main is in another drawing.
   */
  pushSelectedToMain(): boolean {
    const payload = this.payload
    if (!payload || this.selection.objects.length !== 1) return false
    const edit = pushOverrides(payload, this.selection.objects[0], this.now(), this.documentId)
    if (edit.refused) return this.refuseSymbol(edit.refused)
    return this.applyEdit(edit, this.text.history.symbolPush)
  }

  /**
   * Where a symbol is used across the project: this drawing counted live,
   * the others from what they recorded when they last saved.
   */
  symbolUsage(symbolId: string, drawing: TracePayload | null = this.drawing): Promise<SymbolUsage> {
    const current = this.documentId && drawing ? { documentId: this.documentId, title: this.title, payload: drawing } : null
    return symbolUsage(this.store, this.projectId, symbolId, current, this.symbolRecords.get(this.projectId))
  }

  /** The project's library, as last loaded. */
  projectLibrary(): readonly TraceSymbol[] {
    return this.symbolRecords.get(this.projectId)
  }

  /**
   * Take a project symbol out of the project's library. Refused while any
   * document draws it — they would be left with only their own copies.
   */
  async removeFromLibrary(symbolId: string): Promise<boolean> {
    const usage = await this.symbolUsage(symbolId)
    if (usage.instances > 0) return false
    this.symbolRecords.update(this.projectId, (list) => list.filter((s) => s.id !== symbolId))
    return true
  }

  get canUndo(): boolean {
    return !!nextUndo(this.history, this.author)
  }

  get canRedo(): boolean {
    return !!nextRedo(this.history, this.author)
  }

  /** Undo this editor's last step, and put back the selection it was taken with. */
  undo(): boolean {
    if (!this.payload) return false
    this.lastCoalesce = null
    const step = undoHistory(this.history, this.author)
    if (!step) return false
    this.history = step.state
    this.transforms = []
    // only what is still this person's to take back (26.13): a field a
    // collaborator has written since keeps their value
    this.apply(
      this.advance(this.payload, rebaseStep(this.payload, step.entry.inverse as TracePatch, step.entry.patch as TracePatch)),
      this.selectionAt.get(step.entry.id)?.before,
    )
    return true
  }

  redo(): boolean {
    if (!this.payload) return false
    this.lastCoalesce = null
    const step = redoHistory(this.history, this.author)
    if (!step) return false
    this.history = step.state
    this.transforms = []
    this.apply(
      this.advance(this.payload, rebaseStep(this.payload, step.entry.patch as TracePatch, step.entry.inverse as TracePatch)),
      this.selectionAt.get(step.entry.id)?.after,
    )
    return true
  }

  /* -------------------------------------------------------------- */
  /* Transforming the selection                                     */
  /* -------------------------------------------------------------- */

  /** The selection's frame in the document as it is shown, cached per revision. */
  frame(): SelectionFrame | null {
    const payload = this.shown
    const scene = this.shownScene
    if (!payload || !scene) return null
    const sel = this.shownSelection
    const key = `${this.contentVersion}:${this.selectionVersion}:${this.preferences.boundsMode}:${this.gestureSelection ? 'g' : ''}`
    if (this.frameCache?.key === key) return this.frameCache.frame
    const frame = isEmptySelection(sel) ? null : selectionFrame(payload, scene, sel, this.preferences.boundsMode)
    this.frameCache = { key, frame }
    return frame
  }

  /** The pivot rotations, reflections and alt-scales turn about, in document space. */
  pivot(frame: SelectionFrame | null = this.frame()): Point | null {
    if (this.origin) return this.origin
    return frame ? framePoint(frame, this.preferences.reference) : null
  }

  setOrigin(p: Point | null): void {
    this.origin = p
    this.emit()
  }

  /** The numbers the transform panel shows, or null with nothing selected. */
  readout(): FrameReadout | null {
    const frame = this.frame()
    if (!frame) return null
    // x and y count from the ruler origin (26.10): the document's, or the active artboard's
    const r = readout(frame, this.preferences.reference)
    const o = this.rulerOrigin()
    return { ...r, x: r.x - o.x, y: r.y - o.y }
  }

  /**
   * Apply a document-space transform to the selection as one undoable step.
   * `pivot` is where it turned about, so "again" can turn the next selection
   * about the same place on *its* frame; a move has none.
   */
  applyTransform(m: Matrix, label: string, options: { pivot?: Point | null; duplicate?: boolean } = {}): boolean {
    const payload = this.payload
    if (!payload || isEmptySelection(this.selection)) return false
    // typing the width a thing already has is not a step anybody wants to undo
    if (!options.duplicate && matrixEquals(m, IDENTITY, 1e-15)) return false
    const frame = this.frame()
    let base = payload
    let selection = this.selection
    let insert: TracePatch | null = null
    if (options.duplicate) {
      const dup = duplicateObjects(payload, transformTargets(payload, this.selection))
      if (dup.patch) {
        insert = dup.patch
        base = applyTracePatchStep(payload, dup.patch)
        selection = objectSelection(dup.roots, this.selection.scope)
      }
    }
    const moved = transformPatch(base, selection, m, { scaleStrokes: this.preferences.scaleStrokes })
    const patch = batch([insert, moved])
    if (!patch) return false
    const record = recordOf(m, options.pivot ?? null, frame, !!insert, label)
    return this.commit(patch, label, { selection, record })
  }

  /** Move the selection by a document-space offset. */
  moveBy(dx: number, dy: number, duplicate = false): boolean {
    if (dx === 0 && dy === 0 && !duplicate) return false
    return this.applyTransform(translation(dx, dy), this.text.history.move, { duplicate })
  }

  /** One arrow key: the shared nudge distance (26.2), times its multiplier with shift. */
  nudge(dirX: -1 | 0 | 1, dirY: -1 | 0 | 1, large = false): boolean {
    const d = nudgeDistance(large)
    return this.moveBy(dirX * d, dirY * d)
  }

  rotateBy(degrees: number): boolean {
    const pivot = this.pivot()
    if (!pivot) return false
    return this.applyTransform(rotateAbout(pivot, (degrees * Math.PI) / 180), this.text.history.rotate, { pivot })
  }

  /** Reflect across the frame's vertical axis (`'x'`, left and right swap) or its horizontal one. */
  reflect(axis: 'x' | 'y'): boolean {
    const frame = this.frame()
    if (!frame) return false
    const pivotDoc = this.pivot(frame)!
    const inverse = invert(frame.matrix)
    const pivot = inverse ? applyToPoint(inverse, pivotDoc) : this.preferences.reference
    return this.applyTransform(reflectInFrame(frame, pivot, axis), this.text.history.reflect, { pivot: pivotDoc })
  }

  /**
   * Set one number of the frame — what the transform panel's fields do.
   *
   * A size typed against *visual* bounds is the size the person will see.
   * Strokes do not scale with their paths unless asked to, so the paint's
   * reach past the geometry stays what it is, and the geometry is scaled to
   * the typed size less that reach — not by the ratio of the two visual
   * sizes, which would leave a 204-wide field reading 200.15.
   */
  setField(field: FrameField, value: number): boolean {
    const frame = this.frame()
    const payload = this.payload
    const scene = this.scene
    if (!frame || !payload || !scene) return false
    let target = frame
    let wanted = field === 'x' ? value + this.rulerOrigin().x : field === 'y' ? value + this.rulerOrigin().y : value
    if ((field === 'width' || field === 'height') && this.preferences.boundsMode === 'visual' && !this.preferences.scaleStrokes) {
      const geometric = selectionFrame(payload, scene, this.selection, 'geometric')
      if (geometric) {
        wanted = value - (frame[field] - geometric[field])
        target = geometric
      }
    }
    const m = fieldTransform(target, this.preferences.reference, field, wanted, this.preferences.proportional)
    if (!m) return false
    const pivot = field === 'x' || field === 'y' ? null : framePoint(frame, this.preferences.reference)
    const h = this.text.history
    const label =
      field === 'x' || field === 'y'
        ? h.move
        : field === 'rotation'
          ? h.rotate
          : field === 'shear'
            ? h.shear
            : h.scale
    return this.applyTransform(m, label, { pivot })
  }

  /**
   * Transform again: repeat the last transform on the current selection,
   * about the same place on its frame. After a duplicating move it duplicates
   * again — a step-and-repeat.
   */
  transformAgain(): boolean {
    const last = this.transforms[this.transforms.length - 1]
    if (!last) return false
    const frame = this.frame()
    const sequence = this.transforms
    const ok = this.applyTransform(replay(last, frame), last.label, {
      pivot: last.pivot && frame ? framePoint(frame, last.pivot) : null,
      duplicate: last.duplicate,
    })
    // repeating is not a new kind of step: the sequence stays what it was
    if (ok) this.transforms = sequence
    return ok
  }

  /**
   * Repeat every transform since the selection last changed, in order, as one
   * undoable step — a move and a rotation, again, together.
   */
  repeatSequence(): boolean {
    const sequence = this.transforms
    if (!sequence.length || !this.payload) return false
    let payload = this.payload
    let selection = this.selection
    const steps: TracePatch[] = []
    for (const record of sequence) {
      const scene = SceneIndex.forPayload(payload, null)
      const frame = selectionFrame(payload, scene, selection, this.preferences.boundsMode)
      let base = payload
      if (record.duplicate) {
        const dup = duplicateObjects(payload, transformTargets(payload, selection))
        if (dup.patch) {
          steps.push(dup.patch)
          base = applyTracePatchStep(payload, dup.patch)
          selection = objectSelection(dup.roots, selection.scope)
        }
      }
      const step = transformPatch(base, selection, replay(record, frame), {
        scaleStrokes: this.preferences.scaleStrokes,
      })
      payload = step ? applyTracePatchStep(base, step) : base
      if (step) steps.push(step)
    }
    const ok = this.commit(batch(steps), this.text.history.repeat, { selection })
    if (ok) this.transforms = sequence
    return ok
  }

  /**
   * Delete what is selected: whole objects, and the selected anchors of
   * paths selected by their parts (26.3) — deleting two anchors of a path
   * deletes two anchors, not the path.
   */
  deleteSelection(): boolean {
    const payload = this.payload
    if (!payload) return false
    if (Object.keys(this.selection.parts).length) {
      const anchors = deleteAnchors(payload, this.selection.parts)
      const whole = this.selection.objects.filter((id) => !!payload.tree.objects[id])
      const patch = batch([anchors.patch, whole.length ? { op: 'remove', ids: whole } : null])
      return this.commit(patch, this.text.history.deleteAnchor, { selection: { ...EMPTY_SELECTION, scope: this.selection.scope } })
    }
    const layers = layersOf(payload.tree).length
    const ids = touchedObjects(this.selection).filter((id) => {
      const o = payload.tree.objects[id]
      // a drawing is never left without a layer to draw into
      return !!o && !(o.domain.type === 'trace.layer' && layers <= 1)
    })
    if (!ids.length) return false
    return this.commit({ op: 'remove', ids }, this.text.history.delete, {
      selection: { ...EMPTY_SELECTION, scope: this.selection.scope },
    })
  }

  /**
   * Copy what is selected to the creative clipboard (25.5): the objects with
   * everything under them, the symbols and patterns they use, and — for the
   * other environments — their paths. False when nothing selected can be copied.
   */
  copySelection(): boolean {
    const payload = this.payload
    if (!payload) return false
    const clip = clipOf(payload, this.scene, this.selection, this.projectId)
    if (!clip) {
      this.setNotice('copyNothing')
      return false
    }
    creativeClipboard.write(clipboardPayload(clip, this.documentId ?? '', this.now()))
    this.dismissClipboardNotice()
    return true
  }

  /** A copy or a paste that works takes down what the one before it said. */
  private dismissClipboardNotice(): void {
    if (this.notice === 'copyNothing' || this.notice === 'pasteEmpty' || this.notice === 'pasteNowhere') this.dismissNotice()
  }

  /** Copy, then delete what was copied: a path selected by its anchors is cut whole, as the object it is. */
  cutSelection(): boolean {
    const payload = this.payload
    if (!payload || !this.copySelection()) return false
    // a locked object is copied and stays, and the commit says why
    return this.commit({ op: 'remove', ids: copyTargets(payload, this.selection) }, this.text.history.cutObjects, {
      selection: { ...EMPTY_SELECTION, scope: this.selection.scope },
    })
  }

  /**
   * Paste the clipboard (25.5) as one step, above everything in the entered
   * group or the layer of the selection, and select the copies. Centred in the
   * window, unless `inPlace`, which puts it where it was copied from.
   *
   * A paste that would land on its original, or on the paste before it, steps
   * aside by a few pixels of the screen: a copy exactly under what it was
   * copied from looks like a paste that did nothing, and the next one would pile
   * up unseen. A paste that cannot happen says why — an empty clipboard (it
   * lives in this page and is emptied by a reload), no layer to put it in —
   * where it used to do nothing at all.
   */
  /**
   * Paste what was copied: in the middle of the view, or in place (where it
   * was copied from); `stack` puts it right in front of or behind the
   * selection, as Illustrator's Paste in Front and Paste in Back do (in place).
   */
  pasteClipboard(inPlace = false, stack?: 'front' | 'back'): boolean {
    const payload = this.payload
    if (!payload) return false
    const onClipboard = creativeClipboard.read()
    const read = readClipboard(this.text.doc.path, onClipboard)
    if (!read) {
      this.setNotice('pasteEmpty')
      return false
    }
    const parentId = drawingParent(payload, this.selection)
    if (!parentId) {
      this.setNotice('pasteNowhere')
      return false
    }
    let shift: Matrix = IDENTITY
    const b = read.clip.bounds
    if (!inPlace && b) {
      const middle = { x: this.viewport.width / 2, y: this.viewport.height / 2 }
      const at = this.toDocument(middle.x, middle.y)
      // a step is 16 screen pixels, in the document's units
      const stepAt = this.toDocument(middle.x + PASTE_STEP, middle.y + PASTE_STEP)
      const step = { x: stepAt.x - at.x, y: stepAt.y - at.y }
      const reach = Math.max(Math.abs(step.x), 0.25 * Math.min(b.width, b.height))
      const near = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y) <= reach
      const prior = this.lastPaste
      const original = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
      // pasting this copy again from the same view; or the first paste, when the window's middle is where it was copied from (in this drawing)
      let times = 0
      if (prior && prior.copied === onClipboard && near(prior.at)) times = prior.times + 1
      else if (onClipboard?.sourceDocumentId === (this.documentId ?? '') && near(original)) times = 1
      this.lastPaste = { copied: onClipboard, at, times }
      shift = translation(at.x + step.x * times - original.x, at.y + step.y * times - original.y)
    }
    // in front of the topmost selected object of the container, behind the lowest
    let beside: string | null = null
    if (stack) {
      const chosen = new Set(this.selection.objects)
      const siblings = childrenOf(payload.tree, parentId).filter((o) => chosen.has(o.id))
      beside = (stack === 'front' ? siblings[siblings.length - 1]?.id : siblings[0]?.id) ?? null
    }
    const edit = pasteClip(payload, read.clip, { parentId, shift, projectId: this.projectId, scope: this.selection.scope, ...(stack ? { stack: { at: stack, beside } } : {}) })
    const ok = this.commit(edit.patch, this.text.history.paste, edit.selection ? { selection: edit.selection } : {})
    if (ok) this.dismissClipboardNotice()
    // what the other editor drew beyond its paths did not come: said, as the clipboard promises (25.5)
    if (ok && read.warnKey) this.setNotice('pasteLoss')
    return ok
  }

  /**
   * Reset the selected objects' transforms: rotation, scale and shear go, and
   * each object stays centred where it was. The shared Transform tool's
   * double-click, with Trace's divergence (see `install.ts`): the literal
   * identity would move every object to the document's origin.
   */
  resetTransform(): boolean {
    const payload = this.payload
    const scene = this.scene
    if (!payload || !scene) return false
    const entries: { id: string; transform: Matrix }[] = []
    for (const id of transformTargets(payload, this.selection)) {
      const entry = scene.get(id)
      if (!entry || entry.locked) continue
      const g = entry.geometric
      const centre = { x: g.x + g.width / 2, y: g.y + g.height / 2 }
      const inverseWorld = invert(entry.world)
      const inverseParent = invert(entry.parentWorld)
      if (!inverseWorld || !inverseParent) continue
      const localCentre = applyToPoint(inverseWorld, centre)
      const target = applyToPoint(inverseParent, centre)
      entries.push({ id, transform: translation(target.x - localCentre.x, target.y - localCentre.y) })
    }
    return this.commit(entries.length ? { op: 'setTransform', entries } : null, this.text.history.resetTransform)
  }

  /** The children of the scope — or of every layer — for keyboard traversal. */
  scopeChildren(): string[] {
    const payload = this.payload
    if (!payload) return []
    const scope = this.selection.scope
    if (scope) return childrenOf(payload.tree, scope).map((c) => c.id)
    return layersOf(payload.tree).flatMap((l) => childrenOf(payload.tree, l.id).map((c) => c.id))
  }

  /* -------------------------------------------------------------- */
  /* Persistence                                                    */
  /* -------------------------------------------------------------- */

  private scheduleSave(): void {
    if (this.autosaveMs <= 0) return
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      if (due(this.autosave, this.now(), { debounceMs: this.autosaveMs, maxDelayMs: 15000 })) void this.saveNow()
      else this.scheduleSave()
    }, this.autosaveMs)
  }

  /** Write now. A failure keeps the document dirty and says why (25.5). */
  /** Called after every successful save: the workbench draws the artboards' pictures for the Board (36.27). */
  afterSave?: () => void

  async saveNow(): Promise<void> {
    if (!this.session) return
    if (this.payload) {
      // a copy of a project symbol older than the library's is refreshed before
      // it is written: it is what the drawing shows where the library is not (26.9)
      const refreshed = refreshedSymbols(this.payload, this.symbolRecords.get(this.projectId))
      if (refreshed) {
        // through the shared state like any edit: a collaborator's next projection must not take it back
        const next = this.binding
          ? this.advance(this.payload, { op: 'setSymbols', symbols: refreshed })
          : bindDocument({ ...this.payload, tree: { objects: this.payload.tree.objects }, symbols: refreshed })
        this.setPayload(next, false)
        this.session.commit(next)
      }
    }
    // the shared state this save is made from (26.13): what the next open checks it has seen
    if (this.binding) this.session.recordSync(stateVectorOf(this.binding.crdt.doc))
    this.autosave = { ...this.autosave, save: { state: 'saving' } }
    this.emit()
    try {
      await this.session.save(this.now())
      this.savedVersion++
      this.autosave = markSaved(this.savedVersion, this.now())
      // what follows a save — the artboards' pictures for the Board (36.27) — is the host's
      this.afterSave?.()
    } catch (error) {
      const name = (error as { name?: string })?.name
      this.autosave =
        name === 'QuotaExceededError'
          ? markQuota(this.autosave)
          : markFailed(this.autosave, (error as Error)?.message ?? 'save failed', this.now())
    }
    if (!this.disposed) this.emit()
  }

  /* -------------------------------------------------------------- */
  /* Collaboration (26.13)                                          */
  /* -------------------------------------------------------------- */

  /**
   * Bind the drawing to its shared state. The drawing is already shown and
   * editable from its stored copy; this runs behind it, and what it does
   * depends on what the shared state already holds:
   *
   *  - nothing: this drawing seeds it;
   *  - something that has seen everything the stored copy was saved from (or a
   *    document saved before there was a shared state): the shared state is
   *    the drawing, and the edits made here since opening are replayed onto it;
   *  - something that has *not* seen all of the stored copy: the stored copy
   *    holds work that never reached the shared state — saved on a device
   *    realtime did not reach, brought here by the Drive mirror — and it is
   *    written into the shared state, field by field, as edits made here.
   *
   * In every case the result goes through the shared state, so every client
   * converges on it.
   */
  private async bind(): Promise<void> {
    const provider = this.syncProvider
    const documentId = this.documentId
    if (!provider || !documentId || this.disposed || this.binding) return
    this.collaboration = provider.status(this.projectId)
    this.unsubscribeSync = provider.subscribe(() => {
      if (this.disposed) return
      this.collaboration = provider.status(this.projectId)
      this.emit()
    })
    let handle: CreativeSyncHandle
    try {
      handle = await provider.open(this.projectId, documentId)
    } catch (error) {
      if (this.disposed) return
      this.collaboration = { state: 'error', pending: 0, detail: (error as Error)?.message ?? null }
      this.emit()
      return
    }
    if (this.disposed) return handle.release()
    // the backend's copy, if one is coming, before deciding who seeds
    await handle.whenSynced(SYNC_WAIT_MS)
    if (this.disposed) return handle.release()
    const offReplaced = handle.onReplaced((doc) => {
      if (!this.disposed) this.attach(handle, doc)
    })
    this.attach(handle, handle.doc, offReplaced)
  }

  private attach(handle: CreativeSyncHandle, doc: Y.Doc, offReplaced?: () => void): void {
    const previous = this.binding
    previous?.offRemote()
    previous?.crdt.destroy()
    const drawing = this.drawing
    if (!drawing) return
    const crdt = new TraceCrdt(doc, this.syncOrigin)
    let next = drawing
    if (crdt.isEmpty) crdt.seed(drawing)
    else {
      const shared = crdt.project(drawing)
      const seen = this.session?.meta.sync?.stateVector
      // what the shared state lacks: the edits made here since opening — or the
      // whole stored drawing, where it holds work the shared state never saw
      const lacking = seen && !hasSeen(doc, seen) ? diffPayloads(shared, drawing) : diffPayloads(this.openedPayload ?? drawing, drawing)
      next = shared
      if (lacking) {
        try {
          next = crdt.commitLocal(shared, lacking)
        } catch {
          next = shared
        }
      }
      // the shared state is usually what is already drawn: only the difference
      // is applied, so the objects that did not change keep their identity and
      // the scene is not rebuilt for a drawing that is the same (at the 25.7
      // target, a rebuild is seconds)
      const delta = diffPayloads(drawing, next)
      try {
        next = delta ? applyTracePatch(drawing, delta) : drawing
      } catch {
        // a difference the model refuses to apply: take the projection whole
      }
    }
    this.binding = {
      crdt,
      handle,
      offRemote: crdt.onRemote((change) => this.remote(change)),
      offReplaced: offReplaced ?? previous?.offReplaced ?? (() => {}),
    }
    this.adopt(next)
  }

  /** The drawing becomes what the shared state says — no step in anybody's history. */
  private adopt(next: TracePayload, change?: RemoteChange): void {
    {
      const before = this.payload
      this.setPayload(next, true)
      this.session?.commit(next)
      if (this.textEdit && before) {
        // the caret stays with the words it was among, wherever a collaborator typed
        const was = before.tree.objects[this.textEdit.id]
        const now = next.tree.objects[this.textEdit.id]
        if (!now || now.domain.type !== 'trace.text') this.textEdit = null
        else if (was && was.domain.type === 'trace.text' && was.domain.content !== now.domain.content) {
          this.textEdit = { ...this.textEdit, ...mapCaret(was.domain.content, now.domain.content, this.textEdit) }
          this.textEdit = { ...this.textEdit, ...clampCaret(now.domain.content, this.textEdit) }
        }
      }
      // what was selected and is gone is not selected any more
      const selection = normalizeSelection(next, this.selection)
      if (!sameSelection(selection, this.selection)) {
        this.selection = selection
        this.selectionChanged(false)
      }
      if (this.pen && !next.tree.objects[this.pen.pathId]) this.pen = null
      if (this.keyObject && !next.tree.objects[this.keyObject]) this.keyObject = null
    }
    this.frameCache = null
    if (change || next !== this.openedPayload) {
      this.autosave = markChanged(this.autosave, this.now())
      this.scheduleSave()
    }
    this.emit()
  }

  /** A collaborator's change arrived. */
  private remote(change: RemoteChange): void {
    const binding = this.binding
    const drawing = this.drawing
    if (!binding || !drawing || this.disposed) return
    this.adopt(binding.crdt.reproject(drawing, change), change)
  }

  /**
   * Apply a patch as this person's change: to the shared state when the
   * drawing is bound to one. `null` leaves the drawing as it is; a patch the
   * model refuses does too.
   */
  private advance(before: TracePayload, patch: TracePatch | null): TracePayload {
    if (!patch) return before
    try {
      const after = applyTracePatch(before, patch)
      return this.binding ? this.binding.crdt.commitLocal(before, patch, after) : after
    } catch {
      return before
    }
  }

  private unbind(): void {
    const binding = this.binding
    this.binding = null
    binding?.offRemote()
    binding?.offReplaced()
    binding?.crdt.destroy()
    binding?.handle.release()
    this.unsubscribeSync?.()
    this.unsubscribeSync = null
    if (this.presenceTimer) clearTimeout(this.presenceTimer)
    this.presenceTimer = null
    this.presenceChannel?.publish(null)
    this.unsubscribePresence?.()
    this.unsubscribePresence = null
    this.unsubscribeComments?.()
    this.unsubscribeComments = null
    this.unsubscribeVersions?.()
    this.unsubscribeVersions = null
    this.withdrawVersionSource?.()
    this.withdrawVersionSource = null
    this.unsubscribeAssets?.()
    this.unsubscribeAssets = null
  }

  /** Is the drawing bound to its shared state yet. */
  get shared(): boolean {
    return !!this.binding
  }

  private joinPresence(): void {
    const channel = this.presenceChannel
    if (!channel || this.unsubscribePresence) return
    const refresh = () => {
      if (this.disposed || !this.documentId) return
      this.peers = peersIn(channel.peers(), this.documentId)
      if (this.standby && this.peers.length) {
        // someone else opened it: now there is someone to share it with
        this.standby = false
        void this.bind()
      }
      const followed = this.followedPeer()
      if (this.following && !followed) this.following = null
      const view = followed ? followView(this.viewport, followed) : null
      if (view) this.viewport = view
      this.emit()
    }
    this.unsubscribePresence = channel.subscribe(refresh)
    refresh()
    this.announce(true)
  }

  /** What this person shows the others: selection, pointer, view. */
  presenceState(): CreativePresence | null {
    const documentId = this.documentId
    if (!documentId) return null
    const ids = this.selection.objects.length ? [...this.selection.objects] : partOwners(this.selection)
    const scene = this.scene
    let bounds: Rect | null = null
    if (scene && ids.length) {
      let acc: Rect = EMPTY_RECT
      // the bounds of what is announced; past the cap the frame says enough
      for (const id of ids.slice(0, 2000)) {
        const e = scene.get(id)
        if (e) acc = union(acc, e.geometric)
      }
      bounds = isEmpty(acc) ? null : acc
    }
    return {
      modeId: TRACE_MODE_ID,
      documentId,
      ...selectionPresence(ids, bounds),
      ...(this.cursorAt ? { cursor: this.cursorAt } : {}),
      view: visibleRect(this.viewport),
    }
  }

  /** Announce presence — at once, or at most every {@link PRESENCE_MS} while things move. */
  private announce(now = false): void {
    const channel = this.presenceChannel
    if (!channel || this.disposed || this.phase.kind !== 'ready') return
    const send = () => {
      this.presenceTimer = null
      this.presenceSentAt = this.now()
      const state = this.presenceState()
      if (state) channel.publish(state)
    }
    const wait = PRESENCE_MS - (this.now() - this.presenceSentAt)
    if (now || wait <= 0) {
      if (this.presenceTimer) clearTimeout(this.presenceTimer)
      send()
    } else if (!this.presenceTimer) this.presenceTimer = setTimeout(send, wait)
  }

  /** The pointer over the drawing, in document space — `null` when it left. */
  setPresenceCursor(p: Point | null): void {
    if (p === this.cursorAt || (p && this.cursorAt && p.x === this.cursorAt.x && p.y === this.cursorAt.y)) return
    this.cursorAt = p
    this.announce()
  }

  private followedPeer(): CreativePeer | null {
    return this.following ? (this.peers.find((p) => p.sessionId === this.following) ?? null) : null
  }

  /** Follow a collaborator's view, or stop (`null`). Moving the view oneself stops it too. */
  follow(sessionId: string | null): void {
    this.following = sessionId
    const followed = this.followedPeer()
    if (sessionId && !followed) this.following = null
    const view = followed ? followView(this.viewport, followed) : null
    if (view) this.viewport = view
    this.announce()
    this.emit()
  }

  private joinComments(): void {
    const channel = this.commentChannel
    if (!channel || this.unsubscribeComments) return
    const refresh = () => {
      const documentId = this.documentId
      if (this.disposed || !documentId) return
      this.comments = [...channel.threads(this.projectId, documentId)].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
      if (this.focusedComment && !this.comments.some((t) => t.id === this.focusedComment)) this.focusedComment = null
      this.contentVersion++
      this.emit()
    }
    this.unsubscribeComments = channel.subscribe(refresh)
    refresh()
  }

  /** May this person comment here — the project role's answer, through the comment service. */
  get canComment(): boolean {
    return !!this.commentChannel?.canAdd(this.projectId)
  }

  /** The comment service this drawing's threads live in, for the panel's own actions. */
  get commentService(): CreativeCommentChannel | null {
    return this.commentChannel
  }

  /** Start a thread at `anchor`. Not an edit of the drawing: no history, nothing to save. */
  addComment(body: string, anchor: CreativeCommentAnchor): CommentThread | null {
    const documentId = this.documentId
    if (!this.commentChannel || !documentId) return null
    const thread = this.commentChannel.add(this.projectId, documentId, body, anchor)
    if (thread) this.focusComment(thread.id)
    return thread
  }

  /** Open a thread — and, with `reveal`, bring its pin into the middle of the view. */
  focusComment(id: string | null, reveal: { x: number; y: number } | null = null): void {
    this.focusedComment = id
    if (reveal) {
      const v = this.viewport
      this.viewport = { ...v, x: reveal.x - v.width / v.scale / 2, y: reveal.y - v.height / v.scale / 2 }
      this.viewMoved()
    }
    this.contentVersion++
    this.emit()
  }

  setShowResolvedComments(show: boolean): void {
    this.showResolvedComments = show
    this.contentVersion++
    this.emit()
  }

  private joinVersions(): void {
    const documentId = this.documentId
    if (!documentId || this.unsubscribeVersions) return
    // the base is a version, never the drawing as opened: until one is taken here, the newest in the list
    this.versionBase = null
    this.lastVersionAt = this.now()
    // the version service captures and restores this drawing through the editor while it is open
    this.withdrawVersionSource = provideVersionSource(documentId, {
      capture: () => this.captureVersion(),
      restore: async (data, label) => this.restoreVersion(data, label),
      text: drawingInventory,
    })
    const channel = this.versionChannel
    if (!channel) return
    const refresh = () => {
      if (this.disposed) return
      this.versions = channel.list(this.projectId, documentId)
      this.contentVersion++
      this.emit()
    }
    this.unsubscribeVersions = channel.subscribe(refresh)
    refresh()
  }

  /** The vector policy (`versions.ts`): a version is due when enough has changed for long enough. */
  private versionDue(after: TracePayload): void {
    const channel = this.versionChannel
    const documentId = this.documentId
    if (!channel || !documentId || this.editsSinceVersion < 25) return
    const size = this.scene?.entries.size ?? Object.keys(after.tree.objects).length
    if (TRACE_VERSION_POLICY.due({ edits: this.editsSinceVersion, sinceMs: this.now() - this.lastVersionAt, size })) channel.due(this.projectId, documentId)
  }

  /** The drawing as a version: its stored form, a preview, and what changed since the last one. */
  async captureVersion(): Promise<CapturedVersion | null> {
    const drawing = this.drawing
    if (!drawing) return null
    // what changed since the last version — taken here, or the newest in the list,
    // read back; the first version of a drawing says how large it is instead
    let base = this.versionBase
    if (!base && this.versions[0] && this.versionChannel) {
      try {
        base = versionDrawing(await this.versionChannel.data(this.versions[0]))
      } catch {
        base = null
      }
    }
    const counts = base ? changeCounts(base, drawing) : null
    const size = Object.values(drawing.tree.objects).filter((o) => o.domain.type !== 'trace.layer').length
    const summary = counts ? this.text.versions.changes(counts.added, counts.removed, counts.changed) : this.text.versions.first(size)
    let preview: string | null = null
    try {
      preview = await drawingPreview(drawing, { palette: this.palette, documentId: this.documentId })
    } catch {
      preview = null
    }
    this.versionBase = drawing
    this.lastVersionAt = this.now()
    this.editsSinceVersion = 0
    return { data: versionData(drawing), title: this.title, ...(preview ? { preview } : {}), summary }
  }

  /**
   * Put a version back over the drawing as it is now — one step this person
   * can undo, written through the shared state like any edit, so every
   * collaborator lands on the restored drawing. False when the version cannot
   * be read.
   */
  restoreVersion(data: unknown, _label: string): boolean {
    const restored = versionDrawing(data)
    if (!restored) return false
    if (!this.payload) return false
    const patch = diffPayloads(this.payload, restored)
    if (!patch) return true
    return this.commit(patch, this.text.versions.history)
  }

  /** Save a version by name, now. */
  saveVersion(label: string): Promise<VersionEntry | null> {
    const documentId = this.documentId
    if (!this.versionChannel || !documentId) return Promise.resolve(null)
    return this.versionChannel.save(this.projectId, documentId, label.trim() || this.text.versions.defaultName)
  }

  /** Restore a version from the list: the drawing as it is now is kept as a version first. */
  restoreEntry(entry: VersionEntry): Promise<boolean> {
    return this.versionChannel ? this.versionChannel.restore(entry) : Promise.resolve(false)
  }

  get versionService(): CreativeVersionChannel | null {
    return this.versionChannel
  }

  /* ---- linked files and symbols (26.13) ---- */

  /** The project's library of linked files: loaded with the drawing, followed while it is open. */
  private joinAssets(): void {
    if (this.unsubscribeAssets) return
    void creativeAssets.activate(this.projectId)
    this.unsubscribeAssets = creativeAssets.subscribe(() => {
      if (this.disposed) return
      this.linksCache = null
      this.contentVersion++
      this.emit()
    })
  }

  /** What the drawing links to, with each link's status — the shared rows of 25.6. */
  links(): TraceLink[] {
    const payload = this.drawing
    if (!payload) return []
    const library = this.symbolRecords.get(this.projectId)
    const key = [payload.tree, payload.symbols, library, this.contentVersion]
    if (this.linksCache && this.linksCache.key.every((k, i) => k === key[i])) return this.linksCache.links
    const links = traceLinks(payload, library)
    this.linksCache = { key, links }
    return links
  }

  /** Bring links up to date — the ones given, or every stale one — as one step. */
  updateLinks(links: readonly TraceLink[] = this.links()): boolean {
    if (!this.payload) return false
    return this.commit(updateLinks(this.payload, links, this.symbolRecords.get(this.projectId)), this.text.links.history.update)
  }

  /** Point an image link at another file of the project's library. */
  relink(link: TraceLink, assetId: string): boolean {
    if (!this.payload) return false
    return this.commit(relinkImages(this.payload, link, assetId), this.text.links.history.relink)
  }

  /** Make an image link the drawing's own copy. */
  embedLink(link: TraceLink): boolean {
    if (!this.payload) return false
    return this.commit(embedImages(this.payload, link), this.text.links.history.embed)
  }

  /** Keep a project symbol the library no longer has as the drawing's own. */
  keepSymbol(link: TraceLink): boolean {
    if (!this.payload || !link.symbolId) return false
    return this.commit(keepSymbolLocal(this.payload, link.symbolId), this.text.links.history.makeLocal)
  }

  /** Place a library file, linked at its newest version, in the middle of the view. */
  async placeAsset(assetId: string): Promise<boolean> {
    const asset = creativeAssets.get(assetId)
    const latest = creativeAssets.latestVersion(assetId)
    if (!asset || !latest || !this.payload) return false
    const blobId = `image-${latest.hash}`
    const px = await creativeImages.load(blobId)
    const payload = this.payload
    const parentId = payload ? drawingParent(payload, this.selection) : null
    if (!px || !payload || !parentId) return false
    const at = this.toDocument(this.viewport.width / 2, this.viewport.height / 2)
    const o = imageObject({
      parentId,
      order: nextOrderIn(payload.tree, parentId),
      source: { kind: 'linked', assetId, version: latest.version, blobId },
      fileName: asset.name,
      mimeType: asset.mimeType,
      pixelWidth: px.width,
      pixelHeight: px.height,
      transform: translation(at.x - px.width / 2, at.y - px.height / 2),
    })
    if (this.documentId) creativeAssets.recordUsage({ assetId, documentId: this.documentId, objectId: o.id })
    return this.commit({ op: 'insert', objects: [o] }, this.text.assets.history, { selection: objectSelection([o.id]) })
  }

  /** A new version of a library file: every placement of it, here and in every drawing, is stale until updated. */
  async newAssetVersion(assetId: string, file: { bytes: Uint8Array; type?: string }): Promise<number | null> {
    const stored = await creativeImages.put(file.bytes, file.type)
    const next = creativeAssets.addVersion(assetId, { hash: stored.hash, bytes: stored.bytes, createdAt: this.now() })
    return next?.version ?? null
  }

  /** The person moved the view: no longer following anybody, and the others see the new view. */
  private viewMoved(): void {
    this.following = null
    this.announce()
  }

  /* -------------------------------------------------------------- */
  /* View                                                           */
  /* -------------------------------------------------------------- */

  setViewport(next: Viewport): void {
    this.viewport = next
    this.viewMoved()
    this.emit()
  }

  resizeView(width: number, height: number): void {
    if (width === this.viewport.width && height === this.viewport.height) return
    this.viewport = this.viewport.width > 0 ? resize(this.viewport, width, height) : { ...this.viewport, width, height }
    if (!this.fitted && this.payload && width > 0 && height > 0) {
      this.fitted = true
      this.viewport = fit(this.viewport, this.artboardBounds())
      // opened from a link to objects (44.7): they are what there is to see
      if (this.selection.objects.length) this.fitSelection()
    }
    // a window resized while following still shows what they see
    const followed = this.followedPeer()
    const view = followed ? followView(this.viewport, followed) : null
    if (view) this.viewport = view
    this.announce()
    this.emit()
  }

  /** The union of every artboard — what "fit" frames when nothing is selected. */
  artboardBounds(): Rect {
    const boards = this.payload ? sortedArtboards(this.payload.artboards) : []
    let acc: Rect = EMPTY_RECT
    for (const b of boards) acc = union(acc, { x: b.x, y: b.y, width: b.width, height: b.height })
    if (isEmpty(acc)) return this.scene?.contentBounds() ?? EMPTY_RECT
    return acc
  }

  /** An artboard made active and fitted to the view (36.26): the Project panel's way to it. */
  showArtboard(id: string): boolean {
    const board = this.payload?.artboards.find((a) => a.id === id)
    if (!board) return false
    this.setActiveArtboard(id)
    this.viewport = fit(this.viewport, { x: board.x, y: board.y, width: board.width, height: board.height })
    this.viewMoved()
    this.emit()
    return true
  }

  fitArtboards(): void {
    this.viewport = fit(this.viewport, this.artboardBounds())
    this.viewMoved()
    this.emit()
  }

  /** Frame the selection — its frame's four corners, so a rotated object fits whole. */
  fitSelection(): boolean {
    const frame = this.frame()
    if (!frame) return false
    const corners = [
      framePoint(frame, { x: 0, y: 0 }),
      framePoint(frame, { x: 1, y: 0 }),
      framePoint(frame, { x: 1, y: 1 }),
      framePoint(frame, { x: 0, y: 1 }),
    ]
    const xs = corners.map((p) => p.x)
    const ys = corners.map((p) => p.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    const width = Math.max(...xs) - x
    const height = Math.max(...ys) - y
    this.viewport = fit(this.viewport, { x, y, width: Math.max(width, 1), height: Math.max(height, 1) })
    this.viewMoved()
    this.emit()
    return true
  }

  actualSize(): void {
    this.viewport = zoomTo(this.viewport, 1)
    this.viewMoved()
    this.emit()
  }

  rotateView(radians: number, absolute = false): void {
    const current = this.viewport.rotation ?? 0
    this.viewport = rotateTo(this.viewport, absolute ? radians : current + radians)
    this.viewMoved()
    this.emit()
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode = mode
    this.emit()
  }

  /** The document point under a surface point. */
  toDocument(x: number, y: number): { x: number; y: number } {
    return toDocument(this.viewport, { x, y })
  }

  visibleRect(): Rect {
    return visibleRect(this.viewport)
  }

  /* -------------------------------------------------------------- */
  /* Status                                                         */
  /* -------------------------------------------------------------- */

  private counted: { tree: TraceTree; count: number } | null = null

  /**
   * How many objects the document holds (26.14): counted once per shape. The
   * status bar asks on every change, and at the 25.7 target counting the keys
   * of fifty thousand objects on every frame of a drag was most of a frame.
   */
  get objectCount(): number {
    const tree = this.payload?.tree
    if (!tree) return 0
    const c = this.counted
    if (c && (c.tree === tree || changedBetween(c.tree, tree))) {
      if (c.tree !== tree) this.counted = { tree, count: c.count }
      return c.count
    }
    const count = Object.keys(tree.objects).length
    this.counted = { tree, count }
    return count
  }

  health(): { errors: number; warnings: number } {
    const r = this.loadReport
    return { errors: 0, warnings: r.repairedOrphans.length + r.wrappedTopLevel.length + r.unknownTypes.length }
  }

  persistence(): StatusSnapshot['persistence'] {
    const state = statusSlotState(this.autosave)
    if (state === 'saved') return { state: 'saved', version: this.savedVersion }
    return { state }
  }
}

/**
 * Two steps of a typing run as one (26.8). Each keystroke replaces the
 * text's whole domain, so the run's patch is its last keystroke — folded into
 * the insert that made the text, when it did — and its inverse is the first
 * keystroke's: keeping every intermediate copy would grow a run by the
 * whole text per keystroke. Anything else is kept as a batch, without what one
 * step put in and the next took out.
 */
function foldPatches(first: TracePatch, then: TracePatch, inverse = false): TracePatch {
  // for an inverse the order is reversed: `first` undoes the newer step
  const older = inverse ? then : first
  const newer = inverse ? first : then
  const single = (p: TracePatch) => (p.op === 'setDomain' && p.entries.length === 1 ? p.entries[0] : null)
  const n = single(newer)
  const o = single(older)
  if (inverse) {
    // undoing the run: undo back to before its first step
    if (o && n && o.id === n.id) return older
    if (older.op === 'remove' && n && older.ids.length === 1 && older.ids[0] === n.id) return older
    return joined(first, then)
  }
  if (o && n && o.id === n.id) return newer
  if (older.op === 'insert' && n && older.objects.length === 1 && older.objects[0].id === n.id) {
    return { op: 'insert', objects: [{ ...older.objects[0], domain: n.domain }] }
  }
  return joined(first, then)
}
