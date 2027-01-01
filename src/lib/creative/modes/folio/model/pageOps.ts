import { fieldsIn, isNote } from './long'
import { newObjectId } from '../../../object/node'
import { childrenOf } from '../../../object/tree'
import { keyBetween, keysBetween, lastOrder, MAX_PAGES, newMaster, newPage, newStory, nextPrefix } from './document'
import { wouldLoop, masterChain } from './masters'
import { detachFrames } from './overrides'
import { batch, updateIn, type FolioPatch } from './patch'
import { masterPages, mastersOf, pagesOf } from './spreads'
import { allStories, copyTable } from './tables'
import { isFrame, isMaster, isPage, type FolioObject, type FolioPage, type FolioPayload, type FolioStory, type MasterDomain, type PageDomain, type PageSection } from './types'

/**
 * What can be done to pages, masters and sections (29.2): each a function from
 * a document to the patch that does it, or `null` when there is nothing to do.
 */

/** An object and everything under it, parents first. */
export function subtree(payload: FolioPayload, id: string): FolioObject[] {
  const root = payload.tree.objects[id]
  if (!root) return []
  const out: FolioObject[] = [root]
  for (let i = 0; i < out.length; i++) out.push(...childrenOf(payload.tree, out[i].id))
  return out
}

/** Insert `count` pages after a page (`null`: at the front), with a master applied. */
export function insertPages(payload: FolioPayload, afterId: string | null, count: number, masterId: string | null = null): { patch: FolioPatch; ids: string[] } | null {
  const pages = pagesOf(payload.tree)
  const n = Math.min(Math.round(count), MAX_PAGES - pages.length)
  if (!(n > 0)) return null
  const at = afterId ? pages.findIndex((p) => p.id === afterId) : -1
  if (afterId && at < 0) return null
  const keys = keysBetween(pages[at] ?? null, pages[at + 1] ?? null, n)
  const objects = keys.map((order) => newPage(order, { masterId }))
  return { patch: { op: 'insert', objects }, ids: objects.map((o) => o.id) }
}

/** Copy objects and all they hold: new ids, their stories copied, threads within the copy kept. */
export function copyObjects(payload: FolioPayload, roots: readonly FolioObject[], place: (root: FolioObject, i: number) => Pick<FolioObject, 'order' | 'parentId'>): { objects: FolioObject[]; stories: Record<string, FolioStory>; rootIds: string[] } {
  const objects: FolioObject[] = []
  const stories: Record<string, FolioStory> = {}
  const copied = new Map<string, string>()
  const rootIds: string[] = []
  /** A text copied, and copies of the frames standing in it. */
  const storyCopy = (from: FolioStory): string => {
    const have = copied.get(from.id)
    if (have) return have
    const story = newStory(from.content, from.name)
    copied.set(from.id, story.id)
    if (from.content.some((s) => s.attributes?.object)) {
      story.content = from.content.map((s) => {
        const o = s.attributes?.object
        const f = o && payload.tree.objects[o.id]
        if (!o || !isFrame(f)) return s
        const id = newObjectId()
        const inner = f.domain.text && payload.stories[f.domain.text.storyId]
        standing.push({ ...f, id, domain: inner ? { ...f.domain, text: { ...f.domain.text!, storyId: storyCopy(inner) } } : f.domain })
        return { ...s, attributes: { ...s.attributes, object: { ...o, id } } }
      })
    }
    // each copy has notes of its own
    if (fieldsIn(from.content).some(({ field }) => isNote(field.kind))) story.content = story.content.map((s) => {
      const f = s.attributes?.field
      const note = f && isNote(f.kind) ? payload.stories[f.id] : undefined
      return note ? { ...s, attributes: { ...s.attributes, field: { ...f!, id: storyCopy(note) } } } : s
    })
    if (from.generated) story.generated = from.generated
    if (from.table) story.table = copyTable(from.table, (id) => (payload.stories[id] ? storyCopy(payload.stories[id]) : id))
    stories[story.id] = story
    return story.id
  }
  const standing: FolioObject[] = []
  roots.forEach((root, i) => {
    const ids = new Map<string, string>()
    for (const o of subtree(payload, root.id)) {
      const id = newObjectId()
      ids.set(o.id, id)
      let domain = o.domain
      if (domain.type === 'folio.frame' && domain.text) {
        const from = payload.stories[domain.text.storyId]
        // a version of a master's item that kept the master's text goes on reading it
        const own = !domain.override || domain.override.keys.includes('story')
        if (from && own) {
          domain = { ...domain, text: { ...domain.text, storyId: storyCopy(from) } }
        }
      }
      const isRoot = o.id === root.id
      objects.push({ ...o, id, domain, ...(isRoot ? place(root, i) : { parentId: ids.get(o.parentId!)! }) } as FolioObject)
      if (isRoot) rootIds.push(id)
    }
  })
  return { objects: [...objects, ...standing], stories, rootIds }
}

const storiesPatch = (stories: Record<string, FolioStory>): FolioPatch | null => {
  const ids = Object.keys(stories)
  return ids.length ? { op: 'stories', before: Object.fromEntries(ids.map((id) => [id, null])), after: stories } : null
}

/** Duplicate pages, after the last of them. */
export function duplicatePages(payload: FolioPayload, pageIds: readonly string[]): { patch: FolioPatch; ids: string[] } | null {
  const pages = pagesOf(payload.tree)
  const chosen = pages.filter((p) => pageIds.includes(p.id))
  if (!chosen.length || pages.length + chosen.length > MAX_PAGES) return null
  const at = pages.indexOf(chosen[chosen.length - 1])
  const keys = keysBetween(pages[at], pages[at + 1] ?? null, chosen.length)
  const { objects, stories, rootIds } = copyObjects(payload, chosen, (_root, i) => ({ order: keys[i], parentId: null }))
  // a copy starts no section: the numbering would restart twice
  const cleaned = objects.map((o) => (isPage(o) && o.domain.section ? { ...o, domain: { ...o.domain, section: null } } : o))
  return { patch: batch([storiesPatch(stories), { op: 'insert', objects: cleaned }])!, ids: rootIds }
}

/** Stories no frame shows once `gone` are removed: they leave with them. */
export function orphanedStories(payload: FolioPayload, gone: ReadonlySet<string>): FolioPatch | null {
  const candidates = new Set<string>()
  for (const id of gone) {
    const o = payload.tree.objects[id]
    if (isFrame(o) && o.domain.text) candidates.add(o.domain.text.storyId)
  }
  if (!candidates.size) return null
  for (const o of Object.values(payload.tree.objects)) {
    if (!isFrame(o) || !o.domain.text || gone.has(o.id)) continue
    // a version that kept its master's text only repeats the item's own answer, and may be out of date
    const v = o.domain.override
    if (v && !v.keys.includes('story') && payload.tree.objects[v.itemId]) continue
    candidates.delete(o.domain.text.storyId)
  }
  const before: Record<string, FolioStory | null> = {}
  const after: Record<string, null> = {}
  // a table goes with what is in its cells
  for (const id of [...candidates]) for (const cell of payload.stories[id]?.table ? allStories(payload.stories[id].table!) : []) candidates.add(cell)
  for (const id of candidates) {
    const story = payload.stories[id]
    if (!story) continue
    before[id] = story
    after[id] = null
  }
  return Object.keys(before).length ? { op: 'stories', before, after } : null
}

export function removeObjects(payload: FolioPayload, ids: readonly string[]): FolioPatch | null {
  const all = new Map<string, FolioObject>()
  for (const id of ids) for (const o of subtree(payload, id)) all.set(o.id, o)
  if (!all.size) return null
  // a page's version of an item that goes keeps what it was showing, as a frame of its own
  const versions: string[] = []
  for (const o of Object.values(payload.tree.objects)) if (isFrame(o) && o.domain.override && all.has(o.domain.override.itemId) && !all.has(o.id)) versions.push(o.id)
  return batch([detachFrames(payload, versions), { op: 'remove', objects: [...all.values()] }, orphanedStories(payload, new Set(all.keys()))])
}

/**
 * Remove pages. A document keeps at least one; a section that started on a page
 * that goes starts on the next one that stays, so the numbering of what is left
 * does not change because a blank was taken out.
 */
export function removePages(payload: FolioPayload, pageIds: readonly string[]): FolioPatch | null {
  const pages = pagesOf(payload.tree)
  const gone = new Set(pages.filter((p) => pageIds.includes(p.id)).map((p) => p.id))
  if (!gone.size || gone.size >= pages.length) return null
  const heirs: FolioPage[] = []
  let carried: PageSection | null = null
  for (const p of pages) {
    if (gone.has(p.id)) {
      if (p.domain.section) carried = p.domain.section
      continue
    }
    if (carried && !p.domain.section) heirs.push({ ...p, domain: { ...p.domain, section: carried } })
    carried = null
  }
  return batch([updateIn(payload.tree, heirs), removeObjects(payload, [...gone])])
}

/** Move pages so that they follow `afterId` (`null`: to the front), keeping their order among themselves. */
export function movePages(payload: FolioPayload, pageIds: readonly string[], afterId: string | null): FolioPatch | null {
  const pages = pagesOf(payload.tree)
  const moving = pages.filter((p) => pageIds.includes(p.id))
  if (!moving.length) return null
  const rest = pages.filter((p) => !moving.includes(p))
  // dropped on one of themselves: after the nearest page before it that stays
  let anchor = afterId
  if (anchor && moving.some((p) => p.id === anchor)) {
    let i = pages.findIndex((p) => p.id === anchor)
    while (i >= 0 && moving.includes(pages[i])) i--
    anchor = i >= 0 ? pages[i].id : null
  }
  const at = anchor ? rest.findIndex((p) => p.id === anchor) : -1
  if (anchor && at < 0) return null
  const next = [...rest.slice(0, at + 1), ...moving, ...rest.slice(at + 1)]
  if (next.every((p, i) => p === pages[i])) return null
  const keys = keysBetween(rest[at] ?? null, rest[at + 1] ?? null, moving.length)
  return updateIn(payload.tree, moving.map((p, i) => ({ ...p, order: keys[i] })))
}

export function updatePages(payload: FolioPayload, pageIds: readonly string[], change: Partial<PageDomain> | ((p: FolioPage) => Partial<PageDomain>)): FolioPatch | null {
  const after: FolioPage[] = []
  for (const id of pageIds) {
    const p = payload.tree.objects[id]
    if (!isPage(p)) continue
    const next = { ...p.domain, ...(typeof change === 'function' ? change(p) : change) }
    if (JSON.stringify(next) !== JSON.stringify(p.domain)) after.push({ ...p, domain: next })
  }
  return updateIn(payload.tree, after)
}

/* ------------------------------------------------------------------ */
/* Masters                                                             */
/* ------------------------------------------------------------------ */

/** A new master, with as many pages as the document's spreads have. */
export function addMaster(payload: FolioPayload, name: string, basedOn: string | null = null): { patch: FolioPatch; id: string } {
  const masters = mastersOf(payload.tree)
  const master = newMaster(keyBetween({ order: lastOrder(payload.tree, null) } as FolioObject, null), nextPrefix(masters), name, basedOn)
  const count = payload.setup.facing ? 2 : 1
  const pages = keysBetween(null, null, count).map((order) => newPage(order, {}, master.id))
  return { patch: { op: 'insert', objects: [master, ...pages] }, id: master.id }
}

/** A master made from a page as it is: its own objects become the master's. */
export function masterFromPages(payload: FolioPayload, pageIds: readonly string[], name: string): { patch: FolioPatch; id: string } | null {
  const chosen = pagesOf(payload.tree).filter((p) => pageIds.includes(p.id)).slice(0, 2)
  if (!chosen.length) return null
  const { patch, id } = addMaster(payload, name, chosen[0].domain.masterId)
  const inserted = (patch as Extract<FolioPatch, { op: 'insert' }>).objects
  const targets = inserted.filter(isPage)
  const patches: (FolioPatch | null)[] = [patch]
  chosen.forEach((page, i) => {
    const into = chosen.length === 1 ? targets[targets.length - 1] : targets[i]
    if (!into) return
    const frames = childrenOf(payload.tree, page.id).filter(isFrame)
    const { objects, stories } = copyObjects(payload, frames, (root) => ({ order: root.order, parentId: into.id }))
    patches.push(storiesPatch(stories), objects.length ? { op: 'insert', objects } : null)
  })
  return { patch: batch(patches)!, id }
}

export function updateMaster(payload: FolioPayload, masterId: string, change: Partial<MasterDomain> & { name?: string }): FolioPatch | null {
  const m = payload.tree.objects[masterId]
  if (!isMaster(m)) return null
  const { name = m.name, ...domain } = change
  if (domain.basedOn !== undefined && wouldLoop(payload.tree, masterId, domain.basedOn)) return null
  const next = { ...m, name, domain: { ...m.domain, ...domain } }
  return next.name === m.name && next.domain.prefix === m.domain.prefix && next.domain.basedOn === m.domain.basedOn ? null : updateIn(payload.tree, [next])
}

/**
 * Remove a master. Pages it was applied to take the one it was based on, and so
 * do the masters based on it: what they inherited from further down stays.
 */
export function removeMaster(payload: FolioPayload, masterId: string): FolioPatch | null {
  const m = payload.tree.objects[masterId]
  if (!isMaster(m)) return null
  const heir = m.domain.basedOn
  const after: FolioObject[] = []
  for (const p of pagesOf(payload.tree)) if (p.domain.masterId === masterId) after.push({ ...p, domain: { ...p.domain, masterId: heir } })
  for (const o of mastersOf(payload.tree)) if (o.domain.basedOn === masterId) after.push({ ...o, domain: { ...o.domain, basedOn: heir } })
  return batch([updateIn(payload.tree, after), removeObjects(payload, [masterId])])
}

/**
 * Apply a master (`null`: none) to pages. What a page had made its own of the
 * old master's items stays on it, as ordinary frames: applying a master is not a
 * way to lose what was written on a page.
 */
export function applyMaster(payload: FolioPayload, pageIds: readonly string[], masterId: string | null): FolioPatch | null {
  if (masterId && !isMaster(payload.tree.objects[masterId])) return null
  const kept = new Set<string>()
  for (const m of masterChain(payload.tree, masterId)) for (const p of masterPages(payload.tree, m.id)) for (const o of childrenOf(payload.tree, p.id)) kept.add(o.id)
  const loose: string[] = []
  for (const id of pageIds) {
    const page = payload.tree.objects[id]
    if (!isPage(page) || page.domain.masterId === masterId) continue
    for (const f of childrenOf(payload.tree, id)) if (isFrame(f) && f.domain.override && !kept.has(f.domain.override.itemId)) loose.push(f.id)
  }
  return batch([detachFrames(payload, loose), updatePages(payload, pageIds, { masterId })])
}

/* ------------------------------------------------------------------ */
/* Page ranges                                                         */
/* ------------------------------------------------------------------ */

/**
 * The pages a person means by "1-4, 7, iv": labels as they are written on the
 * pages, or positions with a leading `+`, as the reference applications have
 * it. `null` when any part of it names no page, so a typing mistake is said and
 * not silently dropped.
 */
export function parsePageRange(text: string, pages: readonly { page: FolioPage; index: number; label: string }[]): string[] | null {
  const find = (token: string): number => {
    const t = token.trim()
    if (/^\+\d+$/.test(t)) {
      const i = Number(t.slice(1)) - 1
      return i >= 0 && i < pages.length ? i : -1
    }
    const exact = pages.findIndex((p) => p.label === t)
    return exact >= 0 ? exact : pages.findIndex((p) => p.label.toLowerCase() === t.toLowerCase())
  }
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return null
  const out = new Set<number>()
  for (const part of parts) {
    const whole = find(part)
    if (whole >= 0) {
      out.add(whole)
      continue
    }
    // a label may have a dash of its own ("A-1"): the one that parts two pages is the first that does
    const run = [...part.matchAll(/[-–]/g)].map((m) => [find(part.slice(0, m.index)), find(part.slice(m.index + 1))]).find(([a, b]) => a >= 0 && b >= a)
    if (!run) return null
    for (let i = run[0]; i <= run[1]; i++) out.add(i)
  }
  return [...out].sort((a, b) => a - b).map((i) => pages[i].page.id)
}

/** Pages as a person writes them: runs joined with a dash. */
export function formatPageRange(indices: readonly number[], labelOf: (index: number) => string): string {
  const sorted = [...indices].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    out.push(j > i ? `${labelOf(sorted[i])}–${labelOf(sorted[j])}` : labelOf(sorted[i]))
    i = j + 1
  }
  return out.join(', ')
}
