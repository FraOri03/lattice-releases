import { plainText } from '../../../services/richText'
import { folioEn, folioIt } from '../i18n/messages'
import { cellStories } from './tables'
import { threadOf } from './threads'
import type { FolioFrame, FolioPayload } from './types'

/** The names frames are given when they are made, in every language a document may have been made in. */
const GIVEN = new Set([folioEn, folioIt].flatMap(({ steps: s }) => [s.textFrame, s.imageFrame, s.rectangle, s.ellipse, s.tableFrame]))

const EXCERPT = 60

/** The first words of a frame's text; empty when it has none, or only carries on another frame's. */
export function opening(p: FolioPayload, f: FolioFrame): string {
  const { text } = f.domain
  if (!text) return ''
  const first = threadOf(p.tree, text.storyId)[0]
  if (first && first.id !== f.id && !f.domain.override) return ''
  let out = ''
  const story = p.stories[text.storyId]
  const said = story?.table ? cellStories(story.table).slice(0, 8).flatMap((id) => p.stories[id]?.content ?? []) : (story?.content ?? [])
  for (const s of said) {
    out += plainText([s])
    if (out.length > EXCERPT * 2) break
  }
  const words = out.replace(/[\p{Cc}\p{Co}\s]+/gu, ' ').trim()
  return words.length > EXCERPT ? `${words.slice(0, EXCERPT).trimEnd()}…` : words
}

/** What a frame is called in a list: its own name, or, while it has only the one it was made with, the words it begins with. */
export function titleOf(p: FolioPayload | null, f: FolioFrame): string {
  return (p && GIVEN.has(f.name) && opening(p, f)) || f.name
}
