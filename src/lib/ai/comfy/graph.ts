import actionMap from '../../../../comfy/action-map.json'
import pins from '../../../../comfy/pins.json'
import { AI_ACTIONS, choosesAModel, isAiActionId, type AiActionId, type GpuClass } from '../actions.js'
import { canonicalJson, canonicalSha256 } from '../../infra/canonicalJson.js'
import type { WorkflowManifest } from '../../infra/workflow.js'

/**
 * Turning a catalogue action into a ComfyUI prompt, in the browser.
 *
 * ## Why this does not break 21.2's blast-radius rule
 *
 * `comfy/pipeline.test.ts` fails the build if a ComfyUI node class name
 * appears anywhere in `src/` or `api/`, and it is right to: if ComfyUI is
 * ever replaced, `comfy/` is what gets rewritten and nothing above it moves.
 *
 * This file honours that by treating the map and the workflows as **data**,
 * never as knowledge. It reads `entry.params[name].node` and `.input` and
 * writes the value there; it never knows what kind of node that is. Every
 * ComfyUI concept still lives in `comfy/action-map.json` and
 * `comfy/workflows/*.json` — the same files the container reads, loaded here
 * as JSON rather than reimplemented.
 *
 * ## One golden set, two resolvers (27.2.3, #559)
 *
 * This is a port of `comfy/pipeline.py`, and the two used to disagree: a seed
 * of 0 was a seed there and "no seed" here, a fractional seed was replaced
 * there and floored here, and a binding to an input the node did not have was
 * an error there and silently written here (#597). The same request drew a
 * different picture depending on the engine — the one thing a user switching
 * between them must never see. Both are now held to `comfy/tests/golden.json`,
 * which they must reproduce byte for byte in canonical JSON, and both build the
 * same workflow manifest and hash it the same way.
 *
 * ## Models are references, not files
 *
 * A graph names a model as `model:<registryId>@<revision>`, and the file that
 * reference means comes from `comfy/pins.json` — read here, never written a
 * second time. One filename can mean two files once the registry holds more
 * than one revision (27.3.6); a reference cannot.
 */

/* ---------------- the shapes of the data ---------------- */

interface Binding {
  readonly node: string
  readonly input: string
  /** Catalogue value → graph value, when they differ. See `upscale`'s scale. */
  readonly values?: Readonly<Record<string, unknown>>
}

interface InputBinding extends Binding {
  readonly kind: string
}

interface MapEntry {
  readonly workflow: string
  readonly version: number
  readonly gpuClass: string
  readonly outputNode: string
  readonly outputs?: { readonly count: number; readonly mime: readonly string[]; readonly maxBytes: number }
  readonly models?: readonly string[]
  /** `null` in the map for an action with no seed — `upscale` is one. */
  readonly seed?: Binding | null
  readonly params: Readonly<Record<string, Binding>>
  readonly inputs: readonly InputBinding[]
  readonly fixed?: Readonly<Record<string, string>>
}

interface SupersededEntry extends MapEntry {
  readonly action: string
}

/**
 * `_meta.title` is the name a person gave the node in ComfyUI's own editor.
 * It is carried rather than read here — this module writes bound inputs and
 * nothing else — but it must survive the round trip, because it is the only
 * human-readable label a graph has and the workflow editor renders it.
 */
type PromptNode = {
  class_type: string
  inputs: Record<string, unknown>
  _meta?: { title?: string }
}
type Prompt = Record<string, PromptNode>

/*
 * Read through `unknown`, because the JSON's inferred literal type is a
 * description of today's four actions rather than a contract. Narrowing it
 * to the shape this file actually uses is what lets a fifth action be added
 * to the map without a type error here — the map is the source of truth,
 * and this module is a reader of it.
 */
const MAP = actionMap as unknown as {
  actions: Record<string, MapEntry>
  superseded?: readonly SupersededEntry[]
}
const ENTRIES = MAP.actions

/** The seed range the catalogue promises — the same constant the worker mirrors. */
const MAX_SEED = 2_147_483_647

/** How a graph names a model. The worker matches the same pattern. */
const MODEL_REF = /^model:([a-z0-9][a-z0-9-]*)@([A-Za-z0-9._-]+)$/

/** `registryId@revision` → the file an engine loads. Derived from the pins. */
const MODEL_FILES: ReadonlyMap<string, string> = new Map(
  (pins as unknown as { models: { id: string; registryId?: string; revision?: string }[] }).models
    .filter((model) => model.registryId && model.revision)
    .map((model) => [`${model.registryId}@${model.revision}`, model.id]),
)

/**
 * The workflows, loaded eagerly.
 *
 * Eager because there are four of them and they are a few kilobytes each,
 * and because this whole module already lives behind the lazy AI chunk —
 * a second level of splitting would buy nothing and would make a failure to
 * resolve one an async error in the middle of a submission.
 */
const WORKFLOWS = import.meta.glob<{ default: Prompt }>('../../../../comfy/workflows/*.json', {
  eager: true,
})

/** A graph exactly as committed — `model:` references and all. */
function committedWorkflow(id: string, version: number): Prompt {
  const suffix = `/${id}@${version}.json`
  for (const [path, module] of Object.entries(WORKFLOWS)) {
    if (path.endsWith(suffix)) return structuredClone(module.default)
  }
  throw new ComfyGraphError(`No workflow ${id}@${version} is bundled with this build.`)
}

/** A graph ready for an engine: every model reference replaced by its file. */
function workflowOf(id: string, version: number): Prompt {
  const prompt = committedWorkflow(id, version)
  placeModels(prompt, `${id}@${version}`)
  return prompt
}

export class ComfyGraphError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ComfyGraphError'
  }
}

/** `registryId@revision` for a `model:` reference, or null. */
export function modelRef(value: string): string | null {
  const found = MODEL_REF.exec(value)
  return found ? `${found[1]}@${found[2]}` : null
}

function placeModels(prompt: Prompt, where: string): void {
  for (const node of Object.values(prompt)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string' || !value.startsWith('model:')) continue
      const ref = modelRef(value)
      const file = ref ? MODEL_FILES.get(ref) : undefined
      if (!file) throw new ComfyGraphError(`${where} needs ${value}, which this build does not pin.`)
      node.inputs[key] = file
    }
  }
}

/* ---------------- what the caller gets ---------------- */

export interface ResolvedGraph {
  readonly prompt: Prompt
  readonly outputNode: string
  readonly workflow: string
  readonly version: number
  /** `workflow@version`, the provenance pair 21.5 records. */
  readonly workflowVersion: string
  /** The seed actually used, or undefined for an action with no seed. */
  readonly seed?: number
  /** Filenames the caller must upload before queueing, in input order. */
  readonly uploads: readonly { readonly filename: string; readonly kind: string }[]
}

/**
 * Whether this build knows how to build a graph for the action at all.
 *
 * Not for one whose model the user picks from the registry (41.5): a registry
 * reference is a file in the deployment's bucket, and a ComfyUI on somebody's
 * machine has neither the file nor a way to ask for it.
 */
export function hasLocalGraph(action: AiActionId): boolean {
  return Object.hasOwn(ENTRIES, action) && !choosesAModel(action)
}

/** Every action a local ComfyUI could be asked for, if it has the nodes. */
export function localGraphActions(): string[] {
  return Object.keys(ENTRIES).filter((id) => !isAiActionId(id) || hasLocalGraph(id))
}

/** A workflow this build ships, as the editor opens it. */
export interface BundledWorkflow {
  /** The catalogue action it backs — the editor labels the entry with it. */
  readonly action: string
  readonly id: string
  readonly version: number
  /** `workflow@version`, the same pair provenance records. */
  readonly workflowVersion: string
  /** A fresh clone, so an editor's edits cannot reach the bundled copy. */
  readonly prompt: Prompt
}

/**
 * The workflows the build carries, for the editor to open.
 *
 * These are the *same files* the action path resolves and the container
 * runs, not a second copy for editing — with each model reference turned into
 * the file it means, because a person editing a graph on their own ComfyUI is
 * choosing among files, and a draft run there has to load one.
 *
 * A clone per call, because the caller is about to let somebody type into it.
 */
export function bundledWorkflows(): BundledWorkflow[] {
  return Object.entries(ENTRIES).map(([action, entry]) => ({
    action,
    id: entry.workflow,
    version: entry.version,
    workflowVersion: `${entry.workflow}@${entry.version}`,
    prompt: workflowOf(entry.workflow, entry.version),
  }))
}

/** The node classes a workflow needs, read off the graph rather than listed. */
export function nodeClassesFor(action: AiActionId): string[] {
  const entry = ENTRIES[action]
  if (!entry) return []
  const prompt = committedWorkflow(entry.workflow, entry.version)
  return [...new Set(Object.values(prompt).map((node) => node.class_type))]
}

/** A model file a workflow loads, and the node input that loads it. */
export interface WorkflowModelFile {
  readonly classType: string
  readonly input: string
  /** The registry reference the graph names. */
  readonly ref: string
  /** The file that reference means — what a local engine has to have, by name. */
  readonly filename: string
}

/**
 * Every model file an action's graph loads, for the local health probe.
 *
 * By name, and only by name: a ComfyUI on somebody's machine lists its model
 * files, and nothing in its API says what is inside them. A file with the
 * right name and the wrong weights is not something this can detect, and
 * `docs/limitations.md` says so.
 */
export function modelFilesFor(action: AiActionId): WorkflowModelFile[] {
  const entry = ENTRIES[action]
  if (!entry) return []
  const out: WorkflowModelFile[] = []
  for (const node of Object.values(committedWorkflow(entry.workflow, entry.version))) {
    for (const [input, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string') continue
      const ref = modelRef(value)
      const filename = ref ? MODEL_FILES.get(ref) : undefined
      if (ref && filename) out.push({ classType: node.class_type, input, ref, filename })
    }
  }
  return out
}

/**
 * Build the prompt for an action.
 *
 * A port of `Pipeline.resolve`, minus the validation the catalogue already
 * did upstream (`invalidParams` runs in the surface and again in the
 * provider) and minus the file writing, which in a browser is an upload.
 */
export function resolveGraph(
  action: AiActionId,
  params: Readonly<Record<string, unknown>> = {},
  inputKinds: readonly string[] = [],
  /** `registryId@revision` → file, for models the user chose (41.5). */
  staged: Readonly<Record<string, string>> = {},
): ResolvedGraph {
  const entry = ENTRIES[action]
  if (!entry) {
    throw new ComfyGraphError(`${action} has no local workflow in this build.`)
  }

  const prompt = workflowOf(entry.workflow, entry.version)
  const seed = applySeed(prompt, entry, params)

  for (const [name, value] of Object.entries(params)) {
    const binding = entry.params[name]
    // Declared by the catalogue but fixed by this workflow. Not an error —
    // `fixed` in the map says which and why.
    if (!binding) continue
    if (AI_ACTIONS[action].params[name]?.kind === 'model') {
      const ref = String(value)
      const file = MODEL_FILES.get(ref) ?? (Object.hasOwn(staged, ref) ? staged[ref] : undefined)
      if (!file) throw new ComfyGraphError(`${action} was asked for ${ref || 'no model'}, which this engine does not have.`)
      setInput(prompt, binding, file)
      continue
    }
    setInput(prompt, binding, boundValue(binding, value))
  }

  const uploads = entry.inputs.slice(0, inputKinds.length).map((binding, index) => {
    const filename = `lattice_${index}_${binding.kind}.png`
    setInput(prompt, binding, filename)
    return { filename, kind: binding.kind }
  })

  return {
    prompt,
    outputNode: entry.outputNode,
    workflow: entry.workflow,
    version: entry.version,
    workflowVersion: `${entry.workflow}@${entry.version}`,
    seed,
    uploads,
  }
}

/**
 * The seed, and why one is invented when the caller did not give one.
 *
 * A graph with a fixed seed returns the same image every time it is run,
 * which turns "generate another" into "generate the same one again". One
 * rule, the worker's (#597): a whole number in 0 … 2³¹−1 is the seed, **zero
 * included**; anything else — absent, or a value `invalidParams` would have
 * refused — is drawn here and reported. This used to read `given > 0`, so a
 * result whose recorded seed was 0 regenerated as a different image on a
 * local ComfyUI and as the same one on the hosted worker.
 */
function applySeed(
  prompt: Prompt,
  entry: MapEntry,
  params: Readonly<Record<string, unknown>>,
): number | undefined {
  if (!entry.seed) return undefined
  const given = params.seed
  const seed =
    typeof given === 'number' && Number.isInteger(given) && given >= 0 && given <= MAX_SEED
      ? given
      : Math.floor(Math.random() * (MAX_SEED + 1))
  setInput(prompt, entry.seed, seed)
  return seed
}

/** Catalogue value → graph value, where the map says they differ. */
function boundValue(binding: Binding, value: unknown): unknown {
  if (!binding.values) return value
  const key = String(value)
  if (!Object.hasOwn(binding.values, key)) {
    throw new ComfyGraphError(`No graph value for ${key}.`)
  }
  return binding.values[key]
}

/**
 * Write a value into the graph — and refuse a binding to an input the node
 * does not have, as the worker does, rather than adding one ComfyUI would
 * reject a hundred lines into a traceback (#597).
 */
function setInput(prompt: Prompt, binding: Binding, value: unknown): void {
  const node = prompt[binding.node]
  if (!node) {
    throw new ComfyGraphError(`The workflow has no node ${binding.node}.`)
  }
  if (!Object.hasOwn(node.inputs, binding.input)) {
    throw new ComfyGraphError(`Node ${binding.node} has no input ${binding.input}.`)
  }
  node.inputs[binding.input] = value
}

/* ---------------- the manifest (27.2.3) ---------------- */

function entryFor(action: string, version?: number): MapEntry | null {
  const current = ENTRIES[action]
  if (!current) return null
  if (version === undefined || version === current.version) return current
  return MAP.superseded?.find((old) => old.action === action && old.version === version) ?? null
}

/** Every model reference a committed graph loads, in graph order, once each. */
function modelsIn(prompt: Prompt): string[] {
  const found: string[] = []
  for (const node of Object.values(prompt)) {
    for (const value of Object.values(node.inputs)) {
      if (typeof value !== 'string') continue
      const ref = modelRef(value)
      if (ref && !found.includes(ref)) found.push(ref)
    }
  }
  return found
}

/**
 * The workflow manifest for an action — current, or a superseded version.
 *
 * Field for field what `comfy/pipeline.py`'s `manifest_of` builds; the golden
 * set compares their hashes, so the two cannot describe the same version
 * differently.
 */
export function manifestFor(action: AiActionId, version?: number): WorkflowManifest | null {
  const entry = entryFor(action, version)
  if (!entry) return null
  const graph = committedWorkflow(entry.workflow, entry.version)
  const models = (entry.models ?? []).map((ref) => {
    const [registryId, revision] = ref.split('@')
    return { registryId, revision }
  })
  return {
    id: entry.workflow,
    version: entry.version,
    actionId: action,
    gpuClass: entry.gpuClass as GpuClass,
    nodeClasses: [...new Set(Object.values(graph).map((node) => node.class_type))].sort(),
    models,
    params: entry.params,
    inputs: entry.inputs.map((binding) => ({ ...binding, kind: binding.kind as WorkflowManifest['inputs'][number]['kind'] })),
    seed: entry.seed ?? null,
    output: {
      node: entry.outputNode,
      count: entry.outputs?.count ?? 0,
      mime: entry.outputs?.mime ?? [],
      maxBytes: entry.outputs?.maxBytes ?? 0,
    },
    deterministic: AI_ACTIONS[action].deterministicWithSeed,
    licenceBasis: models,
    fixed: entry.fixed ?? {},
  }
}

/**
 * The manifest's identity: SHA-256 over the manifest and its committed graph,
 * `fixed` left out — prose about why a setting is not exposed does not change
 * what runs. The worker reports the same value with every result it returns.
 *
 * Models are hashed as the map writes them, `registryId@revision` strings, so
 * this is one value whichever runtime computes it.
 */
export async function manifestHashFor(action: AiActionId, version?: number): Promise<string | null> {
  return (await manifestIdentityFor(action, version))?.sha256 ?? null
}

/**
 * The manifest's identity as a registry revision records it (27.3.6): the
 * hash above, and the size of the canonical bytes it is taken over.
 */
export async function manifestIdentityFor(
  action: AiActionId,
  version?: number,
): Promise<{ readonly sha256: string; readonly sizeBytes: number } | null> {
  const manifest = manifestFor(action, version)
  const entry = entryFor(action, version)
  if (!manifest || !entry) return null
  const { fixed: _fixed, ...rest } = manifest
  const hashed = {
    ...rest,
    models: entry.models ?? [],
    licenceBasis: entry.models ?? [],
    graph: committedWorkflow(entry.workflow, entry.version),
  }
  return { sha256: await canonicalSha256(hashed), sizeBytes: new TextEncoder().encode(canonicalJson(hashed)).byteLength }
}

/** Every model reference the committed graph of an action loads. Exported for its test. */
export function modelsLoadedBy(action: AiActionId): string[] {
  const entry = ENTRIES[action]
  return entry ? modelsIn(committedWorkflow(entry.workflow, entry.version)) : []
}
