import { sameValue } from '../../../services/sharedFields'
import { batch, sliceSpans, textPatch, type DocFields, type FolioPatch } from './patch'
import { DOC_FIELDS, sharedStory } from './shared'
import type { FolioObject, FolioPayload, FolioStory } from './types'
import { normalizeRich, plainText, type RichText, type TextSpan } from '../../../services/richText'
import { diffWords } from '../../../services/wordDiff'

/** Two writings of a text in one: the words of both, each where it was. */
function both(a: RichText, b: RichText): RichText {
  const out: TextSpan[] = []
  let [i, j] = [0, 0]
  for (const { kind, text } of diffWords(plainText(a), plainText(b))) {
    if (kind === 'removed') out.push(...sliceSpans(a, i, i + text.length))
    else out.push(...sliceSpans(b, j, j + text.length))
    if (kind !== 'added') i += text.length
    if (kind !== 'removed') j += text.length
  }
  return normalizeRich(out)
}

/**
 * What one publication must change to be another: a version put back (29.14), or
 * work done where the others could not see it. `keep`: what only the first has
 * stays, since nobody can say that it was deleted and not that it is new — a
 * word as much as a page.
 */
export function diffPayloads(from: FolioPayload, to: FolioPayload, options: { keep?: boolean } = {}): FolioPatch | null {
  const inserted: FolioObject[] = []
  const before: FolioObject[] = []
  const after: FolioObject[] = []
  if (from.tree !== to.tree) {
    for (const o of Object.values(to.tree.objects)) {
      const was = from.tree.objects[o.id]
      if (!was) inserted.push(o)
      else if (was !== o && !sameValue(was, o)) {
        before.push(was)
        after.push(o)
      }
    }
  }
  const removed = from.tree === to.tree || options.keep ? [] : Object.values(from.tree.objects).filter((o) => !to.tree.objects[o.id])
  const was: Record<string, FolioStory | null> = {}
  const is: Record<string, FolioStory | null> = {}
  const texts: (FolioPatch | null)[] = []
  const gone: Record<string, FolioStory | null> = {}
  if (from.stories !== to.stories) {
    for (const s of Object.values(to.stories)) {
      const old = from.stories[s.id]
      if (old === s) continue
      if (!old) {
        was[s.id] = null
        is[s.id] = s
        continue
      }
      if (!sameValue(sharedStory(old), sharedStory(s))) {
        was[s.id] = old
        is[s.id] = { ...s, content: old.content }
      }
      if (old.content !== s.content) texts.push(textPatch(s.id, old.content, options.keep ? both(old.content, s.content) : s.content))
    }
    if (!options.keep) for (const s of Object.values(from.stories)) if (!to.stories[s.id]) gone[s.id] = s
  }
  const fields = DOC_FIELDS.filter((k) => from[k] !== to[k] && !sameValue(from[k], to[k]))
  const none = Object.keys(gone)
  return batch([
    fields.length ? { op: 'doc', before: Object.fromEntries(fields.map((k) => [k, from[k]])) as DocFields, after: Object.fromEntries(fields.map((k) => [k, to[k]])) as DocFields } : null,
    Object.keys(is).length ? { op: 'stories', before: was, after: is } : null,
    ...texts,
    inserted.length ? { op: 'insert', objects: inserted } : null,
    after.length ? { op: 'update', before, after } : null,
    removed.length ? { op: 'remove', objects: removed } : null,
    none.length ? { op: 'stories', before: gone, after: Object.fromEntries(none.map((id) => [id, null])) } : null,
  ])
}
