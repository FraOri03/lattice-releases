/**
 * The divergence register (25.3).
 *
 * Where an environment *must* behave differently from the shared definition of
 * a tool, the difference is recorded here with its reason. **Silence is not
 * allowed**: an environment either shares the semantics or it says, in this
 * file, why it cannot.
 *
 * The example #139 gives is the honest one — the Text tool in a time-based
 * environment creates a titled clip on a timeline, not a text frame on a page.
 * That is not a bug and it is not a shared behaviour; it is a divergence, and
 * the only bad outcome is the one where nobody wrote it down and the two
 * behaviours are discovered by a user.
 *
 * ## What this register is not
 *
 * It is not a licence. An entry has to name a *domain* reason. "It was easier"
 * is not a reason, and the review question for any new entry is whether the
 * same sentence could have been written about the other three environments —
 * if it could, the tool is diverging because nobody shared it, which is the
 * failure mode this whole subphase exists to prevent.
 *
 * `divergence.test.ts` holds the register to two rules: every entry names a
 * registered tool and a registered environment, and every entry carries a
 * reason long enough to be an argument rather than a shrug.
 */

export interface ToolDivergence {
  toolId: string
  modeId: string
  /** What the environment does instead, in one sentence. */
  behaviour: string
  /** Why the shared semantics cannot apply. A domain reason, not a schedule. */
  reason: string
}

const entries: ToolDivergence[] = []

export function registerDivergence(entry: ToolDivergence): void {
  const duplicate = entries.find(
    (e) => e.toolId === entry.toolId && e.modeId === entry.modeId,
  )
  if (duplicate) {
    throw new Error(`${entry.modeId} already declares a divergence for ${entry.toolId}`)
  }
  entries.push(entry)
}

export function divergences(): readonly ToolDivergence[] {
  return entries
}

export function divergenceFor(toolId: string, modeId: string): ToolDivergence | undefined {
  return entries.find((e) => e.toolId === toolId && e.modeId === modeId)
}

export function resetDivergences(): void {
  entries.length = 0
}

/**
 * The register as it stands at the end of phase 25.
 *
 * Two entries, both from the time-based stub environment, both for the reason
 * the roadmap already anticipated: a document with a time axis cannot answer a
 * spatial question the same way a page can. They are here rather than in the
 * environment module because the register is a document, and a document
 * scattered across four modules is four documents.
 */
export const PHASE_25_DIVERGENCES: readonly ToolDivergence[] = [
  {
    toolId: 'text',
    modeId: 'stub-time',
    behaviour:
      'placing text creates a titled clip on the current track at the playhead, ' +
      'not a text frame at the pointer',
    reason:
      'a time-based document has no page for a frame to sit on: the only place ' +
      'a new object can be is a position in time on a track, so "where the ' +
      'pointer is" answers a question the domain does not have',
  },
  {
    toolId: 'transform',
    modeId: 'stub-time',
    behaviour:
      'dragging a handle trims the clip in time instead of scaling it in space, ' +
      'and the shared scale matrix is applied only across the track axis',
    reason:
      'scaling a clip along the time axis is a retime, which changes its content ' +
      'rather than its geometry; treating it as a scale would silently resample ' +
      'media whenever somebody dragged a corner',
  },
]

/** Install the register. Called alongside the shared tools. */
export function installPhase25Divergences(): void {
  if (entries.length) return
  for (const entry of PHASE_25_DIVERGENCES) registerDivergence(entry)
}
