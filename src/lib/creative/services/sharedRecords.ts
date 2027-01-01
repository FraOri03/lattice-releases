import type * as Y from 'yjs'

/**
 * A document's structure, shared field by field (45.1).
 *
 * For an environment whose document is small structured data — layers,
 * materials, frames, clips — and whose bulk is content named by its hash. The
 * environment flattens its payload into **records**, a key for every field two
 * people may change without meaning the same thing; the keys are the merge
 * policy. Different records merge; one record is the last writer's, whole.
 *
 * Only what a change altered is written, so what somebody else did meanwhile to
 * another field stays. What concurrency can leave that no single person would —
 * a layer in a group just deleted — the environment repairs when it reads, by
 * the same rule everywhere; a repair is never written back.
 */
export type Records = ReadonlyMap<string, unknown>

export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x).filter((k) => x[k] !== undefined)
  return keys.length === Object.keys(y).filter((k) => y[k] !== undefined).length && keys.every((k) => sameValue(x[k], y[k]))
}

/** The keys whose value is not the same on both sides. */
export function changedKeys(from: Records, to: Records): string[] {
  const out: string[] = []
  for (const [key, value] of to) if (!from.has(key) || !sameValue(from.get(key), value)) out.push(key)
  for (const key of from.keys()) if (!to.has(key)) out.push(key)
  return out
}

/** `now`, with what changed between `from` and `to` done to it. */
export function carryOver(now: Records, from: Records, to: Records): Map<string, unknown> {
  const out = new Map(now)
  for (const key of changedKeys(from, to)) {
    if (to.has(key)) out.set(key, to.get(key))
    else out.delete(key)
  }
  return out
}

export class SharedRecords {
  private readonly map: Y.Map<unknown>
  private readonly listeners = new Set<(keys: ReadonlySet<string>) => void>()

  /** `origin`: what this session's own changes are told apart by. */
  constructor(
    private readonly doc: Y.Doc,
    name: string,
    private readonly origin: object,
  ) {
    // a root type, never one made on first use inside another: two people doing that lose one's work
    this.map = doc.getMap(name)
    this.map.observe(this.observer)
  }

  private readonly observer = (event: Y.YMapEvent<unknown>, tr: Y.Transaction): void => {
    if (tr.origin === this.origin) return
    for (const fn of [...this.listeners]) fn(event.keysChanged)
  }

  get isEmpty(): boolean {
    return this.map.size === 0
  }

  read(): Map<string, unknown> {
    return new Map(this.map.entries())
  }

  /** Write what changed between the two; all of `to` when `from` is null. Returns the keys written. */
  write(from: Records | null, to: Records): string[] {
    const keys = from ? changedKeys(from, to) : [...to.keys()]
    if (!keys.length) return keys
    this.doc.transact(() => {
      for (const key of keys) {
        if (!to.has(key)) this.map.delete(key)
        // Yjs keeps the object it is given: a copy, so nothing here changes it later
        else this.map.set(key, structuredClone(to.get(key)))
      }
    }, this.origin)
    return keys
  }

  onRemote(fn: (keys: ReadonlySet<string>) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  destroy(): void {
    this.map.unobserve(this.observer)
    this.listeners.clear()
  }
}
