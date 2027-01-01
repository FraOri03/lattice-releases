import { newObjectId } from '../../../object/node'
import { childrenOf } from '../../../object/tree'
import { matrixEquals } from '../../../object/transform'
import { keyBetween } from './document'
import { masterChain, overrideOn, resolveFrame } from './masters'
import { batch, updateIn, type FolioPatch } from './patch'
import { removeObjects } from './pageOps'
import { masterPages } from './spreads'
import { copyStory } from './tables'
import { isFrame, isPage, type FolioFrame, type FolioObject, type FolioPage, type FolioPayload, type FolioStory, type FrameDomain, type OverrideKey } from './types'

/**
 * Changing frames (29.2, 29.3). Every edit of a frame goes through
 * {@link editFrames}, which hands the caller the frame as it *reads* — the
 * master's item under the page's changes — and works out from what comes back
 * which properties the page has now made its own. No tool has to know whether
 * the frame it is dragging came from a master.
 */

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Which properties differ between two readings of a frame. */
export function changedKeys(before: FolioFrame, after: FolioFrame): OverrideKey[] {
  const b = before.domain
  const a = after.domain
  const out: OverrideKey[] = []
  const add = (key: OverrideKey, changed: boolean) => void (changed && out.push(key))
  add('style', b.style !== a.style)
  add('transform', !matrixEquals(before.transform, after.transform))
  add('size', b.width !== a.width || b.height !== a.height)
  add('shape', b.shape !== a.shape || b.cornerRadius !== a.cornerRadius || b.corner !== a.corner || !same(b.corners, a.corners) || !same(b.path, a.path))
  add('fill', !same(b.fill, a.fill) || !same(b.gradient, a.gradient))
  add('stroke', !same(b.stroke, a.stroke) || b.strokeWidth !== a.strokeWidth)
  add('opacity', b.opacity !== a.opacity)
  add('wrap', !same(b.wrap, a.wrap))
  add('effects', b.blend !== a.blend || !same(b.shadow, a.shadow) || !same(b.overprint, a.overprint) || b.nonprinting !== a.nonprinting)
  add('image', !same(b.image, a.image) || b.content !== a.content)
  add('flags', !same(before.flags, after.flags))
  add('name', before.name !== after.name)
  const story = (t: FrameDomain['text']) => (t ? [t.storyId, t.thread] : null)
  const options = (t: FrameDomain['text']) => (t ? { ...t, storyId: '', thread: '' } : null)
  add('story', !same(story(b.text), story(a.text)))
  add('text', !same(options(b.text), options(a.text)))
  return out
}

/** Change frames by a function of what they read as. */
export function editFrames(payload: FolioPayload, ids: readonly string[], change: (frame: FolioFrame) => FolioFrame): FolioPatch | null {
  const after: FolioObject[] = []
  for (const id of ids) {
    const f = payload.tree.objects[id]
    if (!isFrame(f)) continue
    const reads = resolveFrame(payload.tree, f)
    const next = change(reads)
    if (next === reads) continue
    const o = f.domain.override
    if (!o) {
      after.push(next)
      continue
    }
    const changed = changedKeys(reads, next)
    if (!changed.length && next.order === f.order && next.parentId === f.parentId) continue
    after.push({ ...next, domain: { ...next.domain, override: { ...o, keys: [...new Set([...o.keys, ...changed])] } } })
  }
  return updateIn(payload.tree, after)
}

/** Change frames' domains; the common case of {@link editFrames}. */
export function editDomains(payload: FolioPayload, ids: readonly string[], change: Partial<FrameDomain> | ((d: FrameDomain, f: FolioFrame) => Partial<FrameDomain>)): FolioPatch | null {
  return editFrames(payload, ids, (f) => ({ ...f, domain: { ...f.domain, ...(typeof change === 'function' ? change(f.domain, f) : change) } }))
}

/**
 * Where a page's new version of a master's item goes in the page's stack: under
 * everything of the page's own, as the item was, and over the versions of items
 * that were under it. Taking a background onto a page must not cover the page.
 */
function orderOfOverride(payload: FolioPayload, pageId: string, itemId: string): string {
  const { tree } = payload
  const page = tree.objects[pageId] as FolioPage
  const chain = masterChain(tree, page.domain.masterId ?? page.parentId)
  const stack = chain.flatMap((m) => masterPages(tree, m.id).flatMap((p) => childrenOf(tree, p.id).map((o) => o.id)))
  const rank = stack.indexOf(itemId)
  const own = childrenOf(tree, pageId)
  const under = (o: FolioObject) => isFrame(o) && !!o.domain.override && stack.indexOf(o.domain.override.itemId) < rank
  const at = own.findIndex((o) => !under(o))
  return at < 0 ? keyBetween(own[own.length - 1], null) : keyBetween(own[at - 1], own[at])
}

/**
 * Take a master's item onto a page: a local object that names it and has
 * changed nothing yet, so everything about it still follows the master.
 */
export function overrideItem(payload: FolioPayload, pageId: string, itemId: string, removed = false): { patch: FolioPatch; id: string } | null {
  const item = payload.tree.objects[itemId]
  if (!isPage(payload.tree.objects[pageId]) || !isFrame(item)) return null
  const have = overrideOn(payload.tree, pageId, itemId)
  if (have) {
    if (have.domain.override!.removed === removed) return null
    return { patch: updateIn(payload.tree, [{ ...have, domain: { ...have.domain, override: { ...have.domain.override!, removed } } }])!, id: have.id }
  }
  const reads = resolveFrame(payload.tree, item)
  const local: FolioFrame = {
    ...reads,
    id: newObjectId(),
    parentId: pageId,
    order: orderOfOverride(payload, pageId, itemId),
    domain: { ...reads.domain, override: { itemId, keys: [], removed } },
  }
  return { patch: { op: 'insert', objects: [local] }, id: local.id }
}

/** Give a page's items back to their master: the page's versions of them go. */
export function resetOverrides(payload: FolioPayload, frameIds: readonly string[]): FolioPatch | null {
  const ids = frameIds.filter((id) => {
    const f = payload.tree.objects[id]
    return isFrame(f) && !!f.domain.override
  })
  return ids.length ? removeObjects(payload, ids) : null
}

/**
 * Cut versions of master items loose: each becomes an ordinary frame that looks
 * exactly as it did, with a copy of the text it was showing. One the page had
 * removed simply goes.
 */
export function detachFrames(payload: FolioPayload, frameIds: readonly string[]): FolioPatch | null {
  const after: FolioObject[] = []
  const gone: string[] = []
  const stories: Record<string, FolioStory> = {}
  for (const id of frameIds) {
    const f = payload.tree.objects[id]
    if (!isFrame(f) || !f.domain.override) continue
    if (f.domain.override.removed) {
      gone.push(id)
      continue
    }
    const reads = resolveFrame(payload.tree, f)
    let text = reads.domain.text
    if (text && !f.domain.override.keys.includes('story')) {
      const copy = copyStory(payload.stories, payload.stories[text.storyId])
      Object.assign(stories, copy.stories)
      text = { ...text, storyId: copy.id }
    }
    after.push({ ...reads, domain: { ...reads.domain, text, override: null } })
  }
  const ids = Object.keys(stories)
  return batch([
    ids.length ? { op: 'stories', before: Object.fromEntries(ids.map((id) => [id, null])), after: stories } : null,
    updateIn(payload.tree, after),
    gone.length ? removeObjects(payload, gone) : null,
  ])
}

/** The page's own copy of the text of a master's item, made the first time that text is edited there. */
export function ownStory(payload: FolioPayload, frameId: string): { patch: FolioPatch; storyId: string } | null {
  const f = payload.tree.objects[frameId]
  if (!isFrame(f) || !f.domain.override || f.domain.override.keys.includes('story')) return null
  const reads = resolveFrame(payload.tree, f)
  if (!reads.domain.text) return null
  const copy = copyStory(payload.stories, payload.stories[reads.domain.text.storyId])
  const override = { ...f.domain.override, keys: [...f.domain.override.keys, 'story' as const] }
  const next: FolioFrame = { ...reads, domain: { ...reads.domain, override, text: { ...reads.domain.text, storyId: copy.id } } }
  return { patch: batch([{ op: 'stories', before: Object.fromEntries(Object.keys(copy.stories).map((id) => [id, null])), after: copy.stories }, updateIn(payload.tree, [next])])!, storyId: copy.id }
}
