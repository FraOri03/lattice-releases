/**
 * Minimal markdown renderer with Obsidian-style [[wikilink]] support.
 * Deliberately dependency-free for the MVP; swap for Tiptap/remark later.
 * Output is safe: source is HTML-escaped before any tags are generated.
 */

import { escapeMarkup as escapeHtml } from '@/lib/escapeMarkup'

/**
 * Scheme allow-list for markdown links/images (Phase 8 security fix):
 * escaping alone still lets `[x](javascript:…)` produce a live XSS
 * link. Anything but http(s)/mailto/relative collapses to '#'.
 */
function safeUrl(url: string): string {
  const trimmed = url.trim()
  if (/^(https?:|mailto:)/i.test(trimmed)) return trimmed
  if (/^[/#.]/.test(trimmed) && !/^\/\//.test(trimmed)) return trimmed
  return '#'
}

/** Images additionally allow safe inline data: images. */
function safeImgUrl(url: string): string {
  const trimmed = url.trim()
  if (/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(trimmed)) return trimmed
  return safeUrl(trimmed)
}

/** A tag set aside by {@link inline}: `<0>`, `<1>`, … */
const HELD = /<(\d+)>/g

/**
 * Inline markdown, in passes over one string.
 *
 * ## Why a tag with attributes leaves the string
 *
 * Each pass used to run over the output of the ones before it, tags included.
 * So a later pattern could match *inside an attribute an earlier pass had
 * written* and put a tag of its own there, and that tag's attributes carry
 * double quotes. The first of them closed the outer attribute, and what
 * followed was read as attributes of the outer tag:
 *
 *     ![a](http://u/[x](/onerror=location='javascript:alert%281%29'//))
 *
 * rendered an `<img>` with a live `onerror`, in a note any collaborator can
 * write and every other one opens. Escaping the source did not prevent it:
 * every character in that line is one a URL may contain.
 *
 * So a tag that carries attributes is taken out of the string the moment it is
 * written, and a token stands in for it until the passes are over. The token
 * is `<n>`. The source was escaped before any of this runs, so it holds no `<`:
 * a note can neither write a token nor contain one. Text captured for an
 * attribute has its tokens removed first (`bare`), so nothing held is ever
 * put back inside a quoted value, and one pass at the end restores them all.
 *
 * The tags the last four passes write (`code`, `strong`, `em`, `del`) have no
 * attributes, so they stay where they are.
 */
function inline(s: string): string {
  const held: string[] = []
  const hold = (tag: string): string => `<${held.push(tag) - 1}>`
  const bare = (text: string): string => text.replace(HELD, '')

  return s
    .replace(
      /!\[([^\]]*)\]\(([^)\s]+)\)/g,
      (_m, alt: string, url: string) =>
        hold(`<img alt="${bare(alt)}" src="${safeImgUrl(bare(url))}">`),
    )
    .replace(/\[\[([^\]]+)\]\]/g, (m, t: string) => {
      const target = bare(t).trim()
      // nothing to link to once what was held is taken out: leave it as text
      if (!target) return m
      return `${hold(`<a class="wikilink" role="link" tabindex="0" data-wikilink="${target}">`)}${t.trim()}</a>`
    })
    .replace(
      /\[([^\]]+)\]\(([^)\s]+)\)/g,
      (_m, label: string, url: string) =>
        `${hold(`<a href="${safeUrl(bare(url))}" target="_blank" rel="noreferrer">`)}${label}</a>`,
    )
    // a code span is held WHOLE: what is inside it is code, so neither
    // `__init__` nor `*args` may turn into emphasis
    .replace(/`([^`]+)`/g, (_m, code: string) => hold(`<code>${code}</code>`))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    /**
     * The underscore forms (#766), with the rule Markdown gives them and the
     * asterisks do not need: they open and close only at a word boundary, so
     * snake_case_names stay as typed.
     */
    .replace(/(^|[^\w])__(?=\S)([^_\n]*[^_\s])__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/(^|[^\w])_(?=[^\s_])([^_\n]*[^_\s])_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(HELD, (_m, i: string) => held[+i] ?? '')
}

// Fenced code blocks are swapped for a sentinel line before any other
// processing, then restored at the end. The sentinel is unlikely to appear
// in user text; if it somehow does without a matching block, the line is
// rendered as a plain paragraph (see guard below).
const BLOCK_OPEN = '%%LATTICE-CODE-'
const BLOCK_CLOSE = '%%'
const BLOCK_RE = /^%%LATTICE-CODE-(\d+)%%$/

export function renderMarkdown(src: string): string {
  const blocks: string[] = []
  const text = escapeHtml(
    src.replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code: string) => {
      blocks.push(code)
      return BLOCK_OPEN + (blocks.length - 1) + BLOCK_CLOSE
    }),
  )

  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  let quote = false
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`)
      list = null
    }
  }
  const closeQuote = () => {
    if (quote) {
      out.push('</blockquote>')
      quote = false
    }
  }
  const openList = (kind: 'ul' | 'ol') => {
    if (list !== kind) {
      closeList()
      out.push(`<${kind}>`)
      list = kind
    }
  }

  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()

    const block = line.match(BLOCK_RE)
    if (block && blocks[+block[1]] !== undefined) {
      closeList()
      closeQuote()
      out.push(`<pre><code>${escapeHtml(blocks[+block[1]])}</code></pre>`)
      continue
    }
    if (!line.trim()) {
      closeList()
      closeQuote()
      continue
    }
    // a pipe table: a row, then the delimiter row under it (#808)
    if (isTableRow(line) && i + 1 < lines.length && isDelimiterRow(lines[i + 1])) {
      closeList()
      closeQuote()
      const align = tableCells(lines[i + 1]).map(alignmentOf)
      const head = tableCells(line)
      const rows: string[][] = []
      let j = i + 2
      while (j < lines.length && isTableRow(lines[j].trimEnd())) {
        rows.push(tableCells(lines[j].trimEnd()))
        j++
      }
      const width = Math.max(head.length, ...rows.map((r) => r.length))
      const cell = (tag: 'th' | 'td', text: string | undefined, c: number) => {
        const a = align[c]
        return `<${tag}${a ? ` style="text-align:${a}"` : ''}>${inline(text ?? '')}</${tag}>`
      }
      const row = (tag: 'th' | 'td', cells: string[]) =>
        `<tr>${Array.from({ length: width }, (_, c) => cell(tag, cells[c], c)).join('')}</tr>`
      out.push(
        `<table><thead>${row('th', head)}</thead>` +
          `<tbody>${rows.map((r) => row('td', r)).join('')}</tbody></table>`,
      )
      i = j - 1
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      closeList()
      closeQuote()
      const level = h[1].length
      out.push(`<h${level}>${inline(h[2])}</h${level}>`)
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      closeList()
      closeQuote()
      out.push('<hr>')
      continue
    }
    const q = line.match(/^&gt;\s?(.*)$/)
    if (q) {
      closeList()
      if (!quote) {
        out.push('<blockquote>')
        quote = true
      }
      out.push(`<p>${inline(q[1])}</p>`)
      continue
    }
    const task = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)$/)
    if (task) {
      closeQuote()
      openList('ul')
      const checked = task[1] === 'x' ? ' checked' : ''
      /**
       * The item's own text is the checkbox's accessible name (33.13). It was
       * rendered beside the box and unassociated with it, so a screen reader
       * announced ten checkboxes on a note card as "checkbox, checked" with no
       * name at all -- WCAG 1.3.1 / 4.1.2. They are `disabled`, so they are
       * out of the tab order and this is not 2.1.1; a reader still reaches
       * them, and a name is the whole of what it can say.
       *
       * `aria-label` rather than a wrapping `<label>`: the text may carry
       * inline markup (a link, a wikilink), and a label containing a link is
       * a control containing a control.
       *
       * `task[2]` is already HTML-escaped -- the whole line is, before any of
       * this matching runs -- so it goes into the attribute as it is. Escaping
       * it again would announce `&quot;` out loud.
       */
      out.push(
        `<li class="task"><input type="checkbox" disabled${checked}` +
          ` aria-label="${task[2]}"> ${inline(task[2])}</li>`,
      )
      continue
    }
    const ul = line.match(/^\s*[-*]\s+(.*)$/)
    if (ul) {
      closeQuote()
      openList('ul')
      out.push(`<li>${inline(ul[1])}</li>`)
      continue
    }
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
    if (ol) {
      closeQuote()
      openList('ol')
      out.push(`<li>${inline(ol[1])}</li>`)
      continue
    }
    closeList()
    closeQuote()
    out.push(`<p>${inline(line)}</p>`)
  }
  closeList()
  closeQuote()
  return out.join('\n')
}

/* ---------------- pipe tables (#808) ---------------- */

/** A line that can be a table row: it has a pipe and is not only one. */
function isTableRow(line: string): boolean {
  const t = line.trim()
  return t.includes('|') && t !== '|'
}

/**
 * The row under a table's head: every cell dashes, colons for alignment.
 * Em and en dashes are accepted too, the form a document editor or a smart
 * punctuation pass leaves behind in an exported file.
 */
function isDelimiterRow(line: string): boolean {
  const cells = tableCells(line.trimEnd())
  return cells.length > 0 && cells.every((c) => /^:?[-\u2013\u2014]+:?$/.test(c.trim()))
}

/** The cells of a row: outer pipes dropped, `\|` kept as a literal pipe. */
function tableCells(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1)
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

function alignmentOf(delimiter: string): 'left' | 'center' | 'right' | null {
  const d = delimiter.trim()
  const left = d.startsWith(':')
  const right = d.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

export function extractWikilinks(content: string): string[] {
  return [...content.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1].trim())
}

/**
 * Point every `[[from]]` in `content` at `to` instead (#762). Matched the way
 * `openWikilink` resolves a link — trimmed, case-insensitive — so exactly the
 * links that opened the renamed item before keep opening it after.
 */
export function rewriteWikilinks(content: string, from: string, to: string): string {
  const wanted = from.trim().toLowerCase()
  if (!wanted) return content
  return content.replace(/\[\[([^\]]+)\]\]/g, (whole, target: string) =>
    target.trim().toLowerCase() === wanted ? `[[${to.trim()}]]` : whole,
  )
}
