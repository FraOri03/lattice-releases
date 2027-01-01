import type { PhotoCameraElement, PhotoElement } from '@/types/photo'
import { AiJobError } from '@/lib/ai/AiBackendProvider'
import { resolveAiProvider } from '@/lib/ai/registry'
import { useAiJobs } from '@/lib/ai/jobsStore'
import {
  getSetDesignKey,
  setSetDesignKey,
} from '@/lib/ai/providers/GeminiSetDesignProvider'

/**
 * AI set generation for Photo mode — now an adapter, not a backend.
 *
 * This file used to be the whole feature: a hard-coded call to one vendor,
 * with its own key storage, its own error handling and its own offline
 * fallback. It worked, and it was exactly what must not be repeated once
 * per feature — so 21.0 moved it onto the provider seam
 * (`src/lib/ai/`) and left this behind as the translation between Photo
 * mode's vocabulary and the catalogue's.
 *
 * The migration is the seam's proof. A contract that could hold a
 * serverless GPU worker but not a third-party language model would be tuned
 * to one backend while claiming to be general, and this is the cheapest
 * moment to have found that out. What it cost the seam is recorded in
 * `docs/architecture/ai.md`: an output kind that is not pixels, a job that
 * does not poll, a disclosure that says who pays, and one failure reason
 * that had to stop being named after a GPU.
 *
 * What did NOT change: the shape this returns. `PhotoAI.tsx` asks the same
 * question and gets the same answer, which is what makes this a migration
 * rather than a rewrite of a working feature.
 */

/** The user's own Gemini key — per account, stored by the provider. */
export const getPhotoAiKey = getSetDesignKey
export const setPhotoAiKey = setSetDesignKey

export interface PhotoAiResult {
  elements: Partial<PhotoElement>[]
  /** which engine produced the layout */
  source: 'gemini' | 'offline'
}

/**
 * Generate a set layout for the prompt.
 *
 * Which backend answers is the registry's decision, not this file's: a
 * stored Gemini key means Gemini, `forceOffline` means the templates, and
 * no key means the templates too. The panel offers the offline layout as a
 * retry after a failure, which is `localOnly` and nothing more.
 *
 * It goes through the jobs store rather than straight at the provider
 * (21.3): that is what puts the run in the AI panel while the user is in
 * another section, what raises the completion notification, and what records
 * what it cost. A second path to a provider would have had none of the
 * three, and the panel would have been describing generations it could not
 * see.
 */
export async function generateSetLayout(
  prompt: string,
  opts: {
    forceOffline?: boolean
    projectId?: string
    signal?: AbortSignal
    /** The caller has a consent grant for the recipient. See `lib/ai/consent`. */
    uploadConsent?: boolean
  } = {},
): Promise<PhotoAiResult> {
  const provider = resolveAiProvider('design-set', { localOnly: opts.forceOffline })
  const result = await useAiJobs.getState().submit({
    actionId: 'design-set',
    projectId: opts.projectId ?? '',
    params: { prompt },
    localOnly: opts.forceOffline,
    uploadConsent: opts.uploadConsent,
    signal: opts.signal,
  })
  const elements = sceneElements(result.outputs)
  if (elements.length === 0) {
    throw new AiJobError('upstream-error', 'The answer did not contain any set elements.')
  }
  return {
    elements,
    // The panel says which engine produced the layout, and it is a real
    // distinction: a template is a starting point, a model read the prompt.
    source: provider.requiresUpload ? 'gemini' : 'offline',
  }
}

/**
 * Narrow the seam's deliberately-untyped `value` back to Photo mode's model.
 *
 * The one place that is allowed to: the adapter asked for `design-set`, so
 * it is the only code that knows what a `scene` output contains. The
 * alternative — the catalogue importing `PhotoElement` — is the coupling
 * the seam exists to prevent, pointing the other way.
 */
function sceneElements(outputs: readonly { kind: string; value?: unknown }[]): Partial<PhotoElement>[] {
  const scene = outputs.find((o) => o.kind === 'scene')
  return Array.isArray(scene?.value)
    ? toCanvasElements(scene.value as Partial<PhotoElement>[])
    : []
}

/** What a generated camera is given when the layout does not say (#788). */
export const GENERATED_CAMERA_DEFAULTS = {
  sensor: 'Full Frame',
  focalLength: 50,
  aperture: 'f/2.8',
  iso: 400,
  shutter: '1/50s',
  cameraHeight: 150,
  tilt: 0,
  pan: 0,
  roll: 0,
  shotType: 'Medium',
} as const

/** Full-frame horizontal FOV for a focal length (36 mm sensor width). */
const fovForFocal = (focal: number) =>
  Math.round(2 * Math.atan(36 / (2 * focal)) * (180 / Math.PI))

const DIRECTIONAL = new Set(['camera', 'light', 'person'])

/** 0 = up, clockwise: the bearing from one point to another on the plan. */
const bearing = (from: { x: number; y: number }, to: { x: number; y: number }) =>
  ((Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI + 360) % 360

const angleBetween = (a: number, b: number) => {
  const d = Math.abs(((a - b) % 360) + 360) % 360
  return d > 180 ? 360 - d : d
}

/**
 * Translate a generated layout into the plan's terms.
 *
 * **Rotation.** Both producers describe direction with 0 pointing RIGHT —
 * the Gemini instruction says so, and the offline templates were written in
 * it — while the plan draws every front with 0 pointing UP: the camera cone,
 * the light beam, a subject's body (see `lib/photo/icons`). So every
 * directional element is turned a quarter, which is why a generated camera
 * below its subject used to look sideways at the wall (#792). Props are
 * not: a backdrop's rotation is the lie of its long side, not a front.
 *
 * **Aim.** A camera whose cone still misses every subject is turned to face
 * the nearest one — what "place cameras facing the subject" asks for, and a
 * model does not always deliver.
 *
 * **Exposure.** A layout names a camera's lens, not its aperture, ISO or
 * shutter; a camera left without them showed "undefined · ISO undefined" in
 * the shot summary (#788). The gaps are filled with the starter set's values.
 */
export function toCanvasElements(elements: Partial<PhotoElement>[]): Partial<PhotoElement>[] {
  const turned = elements.map((el) =>
    DIRECTIONAL.has(el.type ?? '') && typeof el.rotation === 'number'
      ? { ...el, rotation: (((el.rotation + 90) % 360) + 360) % 360 }
      : el,
  )
  const subjects = turned.filter(
    (el): el is Partial<PhotoElement> & { x: number; y: number } =>
      el.type === 'person' && typeof el.x === 'number' && typeof el.y === 'number',
  )
  return turned.map((el) => {
    if (el.type !== 'camera') return el
    const cam = el as Partial<PhotoCameraElement>
    const focalLength = typeof cam.focalLength === 'number' ? cam.focalLength : 50
    const filled: Partial<PhotoCameraElement> = {
      ...GENERATED_CAMERA_DEFAULTS,
      ...Object.fromEntries(Object.entries(cam).filter(([, v]) => v !== undefined && v !== null)),
      focalLength,
      fov: typeof cam.fov === 'number' ? cam.fov : fovForFocal(focalLength),
    }
    const at = { x: filled.x ?? 0, y: filled.y ?? 0 }
    const rotation = filled.rotation ?? 0
    const nearest = [...subjects].sort(
      (a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y),
    )[0]
    const sees = subjects.some((p) => angleBetween(bearing(at, p), rotation) <= (filled.fov ?? 46) / 2)
    if (nearest && !sees) {
      filled.rotation = Math.round(bearing(at, nearest))
      filled.targetDistance = Math.round(Math.hypot(nearest.x - at.x, nearest.y - at.y))
    }
    filled.targetDistance ??= 300
    return filled as Partial<PhotoElement>
  })
}
