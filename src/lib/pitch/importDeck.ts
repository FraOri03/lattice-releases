import { ImportError } from '@/lib/import/importError'
import { importWords } from '@/lib/import/importWords'
import { pitchFromSlides } from './fromSlides'
import type { PitchBody } from './model'

/**
 * PPTX / ODP → Pitch scenes (43.4).
 *
 * The OOXML and ODF readers already turn a file into positioned text and
 * pictures with a report of what they could not carry; the v7 migration then
 * turns that into scenes. Going through both keeps one reader per format and
 * one path from the slide model into Pitch, so an imported deck and a
 * migrated one come out the same way. The legacy binary `.ppt` is not
 * readable in the browser: the import keeps the file and says so.
 */

export type DeckFormat = 'pptx' | 'odp' | 'ppt'

export interface DeckImport {
  body: PitchBody
  report: string[]
}

export function deckFormatOf(name: string): DeckFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  return ext === 'pptx' || ext === 'odp' || ext === 'ppt' ? ext : null
}

export class LegacyPptError extends ImportError {
  override name = 'LegacyPptError'
}

export async function importDeck(file: Blob, format: DeckFormat): Promise<DeckImport> {
  if (format === 'ppt') throw new LegacyPptError(importWords().oldDeck)
  const { importPptx, importOdp } = await import('@/lib/present/presentImport')
  const { body: slides, report } = await (format === 'pptx' ? importPptx(file) : importOdp(file))
  const body = pitchFromSlides(slides)
  // an imported deck is not a migration of a Lattice deck
  body.provenance = { kind: 'import', format }
  for (const scene of body.scenes) for (const c of scene.components) if (c.origin === 'migration') c.origin = 'import'
  return { body, report }
}
