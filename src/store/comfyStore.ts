import { create } from 'zustand'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import {
  connect as connectInput,
  disconnect as disconnectInput,
  layoutPrompt,
  removeNode as removeGraphNode,
  setNodeTitle,
  setWidget as setGraphWidget,
  type ComfyPrompt,
  type NodePosition,
} from '@/lib/ai/comfy/workflowDoc'
import type { ComfyImage } from '@/lib/ai/comfy/transport'
import type { WorkflowRunState } from '@/lib/ai/comfy/runWorkflow'

/**
 * The graph the ComfyUI tab is showing, and what the engine last said about
 * running it.
 *
 * ## Why a store of its own
 *
 * The workflow being edited is not project content. It is not in the vault,
 * not in a Yjs room, not synced to Drive, and not shared with a collaborator
 * — it is a graph pointed at a ComfyUI on *this machine*, and it would mean
 * nothing on somebody else's. `useStore` is the project; this is the tool.
 *
 * ## What is persisted, and what is not
 *
 * The document is: a graph somebody spent ten minutes wiring must survive a
 * reload, and the engine is not the place to keep it — ComfyUI does not know
 * this graph exists until it is run. It is stored per account through
 * `vaultKey`, like every other local setting, so two people on one browser do
 * not inherit each other's work.
 *
 * The *run* is not. A run belongs to a websocket that a reload closes, and
 * restoring "running" from storage would show a progress bar for a job
 * nothing is watching. On a fresh load the tab is idle, which is the truth.
 */

export interface RunStatus {
  readonly state: WorkflowRunState
  /** 0..1 within the current step, or null when the engine has not said. */
  readonly progress: number | null
  /** The node being executed — the canvas rings it. */
  readonly node: string | null
  /** The sampler's in-flight frame, replaced as they arrive. */
  readonly previewUrl: string | null
  readonly error: string | null
  /** The node the engine blamed, when it named one. */
  readonly errorNode: string | null
}

const IDLE: RunStatus = {
  state: 'done',
  progress: null,
  node: null,
  previewUrl: null,
  error: null,
  errorNode: null,
}

/** Where a document came from, which is what its name and reset mean. */
export type DocumentOrigin =
  /** One of the workflows this build ships — resettable to the shipped copy. */
  | { kind: 'bundled'; action: string; workflowVersion: string }
  /** A file the user opened. Nothing to reset to; the file is the source. */
  | { kind: 'imported'; filename: string }

export interface ComfyDocument {
  readonly origin: DocumentOrigin
  readonly name: string
  readonly prompt: ComfyPrompt
  readonly positions: Record<string, NodePosition>
  /** Edited since it was opened — the only thing "unsaved" can mean here. */
  readonly dirty: boolean
}

/**
 * Which of the two things this tab can be is on screen.
 *
 * `embedded` is the user's own ComfyUI in a frame; `editor` is Lattice's
 * graph editor and the library in front of it. They are not two renderings
 * of one state — they are two tools that happen to share an engine — so the
 * choice is stored rather than derived, and it survives a reload like the
 * draft does.
 */
export type ComfySectionView = 'embedded' | 'editor'

interface ComfyState {
  doc: ComfyDocument | null
  view: ComfySectionView
  selected: string | null
  run: RunStatus
  /** Images the last finished run produced, newest run only. */
  results: readonly ComfyImage[]
  /** True while a run is in flight — the button says Stop. */
  running: boolean

  open: (doc: Omit<ComfyDocument, 'dirty'>) => void
  close: () => void
  setView: (view: ComfySectionView) => void
  select: (nodeId: string | null) => void
  setWidget: (nodeId: string, input: string, value: unknown) => void
  renameNode: (nodeId: string, title: string) => void
  removeNode: (nodeId: string) => void
  connect: (target: { node: string; input: string }, source: { node: string; slot: number }) => void
  disconnect: (nodeId: string, input: string) => void
  addNode: (id: string, node: ComfyPrompt[string], at: NodePosition) => void
  moveNode: (nodeId: string, at: NodePosition) => void
  relayout: () => void
  setRun: (run: Partial<RunStatus> & { state: WorkflowRunState }) => void
  setRunning: (running: boolean) => void
  setResults: (results: readonly ComfyImage[]) => void
}

/* ---------------- the draft on disk ---------------- */

/**
 * Above the store, and it has to stay there.
 *
 * `loadDraft()` runs while the store is being created, which is module
 * evaluation — so everything it reads must already be initialised. `const` is
 * not hoisted: with this line below the store, the first read threw
 * `ReferenceError` on every page load, the `catch` in `loadDraft` turned that
 * into "no draft", and the editor quietly forgot every graph anybody had
 * wired. The catch is right — storage really can be blocked — which is exactly
 * why the ordering has to be right too.
 */
const DRAFT_KEY = 'lattice-comfy-draft'
const VIEW_KEY = 'lattice-comfy-view'

function saveView(view: ComfySectionView): void {
  try {
    vaultLocal.setItem(vaultKey(VIEW_KEY), view)
  } catch {
    /* as with the draft — the choice holds for this page load */
  }
}

/** The stored choice, or `null` when nobody has made one yet. */
function loadView(): ComfySectionView | null {
  try {
    const raw = vaultLocal.getItem(vaultKey(VIEW_KEY))
    return raw === 'embedded' || raw === 'editor' ? raw : null
  } catch {
    return null
  }
}

function saveDraft(doc: ComfyDocument | null): void {
  try {
    if (!doc) vaultLocal.removeItem(vaultKey(DRAFT_KEY))
    else vaultLocal.setItem(vaultKey(DRAFT_KEY), JSON.stringify(doc))
  } catch {
    /* storage blocked, or the graph is larger than the quota — the document
     * holds for this page load, which is better than refusing the edit. */
  }
}

/**
 * The stored draft, validated rather than trusted.
 *
 * It is JSON from disk that a previous build wrote, so every field is checked
 * before it becomes state. A draft that fails the check is dropped silently:
 * the alternative is an editor that will not open until somebody clears their
 * browser storage.
 */
function loadDraft(): ComfyDocument | null {
  try {
    const raw = vaultLocal.getItem(vaultKey(DRAFT_KEY))
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<ComfyDocument>
    if (!value || typeof value !== 'object') return null
    if (!value.prompt || typeof value.prompt !== 'object') return null
    if (!value.origin || typeof value.origin !== 'object') return null
    if (typeof value.name !== 'string') return null
    return {
      origin: value.origin,
      name: value.name,
      prompt: value.prompt,
      positions:
        value.positions && typeof value.positions === 'object'
          ? value.positions
          : layoutPrompt(value.prompt),
      dirty: value.dirty === true,
    }
  } catch {
    return null
  }
}

/**
 * Read once, because two things are decided from it.
 *
 * The default view is `embedded` — somebody who has just connected their own
 * ComfyUI wants to see it, not a picker listing four graphs that are not
 * theirs. But a stored draft outranks that default: a graph somebody spent
 * ten minutes wiring must survive a reload, and reopening onto a frame that
 * hides it would be losing it in every sense that matters to them.
 */
const initialDoc = loadDraft()

export const useComfyStore = create<ComfyState>()((set, get) => ({
  doc: initialDoc,
  view: loadView() ?? (initialDoc ? 'editor' : 'embedded'),
  selected: null,
  run: IDLE,
  results: [],
  running: false,

  open: (doc) => {
    // opening a graph is a request to look at it, so it also settles the view
    // — an import that landed behind the frame would read as an import that
    // silently failed
    set({ doc: { ...doc, dirty: false }, selected: null, run: IDLE, results: [], view: 'editor' })
    saveDraft(get().doc)
    saveView('editor')
  },

  close: () => {
    set({ doc: null, selected: null, run: IDLE, results: [] })
    saveDraft(null)
  },

  setView: (view) => {
    set({ view })
    saveView(view)
  },

  select: (selected) => set({ selected }),

  setWidget: (nodeId, input, value) =>
    edit(set, get, (prompt) => setGraphWidget(prompt, nodeId, input, value)),

  renameNode: (nodeId, title) => edit(set, get, (prompt) => setNodeTitle(prompt, nodeId, title)),

  removeNode: (nodeId) => {
    edit(set, get, (prompt) => removeGraphNode(prompt, nodeId), (positions) => {
      const next = { ...positions }
      delete next[nodeId]
      return next
    })
    if (get().selected === nodeId) set({ selected: null })
  },

  connect: (target, source) =>
    edit(set, get, (prompt) => connectInput(prompt, target, source)),

  disconnect: (nodeId, input) =>
    edit(set, get, (prompt) => disconnectInput(prompt, nodeId, input)),

  addNode: (id, node, at) =>
    edit(
      set,
      get,
      (prompt) => ({ ...prompt, [id]: node }),
      (positions) => ({ ...positions, [id]: at }),
    ),

  /**
   * A drag is a position change and nothing else — deliberately not `dirty`.
   * Positions are the editor's own bookkeeping (an API-format graph has none
   * to export), so marking a graph unsaved because somebody nudged a node
   * would attach the word "unsaved" to something no file can hold.
   */
  moveNode: (nodeId, at) => {
    const doc = get().doc
    if (!doc) return
    const next = { ...doc, positions: { ...doc.positions, [nodeId]: at } }
    set({ doc: next })
    saveDraft(next)
  },

  relayout: () => {
    const doc = get().doc
    if (!doc) return
    const next = { ...doc, positions: layoutPrompt(doc.prompt) }
    set({ doc: next })
    saveDraft(next)
  },

  setRun: (run) => set({ run: { ...IDLE, ...run } }),
  setRunning: (running) => set({ running }),
  setResults: (results) => set({ results }),
}))

/**
 * Apply one graph edit: new prompt, positions kept in step, draft written.
 *
 * Every mutator goes through here so "an edit marks the document dirty and is
 * persisted" is one statement rather than nine chances to forget one.
 */
function edit(
  set: (partial: Partial<ComfyState>) => void,
  get: () => ComfyState,
  toPrompt: (prompt: ComfyPrompt) => ComfyPrompt,
  toPositions?: (positions: Record<string, NodePosition>) => Record<string, NodePosition>,
): void {
  const doc = get().doc
  if (!doc) return
  const prompt = toPrompt(doc.prompt)
  if (prompt === doc.prompt && !toPositions) return
  const next: ComfyDocument = {
    ...doc,
    prompt,
    positions: toPositions ? toPositions(doc.positions) : doc.positions,
    dirty: true,
  }
  set({ doc: next })
  saveDraft(next)
}
