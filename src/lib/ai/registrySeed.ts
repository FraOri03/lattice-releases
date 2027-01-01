import type { AiActionId } from './actions.js'
import type { Sha256Hex } from '../infra/objectStore.js'
import type { ModelLicence, ModelRevision, ModelRevisionRef } from '../infra/modelRegistry.js'

/**
 * The model registry's first contents (27.3.6, #568): the three models the
 * worker image bakes and the workflow manifests that load them, as
 * approved revisions.
 *
 * ## Why this is a module and not a query
 *
 * It is what every deployment's registry starts from — the migration inserts
 * these rows, the memory twin starts with them, and a deployment with no
 * database has exactly these and nothing else — and what the browser reads to
 * answer "may I sell this?" before a button is pressed (`licensing.ts`), which
 * cannot wait for a database. Revisions added later (27.3.7's ingestion) and
 * every status change after this exist only in the registry's tables; the
 * capabilities answer carries what the hosted worker may run right now.
 *
 * ## Its link to `comfy/pins.json`
 *
 * `pins.json` stays what it is: the worker image's baked subset, read by the
 * image build. `registrySeed.test.ts` holds the two together — every pin is an
 * approved revision here with the same digest, size, source, file and
 * licence, every workflow's digest is its manifest's identity (27.2.3), and
 * the migration seeds the same values. A pin changed without a revision here
 * is a failing test, not a registry that disagrees with the image.
 *
 * ## Who added and who reviewed them
 *
 * Not people. A seeded revision was added by the commit that pinned it and
 * reviewed in the pull request that merged it, and the registry names both as
 * such — `repository:pins.json` and `repository:review` — rather than invent a
 * person for either. They are different values, so the rule that a reviewer is
 * never the author holds for them as for everything after.
 */

export const SEED_ADDED_BY = 'repository:pins.json'
export const SEED_REVIEWED_BY = 'repository:review'
/** When the registry began: the first contents are as of 27.3.6. */
export const SEED_AT = Date.UTC(2026, 9, 24)

const RAIL: ModelLicence = {
  id: 'CreativeML Open RAIL++-M',
  url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md',
  commercialUse: 'allowed-with-restrictions',
  attributionRequired: false,
  // Attachment A binds whoever the image is passed to.
  restrictionsTravel: true,
}

const MIT: ModelLicence = {
  id: 'MIT',
  url: 'https://huggingface.co/madebyollin/sdxl-vae-fp16-fix',
  commercialUse: 'allowed',
  attributionRequired: false,
  restrictionsTravel: false,
}

const BSD3: ModelLicence = {
  id: 'BSD-3-Clause',
  url: 'https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE',
  commercialUse: 'allowed',
  attributionRequired: false,
  restrictionsTravel: false,
}

/** The manifests were published as CC0, and a registered revision's licence is never rewritten: `comfy/WORKFLOWS-LICENSE`. */
const WORKFLOWS: ModelLicence = {
  id: 'CC0-1.0',
  url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  commercialUse: 'allowed',
  attributionRequired: false,
  restrictionsTravel: false,
}

const seeded = {
  status: 'approved',
  addedBy: SEED_ADDED_BY,
  reviewedBy: SEED_REVIEWED_BY,
  createdAt: SEED_AT,
  reviewedAt: SEED_AT,
} as const

const SDXL_BASE = { registryId: 'sdxl-base', revision: '1' } as const
const SDXL_VAE = { registryId: 'sdxl-vae-fp16-fix', revision: '1' } as const
const REAL_ESRGAN = { registryId: 'realesrgan-x4plus', revision: '1' } as const

function workflow(id: string, sha256: string, sizeBytes: number, loads: readonly ModelRevisionRef[]): ModelRevision {
  return {
    registryId: id,
    revision: '1',
    kind: 'workflow',
    displayName: `${id} workflow`,
    sha256: sha256 as Sha256Hex,
    sizeBytes,
    sourceUrl: `repository:comfy/workflows/${id}@1.json`,
    licence: WORKFLOWS,
    loads,
    ...seeded,
  }
}

export const REGISTRY_SEED: readonly ModelRevision[] = [
  {
    ...SDXL_BASE,
    kind: 'checkpoint',
    displayName: 'Stable Diffusion XL base 1.0',
    sha256: '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b' as Sha256Hex,
    sizeBytes: 6_938_078_334,
    sourceUrl: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors',
    fileName: 'sd_xl_base_1.0.safetensors',
    licence: RAIL,
    ...seeded,
  },
  {
    ...SDXL_VAE,
    kind: 'vae',
    displayName: 'SDXL VAE (fp16 fix)',
    sha256: '235745af8d86bf4a4c1b5b4f529868b37019a10f7c0b2e79ad0abca3a22bc6e1' as Sha256Hex,
    sizeBytes: 334_641_162,
    sourceUrl: 'https://huggingface.co/madebyollin/sdxl-vae-fp16-fix/resolve/main/sdxl_vae.safetensors',
    fileName: 'sdxl_vae.safetensors',
    licence: MIT,
    ...seeded,
  },
  {
    ...REAL_ESRGAN,
    kind: 'upscaler',
    displayName: 'Real-ESRGAN x4plus',
    sha256: '4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1' as Sha256Hex,
    sizeBytes: 67_040_989,
    sourceUrl: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth',
    fileName: 'RealESRGAN_x4plus.pth',
    licence: BSD3,
    ...seeded,
  },
  workflow('text-to-image', '9a511c92b33657c44c91b6e2c7fc52ad2ae7c593278216c985fd5f4d8f2545f4', 1743, [SDXL_BASE, SDXL_VAE]),
  workflow('image-to-image', '0002b9e0b47b136ed562eb87b5bda60154f885134455e62b621f6b4a35bf6211', 1772, [SDXL_BASE, SDXL_VAE]),
  workflow('inpaint', 'f654c9f46d197556b8349ed372236e638a5e56ba59ba7c2a5b54faad04051719', 1992, [SDXL_BASE, SDXL_VAE]),
  workflow('styled-image', '57f39ed5ef0628b618bc968192981116849fb959c719816f7d529977b0b641b6', 1998, [SDXL_BASE, SDXL_VAE]),
  workflow('upscale', '62643268f18d283c2bbb3ca53f9ba752ed669d80d76baf27200ef1e7b2c84751', 1129, [REAL_ESRGAN]),
]

/**
 * The workflow revision each action runs on the hosted worker — the current
 * version `comfy/action-map.json` points at, which the test holds this to.
 * An action absent here runs nothing hosted (`background-removal`, whose
 * licence review refused every model).
 */
export const ACTION_WORKFLOWS: Readonly<Partial<Record<AiActionId, ModelRevisionRef>>> = {
  'text-to-image': { registryId: 'text-to-image', revision: '1' },
  'image-to-image': { registryId: 'image-to-image', revision: '1' },
  'styled-image': { registryId: 'styled-image', revision: '1' },
  inpaint: { registryId: 'inpaint', revision: '1' },
  upscale: { registryId: 'upscale', revision: '1' },
}

/**
 * Whether the hosted worker has a workflow for `actionId` at all.
 *
 * False for a GPU action whose licence review refused every model
 * (`background-removal`): the worker image ships no workflow for it and
 * refuses it as `model-missing`. That holds on every key — a RunPod endpoint
 * of the user's own runs this repository's image too — so the server neither
 * offers such an action nor sends a job for it (phase 38), and the surface says
 * so before the button rather than after a cold start.
 */
export function hasHostedWorkflow(actionId: AiActionId): boolean {
  return ACTION_WORKFLOWS[actionId] !== undefined
}

/** One seeded revision, or undefined. */
export function seedRevision(ref: ModelRevisionRef): ModelRevision | undefined {
  return REGISTRY_SEED.find((r) => r.registryId === ref.registryId && r.revision === ref.revision)
}

/**
 * Whether the hosted worker's image holds this revision: a model `pins.json`
 * bakes, or a workflow under `comfy/workflows/` (27.4.2). The seed is exactly
 * that set — `registrySeed.test.ts` holds it to the pins and the manifests —
 * so a revision outside it reaches a worker only by being staged from the
 * bucket's copy.
 */
export function bakedInWorkerImage(ref: ModelRevisionRef): boolean {
  return seedRevision(ref) !== undefined
}

/**
 * The registry revisions a manifest hash names (27.3.8): the workflow revision
 * whose digest it is, then the models that workflow loads. Empty for a hash
 * this build's registry does not know, which provenance then records as the
 * hash alone rather than a guess.
 */
export function revisionsOfManifest(manifestHash: string): readonly ModelRevisionRef[] {
  const manifest = REGISTRY_SEED.find((r) => r.kind === 'workflow' && r.sha256 === manifestHash)
  return manifest ? [manifest, ...(manifest.loads ?? [])] : []
}

/** A revision by reference, as provenance and the repro kit write it. */
export function revisionRef(ref: ModelRevisionRef): string {
  return `${ref.registryId}@${ref.revision}`
}

/**
 * Every revision a hosted run of `actionId` needs: its workflow manifest, and
 * the models that manifest's graph loads — in that order, each once. Empty for
 * an action no hosted worker runs.
 */
export function revisionsNeededBy(actionId: AiActionId): readonly ModelRevisionRef[] {
  const manifest = ACTION_WORKFLOWS[actionId]
  if (!manifest) return []
  return [manifest, ...(seedRevision(manifest)?.loads ?? [])]
}
