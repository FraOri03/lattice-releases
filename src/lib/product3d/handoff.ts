import { useStore } from '@/store/useStore'
import { useCreativeShellStore } from '@/store/creativeShellStore'
import { selectWorkspace } from '@/lib/creative/shell/workspaces'
import type { ViewId } from './model'
import { PRODUCT_WORKSPACE } from './workspace'

/**
 * Going from one environment to the other with something to do there (28.18):
 * a page to show in Folio, a picture of a mockup to place on it, a product to
 * open in Forge. Neither can reach into the other, so what is wanted is left
 * here and taken, once, by the document it is for when it is on screen.
 */

/** The kind of document a product is made of. */
export const FOLIO_PUBLICATION = 'folio.document'
const FOLIO = 'folio'
const FORGE = 'forge'

export type Handoff =
  | { type: 'show'; documentId: string; page: string; item?: string }
  | { type: 'snapshot'; documentId: string; productId: string; productTitle: string; view: ViewId; revision: number }

let left: Handoff | null = null
const listeners = new Set<() => void>()

export function takeHandoff(documentId: string): Handoff | null {
  if (left?.documentId !== documentId) return null
  const taken = left
  left = null
  return taken
}

/** Told when something is left: the publication may be on screen already. */
export function onHandoff(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** The workspace each environment last showed beside this one, so that leaving it goes back there. */
const ordinary = new Map<string, string>()

export function rememberOrdinary(modeId: string, projectId: string, workspaceId: string): void {
  if (workspaceId && workspaceId !== PRODUCT_WORKSPACE) ordinary.set(`${modeId}:${projectId}`, workspaceId)
}

export function showWorkspace(modeId: string, projectId: string, id: string): void {
  const shell = useCreativeShellStore.getState()
  // a viewer is in Review whatever was chosen (`effectiveWorkMode`): the workspace is the same in both
  for (const workMode of new Set([shell.workModes[`${modeId}:${projectId}`] ?? 'edit', 'review'] as const)) {
    const state = shell.workspaceFor(modeId, projectId, workMode)
    if (state.activeId !== id) shell.setWorkspace(modeId, projectId, workMode, selectWorkspace(state, id, modeId))
  }
}

/** The publication, in a workspace where its pages are, doing this when it is open. */
export function goToFolio(projectId: string, handoff: Handoff): void {
  left = handoff
  showWorkspace(FOLIO, projectId, ordinary.get(`${FOLIO}:${projectId}`) ?? 'essentials')
  useStore.getState().openCreativeDocument(FOLIO, handoff.documentId, 'layout')
  for (const fn of [...listeners]) fn()
}

let wanted: string | null = null

/** Whether a new product of this publication was asked for elsewhere. Said once. */
export function takeWanted(documentId: string): boolean {
  if (wanted !== documentId) return false
  wanted = null
  return true
}

/** The publication in Folio's own product workspace: where a product is chosen and built. `making`: to make another. */
export function goToFolioProduct(projectId: string, documentId: string, making = false): void {
  wanted = making ? documentId : null
  showWorkspace(FOLIO, projectId, PRODUCT_WORKSPACE)
  useStore.getState().openCreativeDocument(FOLIO, documentId, 'layout')
  if (making) for (const fn of [...listeners]) fn()
}

export function goToForge(projectId: string, productId: string): void {
  showWorkspace(FORGE, projectId, PRODUCT_WORKSPACE)
  useStore.getState().openCreativeDocument(FORGE, productId, 'product')
}
