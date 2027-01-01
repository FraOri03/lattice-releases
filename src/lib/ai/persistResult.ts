import { detectKind, extOf } from '@/lib/assets/detect'
import { sha256OfBlob } from '@/lib/assets/contentHash'
import { primeAssetUrl, releaseAssetUrl } from '@/lib/assets/AssetRegistry'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import type { AssetDoc } from '@/types/model'
import { AI_ACTIONS, modelsChosenBy, type AiActionId } from './actions.js'
import { AiJobError, type AiDisclosure } from './AiBackendProvider.js'
import type { AiJobOutput, AiJobResult } from './jobModel.js'
import { markImageBlob } from './marking.js'
import { AI_PROVENANCE_VERSION, readProvenance, type AiProvenance } from './provenance.js'
import { revisionRef, revisionsOfManifest } from './registrySeed.js'

/**
 * Where a generated image lands, and what is written beside it.
 *
 * ## A result in the deployment's bucket is waiting, not leaving (27.3.5)
 *
 * A hosted job on a deployment with storage files its result there rather
 * than in the job payload, and the status names it by key and digest. It is
 * fetched through a URL this collector asks for, and its SHA-256 is checked
 * before a byte is kept. Because the result waits in the bucket for a week,
 * a download that fails for any reason the bucket is not to blame for — a
 * dropped line, a closed tab, a full disk, a link that expired on a slow
 * connection — is `result-pending`, and collecting it again costs nothing.
 * Only a result that is gone, or is not what the worker said it filed, is
 * `result-lost`.
 *
 * ## One asset per result, however many times it is collected
 *
 * The asset a job's n-th result becomes has an id derived from the job, so a
 * retry, a reload or a second tab collecting the same result writes the same
 * asset rather than a second one.
 *
 * ## A provider URL is not a result
 *
 * RunPod hands back a link that expires, and an asset that only exists as a
 * remote link is an asset the user does not own — it will be a broken image
 * in a document next month. So the bytes are fetched and persisted here, on
 * the same path every other binary in the app takes: `storage.putBlob` for
 * the blob, `addAsset` for the metadata, `primeAssetUrl` so it renders
 * immediately. No parallel store for AI output; the asset layer already
 * exists and already syncs to Drive.
 *
 * ## Failing to keep it fails the job
 *
 * A job whose output could not be saved is not a success with a broken
 * link. It throws {@link AiJobError} with `result-lost`, which is billed:
 * the money is gone either way, and pretending otherwise would leave a
 * ledger line that says a user received something they did not.
 *
 * ## The marking goes in here, not on the way out (21.9)
 *
 * The bytes are labelled as synthetic the moment they are kept, so every
 * path that later copies them carries the label without knowing anything
 * about AI — and the paths that do not carry it are the ones that re-render
 * rather than copy. Marking on export instead would mean writing the same
 * logic into every download in the app and getting it wrong in the one
 * nobody remembered.
 *
 * It is metadata, not a re-encode: a PNG `iTXt` chunk and a JPEG `APP1`
 * segment leave the compressed image data untouched, so the pixels the user
 * paid for are the pixels they receive. A format that cannot take one is
 * stored unmarked and **recorded as unmarked** — a generation must not fail
 * because a label could not be written, and a claim that it was written must
 * never be made on a file where it was not.
 *
 * ## Two digests, and which is which (27.3.8)
 *
 * The bytes as generated and the bytes as kept differ by exactly the marking.
 * The asset's `sha256` is the kept file's, because that is what the vault,
 * Drive and the bucket hold. The provenance's `outputSha256` is the
 * generated one, because that is what a re-run with the same seed should
 * reproduce. The result's copy in the bucket is the worker's unmarked bytes,
 * so it is never an asset's remote copy: serving it would hand out a
 * generated image without its label.
 *
 * ## Nothing half-written survives
 *
 * A result can be several images, and the disk can fill between the second
 * and the third. Every blob written before the failure is deleted before
 * the error is thrown, because an orphan blob is bytes no screen will ever
 * show and no delete will ever reach — the metadata that would have pointed
 * at it was never written.
 */

/** What the caller knows about the job that the result itself does not carry. */
export interface AiResultContext {
  readonly projectId: string
  readonly disclosure: AiDisclosure
  /** The prompt, when the action had one. Recorded, and used for a first alt text. */
  readonly prompt?: string
  readonly params: Readonly<Record<string, number | string | boolean>>
  /** Assets the action consumed, so a derived result can be traced back. */
  readonly sources?: readonly string[]
  /** What it cost, once the ledger has priced it (21.4). */
  readonly costUsd?: number
  readonly workflow?: string
  readonly models?: readonly string[]
  /**
   * Abandon the collection (27.2.4): a cancel, or the transfer's deadline.
   *
   * Honoured between every step, with everything already written discarded —
   * the metadata goes in only once every blob is down, so an aborted
   * collection leaves nothing behind. The signal's reason is what is thrown.
   */
  readonly signal?: AbortSignal
  /**
   * The correlation id, when the caller holds one that is better than the
   * result's.
   *
   * Almost never: {@link AiJobResult.traceId} is the authority and is what
   * is written when this is absent. It exists for the one caller that
   * assembles a result by hand and knows the trace the job actually ran
   * under.
   */
  readonly traceId?: string
}

/**
 * A stored result: the assets it produced, in the order the job returned them.
 *
 * Empty when the job produced nothing storable — a `scene` output is
 * structure rather than bytes, and Photo mode consumes it directly rather
 * than wanting a file.
 */
export interface StoredAiResult {
  readonly assets: readonly AssetDoc[]
}

const MIME_EXT: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
}

/* ---------------- the output is third-party code's output ---------------- */

/**
 * What a job result is allowed to be (21.12, #267).
 *
 * The bytes on the other end of a result link were produced by a model
 * running third-party code, and they arrive labelled by whoever served them.
 * Neither the label nor the sender is evidence, so this is the gate they pass
 * before they become an asset in somebody's project.
 *
 * Note what is deliberately absent: `image/svg+xml`. An SVG is a document
 * with scripting, not a picture, and there is no generative action in the
 * catalogue that produces one — so it is not a format to sanitise, it is a
 * format nothing here has any reason to accept.
 */
export const AI_OUTPUT_MIME: readonly string[] = Object.keys(MIME_EXT)

/**
 * The schemes a result may be fetched from.
 *
 * `https:`/`http:` is a provider link (http because 21.6's ComfyUI is on
 * loopback), `data:` is RunPod inlining the image when no bucket is
 * configured, and `blob:` is the local provider handing over bytes it has
 * already read. `javascript:` and `file:` are on neither list, which is the
 * point of having one.
 */
const AI_OUTPUT_SCHEMES: readonly string[] = ['https:', 'http:', 'data:', 'blob:']

/**
 * The size ceiling for one output.
 *
 * Generous — a 4x upscale of a large image is genuinely tens of megabytes —
 * and finite, because "the provider said so" is not a reason to write an
 * unbounded number of bytes into a browser's storage quota. An output over
 * this is a job that failed rather than a project that fills up.
 */
export const MAX_AI_OUTPUT_BYTES = 64 * 1024 * 1024

/** Formats worth recognising in the first bytes, whatever the label says. */
const SIGNATURES: readonly { readonly mime: string; readonly match: (b: Uint8Array) => boolean }[] =
  [
    { mime: 'image/png', match: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
    { mime: 'image/jpeg', match: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { mime: 'image/gif', match: (b) => ascii(b, 0, 3) === 'GIF' },
    {
      mime: 'image/webp',
      match: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP',
    },
    { mime: 'image/avif', match: (b) => ascii(b, 4, 4) === 'ftyp' && ascii(b, 8, 4).startsWith('avi') },
    /*
     * The three that matter on the refusing side. A worker that wanted to
     * put script into somebody's project would label it `image/png` and send
     * one of these — so they are recognised in order to be refused, not in
     * order to be handled.
     */
    { mime: 'image/svg+xml', match: (b) => leadingText(b).startsWith('<svg') },
    { mime: 'text/html', match: (b) => /^<(!doctype html|html|script)/i.test(leadingText(b)) },
    { mime: 'application/xml', match: (b) => leadingText(b).startsWith('<?xml') },
  ]

function ascii(bytes: Uint8Array, at: number, length: number): string {
  if (bytes.length < at + length) return ''
  let out = ''
  for (let i = at; i < at + length; i++) out += String.fromCharCode(bytes[i])
  return out
}

/** The first non-whitespace run, for the formats that announce themselves in text. */
function leadingText(bytes: Uint8Array): string {
  return ascii(bytes, 0, Math.min(bytes.length, 64)).trim().toLowerCase()
}

/**
 * What these bytes actually are, or null when nothing recognises them.
 *
 * Null is not suspicion. A short or unusual blob that matches no signature
 * is judged by its label, which is how the fixtures in this repo — three
 * bytes with a PNG mime — go on being what they have always been: an image
 * that cannot be marked, kept anyway, and recorded as unmarked.
 */
export function sniffAiOutput(bytes: Uint8Array): string | null {
  return SIGNATURES.find((signature) => signature.match(bytes))?.mime ?? null
}

/**
 * Whether these bytes may become an asset — the reason not, or null.
 *
 * A pure function on purpose: this is the acceptance criterion "job outputs
 * are validated by type and size", and a criterion asserted through a
 * network stub is one that gets asserted once.
 *
 * The rule is refuse what is wrong, keep what is merely unrecognisable. A
 * positive identification that contradicts the label is a refusal — that is
 * the whole of "never trusted to be the format it claims" — and so is a
 * label the catalogue never produces, or a size nothing should be writing.
 */
export function aiOutputRefusal(args: {
  readonly declaredType: string
  readonly size: number
  readonly head: Uint8Array
}): string | null {
  const { declaredType, size, head } = args
  if (size > MAX_AI_OUTPUT_BYTES) {
    return `The backend returned ${Math.round(size / 1024 / 1024)} MB, which is more than a generated image may be.`
  }
  const declared = declaredType.split(';')[0].trim().toLowerCase()
  if (declared && !AI_OUTPUT_MIME.includes(declared)) {
    return `The backend returned ${declared}, which is not an image format this app stores.`
  }
  const actual = sniffAiOutput(head)
  if (actual === null) return null
  if (!AI_OUTPUT_MIME.includes(actual)) {
    return `The backend returned ${actual} bytes labelled ${declared || 'nothing'}.`
  }
  // jpg/jpeg and a missing label are the two honest mismatches; anything
  // else means the bytes and the label disagree about what this file is.
  if (declared && declared !== actual) {
    return `The backend labelled ${declared} bytes that are actually ${actual}.`
  }
  return null
}

/** Persist every byte-bearing output of a finished job. */
export async function persistAiResult(
  result: AiJobResult,
  ctx: AiResultContext,
): Promise<StoredAiResult> {
  const withBytes = result.outputs.filter(
    (output) => typeof output.url === 'string' || typeof output.key === 'string',
  )
  if (withBytes.length === 0) return { assets: [] }

  /*
   * Kept already (27.2.4). A reload between the last blob going down and the
   * reattachment record being forgotten would collect the same job twice; the
   * trace and the job id on the assets are what make the second time a no-op.
   */
  const kept = keptAlready(result, ctx)
  if (kept.length > 0) return { assets: kept }

  const written: string[] = []
  const assets: AssetDoc[] = []
  const { signal } = ctx

  const traceId = ctx.traceId ?? result.traceId
  try {
    for (const [index, output] of withBytes.entries()) {
      signal?.throwIfAborted()
      const id = assetIdFor(traceId, result.jobId, index)
      // Kept already by another collection of this result — a retry, or a second view of it.
      const existing = useStore.getState().assets[id]
      if (existing) {
        assets.push(existing)
        continue
      }
      const fetched =
        typeof output.key === 'string'
          ? await fetchStored(ctx.projectId, output, signal, traceId)
          : await fetchOutput(output.url as string, signal)
      signal?.throwIfAborted()
      const labelled = await markImageBlob(fetched, {
        actionId: result.actionId,
        backend: ctx.disclosure.destination,
        workflow: ctx.workflow,
        vendor: ctx.disclosure.vendor,
        traceId,
        createdAt: Date.now(),
      })
      const blob = labelled.blob
      // Hashed here rather than taken from the report: these are the bytes that arrived.
      const generated = await sha256OfBlob(fetched)
      const kept = blob === fetched ? generated : await sha256OfBlob(blob)
      signal?.throwIfAborted()
      // Recorded before the write, so an abort during it still discards it.
      written.push(id)
      await storage.putBlob(id, blob)
      primeAssetUrl(id, blob)
      assets.push(
        assetFor({
          id,
          blob,
          index,
          total: withBytes.length,
          result,
          ctx,
          marked: labelled.marked,
          sha256: kept,
          outputSha256: generated,
          inputs: await inputDigests(ctx.sources),
        }),
      )
    }
    // The last chance to stop: after this line the metadata goes in, whole.
    signal?.throwIfAborted()
  } catch (err) {
    // Everything or nothing. A half-written result leaves blobs that no
    // metadata points at, which no purge and no project delete can reach.
    await discard(written)
    // An abort ends the job with the reason it was given, not as a lost result.
    if (signal?.aborted && signal.reason instanceof AiJobError) throw signal.reason
    // A result still in the bucket survives a local failure: it is waiting, not lost (27.3.5).
    throw asResultLost(err, withBytes.some((output) => typeof output.key === 'string'))
  }

  // The metadata goes in only once every blob is safely down, so an asset
  // never exists in the store without its bytes behind it.
  for (const asset of assets) useStore.getState().addAsset(asset)
  return { assets }
}

/**
 * The asset a job's n-th result becomes — the same id however many times it is
 * collected (27.3.5): by a retry, after a reload, or by a second tab, which
 * therefore write one asset between them rather than one each.
 *
 * Synchronous on purpose: an id is not a secret, and an `await` here would put
 * a turn of the event loop between the abort check and the download it guards.
 * Ninety-six bits of FNV-1a under three seeds is far past any one user's jobs.
 */
export function assetIdFor(traceId: string, jobId: string, index: number): string {
  const key = `${traceId}\n${jobId}\n${index}`
  return `asset_ai${fnv1a(key, 0x811c9dc5)}${fnv1a(key, 0x9e3779b9)}${fnv1a(key, 0x85ebca6b)}`
}

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Fetch a result the worker filed in the deployment's bucket, and prove it is
 * what was filed and an image before anybody keeps it (27.3.5).
 *
 * The transfer module checks the bytes against the size and SHA-256 the
 * endpoint recorded; this checks what any output is checked for. It is loaded
 * only here, so the first load does not carry it.
 */
async function fetchStored(projectId: string, output: AiJobOutput, signal?: AbortSignal, traceId?: string): Promise<Blob> {
  const { TransferError, downloadObject } = await import('@/lib/storage/objectTransfer')
  let blob: Blob
  try {
    blob = await downloadObject({ projectId, key: output.key as string, signal, traceId })
  } catch (err) {
    if (!(err instanceof TransferError)) throw err
    throw collectionFailure(err.reason, err.message)
  }
  const refusal = aiOutputRefusal({
    declaredType: blob.type,
    size: blob.size,
    head: await readHead(blob),
  })
  // A result the bucket holds that is not an image is not one to keep — and not one to fetch again.
  if (refusal) throw new AiJobError('result-lost', refusal)
  return blob
}

/**
 * Why a stored result did not come in, in the taxonomy's words.
 *
 * Gone, or not the bytes the worker reported: `result-lost`, and fetching it
 * again would only meet the same answer. Anything else — the network, the
 * session, the bucket refusing a link that expired, the store switched off
 * for a while — leaves the result where it is, kept, and collecting it again
 * is free: `result-pending`.
 */
function collectionFailure(reason: string, detail: string): AiJobError {
  switch (reason) {
    case 'not-found':
      return new AiJobError('result-lost', 'The result is no longer kept on this deployment.')
    case 'checksum-mismatch':
    case 'size-mismatch':
      return new AiJobError(
        'result-lost',
        'What the bucket returned is not the result the worker reported, so it was not kept.',
      )
    default:
      return new AiJobError('result-pending', `The result is kept on this deployment, and could not be brought in yet: ${detail}`)
  }
}

/** Assets this very job already produced: same trace, same provider job id. */
function keptAlready(result: AiJobResult, ctx: AiResultContext): AssetDoc[] {
  const traceId = ctx.traceId ?? result.traceId
  return Object.values(useStore.getState().assets).filter((asset) => {
    const provenance = readProvenance(asset.ai)
    return provenance?.traceId === traceId && provenance.jobId === result.jobId
  })
}

/**
 * Undo a partial write.
 *
 * Best-effort on purpose: the error being reported is the one worth
 * reporting, and a cleanup that itself fails must not replace it with a
 * less useful one.
 */
async function discard(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    releaseAssetUrl(id)
    try {
      await storage.deleteBlob(id)
    } catch {
      /* the blob outlives us; 21.10 reconciles what a sweep can find */
    }
  }
}

/**
 * Fetch one output and prove it is an image before anybody keeps it.
 *
 * The link is the provider's and the bytes are third-party code's, so both
 * are checked: the address for a scheme worth fetching at all, and the
 * result for a type and a size a generated image is allowed to have. A
 * refusal here is `result-lost` like any other — the job ran and was billed,
 * and what came back is not usable.
 */
async function fetchOutput(url: string, signal?: AbortSignal): Promise<Blob> {
  if (!hasFetchableScheme(url)) {
    throw new AiJobError(
      'result-lost',
      'The backend answered with a link this app will not fetch.',
    )
  }
  const res = await fetch(url, signal ? { signal } : undefined)
  if (!res.ok) {
    throw new AiJobError(
      'result-lost',
      `The backend's result link answered ${res.status}. It may already have expired.`,
    )
  }
  const blob = await res.blob()
  const refusal = aiOutputRefusal({
    declaredType: blob.type,
    size: blob.size,
    head: await readHead(blob),
  })
  if (refusal) throw new AiJobError('result-lost', refusal)
  return blob
}

/**
 * The first bytes of a blob, by whichever route this runtime offers.
 *
 * `Blob.arrayBuffer` is the browser's answer and the only one that matters
 * in production. jsdom has neither it nor a slice that grows one, so the
 * `FileReader` fallback is what lets the check be *tested* rather than
 * merely written — and an environment with neither gets an empty head,
 * which recognises nothing and leaves the label and the size to decide.
 */
async function readHead(blob: Blob): Promise<Uint8Array> {
  const head = blob.slice(0, 64)
  if (typeof head.arrayBuffer === 'function') {
    try {
      return new Uint8Array(await head.arrayBuffer())
    } catch {
      return new Uint8Array()
    }
  }
  if (typeof FileReader === 'undefined') return new Uint8Array()
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve(
        reader.result instanceof ArrayBuffer ? new Uint8Array(reader.result) : new Uint8Array(),
      )
    reader.onerror = () => resolve(new Uint8Array())
    reader.readAsArrayBuffer(head)
  })
}

function hasFetchableScheme(url: string): boolean {
  try {
    // `location.href` is only the base a relative link would resolve
    // against; every scheme this accepts is absolute anyway.
    return AI_OUTPUT_SCHEMES.includes(new URL(url, 'https://lattice.invalid').protocol)
  } catch {
    return false
  }
}

/**
 * Translate whatever went wrong into the one reason that is true of all of
 * it: the job ran, it was paid for, and the output is not here.
 *
 * Quota gets its own sentence because it is the one the user can act on,
 * and `docs/limitations.md` asks for exactly that — degrade visibly and say
 * which limit was hit, rather than failing generically under pressure.
 */
function asResultLost(err: unknown, stored = false): AiJobError {
  if (err instanceof AiJobError) return err
  // Stored on the deployment, the result outlives this failure, and bringing it in again is free.
  const reason = stored ? 'result-pending' : 'result-lost'
  const name = err instanceof Error ? err.name : ''
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return new AiJobError(
      reason,
      stored
        ? 'There is not enough room left in this browser to store the result. It is kept on this deployment: free some space and collect it again.'
        : 'There is not enough room left in this browser to store the result. Free some space and try again.',
    )
  }
  return new AiJobError(
    reason,
    err instanceof Error ? err.message : 'The result could not be saved.',
  )
}

/**
 * The digest of each asset the run consumed, as it is now: the one the asset
 * records, or its local bytes hashed. A source that is not on this device is
 * left out rather than named with a digest nobody computed.
 */
async function inputDigests(sources: readonly string[] | undefined): Promise<AiProvenance['inputs']> {
  if (!sources?.length) return undefined
  const out: { assetId: string; sha256: string }[] = []
  for (const assetId of sources) {
    const known = useStore.getState().assets[assetId]?.sha256
    const blob = known ? undefined : await storage.getBlob(assetId).catch(() => undefined)
    const sha256 = known ?? (blob ? await sha256OfBlob(blob) : undefined)
    if (sha256) out.push({ assetId, sha256 })
  }
  return out.length > 0 ? out : undefined
}

function assetFor(args: {
  id: string
  blob: Blob
  index: number
  total: number
  result: AiJobResult
  ctx: AiResultContext
  marked: boolean
  sha256: string
  outputSha256: string
  inputs: AiProvenance['inputs']
}): AssetDoc {
  const { id, blob, index, total, result, ctx, marked } = args
  const ext = MIME_EXT[blob.type] ?? extOf(blob.type) ?? 'png'
  const name = generatedName(result.actionId, index, total)
  const filename = `${name}.${ext}`

  return {
    id,
    name,
    kind: detectKind(filename, blob.type),
    ext,
    mime: blob.type || 'image/png',
    size: blob.size,
    sha256: args.sha256,
    originalName: filename,
    importedAt: Date.now(),
    assetPath: `assets/${id}.${ext}`,
    // Not `imports/`: nothing was imported. The path a person reads should
    // say where the file came from, and this one came from a generation.
    importPath: `generated/${filename}`,
    projectId: ctx.projectId,
    /*
     * A prompt is what was asked for, not a description of what arrived. It
     * is a better starting point than a filename and a worse one than a
     * sentence somebody wrote, which is exactly why the provenance records
     * WHERE it came from — so the inspector can ask rather than assume the
     * debt is paid.
     */
    altText: ctx.prompt?.trim() || undefined,
    ai: provenanceFor(result, ctx, marked, { outputSha256: args.outputSha256, inputs: args.inputs }),
  }
}

function provenanceFor(
  result: AiJobResult,
  ctx: AiResultContext,
  marked: boolean,
  identity: { outputSha256: string; inputs: AiProvenance['inputs'] },
): AiProvenance {
  const action = AI_ACTIONS[result.actionId]
  // The registry revisions the manifest hash is, by reference (27.3.8).
  const revisions = result.manifestHash ? revisionsOfManifest(result.manifestHash) : []
  // And the ones the user chose (41.5): they shaped the picture as much as what the graph pins.
  const revisionRefs = [...revisions.map(revisionRef), ...modelsChosenBy(result.actionId, ctx.params).map((m) => m.ref)].filter(Boolean)
  return {
    version: AI_PROVENANCE_VERSION,
    actionId: result.actionId,
    backend: ctx.disclosure.destination,
    vendor: ctx.disclosure.vendor,
    workflow: ctx.workflow,
    models: ctx.models,
    params: ctx.params,
    seed: result.seed,
    // Recorded rather than looked up later: the catalogue may change its
    // mind about an action, and an old asset's claim must not change with it.
    deterministic: action.deterministicWithSeed && result.seed !== undefined,
    costUsd: ctx.costUsd,
    gpuSeconds: result.executionMs === undefined ? undefined : result.executionMs / 1000,
    jobId: result.jobId,
    // From the result, so an asset is the END of a trace rather than an
    // artefact nobody can connect to the job that made it (21.11).
    traceId: ctx.traceId ?? result.traceId,
    createdAt: Date.now(),
    sources: ctx.sources,
    altTextSource: ctx.prompt?.trim() ? 'prompt' : undefined,
    // What is true of THESE bytes, not what the format usually allows: an
    // asset whose record says it is marked has to be an asset a reader can
    // find the marking in.
    marked,
    manifest: result.manifestHash
      ? { hash: result.manifestHash, ...(revisions[0] ? { ref: revisionRef(revisions[0]) } : {}) }
      : undefined,
    revisions: revisionRefs.length ? revisionRefs : undefined,
    inputs: identity.inputs,
    outputSha256: identity.outputSha256,
  }
}

/** A name a person can read in a list, not a job id. */
function generatedName(actionId: AiActionId, index: number, total: number): string {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
  const suffix = total > 1 ? ` ${index + 1}` : ''
  return `${actionId} ${stamp}${suffix}`
}
