import { firstOrder } from '../../../object/node'
import { ancestorsOf } from '../../../object/tree'
import { insertRichSpans, normalizeRich, plainText } from '../../../services/richText'
import { keyBetween, newStory } from './document'
import { resolveFrame } from './masters'
import { batch, textPatch, updateIn, type FolioPatch } from './patch'
import { isFrame, type FolioFrame, type FolioObject, type FolioPayload, type FolioTree } from './types'

/**
 * Threads (29.5): which frames a story runs through, in order.
 *
 * The order is the frames' own `thread` keys and nothing else holds it, so
 * there is no list to go out of step: a frame deleted from the middle leaves
 * the frames around it threaded to each other, and the words it showed run on
 * into the next.
 */

const THREADS = new WeakMap<FolioTree, ReadonlyMap<string, readonly FolioFrame[]>>()

function threads(tree: FolioTree): ReadonlyMap<string, readonly FolioFrame[]> {
  let map = THREADS.get(tree)
  if (map) return map
  const out = new Map<string, FolioFrame[]>()
  for (const o of Object.values(tree.objects)) {
    if (!isFrame(o) || !o.domain.text) continue
    const v = o.domain.override
    // a page's version of a master's frame shows the master's text until the page writes its own: it is no part of that thread
    if (v && (v.removed || !v.keys.includes('story'))) continue
    const list = out.get(o.domain.text.storyId)
    // as it reads: its text may be its own while its place is still the master's
    const reads = v ? resolveFrame(tree, o) : o
    if (list) list.push(reads)
    else out.set(o.domain.text.storyId, [reads])
  }
  for (const list of out.values()) {
    list.sort((a, b) => {
      const x = a.domain.text!.thread
      const y = b.domain.text!.thread
      return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1
    })
  }
  map = out
  THREADS.set(tree, map)
  return map
}

/** The frames a story runs through, first to last. */
export function threadOf(tree: FolioTree, storyId: string): readonly FolioFrame[] {
  return threads(tree).get(storyId) ?? []
}

const keyed = (order: string | null | undefined) => (order == null ? null : ({ order } as FolioObject))

/** The master a frame belongs to, or `null` for one on a document page: a thread never runs between the two. */
const realm = (tree: FolioTree, id: string) => ancestorsOf(tree, id).find((o) => o.domain.type === 'folio.master')?.id ?? null

/** A page's version of a master's frame that still shows the master's text is in no thread: `ownStory` gives it a text first. */
const inThread = (tree: FolioTree, f: FolioFrame) => threadOf(tree, f.domain.text!.storyId).some((x) => x.id === f.id)

/** Whether the text of `fromId` may run on into `toId`. */
export function canLink(payload: FolioPayload, fromId: string, toId: string): boolean {
  const from = payload.tree.objects[fromId]
  const to = payload.tree.objects[toId]
  if (!isFrame(from) || !isFrame(to) || fromId === toId || !from.domain.text || to.domain.override) return false
  if (!inThread(payload.tree, from)) return false
  if (to.domain.content === 'image') return false
  if (to.domain.text && to.domain.text.storyId === from.domain.text.storyId) return false
  // a frame already in a thread of its own is taken only when it is all of it
  if (to.domain.text && threadOf(payload.tree, to.domain.text.storyId).length > 1) return false
  // rows go on in an empty frame, and a table is not a part of another text
  const own = to.domain.text ? payload.stories[to.domain.text.storyId] : undefined
  if (own?.table || (payload.stories[from.domain.text.storyId]?.table && own && plainText(own.content).length > 1)) return false
  return realm(payload.tree, fromId) === realm(payload.tree, toId)
}

/**
 * Thread one frame's text into another. An empty frame joins the thread after
 * the first; one that had text of its own brings it, at the end of the story —
 * no word is dropped by making a link.
 */
export function linkFrames(payload: FolioPayload, fromId: string, toId: string): FolioPatch | null {
  if (!canLink(payload, fromId, toId)) return null
  const from = payload.tree.objects[fromId] as FolioFrame
  const to = payload.tree.objects[toId] as FolioFrame
  const { storyId, thread } = from.domain.text!
  const list = threadOf(payload.tree, storyId)
  const next = list[list.findIndex((f) => f.id === fromId) + 1]
  const key = keyBetween(keyed(thread), keyed(next?.domain.text?.thread))
  const base = to.domain.text ?? { ...from.domain.text! }
  const joined: FolioFrame = { ...to, domain: { ...to.domain, content: 'text', text: { ...base, storyId, thread: key } } }
  const own = to.domain.text ? payload.stories[to.domain.text.storyId] : undefined
  const story = payload.stories[storyId]
  const brought = own && plainText(own.content).length > 1 ? own : null
  const patches: (FolioPatch | null)[] = [updateIn(payload.tree, [joined])]
  if (story && brought) {
    const empty = plainText(story.content).length <= 1
    const content = empty ? normalizeRich(brought.content) : normalizeRich([...story.content, ...brought.content])
    patches.push(textPatch(storyId, story.content, content))
  }
  if (own) patches.push({ op: 'stories', before: { [own.id]: own }, after: { [own.id]: null } })
  return batch(patches)
}

/**
 * Break the thread after a frame. The text stays where the thread began — what
 * no longer fits is overset there, and said so — and the frames after it are
 * left threaded to each other, empty.
 */
export function unlinkAfter(payload: FolioPayload, frameId: string): FolioPatch | null {
  const f = payload.tree.objects[frameId]
  if (!isFrame(f) || !f.domain.text || !inThread(payload.tree, f)) return null
  const list = threadOf(payload.tree, f.domain.text.storyId)
  const rest = list.slice(list.findIndex((x) => x.id === frameId) + 1)
  if (!rest.length) return null
  const story = newStory()
  const after = rest.map((x) => ({ ...x, domain: { ...x.domain, text: { ...x.domain.text!, storyId: story.id } } }))
  return batch([{ op: 'stories', before: { [story.id]: null }, after: { [story.id]: story } }, updateIn(payload.tree, after)])
}

/** Take one frame out of its thread: its neighbours are threaded to each other, and it is left empty. */
export function unthread(payload: FolioPayload, frameId: string): FolioPatch | null {
  const f = payload.tree.objects[frameId]
  if (!isFrame(f) || !f.domain.text || !inThread(payload.tree, f) || threadOf(payload.tree, f.domain.text.storyId).length < 2) return null
  const story = newStory()
  const alone: FolioFrame = { ...f, domain: { ...f.domain, text: { ...f.domain.text, storyId: story.id, thread: firstOrder() } } }
  return batch([{ op: 'stories', before: { [story.id]: null }, after: { [story.id]: story } }, updateIn(payload.tree, [alone])])
}

/** Paste styled text at an offset of a story. */
export function insertInStory(payload: FolioPayload, storyId: string, at: number, content: Parameters<typeof insertRichSpans>[2]): FolioPatch | null {
  const story = payload.stories[storyId]
  return story ? textPatch(storyId, story.content, insertRichSpans(story.content, at, content)) : null
}
