/**
 * What the top bar can afford — measured against the BAR, not the window.
 *
 * The bar used to fold on the viewport tier (`atLeast(tier, 'full')`), and that
 * was wrong twice over. Wrong box: the bar lives in the viewport minus the
 * sidebar, so a 1440 window gives it ~1190px and the rule read 1440. Wrong
 * number: with everything inline and nothing wrapping, the bar asks for
 * ~1770px, so even a 1920 window (1671px of bar) overflowed — the only reason
 * it *looked* like it fit is that the buttons were shrinking and wrapping
 * their labels, which is how a 44px bar ended up with 45px controls in it.
 *
 * So the thresholds below are widths of the header element, measured in Italian,
 * the longer of the two locales, signed out.
 *
 * **The sections' names come first** (audit of 2026-12-25). Fifteen glyphs in a
 * row are not something a new user can read, and a 1440 window — 1200px of bar —
 * showed only the name of the tab that was on. So the names are there from 72rem
 * (`SwitcherTab`), at a cost of ~330px, and what gives way to them is what a
 * glyph and a tooltip do carry: first the words beside the controls on the
 * right, then those controls themselves, into the "···" menu. Search, the one
 * among them that a new user looks for, has its own button in the sidebar.
 *
 *   breadcrumb          ~190   switcher, named (10 names)       ~840
 *   status, as icons    ~150   actions, as icons                ~190
 *   profile + overflow   ~95   gaps + padding                   ~130
 *
 * The breadcrumb shrinks before anything folds, so a longer project name does
 * not move a threshold. A tab added to the switcher without paying for it here
 * is a bar that scrolls sideways in front of a user.
 *
 * The bar is not a scroll surface by design — `overflow-x-auto` is the floor
 * under a locale we did not measure, not the mechanism.
 */

/** Header widths, in CSS px, at which each group can stay in the bar. */
export const BAR_FIT = {
  /** Everything inline, the controls on the right as icons. */
  actions: 1640,
  /** Status inline, actions in the overflow menu. */
  status: 1440,
  /** Controls that hide their word next to their icon (Share, the realtime chip, Join call) can afford it again. */
  controlLabels: 1900,
  /**
   * The scope badge beside Share ("Drive", "This browser") — the last thing
   * worth space, so the highest bar.
   */
  scopeBadge: 1980,
} as const

export interface BarFit {
  /** presence, realtime, call, notifications, sync stay in the bar */
  showStatus: boolean
  /** share, comments, history, palette, theme stay in the bar */
  showActions: boolean
  /** controls in the bar may render their label, not just their icon */
  showControlLabels: boolean
  /** the collaboration-scope badge beside Share */
  showScopeBadge: boolean
}

/**
 * `null` — no measurement yet — resolves to "everything fits", for the same
 * reason `tierFromCeilings` resolves to `full`: the first paint of a bar that
 * has folded everything into a "···" menu is a worse lie than one frame of an
 * over-full bar, and jsdom (which has no layout) must see the whole bar.
 */
export function barFit(width: number | null): BarFit {
  if (width === null) {
    return {
      showStatus: true,
      showActions: true,
      showControlLabels: true,
      showScopeBadge: true,
    }
  }
  return {
    showStatus: width >= BAR_FIT.status,
    showActions: width >= BAR_FIT.actions,
    showControlLabels: width >= BAR_FIT.controlLabels,
    showScopeBadge: width >= BAR_FIT.scopeBadge,
  }
}
