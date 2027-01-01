/**
 * What the engine says its nodes accept.
 *
 * `health.ts` already asks `/object_info` for one thing — the set of class
 * names installed — and stops there, because that is all availability needs.
 * The editor needs the rest of the same answer: whether an input is a number
 * or a line of text, what a choice input's options are on *this* machine, and
 * which inputs a class considers optional.
 *
 * ## Why the engine is asked rather than a table shipped
 *
 * The options are the user's own files. Which checkpoints they have, which
 * samplers their build offers, which nodes a custom pack added last week —
 * none of it is knowable from here, and a bundled table would be a list of
 * models most people do not have, offered as if selecting one would work.
 *
 * ## Why it is optional
 *
 * A graph still draws and still edits with no answer at all: `workflowDoc`
 * types every field from the value already in it. What this adds is the
 * dropdown instead of the text box, the slider bounds, and the label. So the
 * whole module degrades to `null` rather than to an error — an editor that
 * refuses to open because the engine is off would be an editor nobody can use
 * to prepare work for an engine they are about to start.
 */

/** The control an input wants, decided from what the engine said about it. */
export type ComfyInputKind = 'number' | 'text' | 'boolean' | 'choice' | 'link'

export interface ComfyInputSpec {
  readonly name: string
  readonly kind: ComfyInputKind
  readonly required: boolean
  /** For `choice`: the values this machine actually offers. */
  readonly choices?: readonly string[]
  readonly min?: number
  readonly max?: number
  readonly step?: number
  /** Whole numbers only — the engine says so per input, not per type. */
  readonly integer?: boolean
  /** For `text`: whether it expects a paragraph rather than a line. */
  readonly multiline?: boolean
  /** The engine's own connection type for a linked input, e.g. its models. */
  readonly linkType?: string
}

export interface ComfyNodeSpec {
  readonly classType: string
  /** The engine's display name, which is what the node is called in its UI. */
  readonly displayName: string
  readonly category: string
  readonly inputs: readonly ComfyInputSpec[]
  readonly outputs: readonly string[]
  readonly description: string
}

export type ComfyCatalogue = ReadonlyMap<string, ComfyNodeSpec>

/**
 * Cached per endpoint, and for much longer than health is.
 *
 * Health answers "is it running", which changes whenever the user starts or
 * stops it. This answers "what is installed", which changes when they install
 * something — a restart away, and the editor's refresh button covers it. The
 * answer is also large (every class on the machine, custom nodes included),
 * so re-fetching it on a panel re-render would be the expensive mistake.
 */
const CATALOGUE_TTL_MS = 5 * 60_000

let cached: { endpoint: string; at: number; catalogue: ComfyCatalogue } | null = null
let inFlight: { endpoint: string; answer: Promise<ComfyCatalogue | null> } | null = null

/** Forget it — after an endpoint change, or when the user asks to re-read. */
export function resetObjectInfo(): void {
  cached = null
  inFlight = null
}

/** The cached answer, if there is a fresh one. Synchronous, for a render. */
export function cachedObjectInfo(endpoint: string, now = Date.now()): ComfyCatalogue | null {
  if (!cached || cached.endpoint !== endpoint) return null
  return now - cached.at < CATALOGUE_TTL_MS ? cached.catalogue : null
}

/**
 * Ask the engine what it has, or `null` if it will not say.
 *
 * `null` rather than a throw: every caller's response to a failure is the
 * same — carry on with what the graph itself implies — and an exception would
 * make each of them write that fallback again.
 */
export async function objectInfo(
  endpoint: string,
  force = false,
): Promise<ComfyCatalogue | null> {
  if (!force) {
    const fresh = cachedObjectInfo(endpoint)
    if (fresh) return fresh
  }
  if (inFlight?.endpoint === endpoint) return inFlight.answer

  const answer = fetchCatalogue(endpoint).then((catalogue) => {
    if (catalogue) cached = { endpoint, at: Date.now(), catalogue }
    return catalogue
  })
  inFlight = { endpoint, answer }
  try {
    return await answer
  } finally {
    if (inFlight?.answer === answer) inFlight = null
  }
}

const REQUEST_TIMEOUT_MS = 10_000

async function fetchCatalogue(endpoint: string): Promise<ComfyCatalogue | null> {
  let raw: unknown
  try {
    const res = await fetch(`${endpoint}/object_info`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) return null
    raw = await res.json()
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null

  const catalogue = new Map<string, ComfyNodeSpec>()
  for (const [classType, value] of Object.entries(raw as Record<string, unknown>)) {
    const spec = readNodeSpec(classType, value)
    if (spec) catalogue.set(classType, spec)
  }
  return catalogue.size > 0 ? catalogue : null
}

/* ---------------- reading one class ---------------- */

function readNodeSpec(classType: string, value: unknown): ComfyNodeSpec | null {
  if (!value || typeof value !== 'object') return null
  const node = value as Record<string, unknown>
  const input = (node.input ?? {}) as Record<string, unknown>

  const inputs = [
    ...readGroup(input.required, true),
    ...readGroup(input.optional, false),
  ]
  return {
    classType,
    displayName: str(node.display_name) || classType,
    category: str(node.category),
    inputs,
    outputs: Array.isArray(node.output)
      ? node.output.map((o) => (typeof o === 'string' ? o : String(o)))
      : [],
    description: str(node.description),
  }
}

function readGroup(group: unknown, required: boolean): ComfyInputSpec[] {
  if (!group || typeof group !== 'object') return []
  const specs: ComfyInputSpec[] = []
  for (const [name, declaration] of Object.entries(group as Record<string, unknown>)) {
    const spec = readInput(name, declaration, required)
    if (spec) specs.push(spec)
  }
  return specs
}

/**
 * One input declaration, in the shape ComfyUI publishes it.
 *
 * `[type, options?]`, where `type` is either a type name or — this is the
 * useful case — the array of values the input accepts on this machine. Every
 * other type name is something another node has to supply, which is exactly
 * what makes it a link rather than a field.
 */
function readInput(name: string, declaration: unknown, required: boolean): ComfyInputSpec | null {
  if (!Array.isArray(declaration) || declaration.length === 0) return null
  const type = declaration[0]
  const options = (declaration[1] ?? {}) as Record<string, unknown>

  if (Array.isArray(type)) {
    return {
      name,
      kind: 'choice',
      required,
      choices: type.map((option) => (typeof option === 'string' ? option : String(option))),
    }
  }
  if (typeof type !== 'string') return null

  switch (type) {
    case 'INT':
    case 'FLOAT':
      return {
        name,
        kind: 'number',
        required,
        min: num(options.min),
        max: num(options.max),
        step: num(options.step),
        integer: type === 'INT',
      }
    case 'STRING':
      return { name, kind: 'text', required, multiline: options.multiline === true }
    case 'BOOLEAN':
      return { name, kind: 'boolean', required }
    default:
      // Anything else is a value only another node produces.
      return { name, kind: 'link', required, linkType: type }
  }
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/* ---------------- what a surface asks it ---------------- */

/** The spec for one input of one class, or null when nothing says. */
export function inputSpec(
  catalogue: ComfyCatalogue | null,
  classType: string,
  input: string,
): ComfyInputSpec | null {
  return catalogue?.get(classType)?.inputs.find((spec) => spec.name === input) ?? null
}

/**
 * Classes this engine has, grouped by the category it files them under.
 *
 * Sorted, and by display name rather than class name: the category tree is
 * how somebody looks for a node they know by sight, and the engine's own UI
 * orders it this way.
 */
export function catalogueByCategory(
  catalogue: ComfyCatalogue,
): { category: string; nodes: ComfyNodeSpec[] }[] {
  const groups = new Map<string, ComfyNodeSpec[]>()
  for (const spec of catalogue.values()) {
    const category = spec.category || 'other'
    const list = groups.get(category) ?? []
    list.push(spec)
    groups.set(category, list)
  }
  return [...groups.entries()]
    .map(([category, nodes]) => ({
      category,
      nodes: nodes.sort((a, b) => a.displayName.localeCompare(b.displayName)),
    }))
    .sort((a, b) => a.category.localeCompare(b.category))
}

/**
 * A new node of a class, with every input the engine says it wants.
 *
 * Widgets get the declared default (or a defensible one from the bounds);
 * linked inputs are left out entirely rather than filled with a placeholder,
 * because an input that is absent reads as "connect something here" and an
 * input holding a wrong-typed default reads as a value that ought to work.
 */
export function nodeFromSpec(spec: ComfyNodeSpec): {
  class_type: string
  inputs: Record<string, unknown>
  _meta: { title: string }
} {
  const inputs: Record<string, unknown> = {}
  for (const input of spec.inputs) {
    switch (input.kind) {
      case 'choice':
        if (input.choices?.length) inputs[input.name] = input.choices[0]
        break
      case 'number':
        inputs[input.name] = input.min ?? 0
        break
      case 'text':
        inputs[input.name] = ''
        break
      case 'boolean':
        inputs[input.name] = false
        break
      case 'link':
        break
    }
  }
  return { class_type: spec.classType, inputs, _meta: { title: spec.displayName } }
}
