import type { Catalog } from '@/lib/i18n'

/**
 * Resolving a terminology key (25.3).
 *
 * Everything registered in the Creative Core names a **key**, never a word:
 * `creative.tool.eyedropper`, not `'Eyedropper'`. That is the mechanism that
 * makes the shared vocabulary shared — one key read by four environments
 * cannot become a Picker in one of them — and it is also what makes the whole
 * suite translatable by construction rather than by a later pass.
 *
 * The cost is that a registry entry holds a dotted path and something has to
 * walk it. This is that something, and it is deliberately strict: a key that
 * does not resolve throws in development and returns the key itself in
 * production. A missing string that renders as `creative.tool.eyedropper` is
 * ugly and obvious; one that renders as an empty span is invisible and ships.
 */

export class UnknownTerminologyKey extends Error {
  constructor(key: string) {
    super(`no creative terminology for ${key}`)
    this.name = 'UnknownTerminologyKey'
  }
}

const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV

/**
 * Catalogues an environment contributes when it loads (26.1).
 *
 * The shared vocabulary lives in the app catalogue and ships in the first
 * load, which is right: the switcher, the shell and the twelve shared tools
 * need it before anything else. An environment's own words — Trace's pen, its
 * pathfinder, its appearance stack — are needed by nobody until that
 * environment opens, and at the size a real editor's copy reaches, putting
 * them in the first load is exactly the regression `npm run check:bundle`
 * exists to refuse (25.7: "every creative engine is a lazy chunk").
 *
 * So an environment registers its catalogue, per locale, under its own
 * top-level namespace, from inside its own chunk. The key space is still one
 * space — `trace.tool.pen` resolves through `creativeText` exactly like
 * `creative.tool.select` — and the rule that every registered key resolves in
 * **both** catalogues is still checked, by the environment's own test, against
 * what it registered here.
 *
 * Keyed by the base catalogue *object*, so a locale switch — which swaps the
 * object `useI18n` returns — switches the extension with it, and nothing here
 * has to know what a locale is called.
 */
const EXTENSIONS = new WeakMap<object, Map<string, Record<string, unknown>>>()

export function extendCreativeCatalogue(
  base: object,
  namespace: string,
  strings: object,
): void {
  let byNamespace = EXTENSIONS.get(base)
  if (!byNamespace) {
    byNamespace = new Map()
    EXTENSIONS.set(base, byNamespace)
  }
  byNamespace.set(namespace, strings as Record<string, unknown>)
}

/** The strings an environment registered for this catalogue, if it has. */
export function catalogueExtension<T = Record<string, unknown>>(base: object, namespace: string): T | undefined {
  return EXTENSIONS.get(base)?.get(namespace) as T | undefined
}

function resolve(catalog: Catalog, key: string): unknown {
  const parts = key.split('.')
  let node: unknown = catalog
  for (const part of parts) {
    if (!node || typeof node !== 'object') {
      node = undefined
      break
    }
    node = (node as Record<string, unknown>)[part]
  }
  if (node !== undefined) return node
  const extension = EXTENSIONS.get(catalog)?.get(parts[0])
  if (!extension) return undefined
  node = extension
  for (const part of parts.slice(1)) {
    if (!node || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node
}

/**
 * Look up a dotted key in the active catalogue.
 *
 * Only string leaves resolve. A key that lands on a function — the catalogue
 * has plenty, for interpolated sentences — is a caller mistake rather than a
 * missing translation, so it is reported the same way an absent key is.
 */
export function creativeText(catalog: Catalog, key: string): string {
  const node = resolve(catalog, key)
  if (typeof node === 'string') return node
  if (DEV) throw new UnknownTerminologyKey(key)
  return key
}

/**
 * An interpolated sentence by key (26.12): what a fidelity note or an import
 * note says, given its count and values. Falls back to the key, as an
 * unknown string key does, so a note is never silently empty.
 */
export function creativeSentence(catalog: Catalog, key: string, count: number, values: Record<string, string | number> = {}): string {
  const node = resolve(catalog, key)
  if (typeof node === 'function') return String((node as (n: number, v: Record<string, string | number>) => unknown)(count, values))
  if (typeof node === 'string') return node
  if (DEV) throw new UnknownTerminologyKey(key)
  return key
}

/** Does a sentence key resolve to a sentence? The fidelity table's test asks it of every note. */
export function hasSentence(catalog: Catalog, key: string): boolean {
  return typeof resolve(catalog, key) === 'function'
}

/** Does the key resolve? Used by the terminology test over every registration. */
export function hasTerminology(catalog: Catalog, key: string): boolean {
  return typeof resolve(catalog, key) === 'string'
}
