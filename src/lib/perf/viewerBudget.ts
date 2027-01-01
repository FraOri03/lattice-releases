/**
 * ViewerBudget — caps how many 3D viewers are live at once (PERF-2, item 4).
 *
 * Off-screen viewers already pause themselves; this additionally bounds the
 * number of *simultaneously on-screen* WebGL scenes so a dense board can
 * never spin up dozens of renderers. It is a tiny observable so components
 * re-try for a slot when one frees up. Pure (no React) → unit-testable.
 *
 * A slot key identifies a **viewer**, not what it is showing. Keying on the
 * asset made `acquire` answer `true` to a second holder without growing
 * `active`, so four assets shown twice each were eight contexts under a
 * budget that reported four — and the first of the two to unmount
 * released the slot out from under the other. `label` carries the asset for
 * diagnostics; it is never the key.
 */
export class ViewerBudget {
  private active = new Map<string, string>()
  private listeners = new Set<() => void>()

  constructor(public readonly max: number) {}

  /**
   * Take a slot for `key`; idempotent for a key that already holds one.
   * `key` must be per viewer instance -- two viewers of one asset need two
   * slots. `label` is for diagnostics only.
   */
  acquire(key: string, label = key): boolean {
    if (this.active.has(key)) return true
    if (this.active.size >= this.max) return false
    this.active.set(key, label)
    this.emit()
    return true
  }

  release(key: string): void {
    if (this.active.delete(key)) this.emit()
  }

  has(key: string): boolean {
    return this.active.has(key)
  }

  /** What the live slots are showing, for diagnostics. */
  labels(): string[] {
    return [...this.active.values()]
  }

  get size(): number {
    return this.active.size
  }

  /** Notified when a slot is taken or freed (waiters re-try acquire). */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn()
  }
}

/** App-wide budget: at most 4 live 3D scenes at any moment. */
export const threeViewerBudget = new ViewerBudget(4)
