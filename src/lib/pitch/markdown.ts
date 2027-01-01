import type { JSONContent } from '@tiptap/core'
import { linesOf, plainFromDoc, type TextLine, type TextRun } from '../present/richtext.js'

/**
 * A text component's words as people type them (after 43). Before this the
 * inspector edited the plain projection and wrote it back as plain
 * paragraphs, so one typo fixed in a box with a bold word, a list or a link
 * lost all three. Two ways in now keep them:
 *
 * - a little Markdown in the inspector: `**bold**`, `*italic*`, `__underline__`,
 *   `[link](https://…)`, `- ` and `1. ` for lists, two spaces a level;
 * - the stage's own editor, whose DOM — what `renderLines` draws, plus what a
 *   browser's contenteditable adds (`div`, `b`, `i`, `br`) — reads back here.
 *
 * Both meet in `TextLine`s, the projection renderers and exporters already
 * share, and become a document in the shape rich documents use.
 */

/* ---------------- lines ↔ document ---------------- */

const marksOf = (r: TextRun): JSONContent['marks'] => {
  const marks: NonNullable<JSONContent['marks']> = []
  if (r.bold) marks.push({ type: 'bold' })
  if (r.italic) marks.push({ type: 'italic' })
  if (r.underline) marks.push({ type: 'underline' })
  if (r.href) marks.push({ type: 'link', attrs: { href: r.href } })
  return marks.length ? marks : undefined
}

const paragraph = (runs: TextRun[]): JSONContent => {
  const content = runs.filter((r) => r.text).map((r) => ({ type: 'text', text: r.text, ...(marksOf(r) ? { marks: marksOf(r) } : {}) }))
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
}

/** Lines back into a document: consecutive list lines nest by level into lists of items. */
export function docFromLines(lines: TextLine[]): JSONContent {
  const content: JSONContent[] = []
  let i = 0
  const list = (level: number, kind: 'bullet' | 'number'): JSONContent => {
    const items: JSONContent[] = []
    while (i < lines.length) {
      const l = lines[i]
      if (!l.list || l.level < level) break
      if (l.level > level) {
        // a deeper line belongs to the item before it (or starts one)
        const nested = list(l.level, l.list)
        const last = items[items.length - 1]
        if (last) last.content = [...(last.content ?? []), nested]
        else items.push({ type: 'listItem', content: [{ type: 'paragraph' }, nested] })
        continue
      }
      if (l.list !== kind) break
      items.push({ type: 'listItem', content: [paragraph(l.runs)] })
      i++
    }
    return { type: kind === 'bullet' ? 'bulletList' : 'orderedList', content: items }
  }
  while (i < lines.length) {
    const l = lines[i]
    if (l.list) content.push(list(l.level, l.list))
    else {
      content.push(paragraph(l.runs))
      i++
    }
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

/** Runs next to each other with the same marks become one. */
function merge(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = []
  for (const r of runs) {
    if (!r.text) continue
    const last = out[out.length - 1]
    if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.underline === !!r.underline && last.href === r.href) last.text += r.text
    else out.push({ ...r })
  }
  return out
}

/* ---------------- markdown ---------------- */

const escapeMd = (s: string) => s.replace(/([\\*_[\]])/g, '\\$1')
const escapeStart = (s: string) => s.replace(/^( *)([-•]) /, '$1\\$2 ').replace(/^( *)(\d+)([.)]) /, '$1$2\\$3 ')

/** A document as the inspector shows it. */
export function docToMarkdown(doc: JSONContent | undefined): string {
  const counters: number[] = []
  return linesOf(doc)
    .map((l) => {
      let prefix = ''
      if (l.list) {
        counters.length = l.level + 1
        counters[l.level] = l.list === 'number' ? (counters[l.level] ?? 0) + 1 : 0
        prefix = `${'  '.repeat(l.level)}${l.list === 'number' ? `${counters[l.level]}. ` : '- '}`
      } else counters.length = 0
      const body = l.runs
        .map((r) => {
          let t = escapeMd(r.text)
          if (r.underline) t = `__${t}__`
          if (r.italic) t = `*${t}*`
          if (r.bold) t = `**${t}**`
          if (r.href) t = `[${t}](${r.href})`
          return t
        })
        .join('')
      // a paragraph that merely starts like a list item stays a paragraph
      return prefix + (l.list ? body : escapeStart(body))
    })
    .join('\n')
}

/** Inline Markdown into runs: `**`, `*`, `__`, `[text](href)` and backslash escapes. */
export function parseInline(src: string): TextRun[] {
  const runs: TextRun[] = []
  const state = { bold: false, italic: false, underline: false }
  let href: string | undefined
  let buf = ''
  const flush = () => {
    if (buf) runs.push({ text: buf, ...(state.bold ? { bold: true } : {}), ...(state.italic ? { italic: true } : {}), ...(state.underline ? { underline: true } : {}), ...(href ? { href } : {}) })
    buf = ''
  }
  // a link's closing "](href)" is found ahead, so an unmatched "[" stays text
  const linkEnd = (from: number): { text: number; href: string; end: number } | null => {
    let depth = 0
    for (let j = from; j < src.length; j++) {
      const ch = src[j]
      if (ch === '\\') {
        j++
        continue
      }
      if (ch === '[') depth++
      else if (ch === ']') {
        if (depth) depth--
        else {
          const m = /^\(([^)\s]+)\)/.exec(src.slice(j + 1))
          return m ? { text: j, href: m[1], end: j + 1 + m[0].length } : null
        }
      }
    }
    return null
  }
  let closeLinkAt = -1
  let resumeAt = -1
  for (let i = 0; i < src.length; i++) {
    if (i === closeLinkAt) {
      flush()
      href = undefined
      closeLinkAt = -1
      i = resumeAt - 1
      continue
    }
    const ch = src[i]
    if (ch === '\\' && i + 1 < src.length) {
      buf += src[++i]
      continue
    }
    if (ch === '[' && !href) {
      const link = linkEnd(i + 1)
      if (link) {
        flush()
        href = link.href
        closeLinkAt = link.text
        resumeAt = link.end
        continue
      }
    }
    if (src.startsWith('**', i)) {
      flush()
      state.bold = !state.bold
      i++
      continue
    }
    if (src.startsWith('__', i)) {
      flush()
      state.underline = !state.underline
      i++
      continue
    }
    if (ch === '*') {
      flush()
      state.italic = !state.italic
      continue
    }
    buf += ch
  }
  flush()
  return merge(runs)
}

/** What the inspector's text becomes: lines, lists by their markers, marks inline. */
export function markdownToDoc(text: string): JSONContent {
  const lines: TextLine[] = text.split('\n').map((raw) => {
    const m = /^( *)([-*•]|\d+[.)]) (.*)$/.exec(raw)
    if (!m) return { runs: parseInline(raw), level: 0 }
    return { runs: parseInline(m[3]), list: /\d/.test(m[2]) ? 'number' : 'bullet', level: Math.floor(m[1].length / 2) }
  })
  return docFromLines(lines)
}

/* ---------------- the stage editor's DOM ---------------- */

const BLOCKS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE'])

/**
 * Read an edited box back: `p`/`div` are paragraphs, `ul`/`ol` lists (nested
 * ones a level deeper), `br` a line break, and the marks are whatever wraps
 * a piece of text — `strong`/`b`, `em`/`i`, `u`, `a[href]`, or a span whose
 * style says so.
 */
export function docFromDom(root: Element): JSONContent {
  const lines: TextLine[] = []
  let current: TextLine | null = null
  const open = (list: TextLine['list'], level: number) => {
    current = { runs: [], ...(list ? { list } : {}), level }
    lines.push(current)
    return current
  }
  const walk = (node: Node, marks: Omit<TextRun, 'text'>, list: TextLine['list'], level: number) => {
    if (node.nodeType === 3) {
      const text = (node.textContent ?? '').replace(/\u00a0/g, ' ').replace(/[\r\n]+/g, ' ')
      if (!text) return
      ;(current ?? open(list, level)).runs.push({ text, ...marks })
      return
    }
    if (node.nodeType !== 1) return
    const el = node as HTMLElement
    const tag = el.tagName
    if (tag === 'BR') {
      // a break ends a line; the one a browser leaves last in a block holds an empty line open, no more
      if (el.nextSibling || !current) open(list, level)
      return
    }
    if (tag === 'UL' || tag === 'OL') {
      const nested = !!list
      for (const child of el.childNodes) walk(child, marks, tag === 'UL' ? 'bullet' : 'number', nested ? level + 1 : level)
      current = null
      return
    }
    const next = { ...marks }
    if (tag === 'STRONG' || tag === 'B' || /^(bold|[6-9]00)$/.test(el.style?.fontWeight ?? '')) next.bold = true
    if (tag === 'EM' || tag === 'I' || el.style?.fontStyle === 'italic') next.italic = true
    if (tag === 'U' || (el.style?.textDecoration ?? '').includes('underline')) next.underline = true
    if (tag === 'A' && el.getAttribute('href')) next.href = el.getAttribute('href') ?? undefined
    if (BLOCKS.has(tag)) {
      // a block starts a line; a list item keeps its list's kind
      open(tag === 'LI' ? list : undefined, tag === 'LI' ? level : 0)
      for (const child of el.childNodes) walk(child, next, tag === 'LI' ? list : undefined, level)
      current = null
      return
    }
    for (const child of el.childNodes) walk(child, next, list, level)
  }
  for (const child of root.childNodes) walk(child, {}, undefined, 0)
  // a browser leaves a trailing empty line after the last block
  while (lines.length > 1 && !lines[lines.length - 1].runs.length && !lines[lines.length - 1].list) lines.pop()
  return docFromLines(lines.map((l) => ({ ...l, runs: merge(l.runs) })))
}

/** The fields a text component keeps in step: the document and its plain projection. */
export const textFields = (doc: JSONContent): { doc: JSONContent; text: string } => ({ doc, text: plainFromDoc(doc) })
