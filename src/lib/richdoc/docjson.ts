import type { JSONContent } from '@tiptap/core'
import type { OutlineItem } from '@/types/model'

/**
 * Pure helpers over Tiptap JSON bodies. Everything the app needs from a
 * document without opening it (search snippet, outline, link graph) is
 * digested here on save and stored on RichDocMeta — document bodies are
 * never scanned at query time.
 */

export const EMPTY_DOC: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
}

/**
 * How deep a document body may nest before it is refused (22.21).
 *
 * Well beyond anything a person produces — a blockquote inside a list
 * inside a table inside a callout is single digits — and far below the
 * stack the recursive form used to overflow at.
 */
export const MAX_DOC_DEPTH = 200

/** Thrown when a body nests deeper than {@link MAX_DOC_DEPTH}. */
export class DocumentTooDeepError extends Error {
  constructor() {
    super(
      `This document nests more than ${MAX_DOC_DEPTH} levels deep, which no editor ` +
        `produces. It was not read.`,
    )
    this.name = 'DocumentTooDeepError'
  }
}

/**
 * Visit every node, iteratively, with a depth ceiling (22.21).
 *
 * It used to recurse, with no guard, and it runs on **every save** — not
 * only on import. So a body that once acquired an abnormally deep
 * structure, through a crafted ODT or a bug elsewhere, crashed the tab
 * again every time it was saved: a one-off bad import became a document
 * that could not be opened.
 *
 * An explicit stack removes the overflow as a failure mode entirely, and
 * the ceiling turns a pathological body into an error the caller can show
 * rather than a dead tab.
 *
 * @throws {DocumentTooDeepError}
 */
function walk(node: JSONContent, visit: (n: JSONContent) => void): void {
  const stack: { node: JSONContent; depth: number }[] = [{ node, depth: 0 }]
  while (stack.length) {
    const { node: current, depth } = stack.pop()!
    if (depth > MAX_DOC_DEPTH) throw new DocumentTooDeepError()
    visit(current)
    const children = current.content
    if (!children) continue
    // pushed in reverse so they come off the stack in document order, which
    // `plainText` depends on
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i], depth: depth + 1 })
    }
  }
}

export function plainText(node: JSONContent): string {
  const parts: string[] = []
  walk(node, (n) => {
    if (n.type === 'text' && n.text) parts.push(n.text)
    else if (n.type === 'wikilink') parts.push(String(n.attrs?.target ?? ''))
    else if (
      n.type === 'paragraph' ||
      n.type === 'heading' ||
      n.type === 'codeBlock' ||
      n.type === 'listItem' ||
      n.type === 'taskItem' ||
      n.type === 'tableRow'
    ) {
      parts.push('\n')
    }
  })
  return parts.join('').replace(/\n{2,}/g, '\n').trim()
}

export interface DocDigest {
  snippet: string
  wordCount: number
  outline: OutlineItem[]
  outgoingLinks: string[]
  linkedAssets: string[]
  /** What the inspector's Content says (37.16): the text's characters, spaces included. */
  charCount: number
  /** Hyperlinks and [[wikilinks]]: a link is one run of text under one address, however it is styled. */
  linkCount: number
  /** Images placed in the body itself; an embedded file of the project is counted by the inspector, which knows its kind. */
  imageCount: number
  /** The body's top-level blocks — paragraphs, headings, lists, tables… — an empty paragraph not among them. */
  blockCount: number
}

export function digestDocJson(body: JSONContent): DocDigest {
  const outline: OutlineItem[] = []
  const outgoing = new Set<string>()
  const assets = new Set<string>()
  let charCount = 0
  let linkCount = 0
  let imageCount = 0
  // the address of the link the text before this ran under, so a link's pieces count once
  let runHref: string | null = null

  walk(body, (n) => {
    if (n.type === 'heading') {
      const text = plainText(n)
      if (text) outline.push({ level: Number(n.attrs?.level ?? 1), text })
    }
    if (n.type === 'wikilink' && n.attrs?.target) {
      outgoing.add(String(n.attrs.target))
    }
    if (n.type === 'assetEmbed' && n.attrs?.assetId) {
      assets.add(String(n.attrs.assetId))
    }
    if (n.type === 'text') {
      charCount += n.text?.length ?? 0
      const href = n.marks?.find((m) => m.type === 'link')?.attrs?.href
      const at = typeof href === 'string' && href ? href : null
      if (at && at !== runHref) linkCount++
      runHref = at
      return
    }
    // anything else ends a run: a paragraph, a heading, an inline atom
    runHref = null
    if (n.type === 'wikilink') {
      charCount += String(n.attrs?.target ?? '').length
      linkCount++
    } else if (n.type === 'image') {
      imageCount++
    }
  })

  const text = plainText(body)
  return {
    snippet: text.replace(/\s+/g, ' ').slice(0, 240),
    wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
    outline: outline.slice(0, 100),
    outgoingLinks: [...outgoing],
    linkedAssets: [...assets],
    charCount,
    linkCount,
    imageCount,
    blockCount: (body.content ?? []).filter((b) => !(b.type === 'paragraph' && !b.content?.length)).length,
  }
}
