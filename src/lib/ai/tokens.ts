import { AI_ACTIONS, type AiActionId } from './actions.js'

/**
 * The second unit of cost (Phase 21.8, #281).
 *
 * A GPU job is priced in seconds of one machine. A language job is priced in
 * **tokens**, input and output charged at different rates, cached input at a
 * third — and the total is unknowable until the answer ends. That is not a
 * different rate table; it is a different shape of bill, and pretending
 * otherwise is how a ceiling expressed in GPU seconds fails to stop a text
 * spend.
 *
 * What makes the two comparable is money. `cost.ts` quotes both in USD, the
 * ledger stores USD, and 21.4's ceiling is enforced on USD — so a deployment
 * has one number to reason about even though it is buying two things.
 *
 * ## The estimate is a ceiling and says so
 *
 * Counting tokens exactly needs the vendor's own tokenizer, which is a
 * megabyte of tables per vendor and a dependency in the client bundle 21.3
 * spent an issue keeping small. So the estimate here is deliberately
 * **approximate and deliberately high**: characters over a divisor, plus the
 * full output cap as though the model used every token it is allowed. An
 * estimate wrong in the user's favour is still wrong, so this one is wrong
 * in the other direction and is labelled as a ceiling rather than a
 * prediction.
 *
 * Dependency-free apart from the catalogue, and shared verbatim by the
 * browser and the endpoints — one price table, checked on both sides.
 */

/** Every vendor this build can route a language action to. */
export type AiVendor = 'openai' | 'anthropic' | 'qwen'

export const AI_VENDORS: readonly AiVendor[] = ['openai', 'anthropic', 'qwen']

export function isAiVendor(value: unknown): value is AiVendor {
  return (AI_VENDORS as readonly unknown[]).includes(value)
}

/**
 * What a vendor reported it actually used.
 *
 * `cachedInput` is a subset of `input`, not an addition to it — the vendors
 * report it that way and the arithmetic below relies on it. Getting that
 * backwards would over-count every repeated document.
 */
export interface AiTokenUsage {
  readonly input: number
  readonly output: number
  /** Of `input`, how much was served from the vendor's prompt cache. */
  readonly cachedInput?: number
}

/** USD per million tokens. A line off a public price list, not a credential. */
export interface AiTokenRate {
  readonly input: number
  readonly output: number
  /** Cached input, where the vendor prices it separately. */
  readonly cachedInput: number
}

/**
 * The models this build prices, by the id the *server* pins to an action.
 *
 * The client never names a model — `api/_lib/aiModels.ts` owns the mapping —
 * but it does have to be able to quote a price before the button is pressed,
 * which means the rate table has to exist on both sides. A rate is public
 * information; the key and the routing are not.
 *
 * List prices as of the phase's writing. A deployment that negotiates
 * different rates corrects this table, and `AI_MODEL_RATES` is the only
 * place a token price appears.
 */
export const AI_MODEL_RATES: Readonly<Record<string, AiTokenRate>> = {
  // OpenAI
  'gpt-4.1-mini': { input: 0.4, output: 1.6, cachedInput: 0.1 },
  'gpt-4.1': { input: 2, output: 8, cachedInput: 0.5 },
  // Anthropic
  'claude-haiku-4-5-20251001': { input: 1, output: 5, cachedInput: 0.1 },
  'claude-sonnet-5': { input: 3, output: 15, cachedInput: 0.3 },
  // Qwen, up to 256K tokens of input. No price for cached input is published here: it counts as input.
  'qwen3.7-plus': { input: 0.4, output: 1.6, cachedInput: 0.4 },
}

/** A model this build has no price for is one it refuses to quote. */
export function rateFor(model: string): AiTokenRate | null {
  return AI_MODEL_RATES[model] ?? null
}

/**
 * Characters per token, for the estimate only.
 *
 * ~3.6 is a conservative reading of English and Italian prose through the
 * current tokenizers; code runs denser and is therefore under-counted, which
 * is the wrong direction — so `estimateInputTokens` uses a tighter divisor
 * for the code action rather than one number pretending to fit both.
 */
const CHARS_PER_TOKEN_PROSE = 3.6
const CHARS_PER_TOKEN_CODE = 2.8

/** The most output tokens each length choice is allowed to produce. */
export const AI_OUTPUT_CAPS: Readonly<Record<string, number>> = {
  short: 300,
  medium: 800,
  long: 2000,
}

/** The cap when the action has no `length` choice to read. */
const DEFAULT_OUTPUT_CAP = 800

/**
 * How many output tokens this action may produce — the half of the bill the
 * deployment controls, and the number sent to the vendor as `max_tokens`.
 */
export function outputCapFor(
  actionId: AiActionId,
  params: Readonly<Record<string, unknown>> = {},
): number {
  const length = params.length
  if (typeof length === 'string' && AI_OUTPUT_CAPS[length] !== undefined) {
    return AI_OUTPUT_CAPS[length]
  }
  // A structured answer is bounded by its schema rather than by prose length.
  if (actionId === 'extract-structured') return 600
  // a patch names only the fields that change, but a route or a list of stops is long
  if (actionId === 'pitch-patch') return 1500
  return DEFAULT_OUTPUT_CAP
}

/**
 * Roughly how many input tokens this text will cost.
 *
 * Approximate on purpose — see the note at the top. The `+ 200` is the
 * system instruction and the action's own framing, which are real tokens
 * somebody pays for and which a count of the user's text alone would
 * silently omit.
 */
export function estimateInputTokens(actionId: AiActionId, text: string): number {
  const divisor = actionId === 'code-explain' ? CHARS_PER_TOKEN_CODE : CHARS_PER_TOKEN_PROSE
  return Math.ceil(text.length / divisor) + 200
}

/** What a completed job cost, from the usage the vendor reported. */
export function tokenCost(usage: AiTokenUsage, rate: AiTokenRate): number {
  const cached = Math.min(Math.max(0, usage.cachedInput ?? 0), Math.max(0, usage.input))
  const fresh = Math.max(0, usage.input) - cached
  const million = 1_000_000
  return (
    (fresh * rate.input) / million +
    (cached * rate.cachedInput) / million +
    (Math.max(0, usage.output) * rate.output) / million
  )
}

/**
 * The ceiling this job could cost, before it runs.
 *
 * Assumes no cache hit and the full output cap — the most it can possibly
 * be. That is what a spend ceiling has to be checked against: a limit that
 * admitted a job on an average is not a limit.
 */
export function estimateTokenCost(
  actionId: AiActionId,
  contextText: string,
  model: string,
  params: Readonly<Record<string, unknown>> = {},
): { readonly tokens: AiTokenUsage; readonly amount: number } | null {
  const rate = rateFor(model)
  if (!rate) return null
  const tokens: AiTokenUsage = {
    input: estimateInputTokens(actionId, contextText),
    output: outputCapFor(actionId, params),
  }
  return { tokens, amount: tokenCost(tokens, rate) }
}

/**
 * The most context this action will send, in characters.
 *
 * Read from the catalogue rather than from the caller, because the caller is
 * a feature that would happily send a whole document and the ceiling is a
 * cost decision the catalogue owns.
 */
export function contextLimitOf(actionId: AiActionId): number {
  return AI_ACTIONS[actionId].context?.maxChars ?? 0
}

/**
 * Cut context to what the action declared, and say whether anything was cut.
 *
 * Truncating silently would quote one price and answer about a different
 * document. The surface says "this was shortened", which is a smaller
 * surprise than an answer that ignored the second half of a page.
 */
export function fitContext(
  actionId: AiActionId,
  text: string,
): { readonly text: string; readonly truncated: boolean } {
  const limit = contextLimitOf(actionId)
  if (limit <= 0 || text.length <= limit) return { text, truncated: false }
  return { text: text.slice(0, limit), truncated: true }
}
