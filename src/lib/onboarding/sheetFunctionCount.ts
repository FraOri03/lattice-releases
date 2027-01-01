/**
 * The number of spreadsheet functions the portal and the tour quote.
 *
 * A number in prose goes stale silently, so this one does not live in prose:
 * the test asserts it against `FUNCTIONS` in the formula engine, and a function
 * added or removed fails it. `docs/limitations.md` listed ten of these for a
 * long time after there were fifty.
 *
 * A count is not a promise about each one's depth, and 33.2 made two of them
 * say what they do: `ROUND` rounds a half away from zero, and `TEXT` honours
 * the `NumFmt` format codes and returns `#VALUE!` outside them rather than
 * accepting a format argument and discarding it. Both are written down in
 * `docs/features.md` beside `spreadsheet-formulas`.
 *
 * A file of its own: the tour and the guide are in the first load, and beside
 * the ledger it brought every claim of the landing page in with it.
 */
export const SHEET_FUNCTION_COUNT = 52
