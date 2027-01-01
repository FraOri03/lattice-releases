import type { DocumentShare } from '../services/sharedFiles'
import { DRAWING_DOCUMENT_KIND, FILM_DOCUMENT_KIND, IMAGE_DOCUMENT_KIND, LAYOUT_DOCUMENT_KIND, SCENE_DOCUMENT_KIND } from './drawingIndex'
import { PRODUCT_DOCUMENT_KIND } from '@/lib/product3d/workspace'

/**
 * How each kind of creative document is shared (45.1). An environment that adds
 * a kind adds its line here, and its documents reach everybody in the project.
 */
const SHARES: Readonly<Record<string, () => Promise<DocumentShare>>> = {
  [DRAWING_DOCUMENT_KIND]: async () => (await import('./trace/model/share')).traceShare,
  [IMAGE_DOCUMENT_KIND]: async () => (await import('./forge/model/shared')).forgeShare,
  [LAYOUT_DOCUMENT_KIND]: async () => (await import('./folio/model/share')).folioShare,
  [FILM_DOCUMENT_KIND]: async () => (await import('./flux/model/shared')).fluxShare,
  [SCENE_DOCUMENT_KIND]: async () => (await import('@/lib/studio3d/shared')).sceneShare,
  [PRODUCT_DOCUMENT_KIND]: async () => (await import('@/lib/product3d/share')).productShare,
}

export const isSharedKind = (kind: string): boolean => kind in SHARES
export const shareOf = async (kind: string): Promise<DocumentShare | null> => (await SHARES[kind]?.()) ?? null
