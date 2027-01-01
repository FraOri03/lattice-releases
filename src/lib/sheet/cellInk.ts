import { contrastRatio } from '@/lib/a11y/contrast'
import type { CellStyle } from './sheetModel'

/** AA for text (WCAG 1.4.3). */
const READABLE = 4.5

/**
 * The two themes' `--ink`, then black and white: no colour is too close to
 * both of those, so one of the four always reads.
 */
const INKS = ['#1f1f24', '#e8e8ea', '#000000', '#ffffff']
/** The two themes' `--danger`, for a cell whose formula failed. */
const ERROR_INKS = ['#bc2a10', '#ff8a73']

/** Only a colour that hides what is under it says what the text sits on. */
const OPAQUE = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\([^/%]*\))$/i

/**
 * What a cell's text is drawn in. The colour the cell was given wins; a fill
 * without one gets an ink that reads on it, because the theme's own ink knows
 * nothing of the fill. Undefined leaves it to the theme. For drawing only: it
 * is never written into the cell.
 */
export function cellInk(style: CellStyle | undefined, error = false): string | undefined {
  if (style?.color) return style.color
  const fill = style?.bg?.trim()
  if (!fill || !OPAQUE.test(fill)) return undefined
  const inks = error ? [...ERROR_INKS, ...INKS] : INKS
  return inks.find((ink) => contrastRatio(ink, fill) >= READABLE)
}
