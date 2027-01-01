import { createStore, type StoreApi } from 'zustand/vanilla'
import type { SceneDoc } from './model'
import { emptyScene } from './model'
import { NOTHING, type MeshSelection, type SelectMode } from './mesh/selection'
import { hasHidden, remapHidden, withoutHidden } from './mesh/hide'

/**
 * The 3D Studio's editor state: the scene, what is selected, the mode, and
 * the history that undo walks.
 *
 * One store per open studio (it is created with the project's scene). The
 * scene is immutable: every change makes a new {@link SceneDoc} that shares
 * whatever did not change, so a history entry is a reference, and the
 * viewport can tell what to rebuild with `===`.
 *
 * Changes go through {@link commit} — one call, one undo step — or, for
 * something dragged, through a *preview*: the scene follows the pointer
 * without history, and the drag ends in one commit or in a cancel that puts
 * everything back.
 */

export type Mode = 'object' | 'edit'
export type Tool = 'select' | 'box' | 'cursor' | 'move' | 'rotate' | 'scale' | 'extrude' | 'inset' | 'loopcut'
export type Pivot = 'median' | 'active' | 'individual' | 'cursor'
export type Orientation = 'global' | 'local'
/**
 * How the viewport draws the scene. A final render is the render engine's, and
 * plugs in later; these are the viewport's own looks.
 */
export type Shading = 'wireframe' | 'solid' | 'material'

export interface ObjectSelection {
  ids: string[]
  active: string | null
}

export interface EditState {
  objectId: string
  selectMode: SelectMode
  selection: MeshSelection
  /**
   * What is hidden in Edit Mode (28.16.9): part of the undo snapshot, gone
   * when Edit Mode is left. Never selected, drawn or picked (`mesh/hide.ts`).
   */
  hidden?: MeshSelection
}

/** What a move snaps to (28.16.9): the increment grid, or the geometry under the pointer. */
export type SnapTarget = 'increment' | 'vertex' | 'edge' | 'edgeMid' | 'face'
/** Which point of what moves lands on the target. */
export type SnapBase = 'closest' | 'center' | 'active'

export interface Snapshot {
  doc: SceneDoc
  selection: ObjectSelection
  mode: Mode
  edit: EditState | null
}

export interface HistoryEntry extends Snapshot {
  label: string
}

export type ParamValue = number | boolean | string
export type Params = Record<string, ParamValue>

/** The operation that just ran, so its numbers can be changed after the fact. */
export interface LastOperation {
  operatorId: string
  params: Params
  /** The history length right after it ran; anything else since makes it stale. */
  depth: number
}

export interface Overlays {
  grid: boolean
  axes: boolean
  outline: boolean
  wireframe: boolean
  stats: boolean
  helpers: boolean
  faceOrientation: boolean
}

export interface ViewPrefs {
  tool: Tool
  pivot: Pivot
  orientation: Orientation
  snap: boolean
  /** Scene units per snap step while moving; rotation snaps 15°, scale 0.1. */
  snapIncrement: number
  /** What a move snaps to while snapping is on (or Ctrl held): the increment, or geometry (28.16.9). */
  snapTo: SnapTarget
  snapBase: SnapBase
  /** Snapping an object to a face turns it to stand on the face. */
  snapAlign: boolean
  shading: Shading
  xray: boolean
  /** Material preview lit by the scene's own lights as well as the studio environment. */
  sceneLights: boolean
  overlays: Overlays
  /** Proportional editing in Edit mode, and its radius. */
  proportional: boolean
  proportionalSize: number
}

export interface StudioState extends Snapshot, ViewPrefs {
  past: HistoryEntry[]
  future: HistoryEntry[]
  lastOp: LastOperation | null
  readOnly: boolean
  /** Bumps with every change to `doc`, previews included: what the saver watches. */
  revision: number
  /** While something is being dragged: the state it started from. */
  previewBase: Snapshot | null
}

export type StudioStore = StoreApi<StudioState>

export const HISTORY_LIMIT = 128

export const DEFAULT_OVERLAYS: Overlays = {
  grid: true,
  axes: true,
  outline: true,
  wireframe: false,
  stats: false,
  helpers: true,
  faceOrientation: false,
}

export const DEFAULT_PREFS: ViewPrefs = {
  tool: 'select',
  pivot: 'median',
  orientation: 'global',
  snap: false,
  snapIncrement: 0.25,
  snapTo: 'increment',
  snapBase: 'closest',
  snapAlign: false,
  shading: 'solid',
  xray: false,
  sceneLights: true,
  overlays: DEFAULT_OVERLAYS,
  proportional: false,
  proportionalSize: 1,
}

export function createStudioStore(doc: SceneDoc = emptyScene(), options: { readOnly?: boolean; prefs?: Partial<ViewPrefs> } = {}): StudioStore {
  const first = doc.order.find((id) => !doc.objects[id]?.hidden) ?? null
  const store = createStore<StudioState>(() => ({
    doc,
    selection: { ids: first ? [first] : [], active: first },
    mode: 'object',
    edit: null,
    past: [],
    future: [],
    lastOp: null,
    readOnly: options.readOnly ?? false,
    revision: 0,
    previewBase: null,
    ...DEFAULT_PREFS,
    ...options.prefs,
    overlays: { ...DEFAULT_OVERLAYS, ...options.prefs?.overlays },
  }))
  guardHidden(store)
  return store
}

/**
 * Edit Mode's hidden elements, kept in force whatever changed the state
 * (28.16.9): an operation that renumbered the edited mesh carries the hidden
 * set to the new numbers, by position, and nothing hidden stays selected.
 * One place, so no selection tool or operation has to remember. A change that
 * sets the hidden set itself (hiding, an undo) is taken as it is.
 */
function guardHidden(store: StudioStore): void {
  const set = store.setState
  store.setState = (partial, replace) => {
    const before = store.getState()
    ;(set as (p: typeof partial, r?: boolean) => void)(partial, replace as boolean | undefined)
    const after = store.getState()
    const edit = after.edit
    if (!edit || !hasHidden(edit.hidden)) return
    let hidden = edit.hidden
    const was = before.edit
    if (was && was.objectId === edit.objectId && was.hidden === edit.hidden) {
      const object = after.doc.objects[edit.objectId]
      const old = before.doc.objects[edit.objectId]
      const mesh = object?.type === 'mesh' ? after.doc.meshes[object.meshId] : undefined
      const previous = old?.type === 'mesh' ? before.doc.meshes[old.meshId] : undefined
      if (mesh && previous && mesh !== previous && mesh.faces !== previous.faces) hidden = remapHidden(previous, mesh, hidden)
    }
    const selection = withoutHidden(edit.selection, hidden)
    if (hidden !== edit.hidden || selection !== edit.selection) set({ edit: { ...edit, hidden, selection } })
  }
}

export function snapshot(state: Snapshot): Snapshot {
  return { doc: state.doc, selection: state.selection, mode: state.mode, edit: state.edit }
}

export type Change = Partial<Snapshot>

/**
 * One undo step. `recipe` reads the state and returns what changes; returning
 * null changes nothing and records nothing.
 */
export function commit(store: StudioStore, label: string, recipe: (state: StudioState) => Change | null, last?: Omit<LastOperation, 'depth'>): boolean {
  const state = store.getState()
  if (state.readOnly || state.previewBase) return false
  const change = recipe(state)
  if (!change) return false
  const entry: HistoryEntry = { ...snapshot(state), label }
  const past = [...state.past, entry].slice(-HISTORY_LIMIT)
  store.setState({
    ...change,
    past,
    future: [],
    lastOp: last ? { ...last, depth: past.length } : null,
    revision: change.doc && change.doc !== state.doc ? state.revision + 1 : state.revision,
  })
  return true
}

/** Change without history: selection, mode, view. */
export function update(store: StudioStore, change: Partial<StudioState>): void {
  store.setState(change)
}

export function undo(store: StudioStore): string | null {
  const state = store.getState()
  if (state.readOnly || state.previewBase || !state.past.length) return null
  const entry = state.past[state.past.length - 1]
  const current: HistoryEntry = { ...snapshot(state), label: entry.label }
  store.setState({
    ...restore(entry),
    past: state.past.slice(0, -1),
    future: [current, ...state.future].slice(0, HISTORY_LIMIT),
    lastOp: null,
    revision: state.revision + 1,
  })
  return entry.label
}

export function redo(store: StudioStore): string | null {
  const state = store.getState()
  if (state.readOnly || state.previewBase || !state.future.length) return null
  const entry = state.future[0]
  const current: HistoryEntry = { ...snapshot(state), label: entry.label }
  store.setState({
    ...restore(entry),
    past: [...state.past, current].slice(-HISTORY_LIMIT),
    future: state.future.slice(1),
    lastOp: null,
    revision: state.revision + 1,
  })
  return entry.label
}

/**
 * Take back the last step as if it had never been taken: what an operation
 * cancelled half-way does (an extrusion whose move was cancelled leaves no
 * extrusion, and nothing to redo either).
 */
export function discardLast(store: StudioStore): boolean {
  const state = store.getState()
  if (state.previewBase || !state.past.length) return false
  const entry = state.past[state.past.length - 1]
  store.setState({ ...restore(entry), past: state.past.slice(0, -1), lastOp: null, revision: state.revision + 1 })
  return true
}

/** Jump to a point in history: `index` into `past` (the state before that step), or past.length for now. */
export function travelTo(store: StudioStore, index: number): void {
  const state = store.getState()
  const steps = index - state.past.length
  for (let i = 0; i < Math.abs(steps); i++) {
    if (steps < 0) undo(store)
    else redo(store)
  }
}

function restore(entry: Snapshot): Snapshot {
  return { doc: entry.doc, selection: entry.selection, mode: entry.mode, edit: entry.edit }
}

/* ---------------- previews: a drag that ends in one step ---------------- */

export function beginPreview(store: StudioStore): boolean {
  const state = store.getState()
  if (state.readOnly || state.previewBase) return false
  store.setState({ previewBase: snapshot(state), lastOp: null })
  return true
}

export function setPreview(store: StudioStore, change: Change): void {
  const state = store.getState()
  if (!state.previewBase) return
  store.setState({ ...change, revision: change.doc && change.doc !== state.doc ? state.revision + 1 : state.revision })
}

export function commitPreview(store: StudioStore, label: string, last?: Omit<LastOperation, 'depth'>): void {
  const state = store.getState()
  const base = state.previewBase
  if (!base) return
  if (base.doc === state.doc && base.edit === state.edit && base.selection === state.selection) {
    store.setState({ previewBase: null })
    return
  }
  const past = [...state.past, { ...base, label }].slice(-HISTORY_LIMIT)
  store.setState({ previewBase: null, past, future: [], lastOp: last ? { ...last, depth: past.length } : null })
}

export function cancelPreview(store: StudioStore): void {
  const state = store.getState()
  const base = state.previewBase
  if (!base) return
  store.setState({ ...restore(base), previewBase: null, revision: state.revision + 1 })
}

/**
 * Run the last operation again with new numbers: step back to before it ran
 * (dropping its history entry) and let `run` commit it afresh.
 */
export function redoLast(store: StudioStore, params: Params, run: (params: Params) => void): boolean {
  const state = store.getState()
  const last = state.lastOp
  if (!last || last.depth !== state.past.length || state.readOnly || state.previewBase) return false
  const entry = state.past[state.past.length - 1]
  store.setState({ ...restore(entry), past: state.past.slice(0, -1), revision: state.revision + 1 })
  run(params)
  return true
}

/* ---------------- edit-mode selection ---------------- */

export function setEditSelection(store: StudioStore, selection: MeshSelection, selectMode?: SelectMode): void {
  const edit = store.getState().edit
  if (!edit) return
  store.setState({ edit: { ...edit, selection, selectMode: selectMode ?? edit.selectMode } })
}

export function editMesh(state: Pick<StudioState, 'doc' | 'edit'>) {
  const edit = state.edit
  if (!edit) return null
  const object = state.doc.objects[edit.objectId]
  if (!object || object.type !== 'mesh') return null
  const mesh = state.doc.meshes[object.meshId]
  return mesh ? { object, mesh, edit } : null
}

export const EMPTY_EDIT_SELECTION = NOTHING
