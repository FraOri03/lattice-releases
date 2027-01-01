import type { RenderingIntent } from '../../../services/icc'

/**
 * How the document is looked at for print (26.11): proofing, and the output
 * preview. View state — this window's way of looking, like the zoom — never
 * part of the document, never synced, never undone.
 */

/** Soft proofing: the artwork shown as a printing condition would print it. */
export interface ProofView {
  on: boolean
  /** The profile proofed against; null is the document's CMYK profile. */
  profileId: string | null
  intent: RenderingIntent
  /**
   * Simulate the paper and the ink's black: absolute colorimetric, without
   * black point compensation — the sheet's tint and the press's grey black
   * shown as they are, rather than mapped to the screen's white and black.
   */
  paper: boolean
  /** Mark, with a hatch, the colours the proofing profile cannot print. */
  gamut: boolean
}

export const DEFAULT_PROOF: ProofView = { on: false, profileId: null, intent: 'relative', paper: false, gamut: false }

/** What the output preview shows: nothing, every plate printed together, or the plates chosen. */
export type OutputMode = 'off' | 'overprint' | 'separations'

export interface OutputView {
  mode: OutputMode
  /** Inks, by name, whose plates are not shown. */
  hidden: string[]
  /** The total ink limit, as a fraction: 3 is 300 %. */
  limit: number
  /** Mark where the total ink is above the limit. */
  highlight: boolean
  /** A plate shown on its own is drawn in black rather than in its ink. */
  grey: boolean
}

export const DEFAULT_OUTPUT: OutputView = { mode: 'off', hidden: [], limit: 3, highlight: false, grey: false }

/** The ink limits a person picks from: the totals printing conditions are specified to. */
export const INK_LIMITS: readonly number[] = [2.4, 2.6, 2.8, 3, 3.2, 3.4]

/** What the output preview measured over what it rendered. */
export interface OutputStats {
  /** The most ink anywhere, as a fraction. */
  max: number
  /** The share of the inked area above the limit. */
  overShare: number
  limit: number
  /** A colour was split into inks without a CMYK profile. */
  approximate: boolean
  /** Rendered coarser than the screen, to stay quick. */
  reduced: boolean
}
