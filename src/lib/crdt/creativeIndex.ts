import type * as Y from 'yjs'

/**
 * The creative documents a project's room has (45.1) — drawings, images, 3D
 * scenes, and whatever kind an environment adds: the list names them, their
 * content is a subdocument each (`subdocs.ts`).
 *
 * `<id>` says what it is and never changes; `<id>:title` and `<id>:at` do, apart
 * from each other, so a rename and an edit at the same time both stay. `<id>:trash`
 * is the last word on its deletion, and all that is left of one deleted for good:
 * without it, a device that was away would list its copy again.
 */
export interface CreativeEntry {
  id: string
  kind: string
  authoredIn: string
  createdAt: number
  title: string
  modifiedAt: number
  trash?: CreativeTrash
}

export interface CreativeTrash {
  at: number
  in: boolean
  by?: string
  /** Deleted for good: every device lets go of its copy. */
  gone?: boolean
}

const TITLE = ':title'
const AT = ':at'
const TRASH = ':trash'

export const creativeIndex = (doc: Y.Doc): Y.Map<unknown> => doc.getMap('creativeIndex')

export const creativeOfKey = (key: string): string => key.split(':')[0]

/** Whether a document is in the trash, or gone; null when nobody ever deleted it. Other people's clients write here, so its shape is checked. */
export function readTrash(map: Y.Map<unknown>, id: string): CreativeTrash | null {
  const t = map.get(id + TRASH) as Partial<CreativeTrash> | undefined
  if (!t || typeof t !== 'object' || typeof t.at !== 'number' || !Number.isFinite(t.at)) return null
  return { at: t.at, in: t.in === true, ...(typeof t.by === 'string' ? { by: t.by } : {}), ...(t.gone === true ? { gone: true } : {}) }
}

export function writeTrash(map: Y.Map<unknown>, id: string, { at, in: inside, by }: CreativeTrash): void {
  map.set(id + TRASH, { at, in: inside, ...(by ? { by } : {}) })
}

/** Deleted for good: only that is left of it. */
export function forgetCreative(map: Y.Map<unknown>, id: string, at: number): void {
  for (const key of [id, id + TITLE, id + AT]) map.delete(key)
  map.set(id + TRASH, { at, in: true, gone: true })
}

/** The documents that were deleted for good. */
export function goneCreative(map: Y.Map<unknown>): string[] {
  return [...map.keys()].filter((k) => k.endsWith(TRASH) && readTrash(map, creativeOfKey(k))?.gone).map(creativeOfKey)
}

export function readCreative(map: Y.Map<unknown>, id: string): CreativeEntry | null {
  const is = map.get(id) as Partial<CreativeEntry> | undefined
  const trash = readTrash(map, id)
  if (trash?.gone) return null
  if (!is || typeof is.kind !== 'string' || typeof is.authoredIn !== 'string' || typeof is.createdAt !== 'number') return null
  const title = map.get(id + TITLE)
  const at = map.get(id + AT)
  return { id, kind: is.kind, authoredIn: is.authoredIn, createdAt: is.createdAt, title: typeof title === 'string' ? title : 'Untitled', modifiedAt: typeof at === 'number' ? at : is.createdAt, ...(trash ? { trash } : {}) }
}

export function listCreative(map: Y.Map<unknown>): CreativeEntry[] {
  return [...map.keys()].filter((k) => !k.includes(':')).flatMap((id) => readCreative(map, id) ?? [])
}

/** Write what the list does not have yet of a document: all of it, its title, or its time. */
export function writeCreative(map: Y.Map<unknown>, meta: CreativeEntry, what: { title?: boolean; at?: boolean } = { title: true, at: true }): void {
  if (!map.has(meta.id)) map.set(meta.id, { kind: meta.kind, authoredIn: meta.authoredIn, createdAt: meta.createdAt })
  if (what.title && map.get(meta.id + TITLE) !== meta.title) map.set(meta.id + TITLE, meta.title)
  if (what.at && ((map.get(meta.id + AT) as number | undefined) ?? 0) < meta.modifiedAt) map.set(meta.id + AT, meta.modifiedAt)
}
