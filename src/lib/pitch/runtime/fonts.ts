import { deckFontIds, fontFamilyOf, type PitchBody } from '../model'

/**
 * A deck's own typefaces (43.13).
 *
 * A font asset whose family the deck's text asks for is registered with the
 * document as a FontFace, from wherever its bytes are — the vault in the app,
 * the embedded copy in an exported file. Each family is added once per
 * document; one that fails to load leaves the next face in the stack showing.
 */

const loaded = new WeakMap<Document, Set<string>>()

export async function loadDeckFonts(doc: Document, body: PitchBody, resolve: (id: string) => Promise<string | undefined>): Promise<void> {
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts
  if (!fonts || typeof FontFace !== 'function') return
  let done = loaded.get(doc)
  if (!done) loaded.set(doc, (done = new Set()))
  await Promise.all(
    deckFontIds(body).map(async (id) => {
      const asset = body.assets[id]
      if (!asset || done.has(id)) return
      done.add(id)
      try {
        const url = await resolve(id)
        if (!url) throw new Error('no bytes')
        const face = new FontFace(fontFamilyOf(asset), `url("${url}")`)
        fonts.add(await face.load())
      } catch {
        // tried again the next time the deck is drawn
        done.delete(id)
      }
    }),
  )
}
