import { pieceOf } from '../layout/standing'
import { plainText } from '../../../services/richText'
import { formatInUnit } from '../../../services/measure'
import { creativeImages } from '../../../services/images'
import type { FolioCatalog } from '../i18n/messages'
import { opening, titleOf } from '../model/frameTitle'
import { masterName } from '../model/masters'
import type { FolioFrame } from '../model/types'
import { cellsIn } from '../model/tables'
import type { FolioEditor } from './editor'
import { activeTable } from './tables'
import { readFrame } from './frames'

/**
 * The spread in words. The pages are a canvas, which says nothing to a screen
 * reader or to an agent driving the app: this is what is on them, frame by
 * frame, for whoever reads the document and not the picture of it.
 */

export interface FrameDescription {
  id: string
  title: string
  selected: boolean
  /** Its kind, place, size, text and state, in the order they are asked for. */
  facts: string[]
}

export interface PageDescription {
  id: string
  title: string
  facts: string[]
  frames: FrameDescription[]
}

/** What a frame is called in a list. */
export const frameTitle = (editor: FolioEditor, f: FolioFrame): string => titleOf(editor.shown, f)

export function describeFrame(editor: FolioEditor, id: string, words: FolioCatalog): FrameDescription | null {
  const l = editor.locate(id)
  const p = editor.shown
  if (!l || !p) return null
  const { frame, placed } = l
  const d = frame.domain
  const w = words.outline
  const n = (v: number) => formatInUnit(v, editor.unit, 1)
  const at = readFrame(frame)
  const facts = [words.frame.contents[d.content], words.bar.at(n(at.x), n(at.y), editor.unit), words.bar.size(n(at.width), n(at.height), editor.unit)]
  if (Math.abs(at.angle) > 0.05) facts.push(w.turned(Math.round(at.angle * 10) / 10))
  if (d.text) {
    const item = editor.layout.items(placed).find((i) => i.frame.id === id)
    const t = item && editor.layout.textOf(placed, item)
    const { table } = p.stories[d.text.storyId] ?? {}
    if (table) facts.push(`${words.tables.menu} ${words.tables.title(table.rows.length, table.columns.length)}`)
    const title = frameTitle(editor, frame)
    const said = opening(p, frame)
    if (said && said !== title) facts.push(`“${said}”`)
    if (!said && t?.position === 0) facts.push(w.empty)
    if (item && t && t.count > 1 && !pieceOf(item.frame)) facts.push(words.frame.frameOf(t.position + 1, t.count))
    if (t?.overset) facts.push(words.frame.overset)
  }
  if (d.content === 'image') {
    if (!d.image) facts.push(w.empty)
    else {
      if (d.image.name !== frame.name) facts.push(d.image.name)
      if (d.image.alt) facts.push(`“${d.image.alt}”`)
      if (d.image.source.kind === 'document') facts.push(words.live.live)
      if (creativeImages.info(d.image.source.blobId) === null) facts.push(words.checks.kinds.missingImage)
    }
  }
  if (d.anchor) facts.push(words.frames.inText)
  if (d.wrap.mode !== 'none') facts.push(`${words.frame.wrap}: ${words.frame.wraps[d.wrap.mode]}`)
  if (frame.flags.locked) facts.push(w.locked)
  if (frame.flags.hidden) facts.push(w.hidden)
  return { id, title: frameTitle(editor, frame), selected: editor.selected.has(id), facts }
}

/** The cells chosen, in words: the one there is and what it says, or how many. */
export function describeCells(editor: FolioEditor, words: FolioCatalog): string {
  const on = activeTable(editor)
  if (!on?.range) return ''
  const list = cellsIn(on.table, on.range)
  const { r0, c0, r1, c1 } = on.range
  return list.length > 1 ? words.tables.cells(r1 - r0 + 1, c1 - c0 + 1) : words.tables.cell(r0 + 1, c0 + 1, plainText(editor.payload!.stories[list[0].cell.storyId]?.content ?? []).replace(/[\p{Cc}\p{Co}\s]+/gu, ' ').trim())
}

/** The pages of the spread being worked on, and what is on each, front to back. */
export function describeSpread(editor: FolioEditor, words: FolioCatalog): PageDescription[] {
  const p = editor.shown
  const current = editor.currentPage
  if (!p || !current) return []
  const n = (v: number) => formatInUnit(v, editor.unit, 1)
  // a table divided by its text is one frame in several places: it is said where it begins
  const said = new Set<string>()
  return editor.layout.pages.spreads[current.spread].pages.map((placed) => {
    const items = [...editor.layout.items(placed)].reverse()
    const shown = items.filter((i) => i.origin !== 'master')
    const own = shown.filter((i) => !said.has(i.frame.id) && !!said.add(i.frame.id))
    const { masterId } = placed.page.domain
    const lent = items.length - shown.length
    return {
      id: placed.page.id,
      title: words.common.page(placed.label),
      facts: [words.bar.size(n(placed.width), n(placed.height), editor.unit), masterId ? words.bar.master(masterName(p.tree, masterId)) : words.bar.noMaster, ...(lent ? [words.outline.lent(lent)] : []), ...(placed.page.id === current.page.id ? [words.outline.current] : [])],
      frames: own.flatMap((i) => describeFrame(editor, i.frame.id, words) ?? []),
    }
  })
}
