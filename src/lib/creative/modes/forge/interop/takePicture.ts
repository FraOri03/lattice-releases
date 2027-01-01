import type { PictureTaker } from '../../../interop/pictureIntake'

/**
 * A picture another environment hands over, as an image here (30.12): one layer,
 * its colours as the file says they are, and where it came from in its metadata.
 * The editor and the decoder are fetched when there is one to make.
 */
export const takePicture: PictureTaker = async ({ projectId, bytes, name, title, origin, note }) => {
  const [{ ForgeEditor }, { ImageDecoder }, { documentFromImage }] = await Promise.all([import('../editor/editor'), import('../io/importClient'), import('../io/importDocument')])
  const decoder = new ImageDecoder()
  const editor = new ForgeEditor(projectId)
  try {
    const image = await decoder.decode(bytes.slice().buffer, name)
    await editor.open(undefined, { title, layer: title }, {
      create: true,
      imported: async (store) => {
        const made = await documentFromImage(image, store, title)
        return { ...made, metadata: { ...(made.metadata ?? { creator: '', copyright: '', keywords: [] }), title, description: note, from: origin } }
      },
    })
    return editor.phase.kind === 'ready' ? editor.documentId : null
  } finally {
    decoder.dispose()
    await editor.dispose()
  }
}
