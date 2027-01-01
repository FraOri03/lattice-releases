import { isObj, num, obj, oneOf, str, strings } from './reading'
import type { FolioPayload } from './types'

/**
 * What a publication is to someone who does not see it (29.13): the language it
 * is in, what each frame is, which styles are headings, and the order a page is
 * read in when that is not the order it lies in. Kept in the document and read
 * by the tagged PDF; nothing on a page looks different for it.
 */

export const FRAME_ROLES = ['auto', 'artifact', 'figure', 'caption', 'quote'] as const
export type FrameRole = (typeof FRAME_ROLES)[number]

export interface FolioStructure {
  /** A language tag; empty for the one the app is in. */
  language: string
  /** By page, the frames in the order they are read, for the pages where it was set. */
  order: Readonly<Record<string, readonly string[]>>
  /** By frame, what it is, when it is not what it looks like. `artifact`: decoration, passed over. */
  roles: Readonly<Record<string, Exclude<FrameRole, 'auto'>>>
  /** By paragraph style, the heading it is: 1–6, or 0 for one that is none. */
  headings: Readonly<Record<string, number>>
}

export const NO_STRUCTURE: FolioStructure = { language: '', order: {}, roles: {}, headings: {} }

export function readStructure(v: unknown): FolioStructure {
  const r = obj(v)
  const roles: Record<string, Exclude<FrameRole, 'auto'>> = {}
  for (const [id, role] of Object.entries(obj(r.roles))) {
    const read = oneOf(role, FRAME_ROLES, 'auto')
    if (read !== 'auto') roles[id] = read
  }
  const order: Record<string, string[]> = {}
  for (const [id, list] of Object.entries(obj(r.order))) if (strings(list).length) order[id] = strings(list)
  const headings: Record<string, number> = {}
  if (isObj(r.headings)) for (const [id, n] of Object.entries(r.headings)) if (typeof n === 'number') headings[id] = Math.round(num(n, 0, 0, 6))
  return { language: str(r.language), order, roles, headings }
}

const NAMED = /^(?:heading|header|title|titolo|intestazione|titoletto|h)\s*(\d)?$/i

/** Which heading a paragraph of a style is; 0 when it is none. As set, else as a table of contents reads it, else by the style's name. */
export function headingLevel(p: Pick<FolioPayload, 'structure' | 'stories' | 'styles'>, style: string | undefined): number {
  if (!style) return 0
  const set = p.structure.headings[style]
  if (set !== undefined) return set
  for (const s of Object.values(p.stories)) {
    if (s.generated?.kind !== 'toc') continue
    const at = s.generated.levels.findIndex((l) => l.from === style)
    if (at >= 0) return Math.min(6, at + 1)
  }
  const m = NAMED.exec(p.styles.paragraph.find((x) => x.id === style)?.name.trim() ?? '')
  return m ? Math.min(6, Math.max(1, Number(m[1] ?? 1))) : 0
}
