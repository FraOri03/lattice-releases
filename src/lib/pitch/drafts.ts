import { storage } from '@/lib/storage/StorageProvider'
import { normalizePitchBody } from './sanitize'
import type { PitchBody } from './model'

/**
 * Changes kept on this device until they are synced (43.14).
 *
 * While the browser is offline — and afterwards, until the owner syncs — a
 * deck's edits are written here instead of over the shared deck, together
 * with the shared copy they started from (`base`). Sync merges them into
 * whatever the shared deck has become since (`lib/pitch/merge`). The draft
 * lives in this browser's own store under its own key, so nothing shares it.
 */

export interface DeckDraft {
  body: PitchBody
  /** the shared deck the changes were made on */
  base: PitchBody
  savedAt: number
  /** the first change was made offline */
  offline: boolean
}

export const draftKey = (deckId: string) => `pitch-draft:${deckId}`

export async function readDraft(deckId: string): Promise<DeckDraft | null> {
  const raw = (await storage.getDocument(draftKey(deckId)).catch(() => undefined)) as Partial<DeckDraft> | undefined
  if (!raw?.body || !raw.base) return null
  return {
    body: normalizePitchBody(raw.body),
    base: normalizePitchBody(raw.base),
    savedAt: typeof raw.savedAt === 'number' ? raw.savedAt : 0,
    offline: raw.offline === true,
  }
}

export const writeDraft = (deckId: string, draft: DeckDraft): Promise<void> => storage.putDocument(draftKey(deckId), draft)

export const dropDraft = (deckId: string): Promise<void> => storage.deleteDocument(draftKey(deckId)).catch(() => undefined)
