/**
 * The creative document lifecycle (25.1).
 *
 * create → open → activate → deactivate → close → dispose, as an explicit
 * machine rather than a set of booleans spread across a store.
 *
 * The state that matters is the one in the middle. #98 promises that switching
 * environments **does not destroy state**: leave Trace for Folio and come back,
 * and the drawing, the selection, the undo stack and the viewport are where
 * you left them. That promise is the difference between `deactivated` and
 * `closed`, and writing it as a machine is what stops the four environments
 * each deciding for themselves which one a mode switch performs.
 *
 * ```
 *            create            open             activate
 *   (none) ─────────▶ closed ───────▶ opened ──────────────▶ active
 *                       ▲               ▲   ◀──────────────  │
 *                       │               │     deactivate     │
 *                       │  close        └────────────────────┘
 *                       └──────────────────────────────────┘
 *                                                  dispose
 *                                     closed ───────────────▶ disposed
 * ```
 *
 * What survives `deactivate`: the payload, the selection, the undo stack, the
 * viewport, the tool state, the panel layout. What must be released: GPU
 * textures, worker sessions, decoded media and anything else whose cost is
 * proportional to being on screen. A deactivated document is cheap to hold and
 * instant to return to; that is the contract, and 25.7 measures it.
 */

export type CreativeLifecycleState = 'closed' | 'opened' | 'active' | 'disposed'

export type CreativeLifecycleEvent =
  | 'open'
  | 'activate'
  | 'deactivate'
  | 'close'
  | 'dispose'

/**
 * Legal transitions. Everything absent is illegal and throws, because the
 * failure this prevents — reopening a disposed document onto released GPU
 * resources — is not one a caller can recover from after the fact.
 */
const TRANSITIONS: Record<
  CreativeLifecycleState,
  Partial<Record<CreativeLifecycleEvent, CreativeLifecycleState>>
> = {
  closed: { open: 'opened', dispose: 'disposed' },
  opened: { activate: 'active', close: 'closed', dispose: 'disposed' },
  // `activate` on an already-active document is a no-op rather than an error:
  // the shell re-activates on every render of the mode switcher, and a machine
  // that throws on an idempotent call is a machine callers wrap in a guard.
  active: { activate: 'active', deactivate: 'opened', close: 'closed', dispose: 'disposed' },
  disposed: {},
}

export class IllegalLifecycleTransition extends Error {
  constructor(
    readonly from: CreativeLifecycleState,
    readonly event: CreativeLifecycleEvent,
  ) {
    super(`creative document cannot ${event} while ${from}`)
    this.name = 'IllegalLifecycleTransition'
  }
}

/** The state after `event`, or `null` if the transition is not legal. */
export function nextLifecycleState(
  from: CreativeLifecycleState,
  event: CreativeLifecycleEvent,
): CreativeLifecycleState | null {
  return TRANSITIONS[from][event] ?? null
}

/** The state after `event`, throwing on an illegal one. */
export function applyLifecycle(
  from: CreativeLifecycleState,
  event: CreativeLifecycleEvent,
): CreativeLifecycleState {
  const to = nextLifecycleState(from, event)
  if (!to) throw new IllegalLifecycleTransition(from, event)
  return to
}

/** Is the document holding on-screen resources (textures, workers, decoders)? */
export function holdsRenderResources(state: CreativeLifecycleState): boolean {
  return state === 'active'
}

/** Is the payload still in memory and instantly returnable to (see #98)? */
export function retainsPayload(state: CreativeLifecycleState): boolean {
  return state === 'opened' || state === 'active'
}
