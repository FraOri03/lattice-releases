import type { RichText, SpanAttributes } from '../../../services/richText'
import { normalizeRich, plainText } from '../../../services/richText'
import type { InlineObject } from '../../../services/typeStyles'
import { applyFolioPatch, batch, textPatch, updateIn, type FolioPatch } from './patch'
import { removeObjects } from './pageOps'
import { isFrame, type FolioFrame, type FolioPayload, type FolioTree, type FrameAnchor } from './types'

/**
 * Frames that stand in the text (29.3). One is an ordinary frame at the root of
 * the document — it is on no page, since the text decides which — and a
 * character of a story, `\uFFFC`, that names it and says how much room it takes.
 *
 * The two could go out of step, so nothing keeps them in step but one place:
 * {@link settleAnchors} runs on every edit. A character deleted takes its frame
 * with it, a frame deleted its character, and a frame sized its room.
 */

export const OBJECT = '\uFFFC'
export const INLINE: FrameAnchor = { mode: 'inline', shift: 0, x: 'left', y: 'top', overX: 'column', overY: 'line', dx: 0, dy: 0 }

const HELD = new WeakMap<RichText, ReadonlyMap<string, number>>()
const NONE: ReadonlyMap<string, number> = new Map()

/** The frames standing in a text, and the offset each one is at. */
export function objectsIn(content: RichText): ReadonlyMap<string, number> {
  let out = HELD.get(content)
  if (out) return out
  let at = 0
  let found: Map<string, number> | null = null
  for (const s of content) {
    const id = s.attributes?.object?.id
    if (id && !found?.has(id)) (found ??= new Map()).set(id, at)
    at += s.insert.length
  }
  HELD.set(content, (out = found ?? NONE))
  return out
}

const ANCHORED = new WeakMap<FolioTree, readonly FolioFrame[]>()
export function anchoredFrames(tree: FolioTree): readonly FolioFrame[] {
  let out = ANCHORED.get(tree)
  if (!out) ANCHORED.set(tree, (out = Object.values(tree.objects).filter((o): o is FolioFrame => isFrame(o) && !!o.domain.anchor)))
  return out
}

/** Which story a frame stands in, and where. */
export function anchorHome(payload: Pick<FolioPayload, 'stories'>, id: string): { storyId: string; offset: number } | null {
  for (const s of Object.values(payload.stories)) {
    const offset = objectsIn(s.content).get(id)
    if (offset !== undefined) return { storyId: s.id, offset }
  }
  return null
}

/** The room a frame takes in its line: none, when it is put elsewhere by it. */
export const roomOf = (f: FolioFrame): InlineObject => (f.domain.anchor?.mode === 'inline' ? { id: f.id, width: f.domain.width, height: f.domain.height, shift: f.domain.anchor.shift } : { id: f.id, width: 0, height: 0, shift: 0 })

const sameRoom = (a: InlineObject, b: InlineObject) => a.width === b.width && a.height === b.height && a.shift === b.shift

/** What an edit must also do so that the frames in the text and the characters they stand on agree. */
export function settleAnchors(before: FolioPayload, next: FolioPayload): FolioPatch | null {
  if (before.tree === next.tree && before.stories === next.stories) return null
  if (!anchoredFrames(before.tree).length && !anchoredFrames(next.tree).length) return null
  const patches: FolioPatch[] = []
  let p = next
  // one that goes may hold a text with another in it
  for (let pass = 0; pass < 8; pass++) {
    const { objects } = p.tree
    const seen = new Set<string>()
    const made: (FolioPatch | null)[] = []
    for (const story of Object.values(p.stories)) {
      if (!objectsIn(story.content).size) continue
      let changed = false
      const content = story.content.flatMap((s) => {
        const o = s.attributes?.object
        if (!o) return [s]
        const f = objects[o.id]
        if (!isFrame(f) || !f.domain.anchor || seen.has(o.id)) {
          changed = true
          return []
        }
        seen.add(o.id)
        const room = roomOf(f)
        if (sameRoom(o, room)) return [s]
        changed = true
        return [{ ...s, attributes: { ...s.attributes, object: room } }]
      })
      if (changed) made.push(textPatch(story.id, story.content, normalizeRich(content)))
    }
    const lost = anchoredFrames(p.tree).filter((f) => !seen.has(f.id))
    // only where the text put it: where it is on the page is not its own to keep
    const placed = anchoredFrames(p.tree).filter((f) => seen.has(f.id) && (f.transform[4] !== 0 || f.transform[5] !== 0 || f.parentId !== null))
    made.push(updateIn(p.tree, placed.map((f) => ({ ...f, parentId: null, transform: [f.transform[0], f.transform[1], f.transform[2], f.transform[3], 0, 0] as const }))), lost.length ? removeObjects(p, lost.map((f) => f.id)) : null)
    const patch = batch(made)
    if (!patch) break
    patches.push(patch)
    p = applyFolioPatch(p, patch)
  }
  return batch(patches)
}

/** Stand a frame in a text, where `attributes` are what is typed there. */
export function insertObject(content: RichText, offset: number, f: FolioFrame, attributes: SpanAttributes | undefined): RichText {
  const at = Math.max(0, Math.min(offset, plainText(content).length - 1))
  const { object: _o, p: _p, ps: _ps, ...own } = attributes ?? {}
  const out: { insert: string; attributes?: SpanAttributes }[] = []
  let from = 0
  let done = false
  for (const s of content) {
    const cut = at - from
    if (!done && cut >= 0 && cut < s.insert.length) {
      if (cut) out.push({ ...s, insert: s.insert.slice(0, cut) })
      out.push({ insert: OBJECT, attributes: { ...own, object: roomOf(f) } }, { ...s, insert: s.insert.slice(cut) })
      done = true
    } else out.push(s)
    from += s.insert.length
  }
  return normalizeRich(out)
}
