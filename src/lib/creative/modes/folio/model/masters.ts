import { childrenOf } from '../../../object/tree'
import { masterPages, type PageSide } from './spreads'
import { isFrame, isMaster, type FolioFrame, type FolioMaster, type FolioPage, type FolioPayload, type FolioTree, type FrameDomain, type OverrideKey } from './types'

/**
 * Masters, and what a page changes of them (29.2).
 *
 * A page does not hold copies of its master's items: they are looked up when
 * the page is drawn, so a change to a master is on every page that uses it at
 * once and costs nothing to apply. A page that changes one holds a **local
 * object naming the item** and the list of what it changed; every property not
 * in that list goes on being the master's. That is the same idea a symbol's
 * overrides are built on — sparse, per property, each one resettable alone.
 *
 * Masters are based on masters. The chain is followed to its root and cut where
 * it closes, so a cycle — two clicks away, and reachable by two people editing
 * at once — costs an item, never the document.
 */

/** A master and all it is based on, the root first. */
export function masterChain(tree: FolioTree, masterId: string | null): FolioMaster[] {
  const out: FolioMaster[] = []
  const seen = new Set<string>()
  let id = masterId
  while (id && !seen.has(id)) {
    seen.add(id)
    const m = tree.objects[id]
    if (!isMaster(m)) break
    out.unshift(m)
    id = m.domain.basedOn
  }
  return out
}

/** Would basing `masterId` on `on` close a circle? */
export function wouldLoop(tree: FolioTree, masterId: string, on: string | null): boolean {
  return on === masterId || masterChain(tree, on).some((m) => m.id === masterId)
}

type Paged = Pick<FolioPayload, 'tree' | 'setup'>

/** The page of a master that a page on `side` takes. Its pages are in reading order, so bound on the right the first is the right one. */
export function masterPageFor(payload: Paged, masterId: string, side: PageSide): FolioPage | null {
  const pages = masterPages(payload.tree, masterId)
  if (!pages.length) return null
  if (side === 'single') return pages[pages.length - 1]
  return (side === 'left') === (payload.setup.binding === 'left') ? pages[0] : pages[pages.length - 1]
}

export interface PageItem {
  frame: FolioFrame
  /** Where it comes from: the page itself, the page's version of a master item, or the master. */
  origin: 'page' | 'override' | 'master'
  /** The master the item belongs to, for `override` and `master`. */
  masterId: string | null
}

/** A page's version of a master's item: what it changed over what the master says now. */
export function mergeOverride(local: FolioFrame, item: FolioFrame): FolioFrame {
  const keys = new Set<OverrideKey>(local.domain.override?.keys ?? [])
  const has = (k: OverrideKey) => keys.has(k)
  const L = local.domain
  const M = item.domain
  // a text the page wrote is the page's, even when the item has stopped being a text frame
  const written = has('story') && L.text ? L.text : null
  const text = has('text') || !M.text ? (has('text') ? L.text : written) : M.text
  const domain: FrameDomain = {
    ...M,
    override: L.override,
    ...(has('style') ? { style: L.style } : {}),
    ...(has('size') ? { width: L.width, height: L.height } : {}),
    ...(has('shape') ? { shape: L.shape, cornerRadius: L.cornerRadius, corner: L.corner, corners: L.corners, path: L.path } : {}),
    ...(has('fill') ? { fill: L.fill, gradient: L.gradient } : {}),
    ...(has('stroke') ? { stroke: L.stroke, strokeWidth: L.strokeWidth } : {}),
    ...(has('opacity') ? { opacity: L.opacity } : {}),
    ...(has('wrap') ? { wrap: L.wrap } : {}),
    ...(has('effects') ? { blend: L.blend, shadow: L.shadow, overprint: L.overprint, nonprinting: L.nonprinting } : {}),
    ...(has('image') ? { image: L.image, content: L.content } : written && !M.text ? { image: null, content: 'text' as const } : {}),
    // the frame's text settings and the text in it are two things a page can change apart
    text: text && written ? { ...text, storyId: written.storyId, thread: written.thread } : text && M.text && !has('story') ? { ...text, storyId: M.text.storyId, thread: M.text.thread } : text,
  }
  return {
    ...local,
    name: has('name') ? local.name : item.name,
    transform: has('transform') ? local.transform : item.transform,
    flags: has('flags') ? local.flags : item.flags,
    domain,
  }
}

/** How many versions of versions are followed: a chain longer than this is a loop. */
const DEPTH = 16

/** A frame as it reads: over the item it is a version of, and that over its own. */
export function resolveFrame(tree: FolioTree, frame: FolioFrame, depth = 0): FolioFrame {
  const o = frame.domain.override
  const item = o && depth < DEPTH ? tree.objects[o.itemId] : undefined
  if (!isFrame(item)) return frame
  const over = resolveFrame(tree, item, depth + 1)
  const have = MERGED.get(frame)
  if (have?.over === over) return have.reads
  const reads = mergeOverride(frame, over)
  MERGED.set(frame, { over, reads })
  return reads
}

/** What each version last read as: the same two objects give the same frame, which is how a page knows it has nothing to draw again. */
const MERGED = new WeakMap<FolioFrame, { over: FolioFrame; reads: FolioFrame }>()

const ITEMS = new WeakMap<FolioTree, Map<string, readonly PageItem[]>>()

/**
 * Everything drawn on a page, back to front: its masters' items from the root
 * of the chain up, then its own. A master's item the page overrides is drawn as
 * the page's version, in the page's own stacking — the page took it off the
 * master — and one it removed is not drawn. The same goes for what a master
 * overrides of the one it is based on.
 */
export function pageItems(payload: Paged, page: FolioPage, side: PageSide): readonly PageItem[] {
  const chain = page.domain.masterId && !page.domain.hideMaster ? masterChain(payload.tree, page.domain.masterId) : []
  return itemsOver(payload, page, chain, side)
}

/** A master page's items, the master itself being shown: what it inherits, then its own. */
export function masterPageItems(payload: Paged, masterId: string, page: FolioPage, side: PageSide): readonly PageItem[] {
  return itemsOver(payload, page, masterChain(payload.tree, masterId).filter((m) => m.id !== masterId), side)
}

function itemsOver(payload: Paged, page: FolioPage, chain: readonly FolioMaster[], side: PageSide): readonly PageItem[] {
  const { tree } = payload
  let kept = ITEMS.get(tree)
  if (!kept) ITEMS.set(tree, (kept = new Map()))
  const key = `${page.id}|${side}|${payload.setup.binding}`
  const have = kept.get(key)
  if (have) return have

  const own = childrenOf(tree, page.id).filter(isFrame)
  const layers = chain.flatMap((master) => {
    const from = masterPageFor(payload, master.id, side)
    return from ? [{ masterId: master.id, frames: childrenOf(tree, from.id).filter(isFrame) }] : []
  })
  // what anything above has made its own version of is not drawn where it came from
  const taken = new Set<string>()
  for (const frames of [...layers.map((l) => l.frames), own]) for (const f of frames) if (f.domain.override) taken.add(f.domain.override.itemId)

  const out: PageItem[] = []
  for (const { masterId, frames } of layers) {
    for (const f of frames) {
      if (taken.has(f.id) || f.domain.override?.removed) continue
      out.push({ frame: resolveFrame(tree, f), origin: 'master', masterId })
    }
  }
  for (const f of own) {
    const o = f.domain.override
    if (o?.removed) continue
    const item = o ? tree.objects[o.itemId] : undefined
    // the item is gone from its master: the page keeps what it has of it
    out.push(isFrame(item) ? { frame: resolveFrame(tree, f), origin: 'override', masterId: masterOf(tree, item) } : { frame: f, origin: 'page', masterId: null })
  }
  kept.set(key, out)
  return out
}

export function masterOf(tree: FolioTree, item: FolioFrame): string | null {
  const page = item.parentId ? tree.objects[item.parentId] : undefined
  return page?.parentId ?? null
}

/** The page's version of a master item, when it has one. */
export function overrideOn(tree: FolioTree, pageId: string, itemId: string): FolioFrame | null {
  return (childrenOf(tree, pageId).find((o) => isFrame(o) && o.domain.override?.itemId === itemId) as FolioFrame | undefined) ?? null
}

/** The pages a master is applied to, directly or through a master based on it. */
export function pagesUsing(payload: Pick<FolioPayload, 'tree'>, masterId: string, pages: readonly FolioPage[]): FolioPage[] {
  return pages.filter((p) => masterChain(payload.tree, p.domain.masterId).some((m) => m.id === masterId))
}

/** What a master is called wherever it is named: "A · Editorial". */
export function masterName(tree: FolioTree, masterId: string): string {
  const m = tree.objects[masterId]
  return isMaster(m) ? [m.domain.prefix, m.name].filter(Boolean).join(' · ') : ''
}
