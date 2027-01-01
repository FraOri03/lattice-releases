/**
 * Open a creative document at one of its parts (36.27): the Board's artboard
 * card opens its drawing in Trace with that artboard shown. The Board is not
 * the creative shell and cannot reach its editor, so it leaves a request and
 * enters the environment; the environment, mounting, takes the request and
 * opens that document, at that part.
 */

export interface OpenRequest {
  modeId: string
  projectId: string
  documentId: string
  /** A part to show once it is open: an artboard's id. */
  partId?: string
}

let pending: OpenRequest | null = null

export function requestOpen(request: OpenRequest): void {
  pending = request
}

/** The request for this environment and project, taken once: the next mount opens normally. */
export function takeOpenRequest(modeId: string, projectId: string): OpenRequest | null {
  if (!pending || pending.modeId !== modeId || pending.projectId !== projectId) return null
  const request = pending
  pending = null
  return request
}
