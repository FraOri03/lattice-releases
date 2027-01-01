import type { CreativeObject, DomainPayload } from './node'

/**
 * Per-object schema versioning (25.4).
 *
 * A document format version answers "can this build open this file". It is the
 * wrong granularity for the thing that actually happens: one object type gains
 * a field. Bumping the *document* version for that invalidates every document
 * of that kind, including the ones with none of those objects in them, and
 * forces a migration pass over data that did not change.
 *
 * So every object carries its own `schema`, and a migration is registered per
 * domain `type`. Loading walks the objects, migrates the ones that are behind,
 * and leaves the rest untouched.
 *
 * ## Unknown future fields are preserved, not dropped
 *
 * The serialisation round trip keeps fields this build does not know about.
 * That is not politeness: it is what makes a document safe to open in an older
 * build that refuses to *write* it, and it is what stops a colleague on last
 * week's deploy from silently stripping the work of a colleague on this
 * week's. The refusal path in `core/persistence` handles the write side; this
 * handles the read side.
 */

/** One step: `from` → `from + 1`, for one domain type. */
export type ObjectMigration = (domain: Record<string, unknown>) => Record<string, unknown>

interface Registered {
  /** The version this build writes for the type. */
  current: number
  /** `steps[n]` migrates a v`n` payload to v`n+1`. */
  steps: Map<number, ObjectMigration>
}

class ObjectVersionRegistry {
  private readonly types = new Map<string, Registered>()

  /** Declare the current version of a domain type, and how to get there. */
  register(type: string, current: number, steps: Record<number, ObjectMigration> = {}): void {
    const map = new Map<number, ObjectMigration>()
    for (const [from, fn] of Object.entries(steps)) map.set(Number(from), fn)
    for (let v = 1; v < current; v++) {
      if (!map.has(v)) {
        throw new Error(`${type}: no migration from object schema v${v} to v${v + 1}`)
      }
    }
    this.types.set(type, { current, steps: map })
  }

  reset(): void {
    this.types.clear()
  }

  currentVersion(type: string): number | undefined {
    return this.types.get(type)?.current
  }

  /**
   * Migrate one object forward. An object from a *newer* build is returned
   * untouched and reported, so the caller can refuse the document rather than
   * quietly saving a downgraded copy of it.
   */
  migrate<D extends DomainPayload>(
    object: CreativeObject<D>,
  ): { object: CreativeObject<D>; ahead: boolean } {
    const reg = this.types.get(object.domain.type)
    if (!reg) return { object, ahead: false }
    if (object.schema > reg.current) return { object, ahead: true }
    if (object.schema === reg.current) return { object, ahead: false }
    let domain = object.domain as unknown as Record<string, unknown>
    for (let v = object.schema; v < reg.current; v++) {
      const step = reg.steps.get(v)
      if (!step) throw new Error(`${object.domain.type}: missing migration v${v}→v${v + 1}`)
      domain = step(domain)
    }
    return {
      object: { ...object, schema: reg.current, domain: domain as unknown as D },
      ahead: false,
    }
  }
}

export const objectVersions = new ObjectVersionRegistry()

/**
 * Migrate a whole set of objects, collecting the ones this build is behind on.
 * A non-empty `ahead` is the object-level half of the "newer than this build"
 * refusal.
 */
export function migrateObjects<D extends DomainPayload>(
  objects: readonly CreativeObject<D>[],
): { objects: CreativeObject<D>[]; ahead: string[] } {
  const out: CreativeObject<D>[] = []
  const ahead: string[] = []
  for (const o of objects) {
    const result = objectVersions.migrate(o)
    if (result.ahead) ahead.push(o.id)
    out.push(result.object)
  }
  return { objects: out, ahead }
}
