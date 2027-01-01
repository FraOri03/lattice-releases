import { useEffect, useRef } from 'react'
import { readMcpLink, type LinkPart } from './mcpLink'

/**
 * What an editor has selected, for the AI panel's "Copy MCP link" (44.7), and
 * the way back: an editor shows what the link this page was opened with names.
 *
 * Asked for when the panel opens and not announced: a selection changes with
 * every drag, and nobody needs it until somebody wants the link. Reached only
 * from the editors and the panel, which are all loaded after the first page.
 */

export interface SelectedPart extends LinkPart {
  /** How the panel names it, when a count of ids would not: `B2:C5`, `L10-L20`. */
  label?: string
}

const readers = new Map<string, () => SelectedPart | null>()

export const selectedPartOf = (id: string): SelectedPart | null => readers.get(id)?.() ?? null

/** Documents already shown at their place: a link says where to start, not where to stay. */
const shown = new Set<string>()

/** The part the page's own address names in this document, once. */
export function takeOpenedPart(id: string, address = pageAddress()): LinkPart | null {
  if (shown.has(id)) return null
  shown.add(id)
  const link = readMcpLink(address)
  // the address has ids without their prefix: `drawing.abc` is `cdoc_abc`
  if (!link?.id || (link.id !== id && link.id !== id.slice(id.indexOf('_') + 1))) return null
  return link.at || link.items.length ? { ...(link.at ? { at: link.at } : {}), items: link.items } : null
}

/** The address the page was loaded with: the app has rewritten its own since (`useUrlHistory`). */
function pageAddress(): string {
  return performance.getEntriesByType?.('navigation')[0]?.name ?? ''
}

/**
 * Give the open document's selection to the panel, and show the link's.
 *
 * @param id the document, or null while there is none ready to be read
 */
export function useLinkPart(id: string | null | undefined, read: () => SelectedPart | null, show: (part: LinkPart) => void): void {
  const calls = useRef({ read, show })
  calls.current = { read, show }
  useEffect(() => {
    if (!id) return
    const reader = () => calls.current.read()
    readers.set(id, reader)
    const part = takeOpenedPart(id)
    if (part) calls.current.show(part)
    return () => {
      if (readers.get(id) === reader) readers.delete(id)
    }
  }, [id])
}
