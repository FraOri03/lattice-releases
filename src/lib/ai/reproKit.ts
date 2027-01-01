import { AI_ACTIONS, isAiActionId } from './actions.js'
import type { AiProvenance } from './provenance.js'
import { regenerationOf } from './provenance.js'

/**
 * The repro kit (21.11) — what turns a bug report into a reproduction.
 *
 * A user who says "the upscale came out wrong" has given us nothing to run.
 * A user who pastes this has given us everything: which action, on which
 * backend, at which workflow version, with which parameters and which seed,
 * under which trace id — enough for somebody else to run the same job and
 * watch it fail the same way.
 *
 * It is built from the provenance already written on the asset (21.5)
 * rather than from a second record kept for debugging. That is the point of
 * having written provenance at all: the facts a reproduction needs are the
 * facts an asset needs to be explainable a year later, and keeping two
 * copies would be keeping one that is wrong.
 *
 * ## Model pins travel by reference, and that is not laziness
 *
 * `workflow@version` resolves to exactly one set of pinned models, hashes
 * and licences — 21.2's rule is that any change which alters output is a
 * new version, and `comfy/pins.json` is where the set lives, versioned in
 * this repository. Copying the hashes into every kit would duplicate a
 * table that is already under version control and would then drift from it.
 * What the kit records is the *coordinate*; the repository resolves it.
 *
 * ## The prompt is in it, and stays in it
 *
 * `redact.ts` keeps prompts out of logs, because a log is somewhere the
 * user cannot see. A repro kit is the opposite: the user copies it
 * themselves and decides who receives it, and a kit with the prompt removed
 * reproduces nothing. Keys, tokens and session material are never in a kit
 * because they are never in provenance — there is nothing to strip.
 */

/** Bump alongside a field, so a pasted kit says which build wrote it. */
export const AI_REPRO_KIT_VERSION = 2

export interface AiReproKitContext {
  /** The app build the report is coming from. */
  readonly appVersion?: string
  readonly appCommit?: string
  /** The id the ledger and the logs are searchable by. */
  readonly traceId?: string | null
  /** Where the asset lives, when the kit is made from one. */
  readonly assetId?: string
  readonly locale?: string
}

export interface AiReproKit {
  readonly kit: 'lattice-ai-repro'
  readonly version: number
  /** The correlation id — the first thing anybody looks up. */
  readonly traceId: string | null
  /** The provider's job id, when the record has one. */
  readonly jobId: string | null
  readonly actionId: string
  /** Where it ran, and therefore who was billed. */
  readonly backend: AiProvenance['backend']
  readonly vendor: string | null
  /** `workflow@version` — the pin set, by reference. */
  readonly workflow: string | null
  /** Where that reference resolves. A path in this repository. */
  readonly pins: string | null
  /** Model names a backend reported for itself. Empty rather than invented. */
  readonly models: readonly string[]
  /** The manifest's hash and, when known, the registry revision it is (27.3.8). */
  readonly manifest: { readonly hash: string; readonly ref: string | null } | null
  /** Every registry revision the run loaded, by reference (27.3.8). */
  readonly revisions: readonly string[]
  /** Each input asset's SHA-256, as it was when the result was kept (27.3.8). */
  readonly inputs: readonly { readonly assetId: string; readonly sha256: string }[]
  /** The result's SHA-256 as generated, before the marking (27.3.8). */
  readonly outputSha256: string | null
  readonly params: Readonly<Record<string, number | string | boolean>>
  readonly seed: number | null
  /** Whether re-running this should reproduce the image or vary it. */
  readonly reproduces: boolean
  /** Assets the run consumed, which a reproduction needs too. */
  readonly sources: readonly string[]
  readonly costUsd: number | null
  readonly gpuSeconds: number | null
  readonly createdAt: number
  readonly appVersion: string | null
  readonly appCommit: string | null
  readonly assetId: string | null
  /**
   * Why this cannot be re-run as recorded, when it cannot.
   *
   * Null when it can. A kit for an action the catalogue no longer has is
   * still worth producing — it is evidence about a job that did run — and
   * saying so beats handing somebody parameters no endpoint will accept.
   */
  readonly cannotReproduce: string | null
}

/** Where the workflow version resolves to hashes and licences. */
const PINS_PATH = 'comfy/pins.json'

/** Build the kit from what was written when the asset was made. */
export function reproKitOf(
  provenance: AiProvenance,
  ctx: AiReproKitContext = {},
): AiReproKit {
  const known = isAiActionId(provenance.actionId)
  const regeneration = known ? regenerationOf(provenance) : null
  const action = known ? AI_ACTIONS[provenance.actionId] : null

  return {
    kit: 'lattice-ai-repro',
    version: AI_REPRO_KIT_VERSION,
    traceId: ctx.traceId ?? provenance.traceId ?? null,
    jobId: provenance.jobId ?? null,
    actionId: provenance.actionId,
    backend: provenance.backend,
    vendor: provenance.vendor ?? null,
    workflow: provenance.workflow ?? null,
    // Only where a workflow names one. A third-party model has no pin set
    // in this repository, and pointing at one would be a lie about where
    // its weights came from.
    pins: provenance.workflow ? PINS_PATH : null,
    models: provenance.models ?? [],
    manifest: provenance.manifest ? { hash: provenance.manifest.hash, ref: provenance.manifest.ref ?? null } : null,
    revisions: provenance.revisions ?? [],
    inputs: provenance.inputs ?? [],
    outputSha256: provenance.outputSha256 ?? null,
    params: regeneration?.params ?? provenance.params,
    seed: provenance.seed ?? null,
    reproduces: regeneration?.reproduces ?? false,
    sources: provenance.sources ?? [],
    costUsd: provenance.costUsd ?? null,
    gpuSeconds: provenance.gpuSeconds ?? null,
    createdAt: provenance.createdAt,
    appVersion: ctx.appVersion ?? null,
    appCommit: ctx.appCommit ?? null,
    assetId: ctx.assetId ?? null,
    cannotReproduce: !known
      ? `This build has no action called "${provenance.actionId}".`
      : action && action.gpuClass === undefined && provenance.backend !== 'device'
        ? `${provenance.actionId} is not run by a GPU backend in this build.`
        : null,
  }
}

/**
 * The kit as text, for a clipboard and a bug report.
 *
 * Plain lines rather than JSON, because the reader is a person first: a
 * paste into an issue should be legible without a formatter, and every
 * field is `name: value` so it is still trivially greppable. The JSON is
 * one line at the end for anyone who wants to feed it to something.
 */
export function formatReproKit(kit: AiReproKit): string {
  const lines: string[] = ['Lattice AI repro kit']
  const add = (label: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return
    if (Array.isArray(value) && value.length === 0) return
    lines.push(`${label}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
  }

  add('trace', kit.traceId)
  add('job', kit.jobId)
  add('action', kit.actionId)
  add('backend', kit.vendor ? `${kit.backend} (${kit.vendor})` : kit.backend)
  add('workflow', kit.workflow)
  add('pins', kit.pins)
  add('models', kit.models)
  add('manifest', kit.manifest ? [kit.manifest.ref, kit.manifest.hash].filter(Boolean).join(' ') : null)
  add('revisions', kit.revisions)
  add('inputs', kit.inputs.map((input) => `${input.assetId} ${input.sha256}`))
  add('output sha256', kit.outputSha256)
  add('seed', kit.seed)
  add('reproduces', kit.reproduces ? 'yes — same seed, same image' : 'no — regenerating varies it')
  add('sources', kit.sources)
  add('gpu seconds', kit.gpuSeconds === null ? null : kit.gpuSeconds.toFixed(1))
  add('cost usd', kit.costUsd === null ? null : kit.costUsd.toFixed(4))
  add('generated', new Date(kit.createdAt).toISOString())
  add('app', [kit.appVersion, kit.appCommit].filter(Boolean).join(' @'))
  add('asset', kit.assetId)
  if (kit.cannotReproduce) add('note', kit.cannotReproduce)

  const params = Object.entries(kit.params)
  if (params.length > 0) {
    lines.push('params:')
    for (const [name, value] of params) lines.push(`  ${name}: ${String(value)}`)
  }

  lines.push('', JSON.stringify(kit))
  return lines.join('\n')
}
