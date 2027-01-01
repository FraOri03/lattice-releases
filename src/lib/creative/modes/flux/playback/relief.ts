import type { DegradationStep } from '../../../perf/memory'
import { fluxTwins } from '../twins/pictures'
import { fluxFrames } from './frames'
import { fluxRendered } from './rendered'

/** Give memory back when the page is short of it (30.16): pictures are read again, and what is drawn ahead goes first. */
export function relieve(step: DegradationStep): void {
  const all = step.actions.includes('drop-every-cache')
  if (all || step.actions.includes('drop-offscreen-tiles')) fluxRendered.clear()
  if (!all) return
  fluxFrames.clear()
  fluxTwins.clear()
}
