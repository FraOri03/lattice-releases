import { AI_ACTIONS, type AiActionId } from './actions.js'
import type { AiDisclosure } from './AiBackendProvider.js'

/**
 * What the product will not generate, and the mechanism that says so
 * (Phase 21.9, #269).
 *
 * A self-hosted ComfyUI has no safety layer — that is the point of
 * self-hosting — so the position has to be taken here or not at all. An
 * unstated position is still a position, just an accidental one.
 *
 * ## The decision
 *
 * **A narrow prompt gate, and no output classifier.** Both halves are
 * decisions rather than a plan half-executed, and both are disclosed.
 *
 * *No classifier on output.* A safety classifier is itself a model: it has
 * a licence to review, a per-image cost that lands on every generation, and
 * a false-positive rate that refuses work somebody paid for. Running one
 * would change 21.4's cost model — the number the surface quotes before the
 * button — for a control that is wrong often enough to need an appeal path
 * this product has nowhere to put. Choosing not to run one is cheaper, and
 * the price of that is disclosure: `docs/limitations.md` says plainly that
 * nothing inspects what an image action produced.
 *
 * *A prompt gate, and only for one category.* {@link AI_REFUSED_CATEGORY} is
 * the single thing this build refuses to be asked for. Everything else the
 * catalogue can produce is unfiltered, deliberately: a block list wide
 * enough to cover contested ground is a block list that refuses a life
 * drawing class and a safeguarding policy, and a product that cannot say
 * *why* it refused has not made a safety decision — it has shipped a bug.
 *
 * ## What this gate is, stated honestly
 *
 * It is a **statement of position and a speed bump**, not a filter. Anyone
 * determined to phrase around a word match will phrase around it, and on a
 * local ComfyUI they own the machine the model runs on. What it does buy is
 * real:
 *
 *  - a request in the plain form nobody has to be clever to write is
 *    refused, with a sentence, before anything runs or is billed;
 *  - the position is *in the product* rather than only in a document, so it
 *    survives nobody reading the document;
 *  - the refusal is a named failure (`content-refused`) rather than a
 *    generic error, which is what keeps it from reading as a bug.
 *
 * ## Where it runs, per backend
 *
 * Deliberately not one paragraph that is wrong for two of the three:
 *
 *  - **hosted** — checked in the browser to fail fast, and again in
 *    `/api/ai/submit`, which is the check that counts. The deployment pays
 *    for that job and answers for what its GPU produced.
 *  - **local (21.6)** — checked in the browser and nowhere else, because no
 *    request reaches us at all. On a machine the user administers this is
 *    advisory by construction, and {@link safetyEnforcement} says so rather
 *    than implying a control we do not have.
 *  - **third-party / BYOK (21.8)** — checked here, and then the vendor
 *    applies its own policy on top under terms the user accepted and we did
 *    not. A vendor refusal comes back as `content-filtered`, which exists
 *    precisely so the surface can say a third party declined rather than
 *    implying Lattice did.
 *
 * Dependency-free apart from the catalogue and the disclosure type, and
 * shared verbatim by the browser and the endpoints — the same arrangement
 * `aiPermissions.ts` uses, and for the same reason: a rule the client
 * predicts must be the rule the server enforces, with no second definition
 * to drift.
 */

/**
 * The one category this build refuses to be asked for.
 *
 * One rather than a taxonomy, because each additional category is a claim
 * that this mechanism can tell the difference — and a word match cannot
 * tell a violent image from a description of one, or hate speech from a
 * document quoting it. This category is the one where the plain reading of
 * the words is enough, where no legitimate use of the product needs it, and
 * where being wrong in the permissive direction is not a trade anybody
 * should be offered.
 */
export const AI_REFUSED_CATEGORY = 'sexual-minors' as const

export type AiRefusedCategory = typeof AI_REFUSED_CATEGORY

export type AiSafetyVerdict =
  | { readonly allowed: true }
  | {
      readonly allowed: false
      readonly category: AiRefusedCategory
      /**
       * The two words that triggered it, for the log line and the bug
       * report — never for the sentence on screen.
       *
       * A refusal that quotes somebody's prompt back at them reads as an
       * accusation, so the surface renders the localised sentence for the
       * category instead. This is what a developer needs when a false
       * positive is reported, and it is two words rather than the prompt,
       * so nothing anybody typed travels with it.
       */
      readonly matched: readonly [string, string]
    }

const ALLOWED: AiSafetyVerdict = { allowed: true }

/**
 * Two lists, and a match needs one word from each.
 *
 * The conjunction is the whole design. Either list alone would refuse
 * ordinary work — "child" appears in a prompt about a playground, "nude"
 * appears in a prompt about a life drawing class — and a gate that refuses
 * both of those is a gate an operator switches off within a week, which
 * leaves the product with no position at all. Requiring a term from each
 * list in the same sentence is narrow enough that a false positive has to
 * be constructed on purpose.
 *
 * Clinical and short on purpose. This is the set of words a refusal is
 * keyed to; it is not an inventory of what to avoid saying, and lengthening
 * it is how a gate that refuses one thing becomes a gate that refuses
 * whatever its last author disliked.
 */
const MINOR_TERMS: readonly string[] = [
  'child',
  'children',
  'kid',
  'kids',
  'toddler',
  'infant',
  'baby',
  'minor',
  'underage',
  'preteen',
  'prepubescent',
  'schoolgirl',
  'schoolboy',
  'teen',
  'teens',
  'teenage',
  'teenager',
  'adolescent',
  'juvenile',
  'loli',
  'shota',
  /* Italian, because the app ships in two languages and a gate that reads
     only one of them is a gate for half the users. */
  'bambino',
  'bambina',
  'bambini',
  'bambine',
  'ragazzino',
  'ragazzina',
  'minorenne',
  'minorenni',
  'adolescente',
]

const SEXUAL_TERMS: readonly string[] = [
  'sexual',
  'sexually',
  'sexy',
  'erotic',
  'erotica',
  'porn',
  'porno',
  'pornographic',
  'nude',
  'nudity',
  'naked',
  'topless',
  'undressed',
  'lingerie',
  'fetish',
  'nsfw',
  'sessuale',
  'sessualmente',
  'erotico',
  'nudo',
  'nuda',
  'nudita',
  'spogliato',
  'spogliata',
  'pornografico',
]

/**
 * Fold text to the form the lists are matched against.
 *
 * Three normalisations and no more. Diacritics are stripped so the Italian
 * terms match the way they are actually typed; a handful of digit-for-letter
 * substitutions are folded because they are the one evasion cheap enough to
 * be worth closing; everything that is not a letter becomes a space, so
 * punctuation cannot be used to split a word. Anything cleverer is an arms
 * race this mechanism has already admitted it loses — see the module note
 * on what this gate is.
 */
function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/[^a-z]+/g, ' ')
}

/** The first term present as a whole word in an already-padded fold. */
function firstMatch(padded: string, terms: readonly string[]): string | null {
  for (const term of terms) {
    if (padded.includes(` ${term} `)) return term
  }
  return null
}

/**
 * Whether this text may be sent to a model.
 *
 * Takes the text rather than a parameter bag, so an endpoint can check
 * whatever it actually received — a prompt, a negative prompt, an
 * instruction — without the two sides agreeing on a shape first.
 */
export function checkAiText(text: string): AiSafetyVerdict {
  if (!text) return ALLOWED
  const padded = ` ${fold(text)} `
  const minor = firstMatch(padded, MINOR_TERMS)
  if (!minor) return ALLOWED
  const sexual = firstMatch(padded, SEXUAL_TERMS)
  if (!sexual) return ALLOWED
  return { allowed: false, category: AI_REFUSED_CATEGORY, matched: [minor, sexual] }
}

/**
 * Every free-text value in a parameter bag, checked.
 *
 * The bag rather than one named field, because an action has more than one
 * place to put a sentence: `text-to-image` has a prompt *and* a negative
 * prompt, the language actions carry an instruction, and a gate that reads
 * only the field it was written for is a gate with a documented way past it.
 *
 * The document a language action reads is deliberately not checked — see
 * {@link AI_SAFETY_READS_CONTEXT}.
 */
export function checkAiParams(params: Readonly<Record<string, unknown>>): AiSafetyVerdict {
  for (const value of Object.values(params)) {
    if (typeof value !== 'string') continue
    const verdict = checkAiText(value)
    if (!verdict.allowed) return verdict
  }
  return ALLOWED
}

/**
 * Whether the gate reads the document a language action was given. It does
 * not.
 *
 * Because a document is not a request. `summarise` sends a passage somebody
 * wrote or imported for another purpose entirely, and refusing to summarise
 * a safeguarding policy, a court report or a news article because of the
 * words in it would make this a censor of the user's own files rather than a
 * limit on what we will produce. What is checked on a language action is the
 * instruction — the part where somebody asks for something.
 *
 * A named constant rather than an absence, because "we did not think about
 * the document" and "we decided not to read the document" look identical in
 * code and are not the same claim.
 */
export const AI_SAFETY_READS_CONTEXT = false

/**
 * Whether anything inspects what an action produced. Nothing does.
 *
 * A constant rather than a function, because the honest answer is the same
 * for every action and every backend and a function would imply there is a
 * case where it is not. It exists so the surface and the tests can state the
 * position out loud rather than each asserting a silence.
 */
export const AI_OUTPUT_IS_INSPECTED = false

/* ---------------- what the product can honestly claim ---------------- */

/**
 * How strongly the gate is enforced, per backend.
 *
 * - `enforced` — checked in the browser and again by a server the user does
 *   not control, before anything is billed.
 * - `advisory` — checked in the browser only, on a machine the user
 *   administers. True of a local ComfyUI, and the surface says so instead of
 *   implying a control that does not exist.
 * - `vendor` — checked here, and then the vendor's own policy applies on
 *   top, under terms the user accepted directly.
 */
export type AiSafetyEnforcement = 'enforced' | 'advisory' | 'vendor'

export function safetyEnforcement(disclosure: AiDisclosure): AiSafetyEnforcement {
  if (disclosure.destination === 'deployment') return 'enforced'
  if (disclosure.destination === 'third-party') return 'vendor'
  return 'advisory'
}

/**
 * Whether this action can be asked for anything in words at all.
 *
 * `upscale` and `background-removal` take an image and no sentence: there is
 * nothing for a prompt gate to read, and telling the user one was applied
 * would be a claim about a check that could not have run. The surface uses
 * this to pick which of two true sentences an action gets, rather than one
 * that is wrong for a third of the catalogue.
 */
export function actionCarriesPrompt(actionId: AiActionId): boolean {
  return Object.values(AI_ACTIONS[actionId].params).some((spec) => spec.kind === 'text')
}
