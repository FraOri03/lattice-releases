/**
 * A chunk that does not load, and the reload that brings it back.
 *
 * Every view past the first load is a chunk fetched when it is first opened:
 * the creative shell, each environment, the graph. Two things make that fetch
 * fail on a deployment that is itself fine:
 *
 * - **the page is older than the deployment.** A chunk that imports the entry
 *   names it by its hash, so a deployment that changes the entry renames all of
 *   those, and a tab opened before it asks for names that are gone;
 * - **the browser keeps a wrong answer under a right name.** Until 2026-11-20
 *   `vercel.json` answered any missing `/assets/` path with `index.html`, under
 *   the year of `immutable` every asset carries. A request that reached the
 *   deployment before its files did — a deployment being promoted — stored that
 *   HTML under the name of a chunk that exists a moment later, and no reload
 *   asks again: not "Reload the page", not Ctrl+Shift+R. That day the four
 *   chunks the creative shell imports were stored as HTML in the owner's
 *   browser, and Trace and Forge both stopped until the cache was emptied.
 *
 * `vercel.json` now answers a missing asset with a 404 (see
 * `src/lib/security/headers.test.ts`), but a 404 carries the same header, and
 * the browsers that already hold a wrong answer keep it. So the cure lives
 * here: walk the failed module's static imports with `fetch(…, { cache:
 * 'reload' })`, which goes to the network and stores what comes back — the
 * entry the module loader reads next — and then reload, because the page's own
 * module map remembers the failure and `React.lazy` keeps the rejected promise.
 *
 * The walk never reloads by itself: a reload is what the person asked for when
 * they pressed the button, and doing it unasked would drop a call or an edit in
 * another pane. Offline, it does not reload at all — that would trade a stopped
 * view for no page.
 */

/** The messages a failed `import()` or Vite's CSS preload carries, in Chromium, Firefox and Safari. */
const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : ''

/** Whether `error` is a chunk that did not load, rather than code that threw. */
export function isChunkLoadError(error: unknown): boolean {
  return CHUNK_ERROR.test(messageOf(error))
}

/**
 * The module the message names, absolute. Chromium and Firefox name it, Vite's
 * CSS preload names it by path, Safari names nothing.
 */
export function failedModuleUrl(error: unknown, base: string): string | null {
  const match = /(?:https?:\/\/|\/)[^\s'"()]+?\.(?:m?js|css)(?=[\s'"()]|$)/.exec(messageOf(error))
  if (!match) return null
  try {
    return new URL(match[0], base).href
  } catch {
    return null
  }
}

/**
 * The relative specifiers a module imports statically: `import"./a.js"`,
 * `import{x}from"./b.js"`, `export*from"./c.js"`, minified or not. Dynamic
 * `import("./d.js")` is not one — that chunk loads when it is asked for, and
 * is mended then if it has to be.
 */
export function staticImportsOf(source: string): string[] {
  const found = new Set<string>()
  for (const match of source.matchAll(/\b(?:from|import)\s*(["'])(\.\.?\/[^"']+)\1/g)) {
    found.add(match[2])
  }
  return [...found]
}

export interface RefreshResult {
  /** Fetched again and of the right type: what the next load will find. */
  refreshed: string[]
  /** Not on the server, or not code there: the page is older than the deployment. */
  missing: string[]
  /** The network did not answer: a reload now would lose the page. */
  offline: boolean
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>

const expectedType = (url: string) => (new URL(url).pathname.endsWith('.css') ? /css/i : /javascript|ecmascript/i)

/**
 * Fetch `root` and everything it imports statically from the network, storing
 * each answer in the HTTP cache in place of whatever was there. `skip` is what
 * must not be fetched again (the entry, already running); `limit` bounds a
 * graph that is never more than a few dozen files.
 */
export async function refreshModuleGraph(
  root: string,
  options: { fetch?: FetchLike; skip?: ReadonlySet<string>; limit?: number } = {},
): Promise<RefreshResult> {
  const get: FetchLike = options.fetch ?? ((url, init) => fetch(url, init))
  const skip = options.skip ?? new Set<string>()
  const limit = options.limit ?? 200
  const origin = new URL(root).origin
  const result: RefreshResult = { refreshed: [], missing: [], offline: false }
  const seen = new Set<string>([root])
  let level = [root]
  while (level.length > 0 && !result.offline) {
    const next: string[] = []
    await Promise.all(
      level.map(async (url) => {
        let response: Response
        let source = ''
        try {
          response = await get(url, { cache: 'reload', credentials: 'same-origin' })
          // the body is read to the end either way: an entry is only stored once it is
          if (response.ok) source = await response.text()
        } catch {
          result.offline = true
          return
        }
        if (!response.ok || !expectedType(url).test(response.headers.get('content-type') ?? '')) {
          result.missing.push(url)
          return
        }
        result.refreshed.push(url)
        if (new URL(url).pathname.endsWith('.css')) return
        for (const specifier of staticImportsOf(source)) {
          const dependency = new URL(specifier, url).href
          if (new URL(dependency).origin !== origin || seen.has(dependency) || skip.has(dependency)) continue
          if (seen.size >= limit) break
          seen.add(dependency)
          next.push(dependency)
        }
      }),
    )
    level = next
  }
  return result
}

/** The page's own entry modules: running already, and the largest files there are. */
function entryScripts(doc: Document): Set<string> {
  return new Set(
    [...doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map((script) => script.src),
  )
}

export type ChunkRecovery = 'reloading' | 'offline'

/**
 * Mend what the failed module needs, then reload. Returns `'offline'` without
 * reloading when the network does not answer.
 */
export async function reloadAfterChunkError(
  error: unknown,
  env: { fetch?: FetchLike; reload?: () => void; online?: boolean; doc?: Document; base?: string } = {},
): Promise<ChunkRecovery> {
  const online = env.online ?? (typeof navigator === 'undefined' ? true : navigator.onLine)
  if (!online) return 'offline'
  const doc = env.doc ?? document
  const url = failedModuleUrl(error, env.base ?? doc.baseURI)
  if (url) {
    const { offline } = await refreshModuleGraph(url, { fetch: env.fetch, skip: entryScripts(doc) })
    if (offline) return 'offline'
  }
  ;(env.reload ?? (() => window.location.reload()))()
  return 'reloading'
}
