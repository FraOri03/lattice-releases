import { storage } from '@/lib/storage/StorageProvider'
import { drawingsOf, recordsOf, shelves, type Shelves } from './write'

/**
 * What a project is now, in a line: the same line means that the file it was saved
 * in still has all of it. Dates are left out, since an editor saves again what has
 * not changed: a file's own text is what is compared.
 */

const SINCE = new Set(['updatedAt', 'modifiedAt', 'collapsed', 'sha256', 'videoConversion'])
const fields = (key: string, value: unknown) => (SINCE.has(key) ? undefined : value)

const hex = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')

/** The text of each file, by when it was last saved: read again only after that. */
const texts = new Map<string, { at: number; is: string }>()

export async function fingerprintOf(projectId: string, from: Shelves = shelves()): Promise<string> {
  if (!from.state.projects[projectId]) return ''
  const records = recordsOf(projectId, from)
  const parts: string[] = [JSON.stringify(records, fields)]
  for (const { id, updatedAt } of [...records.docs, ...records.sheetDocs, ...records.presentDocs, ...records.codeDocs]) {
    let text = texts.get(id)
    if (text?.at !== updatedAt) {
      text = { at: updatedAt, is: await hex(JSON.stringify(await storage.getDocument(id)) ?? '') }
      texts.set(id, text)
    }
    parts.push(id, text.is)
  }
  const drawings = (await drawingsOf(projectId, from.drawings)).map((m) => `${m.id} ${m.title} ${m.modifiedAt}`).sort()
  return hex([...parts, ...drawings].join('\n'))
}
