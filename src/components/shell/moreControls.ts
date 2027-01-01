/**
 * The top bar's folded controls, as the owner's *More controls v15* frame
 * (13:2897) draws them (37.13): each a full-width pill on the panel's second
 * fill — its icon, its word in 13 px semibold ink, a badge where it has one —
 * and the icon-only ones as 36 px squares with 8 px corners.
 *
 * Every control is rendered once, in the bar or in the panel (12.3); a
 * `panel` prop tells it which, as `labelled` tells it whether there is room
 * for its word.
 */

/** A control in the panel: a pill as wide as the panel. */
export const PANEL_PILL =
  'flex w-full cursor-pointer items-center gap-2 rounded-full border border-bord bg-panel2 px-3 py-2 text-[13px] leading-4 font-semibold whitespace-nowrap text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed'

/** The taller pills — the call, Share, the command palette — as the frame pads them. */
export const PANEL_PILL_TALL = PANEL_PILL.replace('py-2 ', 'py-2.5 ')

/** A pill that sizes to its content, beside something else on its row. */
export const PANEL_PILL_FIT = PANEL_PILL.replace('w-full ', '')

/** A pill in a tone of its own — an error, a state — instead of ink. */
export function panelPillIn(tone: string, base: string = PANEL_PILL): string {
  return base.replace('text-ink', tone)
}

/** An icon-only control in the panel: 36 px, 8 px corners, over `.icon-btn`. */
export const PANEL_ICON = 'h-9 w-9 rounded-lg'

/** A badge in a pill: the scope Share reaches. */
export const PANEL_BADGE = 'rounded bg-panel px-1.5 py-0.5 text-[10px] leading-3 font-semibold text-muted'
