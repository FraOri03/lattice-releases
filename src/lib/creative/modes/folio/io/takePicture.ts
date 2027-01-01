import type { PictureTaker } from '../../../interop/pictureIntake'
import { creativeAssets } from '../../../services/assets'

/**
 * A picture another environment hands over, on a page (30.13): a new publication
 * of one page with it inside the margins. It is a file of the project's library
 * as well, which is how it goes into any publication there is already, and the
 * library says where it came from.
 *
 * A film is never on a page itself, only a frame of it: print holds still.
 */
export const takePicture: PictureTaker = async ({ projectId, bytes, mimeType, name, title, origin }) => {
  const [{ FolioEditor }, { readPicture }, { placePicture }] = await Promise.all([import('../editor/editor'), import('../editor/pictures'), import('../editor/place')])
  await creativeAssets.activate(projectId).catch(() => undefined)
  const image = await readPicture(projectId, { bytes, name, type: mimeType }, 'link')
  const file = image.source.kind === 'linked' ? creativeAssets.get(image.source.assetId) : undefined
  if (file) creativeAssets.register({ ...file, origin: { documentId: origin.documentId, kind: origin.kind }, from: origin })
  const editor = new FolioEditor(projectId)
  try {
    await editor.open(undefined, { title }, { create: true, document: { pages: 1, facing: false } })
    if (editor.phase.kind !== 'ready') return null
    placePicture(editor, image)
    await editor.saveNow()
    return editor.documentId
  } finally {
    await editor.dispose()
  }
}
