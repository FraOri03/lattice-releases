import { AI_ACTIONS, isAiActionId, type AiActionId } from './actions.js'
import type { AiDisclosure } from './AiBackendProvider.js'
import { isAiTraceId } from './trace.js'

/**
 * What made this asset — recorded when it is made, never reconstructed later.
 *
 * A generated image is an asset like any other, except that a year from now
 * somebody will need to know what produced it: which action, which graph at
 * which version, which parameters, which seed, on whose account, at what
 * cost. None of that is recoverable after the fact. It is written once, with
 * the result, or it is gone.
 *
 * ## Versioned from the first record
 *
 * A schema that ships unversioned is a schema whose first change makes every
 * existing record unreadable — and these records are attached to assets a
 * user paid for and expects to keep. So every record carries
 * {@link AI_PROVENANCE_VERSION}, {@link readProvenance} is the only way in,
 * and it does three things rather than one: it upgrades what is older, it
 * accepts what is current, and it **refuses what is newer**. That last one
 * matters on a synced vault — a record written by a newer build has fields
 * this one would silently drop, and dropping provenance quietly is the exact
 * failure this file exists to prevent.
 *
 * ## Model pins are recorded by reference, and that is deliberate
 *
 * The hosted backend reports `workflow@version`, not a list of hashes.
 * Copying `comfy/pins.json` into every asset would duplicate a table that is
 * already versioned in the repository and would then drift from it — the
 * copy would be authoritative for nothing. A workflow version IS the pin
 * set: 21.2's rule is that a change which alters output is a new version, so
 * `text-to-image@1` resolves to exactly one set of pinned models, hashes and
 * licences. {@link AiProvenance.models} exists for backends that genuinely
 * report a model name of their own (a third-party API does; a ComfyUI graph
 * does not), and is empty rather than invented for the ones that do not.
 *
 * ## Version 3: content identity (27.3.8)
 *
 * The coordinate is now exact, in the registry's terms rather than the
 * repository's: the manifest's hash (27.2.3), the registry revisions that
 * hash is (27.3.6) by reference, never copied, and the full SHA-256 of every
 * input asset and of the result as it was generated. With those, "is this
 * the image that run made" has an answer a byte comparison can check.
 */

/** Bump when a field's meaning changes, and add a step to {@link readProvenance}. */
export const AI_PROVENANCE_VERSION = 3

/** Where it ran. The same vocabulary the disclosure already uses. */
export type AiProvenanceBackend = AiDisclosure['destination']

/**
 * Where an alt text came from, because the three are not equally good.
 *
 * A prompt is what somebody asked for, not a description of what arrived,
 * and passing one off as a description would make an accessibility debt look
 * paid. `docs/accessibility.md` already records missing accessible names as
 * an open debt; adding images with a plausible-looking wrong answer makes it
 * worse than adding images with none.
 */
export type AiAltTextSource = 'user' | 'backend' | 'prompt'

export interface AiProvenance {
  readonly version: number
  readonly actionId: AiActionId
  /** Where the job ran, and therefore who was billed. */
  readonly backend: AiProvenanceBackend
  /** The stable vendor id, when a third party ran it. */
  readonly vendor?: string
  /** `workflow@version` from the container. The pin set, by reference. */
  readonly workflow?: string
  /** Model names a backend reported for itself. Empty rather than invented. */
  readonly models?: readonly string[]
  /** Everything the action was run with, as submitted. */
  readonly params: Readonly<Record<string, number | string | boolean>>
  /** The seed actually used, for the actions that are reproducible. */
  readonly seed?: number
  /** Whether re-running this with the same seed should give the same output. */
  readonly deterministic: boolean
  /** What it cost, from the ledger (21.4). Absent when nothing was billed. */
  readonly costUsd?: number
  readonly gpuSeconds?: number
  /** The provider's job id — the ledger line this asset came from. */
  readonly jobId?: string
  /**
   * The correlation id the job carried (21.11).
   *
   * The job id is the provider's handle and only exists once the provider
   * has accepted; this one is minted in the browser at the click and is on
   * every log line and ledger row the job touched. It is what makes an
   * asset the *end* of a trace rather than an unconnected artefact —
   * "where did this image come from" and "why did that job behave like
   * that" become one lookup.
   */
  readonly traceId?: string
  readonly createdAt: number
  /**
   * Asset ids this was derived from.
   *
   * An upscale of a photograph is a derived work, and the link back is what
   * makes "where did this come from" answerable two steps later. Kept as ids
   * rather than copies, so deleting the source does not silently duplicate it.
   */
  readonly sources?: readonly string[]
  /** Where the asset's alt text came from. See {@link AiAltTextSource}. */
  readonly altTextSource?: AiAltTextSource
  /**
   * Whether the stored bytes carry the machine-readable marking (21.9).
   *
   * Three states rather than two, and the third is the point: `true` means
   * the file says it is synthetic, `false` means the format could not take
   * the marking without re-encoding, and **absent** means the record predates
   * marking altogether and nobody knows. Collapsing the third into `false`
   * would turn "we have not checked" into "we checked and it is not there",
   * which is the kind of quiet downgrade a transparency claim must not make.
   *
   * The bytes remain the authority — `readImageMarking` reads them — and
   * this is what lets the inspector answer without opening a blob.
   */
  readonly marked?: boolean
  /**
   * The workflow manifest that ran: its hash as the backend reported it
   * (27.2.3), and the registry revision that hash is, when this build's
   * registry knows it (27.3.6).
   */
  readonly manifest?: { readonly hash: string; readonly ref?: string }
  /**
   * Every registry revision the run loaded, as `registryId@revision`: the
   * manifest first, then the models it loads. References, never copies, as
   * 21.5 decided for pins. Absent rather than guessed for a run whose
   * manifest the registry does not know, or that ran no manifest at all.
   */
  readonly revisions?: readonly string[]
  /** The full SHA-256 of each asset the run consumed, as it was when the result was kept. */
  readonly inputs?: readonly { readonly assetId: string; readonly sha256: string }[]
  /**
   * The full SHA-256 of the result as it was generated, before the marking was
   * written into it (21.9). The kept file's own digest is the asset's.
   */
  readonly outputSha256?: string
}

/**
 * Read a stored record, upgrading it if it is older than this build.
 *
 * `null` for anything unreadable, and the caller shows the asset without
 * provenance rather than hiding the asset — the bytes are what the user
 * paid for, and a schema problem must not cost them the image.
 */
export function readProvenance(raw: unknown): AiProvenance | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>

  const version = typeof record.version === 'number' ? record.version : 0
  /*
   * Newer than this build. Refused rather than partially read: a record
   * written by a later version has fields this one does not know about, and
   * quietly dropping them on the next write is how provenance disappears
   * from a synced vault one device at a time.
   */
  if (version > AI_PROVENANCE_VERSION) return null

  let upgraded = version === 0 ? upgradeFromUnversioned(record) : record
  if ((upgraded.version as number) === 1) upgraded = upgradeToMarking(upgraded)
  if ((upgraded.version as number) === 2) upgraded = upgradeToContentIdentity(upgraded)
  return validate(upgraded)
}

/**
 * Version 0 is anything written before the field existed — an
 * `AssetDoc.ai` blob from a build in this stack that predates 21.5.
 *
 * It is not hypothetical housekeeping: this stack has three merged phases
 * behind it, and the migration step is what proves the mechanism works
 * before there is anything important riding on it. A version 2 is one more
 * branch here and nothing else.
 */
function upgradeFromUnversioned(record: Record<string, unknown>): Record<string, unknown> {
  return {
    ...record,
    version: 1,
    // Determinism used to be inferred from the action every time it was
    // needed. It is stored now, because the catalogue can change its mind
    // about an action and an old asset's claim must not change with it.
    deterministic:
      typeof record.deterministic === 'boolean'
        ? record.deterministic
        : isAiActionId(record.actionId)
          ? AI_ACTIONS[record.actionId].deterministicWithSeed
          : false,
  }
}

/**
 * Version 1 is every record written before 21.9 marked the bytes.
 *
 * The step adds no data, and that is the whole content of it: `marked` is
 * left absent because nothing knows whether those bytes carry a marking, and
 * writing `false` would be inventing the answer. The second migration in
 * this file, which is the point of having had a first one.
 */
function upgradeToMarking(record: Record<string, unknown>): Record<string, unknown> {
  return { ...record, version: 2 }
}

/**
 * Version 2 is every record written before 27.3.8 named digests and registry
 * revisions.
 *
 * Like the step before it, this one adds no data. A digest nobody computed
 * when the result was kept cannot be computed honestly now: the bytes may
 * have been edited since, and a hash of today's file would be recorded as
 * what the run made. The `workflow@version` such a record has is still the
 * coordinate it always was.
 */
function upgradeToContentIdentity(record: Record<string, unknown>): Record<string, unknown> {
  return { ...record, version: 3 }
}

function validate(record: Record<string, unknown>): AiProvenance | null {
  if (!isAiActionId(record.actionId)) return null
  const backend = record.backend
  if (backend !== 'device' && backend !== 'deployment' && backend !== 'third-party') {
    return null
  }
  if (typeof record.createdAt !== 'number') return null

  return {
    version: AI_PROVENANCE_VERSION,
    actionId: record.actionId,
    backend,
    vendor: str(record.vendor),
    workflow: str(record.workflow),
    models: strList(record.models),
    params: params(record.params),
    seed: num(record.seed),
    deterministic: record.deterministic === true,
    costUsd: num(record.costUsd),
    gpuSeconds: num(record.gpuSeconds),
    jobId: str(record.jobId),
    // Validated on the shared grammar rather than kept as any string: it is
    // rendered, copied into bug reports and written into log lines, and a
    // trace id that could hold a newline is a forged log line.
    traceId: isAiTraceId(record.traceId) ? record.traceId : undefined,
    createdAt: record.createdAt,
    sources: strList(record.sources),
    altTextSource: altSource(record.altTextSource),
    marked: typeof record.marked === 'boolean' ? record.marked : undefined,
    manifest: manifestOf(record.manifest),
    revisions: revisionList(record.revisions),
    inputs: inputList(record.inputs),
    outputSha256: isSha256(record.outputSha256) ? record.outputSha256 : undefined,
  }
}

const SHA256 = /^[0-9a-f]{64}$/
/** `registryId@revision`, in the registry's grammar (`objectKeys.ts`). */
const REVISION_REF = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?@[0-9A-Za-z](?:[0-9A-Za-z._-]{0,30}[0-9A-Za-z])?$/
const isSha256 = (v: unknown): v is string => typeof v === 'string' && SHA256.test(v)

function manifestOf(v: unknown): AiProvenance['manifest'] {
  if (!v || typeof v !== 'object') return undefined
  const { hash, ref } = v as Record<string, unknown>
  if (!isSha256(hash)) return undefined
  return typeof ref === 'string' && REVISION_REF.test(ref) ? { hash, ref } : { hash }
}

function revisionList(v: unknown): string[] | undefined {
  const list = strList(v)?.filter((ref) => REVISION_REF.test(ref))
  return list && list.length > 0 ? list : undefined
}

function inputList(v: unknown): AiProvenance['inputs'] {
  if (!Array.isArray(v)) return undefined
  const out = v.flatMap((item) => {
    const { assetId, sha256 } = (item ?? {}) as Record<string, unknown>
    return typeof assetId === 'string' && assetId && isSha256(sha256) ? [{ assetId, sha256 }] : []
  })
  return out.length > 0 ? out : undefined
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined

function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out = v.filter((item): item is string => typeof item === 'string' && item.length > 0)
  return out.length > 0 ? out : undefined
}

function altSource(v: unknown): AiAltTextSource | undefined {
  return v === 'user' || v === 'backend' || v === 'prompt' ? v : undefined
}

function params(v: unknown): Record<string, number | string | boolean> {
  if (!v || typeof v !== 'object') return {}
  const out: Record<string, number | string | boolean> = {}
  for (const [key, value] of Object.entries(v as Record<string, unknown>)) {
    if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return out
}

/* ---------------- reproducing it ---------------- */

/**
 * The parameters that would run this again.
 *
 * `null` when the record cannot support it — an action the catalogue no
 * longer has, which is the honest answer rather than submitting something
 * the server will refuse.
 *
 * The seed is carried only for actions that claim determinism. Putting a
 * seed back into an action that does not honour one would promise a
 * repetition the backend never agreed to; leaving it out of one that does is
 * the difference between "regenerate" and "vary".
 */
export interface AiRegeneration {
  readonly actionId: AiActionId
  readonly params: Record<string, number | string | boolean>
  /** True when this should reproduce the original rather than vary it. */
  readonly reproduces: boolean
  /** The assets the original consumed, which the new run needs too. */
  readonly sources: readonly string[]
}

export function regenerationOf(provenance: AiProvenance): AiRegeneration | null {
  if (!isAiActionId(provenance.actionId)) return null
  const action = AI_ACTIONS[provenance.actionId]
  const params: Record<string, number | string | boolean> = { ...provenance.params }

  const reproduces =
    provenance.deterministic &&
    action.deterministicWithSeed &&
    provenance.seed !== undefined &&
    'seed' in action.params
  if (reproduces && provenance.seed !== undefined) params.seed = provenance.seed
  else delete params.seed

  return {
    actionId: provenance.actionId,
    params,
    reproduces,
    sources: provenance.sources ?? [],
  }
}

/**
 * Whether this asset was made by an AI action.
 *
 * One predicate rather than `asset.ai !== undefined` scattered around, so
 * "is this AI-generated" has a single definition — which is what a
 * transparency obligation would attach to (21.8).
 */
export function isAiGenerated(ai: unknown): boolean {
  return readProvenance(ai) !== null || isNewerRecord(ai)
}

/**
 * A record from a newer build: refused by {@link readProvenance}, and still
 * a record. Only an AI action writes one, so the asset is labelled as
 * generated even where this build cannot read the details. A transparency
 * label that disappeared on an older device would be the label failing
 * exactly where it is needed.
 */
export function isNewerRecord(ai: unknown): boolean {
  if (!ai || typeof ai !== 'object') return false
  const version = (ai as Record<string, unknown>).version
  return typeof version === 'number' && version > AI_PROVENANCE_VERSION
}
