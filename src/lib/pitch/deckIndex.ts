import { subdocGuid } from '../crdt/subdocGuid.js'
import type * as Y from 'yjs'

/**
 * The decks a project's room holds (44.2).
 *
 * A deck's content is a subdocument, which nobody can find without being told
 * it is there. This list tells them: a device that has never seen a deck, or
 * an agent that has just made one, is in step once the entry is.
 *
 * Three entries per deck rather than one, because three different acts write
 * them: editing moves the digest, renaming the title, deleting the trash. As
 * one value, an edit saved a second after somebody else's rename would undo it.
 *
 * Shared with the server: relative imports only, with `.js`.
 */

/** In the content doc: `<id>` is the digest, `title:<id>` and `trash:<id>` the rest. */
export const DECK_INDEX = 'pitchDecks'
/** In the content doc: deck id → its subdocument. */
export const DECK_DOCUMENTS = 'pitchDocuments'

/** The subdocument's guid. `ProjectSubdocs` makes the same one from the tag `pitch`. */
export const DECK_TAG = 'pitch'
export const deckGuid = (projectId: string, deckId: string): string => subdocGuid(DECK_TAG, projectId, deckId)

export interface DeckDigest {
  createdAt: number
  updatedAt: number
  slideCount: number
  snippet: string
}

export interface DeckTrash {
  at: number
  by?: string
  /** deleted for good: every device lets go of its copy */
  gone?: boolean
}

export interface DeckEntry extends DeckDigest {
  id: string
  title: string
  trash: DeckTrash | null
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export const deckIndex = (content: Y.Doc): Y.Map<unknown> => content.getMap(DECK_INDEX)

/** One deck of the list, or null. Other clients write here, so its shape is checked. */
export function readEntry(index: Y.Map<unknown>, id: string): DeckEntry | null {
  const d = index.get(id)
  if (!isRec(d)) return null
  const title = index.get(`title:${id}`)
  const trash = index.get(`trash:${id}`)
  return {
    id,
    title: typeof title === 'string' && title ? title : 'Untitled presentation',
    createdAt: num(d.createdAt),
    updatedAt: num(d.updatedAt),
    slideCount: num(d.slideCount),
    snippet: typeof d.snippet === 'string' ? d.snippet : '',
    trash: isRec(trash) ? { at: num(trash.at), ...(typeof trash.by === 'string' ? { by: trash.by } : {}), ...(trash.gone === true ? { gone: true } : {}) } : null,
  }
}

export function listEntries(index: Y.Map<unknown>): DeckEntry[] {
  return [...index.keys()].flatMap((key) => (key.includes(':') ? [] : (readEntry(index, key) ?? [])))
}

/** The deck an index key is about. */
export const deckOfKey = (key: string): string => key.slice(key.indexOf(':') + 1)

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Write the given parts of an entry, each only when it says something new. Inside the caller's transaction. */
export function writeEntry(index: Y.Map<unknown>, id: string, entry: { digest?: DeckDigest; title?: string; trash?: DeckTrash | null }): void {
  if (entry.digest && !same(index.get(id), entry.digest)) index.set(id, entry.digest)
  if (entry.title !== undefined && index.get(`title:${id}`) !== entry.title) index.set(`title:${id}`, entry.title)
  if (entry.trash !== undefined && !same(index.get(`trash:${id}`), entry.trash)) index.set(`trash:${id}`, entry.trash)
}
