import { fieldChanges, withChanges, type FieldChanges, type Opened } from '../../../services/sharedFields'
import type { DocFields } from './patch'
import { OVERRIDE_KEYS } from './serialize'
import type { FolioObject, FolioStory, FrameDomain, FrameImage, FrameText } from './types'

/**
 * What a publication's parts are, field by field, to the people working on it
 * together (29.14): the merge policy, and nothing else.
 *
 * | of | one value | two people at once |
 * |---|---|---|
 * | a frame | where it is and its size, together | one of the two places, never the corner of one and the size of the other |
 * | | each other property | different ones both stay |
 * | | its place in a thread | one of the two threads |
 * | | its picture and how it is cropped, together | one of the two; the alternative text apart from it |
 * | | what a page has changed of a master's item | both people's changes |
 * | a page | each setting; the guides one by one | both stay |
 * | a story | its words, letter by letter (`sharedText.ts`) | both people's words |
 * | a table | each row, column and cell, each of a cell's looks | a row put in here and a column there are both in the table |
 * | the document | each setting, style and swatch rule, by name | both stay |
 */

export const DOC_FIELDS = ['setup', 'styles', 'objectStyles', 'tableStyles', 'cellStyles', 'color', 'print', 'long', 'structure'] as const satisfies readonly (keyof DocFields)[]
export type DocField = (typeof DOC_FIELDS)[number]

type Raw = Record<string, unknown>

/** An object as it is shared: what only means something together is one field. */
export function sharedObject(o: FolioObject): Raw {
  const { id: _id, transform, domain, ...rest } = o
  if (domain.type !== 'folio.frame') return { ...rest, transform, domain }
  const { width, height, text, image, override, ...looks } = domain
  let shown: Raw | null = null
  if (image) {
    const { alt, ...picture } = image
    shown = { picture, alt }
  }
  let thread: Raw | null = null
  if (text) {
    const { storyId, thread: key, ...options } = text
    thread = { in: [storyId, key], ...options }
  }
  return {
    ...rest,
    box: [transform, width, height],
    domain: { ...looks, text: thread, image: shown, override: override && { itemId: override.itemId, removed: override.removed, keys: Object.fromEntries(override.keys.map((k) => [k, true])) } },
  }
}

export function objectFrom(id: string, shared: Raw): FolioObject {
  const { box, domain, ...rest } = shared as Raw & { box?: [FolioObject['transform'], number, number]; domain: Raw }
  if (!box) return { id, ...rest, domain } as unknown as FolioObject
  const { text, image, override, ...looks } = domain as Raw & { text: (Raw & { in: [string, string] }) | null; image: { picture: Omit<FrameImage, 'alt'>; alt: string } | null; override: { itemId: string; removed: boolean; keys: Raw } | null }
  let words: FrameText | null = null
  if (text) {
    const { in: place, ...options } = text
    words = { storyId: place[0], thread: place[1], ...options } as unknown as FrameText
  }
  return {
    id,
    ...rest,
    transform: box[0],
    domain: {
      ...(looks as unknown as FrameDomain),
      width: box[1],
      height: box[2],
      text: words,
      image: image && { ...image.picture, alt: image.alt },
      override: override && { itemId: override.itemId, removed: override.removed, keys: OVERRIDE_KEYS.filter((k) => override.keys[k]) },
    },
  } as unknown as FolioObject
}

const openedObject: Opened = ([a, b, c, d]) => a === undefined || ((a === 'flags' || a === 'metadata') && b === undefined) || (a === 'domain' && (b === undefined || (c === undefined && (b === 'text' || b === 'image' || b === 'override' || b === 'guides')) || (b === 'override' && c === 'keys' && d === undefined)))

/** A story but for its words, which are shared letter by letter. */
export function sharedStory(s: FolioStory): Raw {
  return { name: s.name, generated: s.generated ?? null, table: s.table ?? null }
}

export function storyFrom(id: string, shared: Raw, content: FolioStory['content']): FolioStory {
  const { name, generated, table } = shared as unknown as { name: string; generated: FolioStory['generated'] | null; table: FolioStory['table'] | null }
  return { id, name, content, ...(generated ? { generated } : {}), ...(table ? { table } : {}) }
}

/** A table, its rows and columns, a row and its cells, a cell and its looks. */
const openedStory: Opened = (p) => p.length === 0 || (p[0] === 'table' && (p.length <= 3 || (p[1] === 'rows' && (p.length === 4 ? p[3] === 'cells' : p.length === 5 || (p.length === 6 && p[5] === 'look')))))

/** How deep each part of the document is opened. */
const DEEP: Record<DocField, (p: readonly string[]) => boolean> = {
  setup: (p) => p.length === 0,
  styles: (p) => p.length <= 3,
  objectStyles: (p) => p.length <= 2,
  tableStyles: (p) => p.length <= 2,
  cellStyles: (p) => p.length <= 2,
  color: (p) => p.length === 0,
  print: (p) => p.length === 0 || (p.length === 1 && p[0] !== 'flattener') || (p[0] === 'profile' && p.length === 2),
  long: (p) => p.length <= 1 || ((p[0] === 'variables' || p[0] === 'conditions') && p.length === 2),
  structure: (p) => p.length <= 1,
}

export const objectChanges = (before: FolioObject, after: FolioObject): FieldChanges => fieldChanges(sharedObject(before), sharedObject(after), openedObject)
export const storyChanges = (before: FolioStory, after: FolioStory): FieldChanges => fieldChanges(sharedStory(before), sharedStory(after), openedStory)
export const docChanges = (field: DocField, before: unknown, after: unknown): FieldChanges => fieldChanges(before, after, DEEP[field])

/** `now`, with what somebody changed between `before` and `after` done to it. */
export const mergedObject = (now: FolioObject, before: FolioObject, after: FolioObject): FolioObject => (now === before ? after : objectFrom(now.id, withChanges(sharedObject(now), objectChanges(before, after))))
export const mergedStory = (now: FolioStory, before: FolioStory, after: FolioStory): FolioStory => (now === before ? after : storyFrom(now.id, withChanges(sharedStory(now), storyChanges(before, after)), before.content === after.content ? now.content : after.content))
export const mergedDoc = <T>(field: DocField, now: T, before: T, after: T): T => (now === before ? after : withChanges(now, docChanges(field, before, after)))
