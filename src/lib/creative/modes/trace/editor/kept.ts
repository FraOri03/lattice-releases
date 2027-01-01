import { creativeMemory, type MemoryWatch } from '../../../perf/memory'

/**
 * The drawing kept when Trace is left (26.14).
 *
 * The 25.7 budget for switching environments — 400 ms — is "with both
 * documents retained": coming back to Trace from a board must not reopen the
 * drawing, which at the scale target is seconds of reading, parsing and
 * indexing. So the editor of the last drawing is suspended rather than disposed
 * when its environment is left, and the next time Trace is shown for the same
 * project it is resumed. One is kept, for one project; another project,
 * `KEEP_MS` away, or memory running critical lets it go — a whole drawing is
 * the largest thing a tab holds that it can open again.
 */

export interface Keepable {
  suspend(): void | Promise<void>
  resume(): void
  dispose(): void | Promise<void>
  readonly isDisposed: boolean
}

/** How long a drawing is kept once its environment is left. */
export const KEEP_MS = 10 * 60_000

export class KeptEditor<E extends Keepable> {
  private kept: { projectId: string; editor: E; timer: ReturnType<typeof setTimeout>; unrelieve: () => void } | null = null

  constructor(
    private readonly keepMs = KEEP_MS,
    private readonly memory: Pick<MemoryWatch, 'onRelief'> | null = creativeMemory,
  ) {}

  /** The kept editor for `projectId`, resumed — or null, any other one let go. */
  take(projectId: string): E | null {
    const k = this.kept
    if (!k) return null
    this.kept = null
    clearTimeout(k.timer)
    k.unrelieve()
    if (k.projectId === projectId && !k.editor.isDisposed) {
      k.editor.resume()
      return k.editor
    }
    void k.editor.dispose()
    return null
  }

  /** Keep `editor`, suspended, in place of whatever was kept. */
  keep(projectId: string, editor: E): void {
    const previous = this.kept
    if (previous) {
      clearTimeout(previous.timer)
      previous.unrelieve()
      if (previous.editor !== editor) void previous.editor.dispose()
    }
    const timer = setTimeout(() => {
      if (this.kept?.editor !== editor) return
      this.release()
    }, this.keepMs)
    // memory critical: its save is written already (suspended), so it can go
    const unrelieve = this.memory?.onRelief((step) => {
      if (this.kept?.editor === editor && step.actions.includes('drop-every-cache')) this.release()
    }) ?? (() => {})
    this.kept = { projectId, editor, timer, unrelieve }
    void editor.suspend()
  }

  /** Let the kept editor go now — the project closed, the session ended. */
  release(): void {
    const k = this.kept
    this.kept = null
    if (!k) return
    clearTimeout(k.timer)
    k.unrelieve()
    void k.editor.dispose()
  }

  /** What is kept, for a test. */
  get current(): E | null {
    return this.kept?.editor ?? null
  }
}
