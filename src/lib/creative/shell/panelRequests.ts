/**
 * A panel asking for another (36.25): the Links panel's *Show in the library*
 * opens the Assets panel on the file. Panels are the shell's — an
 * environment's panel cannot open one itself, because only the shell knows
 * the workspace it would open in — so a panel asks, and the shell, listening,
 * opens it. What to reveal travels with the request, and is kept for a moment
 * so a panel opened by it, mounting after the request, still sees it.
 */

export interface PanelRequest {
  panelId: string
  /** What the panel is to show, by its own id: an asset, an artboard. */
  reveal?: string
  /** Where it was not open: as a tab beside this one, the panel that asks. */
  beside?: string
}

const listeners = new Set<(request: PanelRequest) => void>()
let last: { request: PanelRequest; at: number } | null = null

/** How long a request is still news to a panel that mounts because of it. */
const FRESH_MS = 2000

export function requestPanel(request: PanelRequest): void {
  last = { request, at: Date.now() }
  for (const fn of [...listeners]) fn(request)
}

export function onPanelRequest(listener: (request: PanelRequest) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The request a panel was opened by, if it is still fresh — read once, when it mounts. */
export function recentPanelRequest(panelId: string): PanelRequest | null {
  if (!last || last.request.panelId !== panelId || Date.now() - last.at > FRESH_MS) return null
  return last.request
}
