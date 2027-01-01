import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { ProjectRecords } from './projectPalette'
import { EMPTY_TYPE_STYLES, type TypeStyles } from './typeStyles'

/**
 * The project's type styles (28.14): the ones its documents share, whatever environment
 * made them.
 *
 * A document keeps its own copy of every style its text uses — it must open, and look the
 * same, without the project — under the same id. So sharing is copying a style here, using
 * one is copying it into the document, and a document whose copy differs is one that can
 * be updated. Updating is an action, as it is for a link: a style changed for a poster does
 * not reflow a page nobody is looking at.
 */

export type StyleKind = 'paragraph' | 'character'

/** How a project's style stands against a document's copy: not there, the same, or different. */
export type SharedStyleState = 'absent' | 'same' | 'different'

/** A value with its keys in one order, so that two equal styles read the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, canonical(v)]),
  )
}

type Style = { id: string; basedOn: string | null }

function copyInto<T extends Style>(into: readonly T[], from: readonly T[], id: string): T[] {
  let out = [...into]
  const seen = new Set<string>()
  // the style, and every style it is based on
  for (let at: string | null = id; at && !seen.has(at); ) {
    seen.add(at)
    const style = from.find((s) => s.id === at)
    if (!style) break
    out = out.some((s) => s.id === style.id) ? out.map((s) => (s.id === style.id ? style : s)) : [...out, style]
    at = style.basedOn
  }
  return out
}

/** `into` with one of `from`'s styles, and what it is based on, as `from` has them. */
export function copyStyle(into: TypeStyles, from: TypeStyles, kind: StyleKind, id: string): TypeStyles {
  return kind === 'character' ? { ...into, character: copyInto(into.character, from.character, id) } : { ...into, paragraph: copyInto(into.paragraph, from.paragraph, id) }
}

/** How `theirs`' style `id` stands against `ours`, the styles it is based on included. */
export function sharedState(ours: TypeStyles, theirs: TypeStyles, kind: StyleKind, id: string): SharedStyleState {
  if (!ours[kind].some((s) => s.id === id)) return 'absent'
  const updated = copyStyle(ours, theirs, kind, id)
  return JSON.stringify(canonical(updated[kind])) === JSON.stringify(canonical(ours[kind])) ? 'same' : 'different'
}

/** The project without a style; the documents that use it keep their own copy. */
export function dropStyle(styles: TypeStyles, kind: StyleKind, id: string): TypeStyles {
  const drop = <T extends Style>(list: readonly T[]): T[] => list.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s))
  return kind === 'character' ? { ...styles, character: drop(styles.character) } : { ...styles, paragraph: drop(styles.paragraph) }
}

function isTypeStyles(value: unknown): value is TypeStyles {
  const s = value as Partial<TypeStyles> | null
  return !!s && typeof s === 'object' && [s.character, s.paragraph].every((list) => Array.isArray(list) && list.every((x) => !!x && typeof x.id === 'string' && typeof x.name === 'string'))
}

export class ProjectTypeStyles extends ProjectRecords<TypeStyles> {
  constructor(storage: StorageProvider = defaultStorage, channelName: string | null = 'lattice.creative.typestyles') {
    super('creative:typestyles:', EMPTY_TYPE_STYLES, isTypeStyles, storage, channelName)
  }
}

export const projectTypeStyles = new ProjectTypeStyles()
