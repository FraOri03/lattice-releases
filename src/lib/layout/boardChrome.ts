/**
 * How much of the board's bottom edge belongs to something other than the
 * toolbar (22.9).
 *
 * The bottom bar is centred and the minimap sits bottom-right, so the two were
 * kept apart by nothing but the hope that the bar would stay narrow. At 1280px
 * and below the bar reached across the minimap, and the minimap is the board's
 * only orientation aid at the zoom levels where a board is worth having.
 *
 * The first fix kept the bar centred and took the minimap's width off both of
 * its sides. With the inspector open on a 1440 window that left 490px of a 920px
 * pane: one tool, and the note under "···". The bottom-left corner holds
 * nothing any more, so the bar is centred while there is room for it and then
 * gives up the centre instead of its tools: it moves left, as far as the pane's
 * margin (`.react-flow__panel.bottom.center` in `styles/index.css`), and folds
 * only what is left over.
 */

/** The 15px margin every `.react-flow__panel` carries. */
export const PANE_MARGIN_PX = 15

/**
 * The Board's minimap (37.13), at the size it renders: 200×150 with its margin
 * and 12px of air before the bar.
 * The zoom bar stacks *above* it, in the same panel (37.13,
 * `components/board/BoardMinimap.tsx`), so it costs nothing horizontally beyond
 * this.
 */
export const MINIMAP_GUTTER_PX = 212 + PANE_MARGIN_PX

/** What the bar may not use of the pane: the minimap's column, and its own margin on the other side. */
export const BOTTOM_BAR_INSET_PX = MINIMAP_GUTTER_PX + PANE_MARGIN_PX

/**
 * Below this the pane has no room for the bar and the map side by side: beside
 * two open panels the map was behind the bar. It gives way, the bar does not.
 */
export const MINIMAP_MIN_PANE_PX = 700

/**
 * The room the bottom bar has in a pane this wide. Never negative: a pane
 * narrower than the inset is one where the minimap has already lost.
 */
export function bottomBarWidth(paneWidth: number): number {
  return Math.max(0, paneWidth - BOTTOM_BAR_INSET_PX)
}
