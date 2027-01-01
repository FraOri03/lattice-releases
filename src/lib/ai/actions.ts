/**
 * The AI action catalogue — what the product can ask a backend to do.
 *
 * A closed, typed list with no vendor field anywhere in it. A ComfyUI node
 * name or a RunPod endpoint id in this file would couple every consumer to
 * today's backend; the mapping from an action to the artefact that runs it
 * belongs on the server (21.2) and is never shipped to the browser.
 *
 * ## What each action has to declare, and why
 *
 * - **`gpuClass`** — an upscale does not need the hardware a text-to-image
 *   needs. After the idle timeout this is the largest cost lever in the
 *   phase, so it is declared per action and chosen at submission rather
 *   than left to one endpoint that has to be big enough for the worst case.
 * - **`deadlineMs`** — the wall-clock ceiling for the whole job, queue time
 *   included. It is enforced in the browser (the poll loop gives up) *and*
 *   on the server (it becomes RunPod's execution timeout), because a
 *   deadline only one side knows about is a deadline an abandoned tab can
 *   outlive.
 * - **`maxInputBytes`** — the largest input the action takes, by any
 *   transport (27.3.4). Checked before the upload starts and again on the
 *   server. The client check exists to fail fast and honestly; the server
 *   check is the one that counts. How much of that may travel *inline* is the
 *   transport's business, not the action's: see {@link MAX_INLINE_INPUT_BYTES}.
 * - **`deterministicWithSeed`** — whether repeating the action with the same
 *   seed reproduces the same output. 21.5 stores this with the result; the
 *   surface uses it to decide whether "regenerate" means "vary".
 *
 * Owned by 21.0 in the long run: this file is the slice 21.1 needs in order
 * to have something to submit, and it is written so the catalogue can grow
 * (phases 25-30) without any consumer changing shape.
 */

/** Every action the product can ask for. Closed on purpose. */
export type AiActionId =
  | 'text-to-image'
  /* Text to image with a LoRA the user picks from the model registry (41.5). */
  | 'styled-image'
  | 'image-to-image'
  | 'upscale'
  | 'background-removal'
  | 'inpaint'
  | 'design-set'
  /* The language family (21.8). Text in, text or structure out. */
  | 'summarise'
  | 'rewrite'
  | 'translate'
  | 'explain'
  | 'code-explain'
  | 'extract-structured'
  | 'pitch-patch'

/**
 * What an action consumes and produces. Vendor-neutral by construction.
 *
 * `scene` is the kind that proved the catalogue was not secretly a
 * pixel-only catalogue: Photo mode's set designer returns a described
 * arrangement of cameras, lights and props, not an image. An output kind
 * that could only ever be bytes would have forced that feature to keep its
 * own private path, which is exactly the outcome this seam exists to
 * prevent.
 */
export type AiAssetKind = 'text' | 'image' | 'mask' | 'scene'

/**
 * The hardware tier an action is submitted to.
 *
 * Three names rather than a GPU model, because the model is a deployment
 * detail that changes with availability and price. The mapping from class
 * to a concrete RunPod endpoint lives in `api/_lib/ai.ts` and is
 * server-only.
 */
export type GpuClass = 'light' | 'standard' | 'heavy'

/** A numeric parameter with the range a backend is expected to honour. */
export interface AiNumberParam {
  readonly kind: 'number'
  readonly min: number
  readonly max: number
  readonly step: number
  readonly default: number
}

/** A free-text parameter (a prompt), with the length a backend will accept. */
export interface AiTextParam {
  readonly kind: 'text'
  readonly maxLength: number
  readonly default: string
}

/** A closed choice — the values are the contract, not a vendor's enum. */
export interface AiChoiceParam {
  readonly kind: 'choice'
  readonly choices: readonly string[]
  readonly default: string
}

/**
 * A model the user picks, by registry reference (41.5) — `registryId@revision`,
 * never a file name: a name is what is on one disk, a reference is bytes
 * somebody reviewed. The default is empty because the catalogue cannot know
 * which revisions a deployment approved; a run needs one, and
 * {@link missingModels} is who says so.
 */
export interface AiModelParam {
  readonly kind: 'model'
  /** The registry kind a chosen revision must be. */
  readonly modelKind: 'lora'
  readonly default: ''
}

export type AiParamSpec = AiNumberParam | AiTextParam | AiChoiceParam | AiModelParam

export interface AiAction {
  readonly id: AiActionId
  /**
   * Which kind of work this is (21.8).
   *
   * Not a backend and not a vendor: a family is what decides the *unit of
   * cost* and the shape of the transport. Image work is priced in GPU
   * seconds and queued on a worker; language work is priced in tokens and
   * answered inside one request. Optional so every action written before
   * the split keeps its meaning — {@link familyOf} reads it.
   */
  readonly family?: AiActionFamily
  /** Binary inputs the action needs, in the order the caller supplies them. */
  readonly inputs: readonly AiAssetKind[]
  readonly output: AiAssetKind
  /** Document text this action reads, and how much of it (21.8). */
  readonly context?: AiContextSpec
  /**
   * Whether the answer arrives progressively.
   *
   * A fact about the action rather than about the provider, because it is
   * what the surface has to be built for: a streamed answer needs somewhere
   * to put partial text, and one that does not stream must not pretend to.
   */
  readonly streams?: boolean
  /** The fields a structured answer must have, validated before any write. */
  readonly schema?: AiStructuredSchema
  /**
   * The tier a GPU backend should run this on, or absent when no GPU
   * backend can run it at all.
   *
   * Optional because the catalogue turned out to hold more than GPU work.
   * `design-set` is a language model answering a prompt with a structured
   * layout: it has no GPU class, and inventing one for it would have been a
   * field that lies. A provider that only runs GPU work reports `canRun`
   * false for an action with no class, which is the honest answer.
   */
  readonly gpuClass?: GpuClass
  readonly deterministicWithSeed: boolean
  /**
   * Ceiling on each binary input, whichever way it travels (27.3.4). Enforced
   * client-side and again on the server. Above {@link MAX_INLINE_INPUT_BYTES} an
   * input reaches a hosted worker only by reference, and only when the user
   * chose to store it.
   */
  readonly maxInputBytes: number
  /**
   * The most results one job of this action files (27.3.5). A hosted job is
   * handed one signed upload per result, so this is also how many it gets;
   * a manifest may declare fewer and never more (`comfy/pipeline.test.ts`).
   * Absent for an action whose answer is not bytes.
   */
  readonly maxOutputs?: number
  /** Wall-clock ceiling for the job, queue time included. */
  readonly deadlineMs: number
  readonly params: Readonly<Record<string, AiParamSpec>>
}

/* ---------------- the language family (21.8) ---------------- */

/**
 * How much document text an action sends, and whether it is meaningless
 * without any.
 *
 * Declared rather than left to the caller because the ceiling is a cost
 * decision before it is a correctness one: input tokens are billed, a
 * document is unbounded, and "summarise this" against a 400-page manuscript
 * is a bill nobody quoted. The surface truncates to this and says it did.
 */
export interface AiContextSpec {
  /** The most document text this action will send, in characters. */
  readonly maxChars: number
  /** Whether the action means anything with no context at all. */
  readonly required: boolean
}

/**
 * One field of a structured answer, and the whole vocabulary of them.
 *
 * Deliberately tiny. A schema language rich enough to describe anything is
 * a schema language nothing can validate cheaply, and the point here is the
 * opposite: **structured output is checked against this before a single
 * character reaches a document**, so a model that answers with prose, or
 * with an extra field, or with a number where a date was asked for, is a
 * failure rather than a write.
 */
export interface AiStructuredField {
  readonly kind: 'string' | 'number' | 'boolean' | 'string[]'
  /** What the field means, sent to the model and shown in the UI. */
  readonly describe: string
  readonly required: boolean
}

export type AiStructuredSchema = Readonly<Record<string, AiStructuredField>>

/** The two kinds of work in the catalogue. Not a vendor, and not a backend. */
export type AiActionFamily = 'image' | 'language'

const INSTRUCTION: AiTextParam = { kind: 'text', maxLength: 1000, default: '' }

/**
 * The context ceiling shared by the reading actions.
 *
 * 24 000 characters is roughly six to eight thousand tokens — a long
 * document section rather than a book, and a number chosen so the estimate
 * the surface shows stays inside a cent or two at current list prices. A
 * larger window is a bigger bill, not a better feature, and raising it is a
 * decision with a price attached rather than a constant nobody revisits.
 */
const DOCUMENT_CONTEXT: AiContextSpec = { maxChars: 24_000, required: true }

/** Language actions never claim determinism: no vendor offers what a pinned graph does. */
const LANGUAGE_DEFAULTS = {
  inputs: [] as readonly AiAssetKind[],
  family: 'language' as const,
  deterministicWithSeed: false,
  maxInputBytes: 0,
  /**
   * Shorter than an image job's, and for the opposite reason: a language
   * completion is answered inside one request rather than queued on a
   * worker, so the ceiling that matters is the serverless function's own.
   * A deadline longer than the platform allows is a promise the transport
   * cannot keep.
   */
  deadlineMs: 55_000,
  streams: true,
} as const

/**
 * The largest input that travels INLINE — a transport decision, not an
 * action's.
 *
 * An inline input goes through the serverless function, and a Vercel
 * function's request body stops at 4.5 MB. Base64 inflates by a third, so
 * 3 MB raw is the largest image that fits with room for the JSON around it.
 * Anything larger travels by reference since 27.3.4 (#566): uploaded straight
 * to the deployment's bucket, then named by key and digest — and only when the
 * user chose to store it there (`docs/architecture/ai.md`).
 *
 * The client checks this to fail fast; `/api/ai/submit` checks it again,
 * and that is the check that counts.
 */
export const MAX_INLINE_INPUT_BYTES = 3 * 1024 * 1024

/** The largest input `actionId` takes inline: the transport's cap or the action's, whichever is lower. */
export function inlineInputCapOf(actionId: AiActionId): number {
  return Math.min(AI_ACTIONS[actionId].maxInputBytes, MAX_INLINE_INPUT_BYTES)
}

const MiB = 1024 * 1024

/**
 * A full-resolution plate: a 45-megapixel camera's high-quality JPEG, or a
 * 24-megapixel PNG. What Forge's plates (28.x) are, and the reason the cap is
 * no longer the transport's — a diffusion graph resamples it, so a larger
 * file buys nothing but upload time.
 */
const PLATE_INPUT_CAP = 32 * MiB

/**
 * Lower for an upscale, whose output is the input times four on each side: a
 * 16 MiB plate upscaled 4× is already an image no viewer opens at full size,
 * and a larger one is a worker running out of memory on our bill.
 */
const UPSCALE_INPUT_CAP = 16 * MiB

const PROMPT: AiTextParam = { kind: 'text', maxLength: 2000, default: '' }

const SEED: AiNumberParam = {
  kind: 'number',
  min: 0,
  // 2^31-1: every backend in reach accepts a signed 32-bit seed, and a
  // wider range would be a promise this catalogue cannot keep.
  max: 2_147_483_647,
  step: 1,
  default: 0,
}

export const AI_ACTIONS: Readonly<Record<AiActionId, AiAction>> = {
  'text-to-image': {
    id: 'text-to-image',
    inputs: [],
    output: 'image',
    gpuClass: 'standard',
    maxOutputs: 1,
    deterministicWithSeed: true,
    maxInputBytes: 0,
    deadlineMs: 180_000,
    params: {
      prompt: PROMPT,
      negativePrompt: { kind: 'text', maxLength: 2000, default: '' },
      width: { kind: 'number', min: 256, max: 2048, step: 64, default: 1024 },
      height: { kind: 'number', min: 256, max: 2048, step: 64, default: 1024 },
      steps: { kind: 'number', min: 1, max: 60, step: 1, default: 25 },
      guidance: { kind: 'number', min: 0, max: 20, step: 0.5, default: 5 },
      seed: SEED,
    },
  },

  'styled-image': {
    id: 'styled-image',
    inputs: [],
    output: 'image',
    gpuClass: 'standard',
    maxOutputs: 1,
    deterministicWithSeed: true,
    maxInputBytes: 0,
    // Longer than text-to-image: the first job on a worker downloads the chosen file before it samples.
    deadlineMs: 300_000,
    params: {
      prompt: PROMPT,
      negativePrompt: { kind: 'text', maxLength: 2000, default: '' },
      lora: { kind: 'model', modelKind: 'lora', default: '' },
      loraStrength: { kind: 'number', min: 0, max: 2, step: 0.05, default: 1 },
      width: { kind: 'number', min: 256, max: 2048, step: 64, default: 1024 },
      height: { kind: 'number', min: 256, max: 2048, step: 64, default: 1024 },
      steps: { kind: 'number', min: 1, max: 60, step: 1, default: 25 },
      guidance: { kind: 'number', min: 0, max: 20, step: 0.5, default: 5 },
      seed: SEED,
    },
  },

  'image-to-image': {
    id: 'image-to-image',
    inputs: ['image'],
    output: 'image',
    gpuClass: 'standard',
    maxOutputs: 1,
    deterministicWithSeed: true,
    maxInputBytes: PLATE_INPUT_CAP,
    deadlineMs: 180_000,
    params: {
      prompt: PROMPT,
      strength: { kind: 'number', min: 0, max: 1, step: 0.05, default: 0.6 },
      steps: { kind: 'number', min: 1, max: 60, step: 1, default: 25 },
      seed: SEED,
    },
  },

  upscale: {
    id: 'upscale',
    inputs: ['image'],
    output: 'image',
    // Deliberately the cheap tier: an upscaler is a small model and a short
    // job, and running it on the same hardware as a diffusion sampler is
    // the single easiest way to overpay in this phase.
    gpuClass: 'light',
    maxOutputs: 1,
    deterministicWithSeed: false,
    maxInputBytes: UPSCALE_INPUT_CAP,
    deadlineMs: 120_000,
    params: {
      scale: { kind: 'choice', choices: ['2', '4'], default: '2' },
    },
  },

  'background-removal': {
    id: 'background-removal',
    inputs: ['image'],
    output: 'image',
    gpuClass: 'light',
    maxOutputs: 1,
    deterministicWithSeed: false,
    maxInputBytes: PLATE_INPUT_CAP,
    deadlineMs: 90_000,
    params: {},
  },

  /**
   * Photo mode's set designer: a prompt in, an arrangement of cameras,
   * lights, people and props out.
   *
   * The action that keeps the catalogue honest. It is not image generation,
   * it needs no GPU, its output is structure rather than pixels, and the
   * backend that runs it today is a third-party language model reached with
   * the user's own key. A catalogue that could not describe it would be a
   * catalogue tuned to one backend.
   */
  'design-set': {
    id: 'design-set',
    inputs: [],
    output: 'scene',
    deterministicWithSeed: false,
    maxInputBytes: 0,
    deadlineMs: 60_000,
    params: {
      prompt: PROMPT,
    },
  },

  inpaint: {
    id: 'inpaint',
    inputs: ['image', 'mask'],
    output: 'image',
    gpuClass: 'heavy',
    maxOutputs: 1,
    deterministicWithSeed: true,
    // Each of the two — the plate and its mask.
    maxInputBytes: PLATE_INPUT_CAP,
    deadlineMs: 240_000,
    params: {
      prompt: PROMPT,
      steps: { kind: 'number', min: 1, max: 60, step: 1, default: 30 },
      seed: SEED,
    },
  },
  /* ---- the language family (21.8) ---- */

  /**
   * Six actions, and the reason they are actions rather than one "ask the
   * model" verb with a prompt.
   *
   * An open verb is a vendor API with a Lattice logo on it: nothing to
   * price, nothing to route, nothing to validate, and no way to say what a
   * feature will send before it sends it. A closed list is what lets the
   * surface quote a cost, the server pick a model, and 21.9 answer what a
   * result may be used for.
   */
  summarise: {
    ...LANGUAGE_DEFAULTS,
    id: 'summarise',
    output: 'text',
    context: DOCUMENT_CONTEXT,
    params: {
      /** How long the answer may be — the half of the bill we control. */
      length: { kind: 'choice', choices: ['short', 'medium', 'long'], default: 'medium' },
      instruction: INSTRUCTION,
    },
  },

  rewrite: {
    ...LANGUAGE_DEFAULTS,
    id: 'rewrite',
    output: 'text',
    context: DOCUMENT_CONTEXT,
    params: {
      tone: {
        kind: 'choice',
        choices: ['plain', 'formal', 'friendly', 'concise'],
        default: 'plain',
      },
      instruction: INSTRUCTION,
    },
  },

  translate: {
    ...LANGUAGE_DEFAULTS,
    id: 'translate',
    output: 'text',
    context: DOCUMENT_CONTEXT,
    params: {
      /**
       * The two the app itself speaks, and nothing else yet.
       *
       * A free-text target language would be a parameter no price table can
       * cost and no test can enumerate. `src/lib/i18n` decides what this
       * list grows to.
       */
      target: { kind: 'choice', choices: ['en', 'it'], default: 'en' },
      instruction: INSTRUCTION,
    },
  },

  explain: {
    ...LANGUAGE_DEFAULTS,
    id: 'explain',
    output: 'text',
    context: DOCUMENT_CONTEXT,
    params: { instruction: INSTRUCTION },
  },

  'code-explain': {
    ...LANGUAGE_DEFAULTS,
    id: 'code-explain',
    output: 'text',
    // Code is denser than prose per token and read in longer runs, so it
    // gets its own window rather than borrowing the document one.
    context: { maxChars: 40_000, required: true },
    params: { instruction: INSTRUCTION },
  },

  /**
   * The one that answers with fields rather than prose.
   *
   * Its schema is declared here and validated before anything is written,
   * which is the whole point: a model that answers with a paragraph, an
   * extra field or a string where a number was asked for is a *failure*,
   * not a document edit.
   */
  'extract-structured': {
    ...LANGUAGE_DEFAULTS,
    id: 'extract-structured',
    output: 'text',
    context: DOCUMENT_CONTEXT,
    streams: false,
    schema: {
      title: { kind: 'string', describe: 'A short title for this document.', required: true },
      summary: { kind: 'string', describe: 'One sentence describing it.', required: true },
      topics: { kind: 'string[]', describe: 'Up to six topic keywords.', required: false },
      actionItems: {
        kind: 'string[]',
        describe: 'Tasks the document asks somebody to do.',
        required: false,
      },
    },
    params: { instruction: INSTRUCTION },
  },

  /**
   * A change to one Lattice Pitch component (43.15).
   *
   * The context lists the component's editable fields and their values, and
   * nothing else of the deck; the instruction is what the owner asked for.
   * The answer is a patch over those fields, and `lib/pitch/aiPatch` refuses
   * a path the component does not have or a value of another type before
   * the proposal is even shown. Nothing is written until the owner reviews
   * it and presses Apply.
   */
  'pitch-patch': {
    ...LANGUAGE_DEFAULTS,
    id: 'pitch-patch',
    output: 'text',
    context: { maxChars: 12_000, required: true },
    streams: false,
    schema: {
      summary: { kind: 'string', describe: 'One sentence saying what the change does.', required: true },
      patch: {
        kind: 'string',
        describe:
          'A JSON object whose keys are field paths exactly as listed in the content and whose values are the new values, of the same type as the current ones. Only the fields that change.',
        required: true,
      },
    },
    params: { instruction: INSTRUCTION },
  },
}

export const AI_ACTION_IDS = Object.keys(AI_ACTIONS) as AiActionId[]

/** Whether a string names an action this build knows about. */
export function isAiActionId(value: unknown): value is AiActionId {
  return typeof value === 'string' && Object.hasOwn(AI_ACTIONS, value)
}

/**
 * Validate a parameter bag against an action's declared ranges.
 *
 * Returns the offending parameter names, empty when everything fits. Pure,
 * and shared verbatim with the server (`api/ai/submit.ts` imports it), so a
 * range the browser enforces is the range the endpoint enforces — there is
 * no second definition to drift.
 */
export function invalidParams(
  actionId: AiActionId,
  params: Readonly<Record<string, unknown>>,
): string[] {
  const action = AI_ACTIONS[actionId]
  const bad: string[] = []
  for (const [name, value] of Object.entries(params)) {
    const spec = action.params[name]
    if (!spec) {
      bad.push(name)
      continue
    }
    if (spec.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) bad.push(name)
      else if (value < spec.min || value > spec.max) bad.push(name)
      // A parameter counted in whole steps takes a whole number (27.2.3, #597):
      // a seed of 12.5 used to pass here and then mean a random seed on the
      // worker and seed 12 on a local engine.
      else if (Number.isInteger(spec.step) && spec.step >= 1 && !Number.isInteger(value)) bad.push(name)
    } else if (spec.kind === 'text') {
      if (typeof value !== 'string' || value.length > spec.maxLength) bad.push(name)
    } else if (spec.kind === 'model') {
      // The shape only. Whether the revision exists, is approved and is of the right kind is the registry's answer.
      if (typeof value !== 'string' || (value !== '' && !MODEL_PARAM_REF.test(value))) bad.push(name)
    } else if (typeof value !== 'string' || !spec.choices.includes(value)) {
      bad.push(name)
    }
  }
  return bad
}

/** `registryId@revision`, as `modelReview.ts` reads it. Repeated because this module imports nothing. */
const MODEL_PARAM_REF = /^[a-z0-9][a-z0-9-]{0,63}@[A-Za-z0-9._-]{1,32}$/

/** A model an action's parameters chose, and the kind it has to be (41.5). */
export interface AiChosenModel {
  readonly param: string
  readonly modelKind: AiModelParam['modelKind']
  /** `registryId@revision`, or empty when nothing was chosen. */
  readonly ref: string
}

/** Every model the parameters of `actionId` choose — empty for an action that loads only what it pins. */
export function modelsChosenBy(
  actionId: AiActionId,
  params: Readonly<Record<string, unknown>> = {},
): AiChosenModel[] {
  return Object.entries(AI_ACTIONS[actionId].params).flatMap(([param, spec]) => {
    if (spec.kind !== 'model') return []
    const value = params[param]
    return [{ param, modelKind: spec.modelKind, ref: typeof value === 'string' ? value : '' }]
  })
}

/** Whether running `actionId` means choosing a model first. */
export function choosesAModel(actionId: AiActionId): boolean {
  return modelsChosenBy(actionId).length > 0
}

/** The model parameters nothing was chosen for. A job with one is not a job yet. */
export function missingModels(actionId: AiActionId, params: Readonly<Record<string, unknown>>): string[] {
  return modelsChosenBy(actionId, params).filter((m) => m.ref === '').map((m) => m.param)
}

/**
 * What an action has to hand a backend in order to run.
 *
 * Half of the sentence the surface owes the user before anything runs; the
 * other half is the provider's {@link AiBackendProvider.disclosure}, which
 * says where it goes and who pays. Derived rather than declared, so it
 * cannot drift from the parameters and inputs it describes.
 */
export type AiDataCarried =
  | 'nothing'
  | 'prompt'
  | 'inputs'
  | 'prompt-and-inputs'
  /**
   * The document itself (21.8).
   *
   * Its own answer because it is a different promise from "your prompt
   * leaves this device": a prompt is a sentence somebody typed at an AI
   * feature, and a document is work they wrote for another purpose
   * entirely. Folding the two into one word would be the disclosure quietly
   * getting smaller as what it covers got bigger.
   */
  | 'document'
  | 'prompt-and-document'

export function dataCarriedBy(actionId: AiActionId): AiDataCarried {
  const action = AI_ACTIONS[actionId]
  const hasText = Object.values(action.params).some((spec) => spec.kind === 'text')
  const hasInputs = action.inputs.length > 0
  const hasContext = action.context !== undefined
  if (hasContext) return hasText ? 'prompt-and-document' : 'document'
  if (hasText && hasInputs) return 'prompt-and-inputs'
  if (hasText) return 'prompt'
  if (hasInputs) return 'inputs'
  return 'nothing'
}

/**
 * Which family an action belongs to.
 *
 * Defaulted rather than required on {@link AiAction}, so the six actions
 * written before the split keep their meaning without being edited — and so
 * a future family is one field rather than a migration.
 */
export function familyOf(actionId: AiActionId): AiActionFamily {
  return AI_ACTIONS[actionId].family ?? 'image'
}

/** Every action in one family, in catalogue order. */
export function actionsInFamily(family: AiActionFamily): AiActionId[] {
  return AI_ACTION_IDS.filter((id) => familyOf(id) === family)
}

/**
 * Is a GPU engine — a local ComfyUI or a rented one — in this action's path
 * at all?
 *
 * The GPU class is what says so, and it says so for both engines at once:
 * `RunPodAiProvider.canRun` reads it, and the workflows in `comfy/` exist
 * for exactly the actions that have one. An action without a class is
 * answered somewhere else entirely — the set designer by a language model or
 * by templates, the language family by a vendor through our own endpoint —
 * and neither knows what a ComfyUI is.
 *
 * Exported because the *absence* of a GPU engine is what makes a report
 * about one wrong. A ComfyUI that is missing a node has nothing to say about
 * `summarise`, and `availability.ts` needs a way to know that which does not
 * involve loading the graphs.
 */
export function runsOnGpu(actionId: AiActionId): boolean {
  return AI_ACTIONS[actionId].gpuClass !== undefined
}

/** The declared defaults for an action, as a bag ready to be submitted. */
export function defaultParams(actionId: AiActionId): Record<string, number | string> {
  const out: Record<string, number | string> = {}
  for (const [name, spec] of Object.entries(AI_ACTIONS[actionId].params)) {
    out[name] = spec.default
  }
  return out
}
