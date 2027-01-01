import { useEffect, useId, useState } from 'react'
import { threeViewerBudget } from './viewerBudget'

/**
 * useViewerSlot — while `want` is true, hold one of the global 3D-viewer
 * budget slots (PERF-2, item 4). Returns whether a slot is currently held;
 * a viewer that can't get one shows a paused placeholder instead of spinning
 * up another WebGL context. Re-tries automatically when a slot frees up, and
 * always releases on unmount.
 *
 * The slot is keyed on this hook's instance, not on `label`. The data model
 * lets one asset appear in several places at once — "a card is a
 * reference to an entity, not a copy of it" — and each of those places is
 * its own WebGL context. Keying on the asset let a second viewer render
 * outside the budget, and let the first one's unmount free a slot the second
 * still needed. `label` is what is being shown, carried for diagnostics only.
 */
export function useViewerSlot(label: string, want: boolean): boolean {
  const key = useId()
  const [held, setHeld] = useState(false)

  useEffect(() => {
    if (!want) {
      threeViewerBudget.release(key)
      setHeld(false)
      return
    }
    const tryAcquire = () => setHeld(threeViewerBudget.acquire(key, label))
    tryAcquire()
    const unsub = threeViewerBudget.subscribe(tryAcquire)
    return () => {
      unsub()
      threeViewerBudget.release(key)
    }
  }, [key, label, want])

  return held
}
