import { iccProfiles, type RgbWorkingSpace } from '../../../services/colorManagement'
import { RENDERING_INTENTS, type RenderingIntent } from '../../../services/icc'
import { buildProofLut, type ProofLut } from '../render/displayColor'

/**
 * The soft proof's setup and what the canvas is told (28.10).
 *
 * A proof is a way of *looking*: which output profile, under what intent, and
 * whether it is shown or only its gamut is marked. It is **view state**, kept
 * on this machine for the project — not in the document, not in the history and
 * not in an export — so switching it on changes what the screen shows and
 * nothing else, which is what "unmistakably a preview" (#168) needs: there is
 * nothing it could have written to a file by accident.
 */

export interface ProofState {
  /** Show the picture as the output profile would print it. */
  on: boolean
  /** Mark what the output profile cannot hold as it looks. */
  gamut: boolean
  /** The project profile the proof is against: its id, or none chosen. */
  profileId: string | null
  intent: RenderingIntent
  bpc: boolean
  /** Show the paper's white as the paper's (absolute colorimetric). */
  paper: boolean
}

export const DEFAULT_PROOF: ProofState = { on: false, gamut: false, profileId: null, intent: 'relative', bpc: true, paper: false }

const KEY = 'lattice.forge.proof.v1'

function checked(raw: unknown): ProofState {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    on: v.on === true,
    gamut: v.gamut === true,
    profileId: typeof v.profileId === 'string' ? v.profileId : null,
    intent: RENDERING_INTENTS.find((i) => i === v.intent) ?? DEFAULT_PROOF.intent,
    bpc: v.bpc !== false,
    paper: v.paper === true,
  }
}

export function readProof(projectId: string): ProofState {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return checked(all[projectId])
  } catch {
    return DEFAULT_PROOF
  }
}

export function writeProof(projectId: string, state: ProofState): void {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    all[projectId] = state
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // a private window or a full store: the proof still works, it is only not remembered
  }
}

const memo = new Map<string, ProofLut | null>()

/**
 * The table the proof draws from, made once per setup and kept: null while the
 * profile's bytes are not in this window, or the profile cannot be taken to an
 * output (a v2 table that has no tag for the intent).
 */
export function proofLutFor(space: RgbWorkingSpace, state: ProofState): ProofLut | null {
  if (!state.profileId || (!state.on && !state.gamut)) return null
  const profile = iccProfiles.get(state.profileId)
  if (!profile) return null
  const key = `${space}|${state.profileId}|${state.intent}|${state.bpc ? 1 : 0}|${state.paper ? 1 : 0}|${iccProfiles.version}`
  if (!memo.has(key)) {
    if (memo.size >= 6) memo.delete(memo.keys().next().value as string)
    memo.set(key, buildProofLut(space, { profile, profileId: state.profileId, intent: state.intent, bpc: state.bpc, paper: state.paper }, iccProfiles.version))
  }
  return memo.get(key) ?? null
}

/** What the compositor is handed: the table and what to show of it. */
export function proofForRender(space: RgbWorkingSpace, state: ProofState): { lut: ProofLut; colours: boolean; gamut: boolean } | null {
  const lut = proofLutFor(space, state)
  return lut ? { lut, colours: state.on, gamut: state.gamut } : null
}

/** Is a proof running, shown or marking? The banner that says so asks this. */
export function proofShowing(state: ProofState): boolean {
  return !!state.profileId && (state.on || state.gamut)
}
