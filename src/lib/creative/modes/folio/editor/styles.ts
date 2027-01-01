import { nid } from '@/lib/id'
import { commonAttributes, richParagraphs, type RichText, type SpanAttributes } from '../../../services/richText'
import { formatInStory, formatParagraphsInStory, type CharacterEdit } from '../../../services/storyText'
import { mergeStyleList, mergeTypeStyles, type StyleConflict } from '../../../services/styleMerge'
import { characterStyleAttributes, paragraphStyleAttributes, styleChain, styleWouldLoop, type CharacterAttributes, type CharacterStyle, type ParagraphAttributes, type ParagraphStyle } from '../../../services/typeStyles'
import { framesOfStyle, LOOK_KEYS, lookOf, lookOverrides, resolveObjectStyle, restyleFrames, withLook, type LookKey } from '../model/objectStyles'
import { editFrames } from '../model/overrides'
import { batch, textPatch, type FolioPatch } from '../model/patch'
import { isFrame, type FolioObject, type FolioPayload, type FolioStory, type ObjectStyle } from '../model/types'
import type { CellLook, CellStyle, TableLook, TableStyle } from '../model/tableTypes'
import type { FolioEditor } from './editor'
import { setFrames } from './frames'
import { editStories, formatCharacters, formattedStories, formatStoryParagraphs } from './story'
import { applyTableStyle, breakTableStyle, clearTableOverrides, createTableStyle, currentTableStyle, deleteTableStyle, isTableKind, paragraphStyleGone, redefineTableStyle, renameInCell, renameInTable, renameStyles, TABLE_STYLE_KINDS, tableOverrides, tableStyleList, tableStylePatch, usesOfTableStyle, type StyleNames, type TableStyleKind } from './tableStyles'

/** The publication's styles: applied, changed, and told apart from what was done by hand over them (29.6). */

export type FolioStyleKind = 'paragraph' | 'character' | 'object' | TableStyleKind
export const STYLE_KINDS: readonly FolioStyleKind[] = ['paragraph', 'character', 'object']
export { TABLE_STYLE_KINDS }
export type FolioStyle = ParagraphStyle | CharacterStyle | ObjectStyle | TableStyle | CellStyle
export type OverrideName = keyof CharacterAttributes | keyof ParagraphAttributes | LookKey | keyof TableLook | keyof CellLook

export const stylesOf = (p: FolioPayload, kind: FolioStyleKind): readonly FolioStyle[] => (isTableKind(kind) ? tableStyleList(p, kind) : kind === 'object' ? p.objectStyles : p.styles[kind])

const listPatch = (p: FolioPayload, kind: FolioStyleKind, list: readonly FolioStyle[]): FolioPatch =>
  isTableKind(kind) ? tableStylePatch(p, kind, list as readonly (TableStyle | CellStyle)[]) : kind === 'object'
    ? { op: 'doc', before: { objectStyles: p.objectStyles }, after: { objectStyles: list as readonly ObjectStyle[] } }
    : { op: 'doc', before: { styles: p.styles }, after: { styles: { ...p.styles, [kind]: list } } }

/** The styles, changed, with the frames that follow them. Text reads its styles as it is composed. */
const restyled = (p: FolioPayload, kind: FolioStyleKind, list: readonly FolioStyle[]) => batch([listPatch(p, kind, list), kind === 'object' ? restyleFrames(p, list as readonly ObjectStyle[]) : null])

/* ------------------------------ what is selected ------------------------------ */

/** The attributes of the first paragraph chosen, and what all the characters chosen share. */
function textRead(editor: FolioEditor): { ps: string | null; p: Partial<ParagraphAttributes>; characters: SpanAttributes; mixed: ReadonlySet<string> } | null {
  const [t] = formattedStories(editor)
  if (!t) return null
  const paras = richParagraphs(t.content)
  const para = paras.find((q) => q.end >= t.from) ?? paras[0]
  const { attributes, mixed } = commonAttributes(t.content, t.from, t.to)
  return { ps: para.ps ?? null, p: para.p ?? {}, characters: { ...attributes, ...editor.textEdit?.pending }, mixed }
}

const isPlainKey = (k: string): k is keyof CharacterAttributes => k !== 'p' && k !== 'ps' && k !== 'cs' && k !== 'object'

/** The style of what is selected: `undefined` when there is nothing for that kind to be the style of. */
export function currentStyle(editor: FolioEditor, kind: FolioStyleKind): string | null | undefined {
  if (isTableKind(kind)) return currentTableStyle(editor, kind)
  if (kind === 'object') {
    const own = new Set(editor.selection().map((l) => l.frame.domain.style))
    return own.size === 1 ? [...own][0] : own.size ? null : undefined
  }
  const r = textRead(editor)
  return r ? (kind === 'paragraph' ? r.ps : (r.characters.cs ?? null)) : undefined
}

/** What was set by hand over the style of what is selected. */
export function styleOverrides(editor: FolioEditor, kind: FolioStyleKind): OverrideName[] {
  const p = editor.payload
  if (!p) return []
  if (isTableKind(kind)) return tableOverrides(editor, kind)
  if (kind === 'object') {
    const found = new Set(editor.selection().flatMap((l) => lookOverrides(p.objectStyles, l.frame.domain)))
    return LOOK_KEYS.filter((k) => found.has(k))
  }
  const r = textRead(editor)
  if (!r) return []
  if (kind === 'paragraph') return Object.keys(r.p) as OverrideName[]
  // over a style of either kind: a character with none of its own has its paragraph's
  return [...new Set([...Object.keys(r.characters), ...r.mixed])].filter(isPlainKey)
}

export function clearOverrides(editor: FolioEditor, kind: FolioStyleKind, only?: readonly OverrideName[]): boolean {
  const p = editor.payload
  if (!p) return false
  const keys = only ?? styleOverrides(editor, kind)
  if (!keys.length) return false
  if (isTableKind(kind)) return clearTableOverrides(editor, kind, keys)
  if (kind === 'paragraph') return formatStoryParagraphs(editor, { clearP: keys as (keyof ParagraphAttributes)[] })
  if (kind === 'character') return formatCharacters(editor, Object.fromEntries(keys.map((k) => [k, null])) as CharacterEdit)
  return setFrames(editor, (d) => {
    const from = resolveObjectStyle(p.objectStyles, d.style)
    return withLook(d, Object.fromEntries((keys as LookKey[]).filter((k) => k in from).map((k) => [k, from[k]])))
  }, editor.text.clearStyle)
}

/** Every change made by hand, of every kind. */
export function clearAllOverrides(editor: FolioEditor): boolean {
  const kinds: FolioStyleKind[] = editor.textEdit ? ['character', 'paragraph'] : editor.cells ? ['character', 'paragraph', 'cell'] : STYLE_KINDS.slice()
  return kinds.map((k) => clearOverrides(editor, k)).some(Boolean)
}

export function applyStyle(editor: FolioEditor, kind: FolioStyleKind, id: string | null): boolean {
  const p = editor.payload
  if (!p) return false
  if (isTableKind(kind)) return applyTableStyle(editor, kind, id)
  if (kind === 'paragraph') return formatStoryParagraphs(editor, { ps: id })
  if (kind === 'character') return formatCharacters(editor, { cs: id })
  const look = resolveObjectStyle(p.objectStyles, id)
  return setFrames(editor, (d) => ({ ...withLook(d, look), style: id }), editor.text.style)
}

/* ------------------------------ making and changing them ------------------------------ */

const without = <T extends object>(o: T, keys: Iterable<string>): T => {
  const out = { ...o } as Record<string, unknown>
  for (const k of keys) delete out[k]
  return out as T
}

/** What was done by hand becomes part of a style, and stops being by hand. */
function takeIn(editor: FolioEditor, p: FolioPayload, kind: FolioStyleKind, style: FolioStyle): { style: FolioStyle; rest: FolioPatch | null } | null {
  if (kind === 'object') {
    const [l] = editor.selection()
    if (!l) return null
    const s = style as ObjectStyle
    const parent = resolveObjectStyle(p.objectStyles, s.basedOn)
    const mine = lookOf(l.frame.domain)
    const look = Object.fromEntries(LOOK_KEYS.filter((k) => k in mine && (!s.basedOn || JSON.stringify(mine[k]) !== JSON.stringify(parent[k]))).map((k) => [k, mine[k]]))
    // what the frame says nothing of (it has no text, or no picture) stays as the style had it
    return { style: { ...s, look: { ...without(s.look, Object.keys(mine)), ...look } }, rest: editFrames(p, [...editor.selected], (f) => (f.domain.style === s.id ? f : { ...f, domain: { ...f.domain, style: s.id } })) }
  }
  const r = textRead(editor)
  if (!r) return null
  const { cs: _c, ps: _p, p: _q, object: _o, ...characters } = r.characters
  const targets = formattedStories(editor)
  const clear = Object.fromEntries(Object.keys(characters).map((k) => [k, null])) as CharacterEdit
  const each = (edit: (c: RichText, from: number, to: number) => RichText) => batch(targets.map((t) => textPatch(t.storyId, t.content, edit(t.content, t.from, t.to))))
  if (kind === 'character') {
    const s = style as CharacterStyle
    return { style: { ...s, attributes: { ...s.attributes, ...characters } }, rest: each((c, a, b) => formatInStory(c, a, b, { ...clear, cs: s.id })) }
  }
  const s = style as ParagraphStyle
  return { style: { ...s, paragraph: { ...s.paragraph, ...r.p }, character: { ...s.character, ...characters } }, rest: each((c, a, b) => formatParagraphsInStory(formatInStory(c, a, b, clear), a, b, { ps: s.id, clearP: true })) }
}

/** A style of what is selected, based on the one it has, and given to it. */
export function createStyle(editor: FolioEditor, kind: FolioStyleKind, name: string): string | null {
  if (isTableKind(kind)) return createTableStyle(editor, kind, name)
  const p = editor.payload
  const from = currentStyle(editor, kind)
  if (!p || from === undefined) return null
  const id = nid('sty')
  const base = { id, name, basedOn: from }
  const blank: FolioStyle = kind === 'object' ? { ...base, look: {} } : kind === 'character' ? { ...base, attributes: {} } : { ...base, paragraph: {}, character: {} }
  const made = takeIn(editor, p, kind, blank)
  return made && editor.apply(batch([listPatch(p, kind, [...stylesOf(p, kind), made.style]), made.rest]), editor.text.styles) ? id : null
}

/** Make a style what its selected use has become. Every other use follows. */
export function redefineStyle(editor: FolioEditor, kind: FolioStyleKind, id: string): boolean {
  if (isTableKind(kind)) return redefineTableStyle(editor, kind, id)
  const p = editor.payload
  const style = p && stylesOf(p, kind).find((s) => s.id === id)
  if (!p || !style || currentStyle(editor, kind) !== id) return false
  const made = takeIn(editor, p, kind, style)
  if (!made) return false
  const change = restyled(p, kind, stylesOf(p, kind).map((s) => (s.id === id ? made.style : s)))
  return editor.apply(batch([made.rest, change]), editor.text.styles)
}

/** How many paragraphs, runs or frames have a style. */
export function usesOfStyle(p: FolioPayload, kind: FolioStyleKind, id: string): number {
  if (isTableKind(kind)) return usesOfTableStyle(p, kind, id)
  if (kind === 'object') return framesOfStyle(p, id).length
  let n = 0
  for (const s of Object.values(p.stories)) for (const span of s.content) if ((kind === 'paragraph' ? span.insert === '\n' && span.attributes?.ps : span.attributes?.cs) === id) n++
  return n
}

export function editStyle(editor: FolioEditor, kind: FolioStyleKind, id: string, change: { name?: string; group?: string; basedOn?: string | null; next?: string | null }): boolean {
  const p = editor.payload
  if (!p || (change.name !== undefined && !change.name.trim())) return false
  if (change.basedOn && styleWouldLoop(stylesOf(p, kind), id, change.basedOn)) return false
  const list = stylesOf(p, kind).map((s) => {
    if (s.id !== id) return s
    const next = { ...s, ...change }
    if (change.group !== undefined && !change.group.trim()) delete next.group
    if ('next' in change && !change.next) delete (next as ParagraphStyle).next
    return next
  })
  return editor.apply(restyled(p, kind, list), editor.text.styles)
}

/**
 * Take a style away. What has it takes `into` in its place, or with nothing in
 * its place keeps its look: the style's values become its own.
 */
export function deleteStyle(editor: FolioEditor, kind: FolioStyleKind, id: string, into: string | null = null): boolean {
  const p = editor.payload
  const gone = p && stylesOf(p, kind).find((s) => s.id === id)
  if (!p || !gone || into === id) return false
  if (isTableKind(kind)) return deleteTableStyle(editor, kind, id, into)
  const list = stylesOf(p, kind)
    .filter((s) => s.id !== id)
    .map((s) => ({ ...s, ...(s.basedOn === id ? { basedOn: gone.basedOn, ...foldIn(kind, gone, s) } : {}), ...((s as ParagraphStyle).next === id ? { next: null } : {}) }) as FolioStyle)
  let uses: FolioPatch | null
  if (kind === 'object') {
    const look = resolveObjectStyle(p.objectStyles, into)
    uses = editFrames(p, framesOfStyle(p, id).map((f) => f.id), (f) => ({ ...f, domain: { ...withLook(f.domain, look), style: into } }))
  } else uses = batch(Object.values(p.stories).map((s) => textPatch(s.id, s.content, detachText(p, s.content, kind, (x) => x === id, into))))
  // a cell whose style names the paragraph style that goes names the other
  const cells = kind === 'paragraph' ? paragraphStyleGone(p, (x) => (x === id ? into : x)) : null
  return editor.apply(batch([uses, listPatch(p, kind, list), cells]), editor.text.styles)
}

/** A style that was based on one that goes, with what it had from it. */
function foldIn(kind: FolioStyleKind, gone: FolioStyle, s: FolioStyle): Partial<ParagraphStyle & CharacterStyle & ObjectStyle> {
  if (kind === 'object') return { look: { ...(gone as ObjectStyle).look, ...(s as ObjectStyle).look } }
  if (kind === 'character') return { attributes: { ...(gone as CharacterStyle).attributes, ...(s as CharacterStyle).attributes } }
  const [a, b] = [gone as ParagraphStyle, s as ParagraphStyle]
  return { paragraph: { ...a.paragraph, ...b.paragraph }, character: { ...a.character, ...b.character } }
}

/** A text without some of its styles: with another in their place, or with their values set by hand. */
function detachText(p: FolioPayload, content: RichText, kind: 'paragraph' | 'character', is: (id: string) => boolean, into: string | null, from = 0, to = Infinity): RichText {
  let offset = 0
  let touched = false
  // the paragraph each span is in is known at its end
  const ends = kind === 'paragraph' ? richParagraphs(content) : []
  let para = 0
  const next = content.map((s) => {
    const at = offset
    offset += s.insert.length
    const a = s.attributes ?? {}
    if (kind === 'character') {
      if (!a.cs || !is(a.cs) || offset <= from || at >= to) return s
      touched = true
      const { cs, ...own } = a
      return { ...s, attributes: into ? { ...own, cs: into } : { ...characterStyleAttributes(p.styles, cs), ...own } }
    }
    while (ends[para] && ends[para].end < at) para++
    const q = ends[para]
    if (!q?.ps || !is(q.ps) || q.end < from || q.start > to) return s
    touched = true
    const style = paragraphStyleAttributes(p.styles, q.ps)
    const { ps: _ps, ...own } = a
    const attributes = into ? own : { ...style.character, ...characterStyleAttributes(p.styles, a.cs), ...own }
    return { ...s, attributes: s.insert === '\n' ? { ...attributes, ...(into ? { ps: into } : { p: { ...style.paragraph, ...a.p } }) } : attributes }
  })
  return touched ? next : content
}

/** What is selected keeps its look, and follows its style no more. */
export function breakStyle(editor: FolioEditor, kind: FolioStyleKind): boolean {
  const p = editor.payload
  if (!p) return false
  if (isTableKind(kind)) return breakTableStyle(editor, kind)
  if (kind === 'object') return setFrames(editor, { style: null }, editor.text.style)
  return editStories(editor, (t) => {
    const next = detachText(p, t.content, kind, () => true, null, t.from, Math.max(t.to, t.from + 1))
    return next === t.content ? null : next
  }, editor.text.style)
}

/* ------------------------------ from other documents ------------------------------ */

/** Styles of another publication, taken into this one. The names that were in both, and said different things, are given back. */
export function importStyles(editor: FolioEditor, from: Pick<FolioPayload, 'styles' | 'objectStyles' | 'tableStyles' | 'cellStyles'>, policy: StyleConflict): readonly string[] | null {
  const made = editor.payload && takenStyles(editor.payload, from, policy)
  return made && editor.apply(made.patch, editor.text.styles) ? made.conflicts : null
}

/** What it takes for a publication to have the styles of another. */
export function takenStyles(p: FolioPayload, from: Pick<FolioPayload, 'styles' | 'objectStyles' | 'tableStyles' | 'cellStyles'>, policy: StyleConflict): { patch: FolioPatch | null; conflicts: readonly string[] } {
  const all = (list: readonly { id: string }[]) => list.map((s) => s.id)
  const type = mergeTypeStyles(p.styles, from.styles, { paragraph: all(from.styles.paragraph), character: all(from.styles.character) }, policy, () => nid('sty'))
  const objects = mergeStyleList(p.objectStyles, from.objectStyles, all(from.objectStyles), policy, () => nid('sty'))
  const cells = mergeStyleList(p.cellStyles, from.cellStyles.map((s) => ({ ...s, look: renameInCell(s.look, { paragraph: (id) => type.paragraph.get(id) ?? null }) })), all(from.cellStyles), policy, () => nid('sty'))
  const tables = mergeStyleList(p.tableStyles, from.tableStyles.map((s) => ({ ...s, look: renameInTable(s.look, { cell: (id) => cells.ids.get(id) ?? null }) })), all(from.tableStyles), policy, () => nid('sty'))
  const patch = batch([{ op: 'doc', before: { styles: p.styles, objectStyles: p.objectStyles, tableStyles: p.tableStyles, cellStyles: p.cellStyles }, after: { styles: type.styles, objectStyles: objects.list, tableStyles: tables.list, cellStyles: cells.list } }, restyleFrames(p, objects.list)])
  return { patch, conflicts: [...type.conflicts, ...objects.conflicts, ...tables.conflicts, ...cells.conflicts] }
}

/**
 * The styles that go with things pasted from another publication: brought in
 * when this one has none of that id or name, and otherwise this one's own —
 * a paste never changes what is already on the page.
 */
export function pastedStyles(p: FolioPayload, from: FolioPayload, objects: readonly FolioObject[], stories: Readonly<Record<string, FolioStory>>): { patch: FolioPatch | null; objects: readonly FolioObject[]; stories: Readonly<Record<string, FolioStory>> } {
  if (from.styles === p.styles && from.objectStyles === p.objectStyles && from.tableStyles === p.tableStyles && from.cellStyles === p.cellStyles) return { patch: null, objects, stories }
  const used = { paragraph: new Set<string>(), character: new Set<string>() }
  for (const s of Object.values(stories)) {
    for (const { attributes: a } of s.content) {
      if (a?.ps) used.paragraph.add(a.ps)
      if (a?.cs) used.character.add(a.cs)
    }
  }
  // the styles of tables name those of cells, and those name paragraphs'
  const tables = Object.values(stories).flatMap((s) => (s.table ? [s.table] : []))
  const tableIds = new Set(tables.flatMap((t) => (t.style ? [t.style] : [])))
  const cellIds = new Set<string>()
  const regions = (l: Partial<TableLook>) => [l.header, l.footer, l.body, l.firstColumn, l.lastColumn].forEach((id) => id && cellIds.add(id))
  for (const id of tableIds) for (const s of styleChain(from.tableStyles, id)) regions(s.look)
  for (const t of tables) {
    regions(t.look)
    for (const r of t.rows) for (const c of Object.values(r.cells)) {
      if (c.style) cellIds.add(c.style)
      if (c.look.paragraph) used.paragraph.add(c.look.paragraph)
    }
  }
  for (const id of cellIds) for (const s of styleChain(from.cellStyles, id)) if (s.look.paragraph) used.paragraph.add(s.look.paragraph)
  const looks = new Set(objects.flatMap((o) => (isFrame(o) && o.domain.style ? [o.domain.style] : [])))
  const type = mergeTypeStyles(p.styles, from.styles, used, 'keep', () => nid('sty'))
  const object = mergeStyleList(p.objectStyles, from.objectStyles, looks, 'keep', () => nid('sty'))
  const renamed = (map: ReadonlyMap<string, string>, id: string | undefined) => (id ? map.get(id) : undefined)
  const names: StyleNames = { paragraph: (id) => type.paragraph.get(id) ?? null, cell: (id) => cells.ids.get(id) ?? null, table: (id) => table.ids.get(id) ?? null }
  const cells = mergeStyleList(p.cellStyles, from.cellStyles.map((s) => ({ ...s, look: renameInCell(s.look, names) })), cellIds, 'keep', () => nid('sty'))
  const table = mergeStyleList(p.tableStyles, from.tableStyles.map((s) => ({ ...s, look: renameInTable(s.look, names) })), tableIds, 'keep', () => nid('sty'))
  return {
    patch: { op: 'doc', before: { styles: p.styles, objectStyles: p.objectStyles, tableStyles: p.tableStyles, cellStyles: p.cellStyles }, after: { styles: type.styles, objectStyles: object.list, tableStyles: table.list, cellStyles: cells.list } },
    objects: objects.map((o) => (isFrame(o) && o.domain.style ? { ...o, domain: { ...o.domain, style: renamed(object.ids, o.domain.style) ?? null } } : o)),
    stories: Object.fromEntries(
      Object.entries(stories).map(([id, s]) => [
        id,
        { ...s, ...(s.table ? { table: renameStyles(s.table, names) } : {}), content: s.content.map((x) => (x.attributes?.ps || x.attributes?.cs ? { ...x, attributes: { ...x.attributes, ps: renamed(type.paragraph, x.attributes.ps), cs: renamed(type.character, x.attributes.cs) } } : x)) },
      ]),
    ),
  }
}
