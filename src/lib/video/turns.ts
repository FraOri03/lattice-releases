/**
 * How far a piece of work in a worker may go before the page says it can go on
 * (30.14). The page answers in time for the worker never to stand waiting, and by
 * not answering stops it within a few frames: while something plays, or for good.
 */
export const TURNS_AT_ONCE = 4
const AHEAD = 12

export class Turns {
  private taken = 0
  private given = AHEAD
  private wake: (() => void) | null = null
  private over = false

  constructor(private readonly ask: () => void) {}

  /** Before each frame. Throws once it is all called off. */
  async take(): Promise<void> {
    this.taken++
    if (this.taken % TURNS_AT_ONCE === 0) this.ask()
    while (this.taken > this.given && !this.over) await new Promise<void>((r) => (this.wake = r))
    if (this.over) throw new DOMException('Called off', 'AbortError')
  }
  give(): void {
    this.given += TURNS_AT_ONCE
    this.wake?.()
  }
  end(): void {
    this.over = true
    this.wake?.()
  }
}
