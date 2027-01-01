/**
 * The correlation id that turns "it failed" into a single lookup (21.11).
 *
 * One id, minted in the browser at the moment somebody presses the button,
 * carried through `/api/ai/*`, written on the ledger row, quoted in every
 * log line the job produces, and finally recorded on the asset it made. A
 * user who reports a failure can copy one string; everything that happened
 * to that job is findable from it.
 *
 * ## Why the browser mints it and not the endpoint
 *
 * Because the half of the story that gets reported is the half that starts
 * in the browser. A submission that never reached the server, a poll loop
 * that kept going after the tab was hidden, a cancel that did not arrive —
 * an id issued server-side exists for none of those, and they are exactly
 * the failures a user is in a position to notice. Minting it at submit also
 * means the id survives a retry of the same intended job: it travels with
 * the idempotency key, so the resubmission that gets the *first* job back
 * is still traceable to the click that caused it.
 *
 * ## The shape is a security boundary, not a style
 *
 * A trace id arrives from the network and is written into log lines. A
 * string a caller chooses freely is a string a caller can put a newline in,
 * and a newline in a log line is a forged log line — the classic CWE-117.
 * So the wire format is deliberately narrow (lowercase alphanumerics and
 * `-`, bounded length) and {@link sanitiseTraceId} is the only way one gets
 * out of a request body. Anything else is dropped and replaced with a
 * server-minted id, so a job is never *untraceable* merely because a client
 * sent rubbish.
 *
 * Dependency-free and shared VERBATIM by both sides, the same arrangement
 * as `protocol.ts` and `src/lib/collab/acl.ts`.
 */

/** Lowercase alphanumerics and hyphens, bounded. Nothing a log line fears. */
export const AI_TRACE_PATTERN = /^[a-z0-9][a-z0-9-]{7,63}$/

/** What an id is prefixed with, so one is recognisable in a paste. */
export const AI_TRACE_PREFIX = 'ait-'

/**
 * A new trace id.
 *
 * Time-ordered first, random second: the leading clock component makes a
 * sorted list of ids a rough timeline, which is what somebody reading a log
 * actually wants, and the random tail is what keeps two clicks in the same
 * millisecond apart.
 *
 * `crypto.randomUUID` is deliberately not used. It is unavailable on
 * insecure origins in some browsers, and this id must exist on every page
 * load that can submit a job — an id that is sometimes absent is worse than
 * one with fewer bits, because the absence lands precisely on the machines
 * whose problems are hardest to reproduce.
 */
export function newAiTraceId(now: number = Date.now()): string {
  /*
   * A clock that is not a number is not a reason to fail. `NaN.toString(36)`
   * is the literal string "NaN" — uppercase, which this grammar refuses —
   * so a device with a broken clock would otherwise mint ids no endpoint
   * accepts, on exactly the machines whose problems are hardest to
   * reproduce.
   */
  const millis = Number.isFinite(now) ? Math.max(0, Math.floor(now)) : 0
  const stamp = millis.toString(36)
  const tail = `${randomChunk()}${randomChunk()}`
  return `${AI_TRACE_PREFIX}${stamp}${tail}`
}

function randomChunk(): string {
  return Math.random().toString(36).slice(2, 8).padEnd(6, '0')
}

export function isAiTraceId(value: unknown): value is string {
  return typeof value === 'string' && AI_TRACE_PATTERN.test(value)
}

/**
 * The trace id a request may be trusted with, or null.
 *
 * Null rather than a thrown error: a malformed trace id is not a reason to
 * refuse a job. The caller mints a fresh one and the job stays traceable —
 * it simply loses the link back to the client's own record of it, which is
 * the correct consequence for a client that sent something unusable.
 */
export function sanitiseTraceId(value: unknown): string | null {
  return isAiTraceId(value) ? value : null
}
