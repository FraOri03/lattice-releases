/**
 * A ComfyUI prompt, as something a person can look at and change.
 *
 * ## What this is not
 *
 * It is not a second model of a graph. The prompt object *is* the model —
 * the same JSON `/prompt` accepts, the same JSON `comfy/workflows/*.json`
 * holds — and everything here is a reader of it plus a set of small, total
 * edits that hand back a new one. Keeping the document and the wire format
 * identical is what makes "run what I am looking at" true by construction
 * rather than by a serialiser nobody re-checks.
 *
 * ## Nothing here knows a node
 *
 * Not one ComfyUI class name appears in this file, and none may: the split
 * `comfy/pipeline.test.ts` enforces is that node classes, ids and input keys
 * are ComfyUI concepts and live in `comfy/`. So the editor reads *shape* — a
 * value that is `[nodeId, slot]` is a link, anything else is a widget — and
 * asks the engine itself (`objectInfo.ts`) what a class means when it wants
 * to render a better control than the value's own type implies.
 *
 * That is also why an unreachable ComfyUI still gives a working editor: shape
 * is enough to draw the graph and type the fields, and the engine's answer
 * only ever makes the controls nicer.
 */

/** One node of an API-format prompt. */
export interface PromptNode {
  class_type: string
  inputs: Record<string, unknown>
  _meta?: { title?: string }
}

/** An API-format prompt: nodes by id, exactly as `/prompt` takes it. */
export type ComfyPrompt = Record<string, PromptNode>

/** An input fed by another node's output. */
export interface NodeLink {
  readonly input: string
  readonly fromNode: string
  readonly fromSlot: number
}

/** An input holding a literal — what ComfyUI calls a widget. */
export interface NodeWidget {
  readonly name: string
  readonly value: unknown
}

/** One node, split into the two kinds of input the editor treats differently. */
export interface WorkflowNode {
  readonly id: string
  readonly classType: string
  /** `_meta.title` when the graph carries one, else the class name. */
  readonly title: string
  readonly widgets: readonly NodeWidget[]
  readonly links: readonly NodeLink[]
  /**
   * Inputs whose link was cut and that are waiting for a new one (#791): kept
   * in the graph as `null` so the port stays on the node. The engine would
   * refuse them, which `graphProblems` says before a run does.
   */
  readonly open: readonly string[]
}

export class WorkflowFormatError extends Error {
  /** The message is for the log; `reason` names the sentence the reader gets. */
  constructor(
    message: string,
    readonly reason: 'not-an-object' | 'editor' | 'empty' | 'no-nodes' | 'not-json',
  ) {
    super(message)
    this.name = 'WorkflowFormatError'
  }
}

/* ---------------- reading ---------------- */

/** True when a value is a link — `[nodeId, outputSlot]`, and nothing else is. */
export function isLink(value: unknown): value is [string, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'number'
  )
}

/** The nodes of a prompt, in id order, split into widgets and links. */
export function readNodes(prompt: ComfyPrompt): WorkflowNode[] {
  return Object.entries(prompt)
    .sort(([a], [b]) => compareIds(a, b))
    .map(([id, node]) => {
      const widgets: NodeWidget[] = []
      const links: NodeLink[] = []
      const open: string[] = []
      for (const [name, value] of Object.entries(node.inputs)) {
        if (isLink(value)) links.push({ input: name, fromNode: value[0], fromSlot: value[1] })
        else if (value === null) open.push(name)
        else widgets.push({ name, value })
      }
      return {
        id,
        classType: node.class_type,
        title: node._meta?.title?.trim() || node.class_type,
        widgets,
        links,
        open,
      }
    })
}

/**
 * Numeric where both ids are numbers, textual otherwise.
 *
 * ComfyUI numbers its nodes as strings, so a plain sort puts "10" before "2"
 * and the panel lists a graph in an order that looks shuffled. Ids from an
 * imported graph are not guaranteed numeric, hence the fallback rather than a
 * `parseInt` that silently sorts every non-number to the front.
 */
function compareIds(a: string, b: string): number {
  const na = Number(a)
  const nb = Number(b)
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
  return a.localeCompare(b)
}

/* ---------------- parsing what somebody hands us ---------------- */

/**
 * Read a file as a prompt, or say precisely why it is not one.
 *
 * The one failure worth naming is the format confusion, because it is the
 * mistake every ComfyUI user makes exactly once: the editor's Save writes the
 * *editor* graph — `nodes` and `links` arrays, widget values by position —
 * and Export (API) writes the object-keyed prompt that `/prompt` accepts. The
 * two look alike enough that "invalid workflow" would send somebody hunting
 * through JSON for a typo that is not there.
 *
 * The editor format is refused rather than converted, on purpose. Converting
 * it means resolving widget *positions* against the engine's input order for
 * every class, which is a guess whenever a node is missing or a custom node
 * has changed its inputs — and a guess here writes a graph that runs and
 * produces the wrong picture. The one-click export is right there, and a
 * sentence pointing at it beats a converter that is subtly wrong.
 */
export function parsePrompt(raw: unknown): ComfyPrompt {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new WorkflowFormatError('That file does not contain a workflow object.', 'not-an-object')
  }
  const value = raw as Record<string, unknown>

  if (Array.isArray(value.nodes) && (Array.isArray(value.links) || 'last_node_id' in value)) {
    throw new WorkflowFormatError(
      'That is a ComfyUI editor workflow, not an API one. In ComfyUI, use Workflow → Export (API) and open that file instead.',
      'editor',
    )
  }

  const entries = Object.entries(value)
  if (entries.length === 0) {
    throw new WorkflowFormatError('That workflow has no nodes in it.', 'empty')
  }

  const prompt: ComfyPrompt = {}
  for (const [id, node] of entries) {
    // Tolerated, not read: ComfyUI exports carry sibling keys next to the
    // nodes, and refusing a file over one would refuse a valid export.
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue
    const candidate = node as Record<string, unknown>
    if (typeof candidate.class_type !== 'string') continue
    if (!candidate.inputs || typeof candidate.inputs !== 'object') continue
    prompt[id] = {
      class_type: candidate.class_type,
      inputs: { ...(candidate.inputs as Record<string, unknown>) },
      _meta: titleOf(candidate._meta),
    }
  }

  if (Object.keys(prompt).length === 0) {
    throw new WorkflowFormatError(
      'Nothing in that file looks like a ComfyUI node. An API workflow is an object of nodes, each with a class and its inputs.',
      'no-nodes',
    )
  }
  return prompt
}

function titleOf(meta: unknown): { title?: string } | undefined {
  if (!meta || typeof meta !== 'object') return undefined
  const title = (meta as { title?: unknown }).title
  return typeof title === 'string' ? { title } : undefined
}

/** Parse a file's text, mapping a JSON syntax error onto the same failure. */
export function parseWorkflowText(text: string): ComfyPrompt {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new WorkflowFormatError('That file is not valid JSON.', 'not-json')
  }
  return parsePrompt(raw)
}

/* ---------------- editing ---------------- */

/**
 * One widget, changed — as a new prompt.
 *
 * Immutable because the store keeps the run and the draft side by side: an
 * in-place write would make it impossible to tell the graph that ran from the
 * graph on screen without finding every mutation first, and a graph is small
 * enough that copying it costs nothing measurable.
 */
export function setWidget(
  prompt: ComfyPrompt,
  nodeId: string,
  input: string,
  value: unknown,
): ComfyPrompt {
  const node = prompt[nodeId]
  if (!node) return prompt
  return {
    ...prompt,
    [nodeId]: { ...node, inputs: { ...node.inputs, [input]: value } },
  }
}

/** Rename a node — its `_meta.title`, which is the only name a graph has. */
export function setNodeTitle(prompt: ComfyPrompt, nodeId: string, title: string): ComfyPrompt {
  const node = prompt[nodeId]
  if (!node) return prompt
  const clean = title.trim()
  const next: PromptNode = { ...node }
  if (clean) next._meta = { ...next._meta, title: clean }
  else delete next._meta
  return { ...prompt, [nodeId]: next }
}

/**
 * Remove a node, and every link that fed from it.
 *
 * Leaving the dangling links would produce a graph the engine rejects deep in
 * a traceback naming an input the user never touched. Clearing them produces
 * one it rejects at the input that is now visibly empty, which is the node
 * they are looking at.
 */
export function removeNode(prompt: ComfyPrompt, nodeId: string): ComfyPrompt {
  const next: ComfyPrompt = {}
  for (const [id, node] of Object.entries(prompt)) {
    if (id === nodeId) continue
    const inputs: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(node.inputs)) {
      if (isLink(value) && value[0] === nodeId) continue
      inputs[name] = value
    }
    next[id] = { ...node, inputs }
  }
  return next
}

/** Feed one node's output into another node's input. */
export function connect(
  prompt: ComfyPrompt,
  target: { node: string; input: string },
  source: { node: string; slot: number },
): ComfyPrompt {
  const node = prompt[target.node]
  if (!node || !prompt[source.node] || target.node === source.node) return prompt
  return {
    ...prompt,
    [target.node]: {
      ...node,
      inputs: { ...node.inputs, [target.input]: [source.node, source.slot] },
    },
  }
}

/**
 * Cut the link feeding an input, leaving the input present and empty.
 *
 * Empty is `null`, not absent (#791). Deleting the key took the port off the
 * node with it — with ComfyUI off, the graph is the only evidence an input
 * takes a link — so a cut link could never be wired again.
 */
export function disconnect(prompt: ComfyPrompt, nodeId: string, input: string): ComfyPrompt {
  const node = prompt[nodeId]
  if (!node || !isLink(node.inputs[input])) return prompt
  return { ...prompt, [nodeId]: { ...node, inputs: { ...node.inputs, [input]: null } } }
}

/* ---------------- what is wrong with it ---------------- */

export interface GraphProblem {
  readonly nodeId: string
  readonly input: string
  readonly detail: string
}

/**
 * The two faults worth catching before the engine does.
 *
 * A link to a node that is gone, and an input left holding nothing. Both come
 * back from ComfyUI as a traceback naming an internal input key; caught here
 * they name the node on screen instead. This is deliberately not a type
 * checker — the engine has the real one, and a second, weaker copy in the
 * browser would start refusing graphs that in fact run.
 */
export function graphProblems(prompt: ComfyPrompt): GraphProblem[] {
  const problems: GraphProblem[] = []
  for (const [id, node] of Object.entries(prompt)) {
    for (const [name, value] of Object.entries(node.inputs)) {
      if (isLink(value)) {
        if (!prompt[value[0]]) {
          problems.push({ nodeId: id, input: name, detail: 'links to a node that is not here' })
        }
      } else if (value === null || value === undefined) {
        problems.push({ nodeId: id, input: name, detail: 'is empty' })
      }
    }
  }
  return problems
}

/* ---------------- laying it out ---------------- */

export interface NodePosition {
  readonly x: number
  readonly y: number
}

const COLUMN = 320
const ROW = 200

/**
 * Positions for a graph that has none.
 *
 * An API-format prompt carries no coordinates — the editor format is where
 * ComfyUI keeps those, and it is the format we refuse — so a freshly opened
 * graph has to be placed. Depth in columns rather than a force layout: these
 * graphs are dataflow read left to right, and an arrangement that matches how
 * people already read them is worth more than the tighter packing a physics
 * pass would give.
 *
 * Depth is the longest path from a node with no inputs, computed with a
 * visited set on the current path so a graph containing a cycle — which an
 * imported one can — lays out instead of hanging. A cyclic graph is the
 * engine's to reject; the editor's job is to still draw it.
 */
export function layoutPrompt(prompt: ComfyPrompt): Record<string, NodePosition> {
  const depths = new Map<string, number>()
  for (const id of Object.keys(prompt)) depthOf(prompt, id, depths, new Set())

  const byColumn = new Map<number, string[]>()
  for (const id of Object.keys(prompt).sort((a, b) => compareIds(a, b))) {
    const depth = depths.get(id) ?? 0
    const column = byColumn.get(depth) ?? []
    column.push(id)
    byColumn.set(depth, column)
  }

  const positions: Record<string, NodePosition> = {}
  for (const [depth, ids] of byColumn) {
    ids.forEach((id, index) => {
      positions[id] = { x: depth * COLUMN, y: index * ROW }
    })
  }
  return positions
}

function depthOf(
  prompt: ComfyPrompt,
  id: string,
  memo: Map<string, number>,
  onPath: Set<string>,
): number {
  const known = memo.get(id)
  if (known !== undefined) return known
  // A node already on the path is a cycle; it contributes nothing rather than
  // recursing into itself.
  if (onPath.has(id)) return 0

  onPath.add(id)
  let depth = 0
  for (const value of Object.values(prompt[id]?.inputs ?? {})) {
    if (!isLink(value) || !prompt[value[0]]) continue
    depth = Math.max(depth, depthOf(prompt, value[0], memo, onPath) + 1)
  }
  onPath.delete(id)
  memo.set(id, depth)
  return depth
}

/* ---------------- saving it ---------------- */

/** The prompt as a file, formatted the way an export from ComfyUI is. */
export function workflowFileText(prompt: ComfyPrompt): string {
  return `${JSON.stringify(prompt, null, 2)}\n`
}
