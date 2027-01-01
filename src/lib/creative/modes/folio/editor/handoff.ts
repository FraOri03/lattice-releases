import { PRODUCT_DOCUMENT_KIND } from '@/lib/product3d/workspace'
import type { Handoff } from '@/lib/product3d/handoff'
import type { FolioEditor } from './editor'
import { documentPicture } from './live'
import { placePicture } from './place'

/** What was left for a publication by the mockup made of it (28.18): a page to show, or a snapshot to put on the page in view. */
export async function followHandoff(editor: FolioEditor, handoff: Handoff): Promise<void> {
  if (handoff.type === 'show') {
    const objects = editor.payload?.tree.objects
    if (handoff.item && objects?.[handoff.item]) editor.select([handoff.item])
    if (!objects?.[handoff.page]) return
    if (editor.viewport.width > 0) editor.revealPage(handoff.page)
    else editor.setCurrentPage(handoff.page)
    return
  }
  const made = await documentPicture({ documentId: handoff.productId, documentKind: PRODUCT_DOCUMENT_KIND, view: handoff.view })
  if (!('image' in made)) return editor.say('mockupFailed', '')
  // a frame of its own: a picture already on the page is not replaced by it
  const id = placePicture(editor, { ...made.image, alt: handoff.productTitle }, { keepTaken: true })
  if (id) editor.say('mockupPlaced', made.image.name)
}
