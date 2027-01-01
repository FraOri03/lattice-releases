import type { ModelKind } from '../infra/modelRegistry.js'

/**
 * The folder the engine loads each kind of weights from (41.3, #857), and the
 * kind a file in one is. `comfy/model_cache.py` holds the same table as
 * `FOLDERS`, and `modelFolders.test.ts` holds the two together.
 */
export type WeightKind = Exclude<ModelKind, 'workflow'>

export const MODEL_FOLDERS: Readonly<Record<WeightKind, string>> = {
  checkpoint: 'checkpoints',
  lora: 'loras',
  vae: 'vae',
  upscaler: 'upscale_models',
  'diffusion-model': 'diffusion_models',
  'text-encoder': 'text_encoders',
  controlnet: 'controlnet',
  'clip-vision': 'clip_vision',
}

export const WEIGHT_KINDS = Object.keys(MODEL_FOLDERS) as readonly WeightKind[]

/** The kind of a file in `folder`, or null for a folder that is none of these. */
export function kindOfFolder(folder: string): WeightKind | null {
  return WEIGHT_KINDS.find((kind) => MODEL_FOLDERS[kind] === folder) ?? null
}
