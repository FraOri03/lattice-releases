import mammoth from 'mammoth'
import { importWords } from '@/lib/import/importWords'
import { openZipSafely } from '@/lib/import/safeZip'

/**
 * A DOCX file as HTML, through mammoth.
 *
 * This module exists to be imported dynamically. mammoth and what it brings
 * (its XML parser and writer, a promise library, a 120 kB table of Wingdings)
 * were about 390 kB of the first load, for the one moment somebody imports a
 * Word file: `ConversionService` named mammoth in a static import, and the
 * registry of formats is read by the inspector and every asset card.
 *
 * A module of ours rather than `import('mammoth')` in place: a chunk takes
 * its name from the file it starts at, mammoth's is `index.js`, and the bundle
 * budget reads every `index-*.js` as the first load.
 */
export async function docxToHtml(file: Blob): Promise<string> {
  // mammoth unzips whatever it is given: the budget every other format has comes first (22.21)
  await openZipSafely(file, importWords().thisDocument)
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })
  return value
}
