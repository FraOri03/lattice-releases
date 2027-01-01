import { nid } from '@/lib/id'
import { adjustLayout } from '../model/adjust'
import { detachFrames, resetOverrides } from '../model/overrides'
import { addMaster, applyMaster, duplicatePages, insertPages, masterFromPages, movePages, removeMaster, removePages, updateMaster, updatePages } from '../model/pageOps'
import { applyFolioPatch, batch, updateIn, type FolioPatch } from '../model/patch'
import { columnsOf, marginBox, masterPages, pagesOf, pageSize } from '../model/spreads'
import { isPage, type ColumnGrid, type FolioPage, type FolioPayload, type FolioSetup, type MasterDomain, type PageDomain, type PageGuide, type PageSides } from '../model/types'
import type { FolioEditor } from './editor'
import { gridOf } from './snap'

/** Pages, masters, setup and guides as they are worked with (29.2, 29.7). Each is one step to undo. */

/** The pages the panel's buttons act on: the ones selected there, or the one being worked on. */
export function targetPages(editor: FolioEditor): string[] {
  const p = editor.payload
  if (!p) return []
  if (editor.pageSelection.size) return pagesOf(p.tree).filter((x) => editor.pageSelection.has(x.id)).map((x) => x.id)
  return editor.scope.kind === 'document' && editor.currentPageId ? [editor.currentPageId] : []
}

function goTo(editor: FolioEditor, ids: readonly string[]): void {
  editor.pageSelection = new Set(ids)
  editor.revealPage(ids[0] ?? null)
  editor.touch()
}

/** Pages after the ones selected, with the master the last of them has. */
export function addPages(editor: FolioEditor, count = 1, options: { afterId?: string | null; masterId?: string | null } = {}): boolean {
  const p = editor.payload
  if (!p) return false
  const after = options.afterId !== undefined ? options.afterId : (targetPages(editor).pop() ?? pagesOf(p.tree).pop()?.id ?? null)
  const model = after ? p.tree.objects[after] : undefined
  const made = insertPages(p, after, count, options.masterId !== undefined ? options.masterId : isPage(model) ? model.domain.masterId : null)
  if (!made || !editor.apply(made.patch, editor.text.addPages)) return false
  if (editor.scope.kind === 'document') goTo(editor, made.ids)
  return true
}

export function deletePages(editor: FolioEditor, ids = targetPages(editor)): boolean {
  const p = editor.payload
  if (!p || !ids.length) return false
  const patch = removePages(p, ids)
  if (!patch) editor.say('lastPage')
  return editor.apply(patch, editor.text.deletePages)
}

export function copyPages(editor: FolioEditor, ids = targetPages(editor)): boolean {
  const p = editor.payload
  const made = p && duplicatePages(p, ids)
  if (!made || !editor.apply(made.patch, editor.text.duplicatePages)) return false
  goTo(editor, made.ids)
  return true
}

/** Move pages to after another, or with `null` to the front. */
export function reorderPages(editor: FolioEditor, ids: readonly string[], afterId: string | null): boolean {
  const p = editor.payload
  return !!p && editor.apply(movePages(p, ids, afterId), editor.text.movePages)
}

/** Change pages; when the change is to their size, margins or columns, `adjust` carries what is on them along. */
export function setPages(editor: FolioEditor, ids: readonly string[], change: Partial<PageDomain> | ((p: FolioPage) => Partial<PageDomain>), label: string, adjust = false): boolean {
  const p = editor.payload
  return !!p && editor.apply(adjusted(p, updatePages(p, ids, change), adjust), label)
}

function adjusted(p: FolioPayload, patch: FolioPatch | null, adjust: boolean): FolioPatch | null {
  return patch && adjust ? batch([patch, adjustLayout(p, applyFolioPatch(p, patch))]) : patch
}

export function setSetup(editor: FolioEditor, change: Partial<FolioSetup>, label: string, options: { adjust?: boolean; merge?: string } = {}): boolean {
  const p = editor.payload
  return !!p && editor.apply(adjusted(p, setupPatch(p, change), !!options.adjust), label, options.merge)
}

const setupPatch = (p: FolioPayload, change: Partial<FolioSetup>): FolioPatch | null =>
  Object.entries(change).every(([k, v]) => JSON.stringify(p.setup[k as keyof FolioSetup]) === JSON.stringify(v)) ? null : { op: 'doc', before: { setup: p.setup }, after: { setup: { ...p.setup, ...change } } }

/** Where margins and columns are set. */
export type GridScope = 'document' | 'master' | 'pages'

/** The change to margins and columns, for its preview and for its step: `null` when it changes nothing. */
export function gridPatch(editor: FolioEditor, scope: GridScope, grid: { margins: PageSides; columns: ColumnGrid }, adjust: boolean): FolioPatch | null {
  const p = editor.payload
  if (!p) return null
  if (scope === 'document') return adjusted(p, setupPatch(p, grid), adjust)
  const ids = scope === 'pages' ? targetPages(editor) : currentMasterPages(editor)
  return adjusted(p, updatePages(p, ids, grid), adjust)
}

/** The master being edited, or the one the current page has. */
export function currentMaster(editor: FolioEditor): string | null {
  if (editor.scope.kind === 'master') return editor.scope.masterId
  return editor.currentPage?.page.domain.masterId ?? null
}

const currentMasterPages = (editor: FolioEditor): string[] => {
  const id = currentMaster(editor)
  return id ? masterPages(editor.payload!.tree, id).map((x) => x.id) : []
}

/* ------------------------------ masters ------------------------------ */

export function newMasterPage(editor: FolioEditor, name: string, basedOn: string | null = null): string | null {
  const p = editor.payload
  if (!p) return null
  const made = addMaster(p, name, basedOn)
  return editor.apply(made.patch, editor.text.newMaster) ? made.id : null
}

export function saveAsMaster(editor: FolioEditor, name: string): string | null {
  const p = editor.payload
  const made = p && masterFromPages(p, targetPages(editor), name)
  return made && editor.apply(made.patch, editor.text.newMaster) ? made.id : null
}

export function setMaster(editor: FolioEditor, id: string, change: Partial<MasterDomain> & { name?: string }): boolean {
  const p = editor.payload
  return !!p && editor.apply(updateMaster(p, id, change), editor.text.masterOptions)
}

export function deleteMaster(editor: FolioEditor, id: string): boolean {
  const p = editor.payload
  return !!p && editor.apply(removeMaster(p, id), editor.text.deleteMaster)
}

export function putMaster(editor: FolioEditor, masterId: string | null, ids = targetPages(editor)): boolean {
  const p = editor.payload
  return !!p && editor.apply(applyMaster(p, ids, masterId), editor.text.applyMaster)
}

export function resetSelected(editor: FolioEditor, ids: readonly string[] = [...editor.selected]): boolean {
  const p = editor.payload
  return !!p && editor.apply(resetOverrides(p, ids), editor.text.resetItem)
}

export function detachSelected(editor: FolioEditor, ids: readonly string[] = [...editor.selected]): boolean {
  const p = editor.payload
  return !!p && editor.apply(detachFrames(p, ids), editor.text.detachItem)
}

/* ------------------------------ guides ------------------------------ */

function withGuides(editor: FolioEditor, pageId: string, change: (guides: readonly PageGuide[]) => PageGuide[], merge?: string): boolean {
  const p = editor.payload
  const page = p?.tree.objects[pageId]
  if (!p || !isPage(page)) return false
  return editor.apply(updateIn(p.tree, [{ ...page, domain: { ...page.domain, guides: change(page.domain.guides) } }]), editor.text.guides, merge)
}

export function addGuide(editor: FolioEditor, pageId: string, guide: Omit<PageGuide, 'id' | 'locked'>): string | null {
  const id = nid('fgd')
  if (!withGuides(editor, pageId, (list) => [...list, { id, axis: guide.axis, at: guide.at, locked: false, spread: guide.spread }])) return null
  editor.guide = { pageId, guideId: id }
  editor.touch()
  return id
}

export function setGuide(editor: FolioEditor, pageId: string, guideId: string, change: Partial<Omit<PageGuide, 'id'>>): boolean {
  return withGuides(editor, pageId, (list) => list.map((g) => (g.id === guideId ? { ...g, ...change } : g)), `guide:${guideId}`)
}

export function removeGuide(editor: FolioEditor, pageId: string, guideId: string): boolean {
  return withGuides(editor, pageId, (list) => list.filter((g) => g.id !== guideId))
}

/** Rule pages into rows and columns with guides, across the page or its type area. */
export function createGuides(editor: FolioEditor, options: { rows: number; columns: number; gutter: number; within: 'margins' | 'page'; replace: boolean }): boolean {
  const p = editor.payload
  if (!p) return false
  const ids = editor.scope.kind === 'master' ? masterPages(p.tree, editor.scope.masterId).map((x) => x.id) : targetPages(editor)
  const after = ids.flatMap((id) => {
    const placed = editor.layout.pages.byId.get(id)
    if (!placed) return []
    const size = pageSize(p.setup, placed.page)
    const box = options.within === 'page' ? { x: 0, y: 0, ...size } : marginBox(size, gridOf(editor, placed).margins, placed.side)
    const line = (axis: 'x' | 'y', at: number): PageGuide => ({ id: nid('fgd'), axis, at, locked: false, spread: false })
    const between = (from: number, length: number, count: number) => (count < 2 ? [] : columnsOf({ x: from, width: length }, { count, gutter: options.gutter }).flatMap((c, i, all) => [...(i ? [c.x] : []), ...(i < all.length - 1 && options.gutter > 0 ? [c.x + c.width] : [])]))
    const made = [...between(box.x, box.width, options.columns).map((at) => line('x', at)), ...between(box.y, box.height, options.rows).map((at) => line('y', at))]
    return [{ ...placed.page, domain: { ...placed.page.domain, guides: [...(options.replace ? [] : placed.page.domain.guides), ...made] } }]
  })
  return editor.apply(updateIn(p.tree, after), editor.text.guides)
}

