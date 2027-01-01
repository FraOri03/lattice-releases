/**
 * A link to what is on screen, for somebody or for an AI client (44.7).
 *
 * It is the address the app already has (`navUrl.ts`) with two more words:
 * `at`, the page being worked on (a slide, a tab of a sheet), and `n`, what is
 * selected on it. A browser opens it, and the MCP tool `open_link` reads it.
 *
 * Imported by a server function too, so it imports nothing.
 */

export interface LinkPart {
  /** The slide, the sheet's tab: the part of the document in view. */
  at?: string
  /** What is selected there: ids, or a range such as `B2:C5` or `L10-L20`. */
  items: string[]
}

/** Past this a link is too long to paste anywhere, and to be worth reading. */
export const LINK_ITEMS = 50

/** The address with a part of the document added to it. */
export function linkWithPart(url: string, part: LinkPart | null): string {
  // a comma is what separates them, and no id Lattice makes has one
  const items = (part?.items ?? []).filter((i) => i && !i.includes(',')).slice(0, LINK_ITEMS)
  const more = [
    ...(part?.at ? [`at=${encodeURIComponent(part.at)}`] : []),
    // `:` is allowed in a query, and a range reads better with it
    ...(items.length ? [`n=${items.map((i) => encodeURIComponent(i).replace(/%3A/g, ':')).join(',')}`] : []),
  ]
  return more.length ? `${url}${url.includes('?') ? '&' : '?'}${more.join('&')}` : url
}

export interface McpLink extends LinkPart {
  /** Without its type's prefix, as the address writes it: see {@link idsOf}. */
  project: string
  mode: string
  /** What is open: `present`, `drawing`, `doc`… or `board`. Null for a view that opens nothing. */
  kind: string | null
  id: string | null
}

/** What a link says, or null when it is not one to a place in a project. */
export function readMcpLink(link: string): McpLink | null {
  let q: URLSearchParams
  try {
    q = new URL(link.trim()).searchParams
  } catch {
    return null
  }
  const project = q.get('p')
  if (!project) return null
  const mode = q.get('m') ?? 'board'
  const e = q.get('e') ?? ''
  const dot = e.indexOf('.')
  const board = q.get('b')
  const [kind, id] = dot > 0 ? [e.slice(0, dot), e.slice(dot + 1)] : board ? ['board', board] : [null, null]
  const at = q.get('at')
  const items = (q.get('n') ?? '').split(',').filter(Boolean).slice(0, LINK_ITEMS)
  return { project, mode, kind, id, ...(at ? { at } : {}), items }
}

/** The ids a word of an address may stand for: with its type's prefix back, and as it is. */
export const idsOf = (prefix: string, token: string): string[] => (token.startsWith(prefix) ? [token] : [prefix + token, token])
