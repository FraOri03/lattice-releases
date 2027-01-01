import { nid } from '@/lib/id'
import { creativeJobs } from '../../../perf/jobs'

/**
 * What is made in the background (30.14): lighter copies of films, and pictures
 * along them. One thing at a time, the most wanted first, and none of it while
 * something plays or a film is written: it is there to make those quicker, not to
 * share their machine.
 *
 * It belongs to the page and not to a panel or a project: another environment may
 * be opened meanwhile, and it goes on.
 */

export type WorkKind = 'proxy' | 'strip'
/** The larger goes first. */
const WANTED: Readonly<Record<WorkKind, number>> = { strip: 2, proxy: 1 }

export interface WorkItem {
  id: string
  /** What it is of: the same is never asked for twice at once. */
  key: string
  kind: WorkKind
  name: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
  /** 0 to 1. */
  part: number
  error: string
}

export interface WorkContext {
  signal: AbortSignal
  onProgress(part: number): void
  /** Waits while something else needs the machine, and throws once it is called off. */
  turn(): Promise<void>
}
type Run = (c: WorkContext) => Promise<void>
interface Going {
  run: Run
  abort: AbortController
  done: (ok: boolean) => void
  quiet: boolean
}

/** Of what is over, how many are still told. */
const TOLD = 20
const pending = (x: WorkItem) => x.state === 'waiting' || x.state === 'running'

export class BackgroundWork {
  items: readonly WorkItem[] = []
  private readonly going = new Map<string, Going>()
  private readonly listeners = new Set<() => void>()
  private readonly holds = new Set<unknown>()
  /** Told when nobody holds it any more, or when what waits may have been called off. */
  private stalled: (() => void)[] = []
  private busy = false

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  private set(items: readonly WorkItem[]): void {
    this.items = items
    for (const fn of [...this.listeners]) fn()
  }
  private change(id: string, to: Partial<WorkItem>): void {
    this.set(this.items.map((x) => (x.id === id ? { ...x, ...to } : x)))
  }

  /** Have something made. `quiet`: not told in the list once it is done. Resolves to whether it was. */
  add(what: { key: string; kind: WorkKind; name: string; quiet?: boolean }, run: Run): Promise<boolean> {
    if (this.items.some((x) => x.key === what.key && pending(x))) return Promise.resolve(false)
    const id = nid('work')
    const { key, kind, name } = what
    const made = new Promise<boolean>((done) => this.going.set(id, { run, abort: new AbortController(), done, quiet: !!what.quiet }))
    // asked for again, how it ended the last time is no longer of interest
    this.set([...this.items.filter((x) => x.key !== key), { id, key, kind, name, state: 'waiting', part: 0, error: '' }])
    void this.next()
    return made
  }

  private async next(): Promise<void> {
    if (this.busy || this.holds.size) return
    const [item] = this.items.filter((x) => x.state === 'waiting').sort((a, b) => WANTED[b.kind] - WANTED[a.kind])
    if (!item) return
    this.busy = true
    const { run, abort } = this.going.get(item.id)!
    this.change(item.id, { state: 'running' })
    // the suite's own list of jobs has it too, for whoever asks there what is under way
    const job = await creativeJobs.run({ labelKey: `flux.working.kinds.${item.kind}`, modeId: 'flux' }, async ({ report, signal }) => {
      signal.addEventListener('abort', () => this.cancel(item.id))
      let said = 0
      await run({
        signal: abort.signal,
        turn: () => this.turn(abort.signal),
        onProgress: (part) => {
          if (part - said < 0.01 && part < 1) return
          said = part
          report({ fraction: part })
          this.change(item.id, { part })
        },
      })
      abort.signal.throwIfAborted()
    })
    this.busy = false
    this.finish(item.id, abort.signal.aborted ? 'cancelled' : job.state === 'failed' ? 'failed' : 'done', job.error)
    void this.next()
  }

  private finish(id: string, state: 'done' | 'failed' | 'cancelled', error = ''): void {
    const { done, quiet } = this.going.get(id)!
    this.going.delete(id)
    const items = this.items.map((x) => (x.id === id ? { ...x, state, error: state === 'failed' ? error : '', part: state === 'done' ? 1 : x.part } : x)).filter((x) => x.id !== id || !quiet || state === 'failed')
    const over = items.filter((x) => !pending(x))
    const old = new Set(over.slice(0, Math.max(0, over.length - TOLD)))
    this.set(items.filter((x) => !old.has(x)))
    done(state === 'done')
  }

  private async turn(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    while (this.holds.size) {
      await new Promise<void>((r) => this.stalled.push(r))
      signal.throwIfAborted()
    }
  }
  private wake(): void {
    const { stalled } = this
    this.stalled = []
    for (const go of stalled) go()
  }

  /** Wait, all of it, for as long as somebody needs the machine. */
  hold(who: unknown, on: boolean): void {
    if (on === this.holds.has(who)) return
    if (on) this.holds.add(who)
    else this.holds.delete(who)
    if (!this.holds.size) this.wake(), void this.next()
  }

  cancel(id: string): void {
    const item = this.items.find((x) => x.id === id)
    if (!item || !this.going.has(id)) return
    this.going.get(id)!.abort.abort()
    if (item.state === 'waiting') return this.finish(id, 'cancelled')
    // one that is held is let go, to find that it is over
    this.wake()
  }
  cancelKey(key: string): void {
    for (const x of this.items) if (x.key === key) this.cancel(x.id)
  }
  /** Take what is over off the list. */
  clear(): void {
    this.set(this.items.filter(pending))
  }
}

/** The page's. */
export const fluxWork = new BackgroundWork()
