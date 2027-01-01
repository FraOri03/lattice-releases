/**
 * Work modes: Edit, Review, Present (25.9).
 *
 * A work mode is **orthogonal to the environment**: the same document, the
 * same environment, a different posture. It is defined once in the Core so all
 * four environments behave identically, and so the concept can extend to the
 * rest of Lattice later if it earns it.
 *
 * ## It is its own axis, and that is not a detail
 *
 * `src/types/workspace.ts` separates section, content view and layout
 * precisely because one enum used to carry all three. This is a fourth axis
 * and it gets a fourth field — never a value smuggled into `ViewMode`. The
 * test for that is in `workMode.test.ts` and it is one line, because the whole
 * failure mode is one line of carelessness away.
 *
 * ## Read-only by intent, not by permission
 *
 * Review is a **self-imposed narrowing**. The project roles and the
 * server-enforced ACL stay authoritative: a viewer is permanently in a
 * Review-equivalent posture and cannot leave it; an editor chooses Review and
 * leaves it with one click. `effectiveWorkMode` is where the two meet, and it
 * resolves in the ACL's favour every time — two mechanisms that can disagree
 * about whether you may edit is exactly the bug this function exists to
 * prevent.
 *
 * ## Gating at the command layer, not at the button
 *
 * Disabling toolbar buttons is not enough. Keyboard shortcuts and drag
 * handlers bypass the UI entirely, so the gate is in `commandGate.ts` and
 * every mutating command passes through it. The property test fires the whole
 * shortcut map in Review and in Present and diffs the document.
 *
 * ## Present mode is not the Presentation section
 *
 * They are different things and must not be conflated. The Presentation
 * section is a Lattice surface that *makes* slide decks; Present mode is a
 * posture you put a creative document into. A deck is a document you author;
 * Present mode is a way of looking at whatever you already have open.
 */

export type WorkMode = 'edit' | 'review' | 'present'

export const WORK_MODES: readonly WorkMode[] = ['edit', 'review', 'present']

export const WORK_MODE_LABEL_KEYS: Record<WorkMode, string> = {
  edit: 'creative.workMode.edit',
  review: 'creative.workMode.review',
  present: 'creative.workMode.present',
}

export const WORK_MODE_HINT_KEYS: Record<WorkMode, string> = {
  edit: 'creative.workMode.editHint',
  review: 'creative.workMode.reviewHint',
  present: 'creative.workMode.presentHint',
}

/** Can the document be changed in this posture? Only one answer is yes. */
export function isMutable(mode: WorkMode): boolean {
  return mode === 'edit'
}

/**
 * Whether the person may author at all, from the project role.
 *
 * Deliberately a boolean the caller computes from `lib/collab/roleAccess`
 * rather than a role enum imported here: the Core does not get to have an
 * opinion about the role model, and re-implementing "can this role write"
 * beside the one in `permissions.ts` is how two answers to one question start.
 */
export interface WorkModeContext {
  /** Does the ACL allow writing this project? */
  canWrite: boolean
}

/**
 * The posture actually in force. A viewer is in Review whatever they picked;
 * everyone else gets what they picked.
 */
export function effectiveWorkMode(chosen: WorkMode, ctx: WorkModeContext): WorkMode {
  if (ctx.canWrite) return chosen
  return chosen === 'present' ? 'present' : 'review'
}

/** Why editing is off, so the shell can say which of the two reasons it is. */
export type ReadOnlyReason = 'intent' | 'role' | null

export function readOnlyReason(chosen: WorkMode, ctx: WorkModeContext): ReadOnlyReason {
  const effective = effectiveWorkMode(chosen, ctx)
  if (isMutable(effective)) return null
  return ctx.canWrite ? 'intent' : 'role'
}

/** Which work modes this person may choose. A viewer cannot choose Edit. */
export function availableWorkModes(ctx: WorkModeContext): WorkMode[] {
  return ctx.canWrite ? [...WORK_MODES] : ['review', 'present']
}

/**
 * Per-work-mode panel layout.
 *
 * Yes, each work mode remembers its own: Review with the Comments panel open
 * and Edit with the author's own arrangement is the entire ergonomic argument
 * for the feature, and re-deriving one from the other loses it. The key is
 * therefore three-dimensional — environment, project, work mode — and this is
 * the function that builds it, so no call site invents its own ordering.
 */
export function workspaceKey(modeId: string, projectId: string, workMode: WorkMode): string {
  return `${modeId}:${projectId}:${workMode}`
}

/**
 * What Present mode does about collaborators.
 *
 * Decided deliberately, as #211 asks: **a co-editor's change does appear mid
 * presentation, and it appears silently.** The alternative — freezing the
 * document — means the presenter is showing something that is no longer true,
 * and the other alternative — the usual arrival affordances — means a cursor
 * and a toast land in the middle of somebody's presentation. So the content
 * updates and the chrome does not.
 */
export interface PresenceVisibility {
  cursors: boolean
  commentPins: boolean
  arrivalToasts: boolean
  liveUpdates: boolean
}

export function presenceVisibility(mode: WorkMode): PresenceVisibility {
  switch (mode) {
    case 'present':
      return { cursors: false, commentPins: false, arrivalToasts: false, liveUpdates: true }
    case 'review':
      return { cursors: true, commentPins: true, arrivalToasts: true, liveUpdates: true }
    case 'edit':
      return { cursors: true, commentPins: true, arrivalToasts: true, liveUpdates: true }
  }
}
