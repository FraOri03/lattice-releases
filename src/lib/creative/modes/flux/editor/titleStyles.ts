import { fromHex, toHex } from '../../../services/color'
import { copyStyle, projectTypeStyles, type ProjectTypeStyles, type StyleKind } from '../../../services/projectTypeStyles'
import { AUTO_LEADING, characterStyleAttributes, EMPTY_TYPE_STYLES, paragraphStyleAttributes, resolveCharacter, resolveParagraph, type CharacterAttributes, type TypeStyles } from '../../../services/typeStyles'
import type { TextGraphic, TextSetting } from '../model/look'
import { familyOf, stackOf } from '../render/fonts'
import type { FluxEditor } from './editor'
import { setGraphic } from './motion'

/**
 * The project's type styles on titles (30.10): the ones Trace, Forge and Folio share.
 *
 * A title keeps the values it was given and which style they are of: it is the same
 * without the project, and one whose style has changed since is one that can be brought
 * up to date. A point of a style is a pixel of the frame, as it is a point of a page.
 */

const settingOf = (a: Partial<CharacterAttributes>): TextSetting | undefined => {
  const set: TextSetting = {
    ...(a.case && a.case !== 'none' ? { case: a.case } : {}),
    ...(a.features && Object.keys(a.features).length ? { features: a.features } : {}),
    ...(a.scaleX && a.scaleX !== 1 ? { scaleX: a.scaleX } : {}),
    ...(a.language && a.language !== 'en' ? { language: a.language } : {}),
  }
  return Object.keys(set).length ? set : undefined
}

/** What a style makes of a title: all of its writing for a paragraph's, what it says itself for a character's. */
export function valuesOfStyle(styles: TypeStyles, kind: StyleKind, id: string): Partial<TextGraphic> | null {
  if (!styles[kind].some((s) => s.id === id)) return null
  const said = kind === 'paragraph' ? resolveCharacter(styles, id, null, {}) : characterStyleAttributes(styles, id)
  const out: Partial<TextGraphic> = {}
  if (said.family) out.font = stackOf(said.family)
  if (said.weight) out.weight = said.weight
  if (said.italic !== undefined) out.italic = said.italic
  if (said.size) out.size = said.size
  if (said.leading !== undefined) out.leading = said.leading === 'auto' ? AUTO_LEADING : said.leading / (said.size ?? said.leading / AUTO_LEADING)
  if (said.tracking !== undefined) out.tracking = said.tracking
  if (said.color) out.color = toHex(said.color)
  if (kind === 'paragraph') {
    const { align, direction } = resolveParagraph(styles, id, {})
    out.align = align === 'center' ? 'center' : (align === 'end') !== (direction === 'rtl') ? 'right' : 'left'
  }
  const set = settingOf(said)
  if (kind === 'paragraph' || set) out.set = set
  return out
}

const near = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-3 : JSON.stringify(a ?? null) === JSON.stringify(b ?? null))
/** How a title stands against the style it was given: as it says, or no more. */
export function styleState(g: TextGraphic, styles: TypeStyles): 'none' | 'gone' | 'same' | 'different' {
  if (!g.style) return 'none'
  const values = valuesOfStyle(styles, g.style.kind, g.style.id)
  if (!values) return 'gone'
  return Object.entries(values).every(([k, v]) => near(g[k as keyof TextGraphic], v)) ? 'same' : 'different'
}

export function giveStyle(e: FluxEditor, kind: StyleKind, id: string, ids?: readonly string[], store: ProjectTypeStyles = projectTypeStyles): boolean {
  const values = valuesOfStyle(store.get(e.projectId), kind, id)
  return !!values && setGraphic(e, { ...values, style: { kind, id } }, ids, `style.${id}`)
}

/** A title's writing as a style of the project, for its pages and drawings too. */
export function shareStyle(e: FluxEditor, g: TextGraphic, name: string, id: string, store: ProjectTypeStyles = projectTypeStyles): void {
  const colour = fromHex(g.color)
  const made: TypeStyles = {
    ...EMPTY_TYPE_STYLES,
    paragraph: [{ id, name, basedOn: null, paragraph: { align: g.align === 'left' ? 'start' : g.align === 'right' ? 'end' : 'center' }, character: { family: familyOf(g.font), weight: g.weight, italic: g.italic, size: g.size, leading: g.size * g.leading, tracking: g.tracking, ...(colour ? { color: colour } : {}), ...g.set } }],
  }
  store.update(e.projectId, (s) => copyStyle(s, made, 'paragraph', id))
}

/** Whether a style of the project says something a title has no use for: said, and not lost in silence. */
export const leavesOut = (styles: TypeStyles, id: string): boolean => {
  const { paragraph, character } = paragraphStyleAttributes(styles, id)
  return !!(paragraph.firstIndent || paragraph.startIndent || paragraph.endIndent || paragraph.spaceBefore || paragraph.spaceAfter || character.baselineShift || (paragraph.align ?? '').startsWith('justify'))
}
