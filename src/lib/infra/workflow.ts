import type { AiActionId, AiAssetKind, GpuClass } from '../ai/actions.js'
import type { Sha256Hex } from './objectStore.js'
import type { ModelRevisionRef } from './modelRegistry.js'

/**
 * `WorkflowManifest` — one versioned, validated description of the graph an
 * action runs (27.1.5, #556; the schema, the validator and the shared golden
 * set are 27.2.3, #559).
 *
 * **Types only.** It is what `comfy/action-map.json`, `comfy/catalogue.json` and
 * `comfy/workflows/<id>@<version>.json` already say between them, held together
 * today by convention across three JSON files, `comfy/pipeline.py` and its
 * TypeScript port `src/lib/ai/comfy/graph.ts`. The two resolvers already
 * disagree in three places (`infrastructure-audit.md` § 1.6, #597).
 *
 * ## The rules it keeps
 *
 * - A change that alters output is a **new version**; a superseded version
 *   keeps resolving, so "generated with upscale v1" stays true.
 * - The hosted worker takes an **action, never a graph** — a manifest is data
 *   the worker already holds, selected by `id@version`, never sent to it.
 * - Every ComfyUI concept lives under `comfy/`. The field *names* below are
 *   vocabulary; a node class name as a *value* in `src/` or `api/` still fails
 *   `comfy/pipeline.test.ts`.
 *
 * ## What changes
 *
 * Models are named by registry revision (`registryId@revision`) instead of by
 * filename, resolved to a staged filename at run time; and the manifest has a
 * hash that provenance records, so a version names exactly one graph and one
 * model set (27.3.8, #570).
 */

/** Where a catalogue value lands in the graph, and how it is translated. */
export interface WorkflowBinding {
  /** The graph node, as the workflow file names it. */
  readonly node: string
  /** The node's input. */
  readonly input: string
  /** Catalogue value → graph value, where they differ (`upscale`'s scale). */
  readonly values?: Readonly<Record<string, unknown>>
}

export interface WorkflowInputBinding extends WorkflowBinding {
  readonly kind: AiAssetKind
}

/** What the output node produces, declared so collection can check it. */
export interface WorkflowOutput {
  readonly node: string
  /** Exactly this many. 27.3.5 mints one upload URL per output. */
  readonly count: number
  readonly mime: readonly string[]
  readonly maxBytes: number
}

export interface WorkflowManifest {
  /** `workflow` id; with {@link version}, the pair provenance records. */
  readonly id: string
  readonly version: number
  readonly actionId: AiActionId
  readonly gpuClass: GpuClass
  /** Node classes the graph needs — checked against a local engine's `/object_info`. */
  readonly nodeClasses: readonly string[]
  /** By registry revision, never by filename. */
  readonly models: readonly ModelRevisionRef[]
  readonly params: Readonly<Record<string, WorkflowBinding>>
  readonly inputs: readonly WorkflowInputBinding[]
  /** `null` for an action with no seed (`upscale`). */
  readonly seed: WorkflowBinding | null
  readonly output: WorkflowOutput
  /** Repeating with the same seed reproduces the output — the catalogue's claim, per manifest. */
  readonly deterministic: boolean
  /** The basis `licensing.ts` computes an output's licence from. */
  readonly licenceBasis: readonly ModelRevisionRef[]
  /**
   * Settings the workflow fixes rather than exposes, each with the reason —
   * `action-map.json`'s `fixed`. A knob nobody explained is how a catalogue
   * stops matching what the graph accepts.
   */
  readonly fixed: Readonly<Record<string, string>>
}

/** The manifest's identity: SHA-256 over its canonical JSON, graph included. */
export type ManifestHash = Sha256Hex

/** What provenance records about the workflow a job ran. */
export interface WorkflowProvenance {
  readonly id: string
  readonly version: number
  readonly hash: ManifestHash
  readonly models: readonly ModelRevisionRef[]
}
