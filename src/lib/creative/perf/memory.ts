/**
 * Memory budgets, eviction and pressure (25.7).
 *
 * ## Degrade visibly, never crash silently
 *
 * The rule for this whole module. Under pressure the app drops caches, then
 * drops resolution, then says so — and it says so in the status bar, because
 * `docs/limitations.md` commits the app to being honest about resources as
 * well as about features. A tab that dies with unsaved work because a cache
 * grew without a ceiling is the failure this exists to prevent.
 *
 * ## An LRU with a cost, not a count
 *
 * Entries are evicted by **bytes**, not by number, because the things a
 * creative environment caches differ by four orders of magnitude: a thumbnail
 * is kilobytes and a tile is megabytes. A count-based cache holding a hundred
 * entries is either wasteful or useless depending on which of those it holds.
 *
 * ## Pinning
 *
 * A pinned entry is never evicted. Exactly one thing is allowed to be pinned:
 * what is on screen right now. Everything else — including the tile the user
 * looked at a second ago — is evictable, because a cache whose owner can pin
 * arbitrarily is a cache with no ceiling.
 */

export interface MemoryBudget {
  /** Total bytes the creative surface may hold in caches. */
  totalBytes: number
  /** Bytes reserved for GPU textures inside that total. */
  textureBytes: number
  /** Bytes the undo stack may hold. */
  historyBytes: number
}

/**
 * The default budget. Conservative on purpose: it is sized for a laptop with
 * other tabs open rather than for the machine the feature is developed on,
 * which is the machine every performance assumption is accidentally made for.
 */
export const DEFAULT_MEMORY_BUDGET: MemoryBudget = {
  totalBytes: 512 * 1024 * 1024,
  textureBytes: 256 * 1024 * 1024,
  historyBytes: 64 * 1024 * 1024,
}

export type MemoryPressure = 'normal' | 'elevated' | 'critical'

export function pressureFrom(used: number, budget: number): MemoryPressure {
  const ratio = budget <= 0 ? 0 : used / budget
  if (ratio >= 0.95) return 'critical'
  if (ratio >= 0.8) return 'elevated'
  return 'normal'
}

export interface CacheEntry<T> {
  key: string
  value: T
  bytes: number
  pinned: boolean
  lastUsed: number
}

/**
 * A byte-budgeted LRU. `dispose` is called for everything evicted, because the
 * things this holds — `ImageBitmap`, GPU textures, object URLs — are not
 * reclaimed by dropping a reference.
 */
export class BudgetedCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>()
  private clock = 0
  /**
   * The running total, maintained rather than recomputed (34.7, #410).
   *
   * `usedBytes` used to walk every entry, and `evict` asked for it once to
   * decide and then again per candidate inside its loop — so `set`, which
   * calls `evict` every time, was O(n) in the size of the cache and filling
   * one was quadratic: 3 ms for 1 000 entries and 336 ms for 20 000, well
   * under budget with nothing ever evicted. That is the same shape, one
   * directory away, as the object-tree scan `fc7e895` replaced with an index.
   *
   * Every mutation below is responsible for keeping this in step, which is
   * the cost of the change: `scale.test.ts` holds it to a ceiling, and
   * `usedBytes` is asserted against the entries after each of them.
   */
  private used = 0

  constructor(
    private budgetBytes: number,
    private readonly dispose: (value: T) => void = () => {},
  ) {}

  get usedBytes(): number {
    return this.used
  }

  get size(): number {
    return this.entries.size
  }

  get pressure(): MemoryPressure {
    return pressureFrom(this.usedBytes, this.budgetBytes)
  }

  setBudget(bytes: number): void {
    this.budgetBytes = bytes
    this.evict()
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    entry.lastUsed = ++this.clock
    return entry.value
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  set(key: string, value: T, bytes: number, pinned = false): void {
    const existing = this.entries.get(key)
    if (existing) {
      // only when it is a DIFFERENT object (34.7, #410). Re-setting a key with
      // the same value — a re-render, a corrected byte estimate, a re-pin
      // through `set` — used to `close()` the bitmap it was about to store and
      // then hand that closed bitmap to the next `get`. The symptom is a tile
      // that renders blank with no error, which is the exact failure this
      // module's first line says it exists to prevent.
      if (existing.value !== value) this.dispose(existing.value)
      this.used -= existing.bytes
    }
    this.entries.set(key, { key, value, bytes, pinned, lastUsed: ++this.clock })
    this.used += bytes
    this.evict()
  }

  pin(key: string, pinned: boolean): void {
    const entry = this.entries.get(key)
    if (entry) entry.pinned = pinned
  }

  delete(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.dispose(entry.value)
    this.entries.delete(key)
    this.used -= entry.bytes
  }

  clear(): void {
    for (const entry of this.entries.values()) this.dispose(entry.value)
    this.entries.clear()
    this.used = 0
  }

  /**
   * Evict least-recently-used unpinned entries until the budget is met.
   * Returns the keys dropped, so a caller can report what it lost rather than
   * discovering later that a render came back blank.
   */
  evict(): string[] {
    const dropped: string[] = []
    // the early return is what makes `set` cheap in the common case, and it is
    // only cheap because `used` is a field rather than a walk (34.7, #410)
    if (this.used <= this.budgetBytes) return dropped
    const candidates = [...this.entries.values()]
      .filter((e) => !e.pinned)
      .sort((a, b) => a.lastUsed - b.lastUsed)
    for (const entry of candidates) {
      if (this.used <= this.budgetBytes) break
      this.dispose(entry.value)
      this.entries.delete(entry.key)
      this.used -= entry.bytes
      dropped.push(entry.key)
    }
    return dropped
  }
}

/**
 * What to do at each pressure level. Written as data so the same policy
 * applies in every environment and so the escalation is legible in one place.
 */
export interface DegradationStep {
  pressure: MemoryPressure
  /** i18n key for what the user is told, or undefined for a silent step. */
  noticeKey?: string
  actions: readonly string[]
}

export const DEGRADATION: readonly DegradationStep[] = [
  { pressure: 'normal', actions: [] },
  {
    pressure: 'elevated',
    actions: ['drop-thumbnail-cache', 'drop-offscreen-tiles', 'halve-preview-resolution'],
  },
  {
    pressure: 'critical',
    // its own words (26.14): this used to point at the storage-full sentence, which is another failure
    noticeKey: 'creative.status.memoryLowHint',
    actions: [
      'drop-every-cache',
      'trim-undo-history',
      'render-at-preview-resolution',
      'refuse-new-background-jobs',
    ],
  },
]

export function degradationFor(pressure: MemoryPressure): DegradationStep {
  return DEGRADATION.find((d) => d.pressure === pressure) ?? DEGRADATION[0]
}

/**
 * An allocation that failed (26.14) — a GPU that could not find the memory for
 * a render target, say. Raised where it happens, so the work can be tried
 * again once everything that can be made again has been let go.
 */
export class OutOfMemoryError extends Error {
  constructor(message = 'out of memory') {
    super(message)
    this.name = 'OutOfMemoryError'
  }
}

/**
 * Is this the failure of an allocation? An `OutOfMemoryError`, or what an
 * engine throws when the memory for an array buffer cannot be had ("Array
 * buffer allocation failed", "out of memory"). An array of a nonsensical
 * length is a bug, not pressure, and is not dressed up as one.
 */
export function isOutOfMemory(error: unknown): boolean {
  const named = error as { name?: unknown; message?: unknown } | null
  if (error instanceof OutOfMemoryError || named?.name === 'OutOfMemoryError') return true
  return (
    (error instanceof RangeError || named?.name === 'InternalError') &&
    typeof named?.message === 'string' &&
    /allocation failed|out of memory|allocation size overflow/i.test(named.message)
  )
}

/** A reading: how much is used, of how much there is. */
export interface MemorySample {
  used: number
  budget: number
}

export type MemorySource = () => MemorySample | null

/**
 * The JavaScript heap, where the browser says (Chromium's `performance.memory`):
 * what is used of the most the tab may have. Elsewhere there is no reading,
 * and pressure is known by an environment's own accounting and by the
 * allocations that fail.
 */
export function heapSample(perf: unknown = globalThis.performance): MemorySample | null {
  const m = (perf as { memory?: { usedJSHeapSize?: unknown; jsHeapSizeLimit?: unknown } } | undefined)?.memory
  const used = m?.usedJSHeapSize
  const limit = m?.jsHeapSizeLimit
  return typeof used === 'number' && typeof limit === 'number' && limit > 0 ? { used, budget: limit } : null
}

const RANK: Record<MemoryPressure, number> = { normal: 0, elevated: 1, critical: 2 }

/**
 * The degradation policy, applied (26.14). Until then `DEGRADATION` was data
 * nothing read, and a tab running out of memory simply died.
 *
 * Readings come from sources — the heap, an environment's own accounting — or
 * are reported: an allocation that failed reports `critical`. Above normal,
 * every relief registered runs with that level's step, when the level is
 * reached and again at each reading while it lasts, since what was let go is
 * made again as the work goes on. The level rises at once and falls only
 * after `settle` calmer readings in a row, so it does not flicker on a heap
 * that breathes. While it is critical the status bar says so (`core.memory`),
 * in the step's words.
 */
export class MemoryWatch {
  private level: MemoryPressure = 'normal'
  private calmer = 0
  private readonly sources = new Set<MemorySource>()
  private readonly reliefs = new Set<(step: DegradationStep) => void>()
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setInterval> | null = null
  private watchers = 0

  constructor(
    sources: readonly MemorySource[] = [],
    private readonly settle = 3,
  ) {
    for (const s of sources) this.sources.add(s)
  }

  get pressure(): MemoryPressure {
    return this.level
  }

  /** What the level asks for: its step of the policy. */
  get step(): DegradationStep {
    return degradationFor(this.level)
  }

  addSource(source: MemorySource): () => void {
    this.sources.add(source)
    return () => void this.sources.delete(source)
  }

  /** Run `relief` with the step of a level above normal, as it is reached and while it lasts. */
  onRelief(relief: (step: DegradationStep) => void): () => void {
    this.reliefs.add(relief)
    return () => void this.reliefs.delete(relief)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Read every source, and act on the worst reading. */
  sample(): MemoryPressure {
    let worst: MemoryPressure = 'normal'
    for (const source of this.sources) {
      const reading = source()
      if (!reading) continue
      const p = pressureFrom(reading.used, reading.budget)
      if (RANK[p] > RANK[worst]) worst = p
    }
    return this.report(worst)
  }

  /** A reading from outside the sources: an allocation that failed is `critical`, at once. */
  report(pressure: MemoryPressure): MemoryPressure {
    const before = this.level
    if (RANK[pressure] > RANK[this.level]) {
      this.level = pressure
      this.calmer = 0
    } else if (RANK[pressure] < RANK[this.level]) {
      if (++this.calmer >= this.settle) {
        this.level = pressure
        this.calmer = 0
      }
    } else {
      this.calmer = 0
    }
    if (this.level !== 'normal') {
      const step = this.step
      for (const relief of [...this.reliefs]) relief(step)
    }
    if (this.level !== before) for (const listener of [...this.listeners]) listener()
    return this.level
  }

  /** Sample every `intervalMs` while anything watches; the function returned stops this watcher. */
  watch(intervalMs = 5000): () => void {
    this.watchers++
    this.timer ??= setInterval(() => this.sample(), intervalMs)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      if (--this.watchers === 0 && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }
  }

  /** Back to normal, for a test. */
  reset(): void {
    const changed = this.level !== 'normal'
    this.level = 'normal'
    this.calmer = 0
    if (changed) for (const listener of [...this.listeners]) listener()
  }
}

/** The window's watch: one policy for every environment, the heap its first source. */
export const creativeMemory = new MemoryWatch([() => heapSample()])
