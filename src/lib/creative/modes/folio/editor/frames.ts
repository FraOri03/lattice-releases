import { fieldsIn, isNote } from '../model/long'
import { transformRect, unionAll, type Rect } from '../../../object/bounds'
import { childrenOf, treeFromObjects } from '../../../object/tree'
import { applyToPoint, applyToVector, compose, invert, rotation, translation, type Matrix, type Point } from '../../../object/transform'
import { creativeClipboard } from '../../../services/clipboard'
import { fromHex } from '../../../services/color'
import { commonAttributes, EMPTY_RICH, richFromPlain, type RichText } from '../../../services/richText'
import { DEFAULT_STROKE, frameDomain, frameText, keyBetween, keysBetween, lastOrder, newFrame, newStory } from '../model/document'
import { allStories } from '../model/tables'
import { nearestOnGeometry, transformGeometry } from '../../trace/geometry/path'
import { readVectorClip } from '../../trace/model/vectorClip'
import { INLINE, insertObject, objectsIn } from '../model/anchors'
import { resolveFrame } from '../model/masters'
import { editDomains, editFrames, overrideItem, ownStory } from '../model/overrides'
import { copyObjects, orphanedStories, removeObjects } from '../model/pageOps'
import { fitPath, frameGeometry, insideShape, type Shaped } from '../model/shape'
import { applyFolioPatch, batch, textPatch, updateIn, type FolioPatch } from '../model/patch'
import { marginBox, pageAt, type PlacedPage } from '../model/spreads'
import { canLink, linkFrames } from '../model/threads'
import { isFrame, type FolioDomain, type FolioFrame, type FolioObject, type FolioPayload, type FolioStory, type FrameContent, type FrameDomain, type FrameImage, type FrameShape, type ImageFit } from '../model/types'
import { fitImage, refit } from './images'
import { pastedStyles } from './styles'
import type { FolioEditor, Located } from './editor'
import { gridOf } from './snap'

/** Frames as they are worked with (29.3): made, moved, sized, turned, filled, ordered, copied. */

const MIN = 1

export const unlocked = (editor: FolioEditor, ids: Iterable<string>) => [...ids].filter((id) => {
  const f = editor.locate(id)?.frame
  return f && !f.flags.locked
})

/* ------------------------------ making ------------------------------ */

export interface NewFrameSpec {
  content: FrameContent
  shape?: FrameShape
  path?: FrameDomain['path']
  fill?: FrameDomain['fill']
  stroke?: Pick<FrameDomain, 'stroke' | 'strokeWidth'>
  name?: string
  /** On the pasteboard. */
  rect: Rect
  text?: RichText
  image?: FrameImage
}

/** Put a frame on the page under its middle (or the current one) and select it. Returns its id. */
export function addFrame(editor: FolioEditor, spec: NewFrameSpec): string | null {
  const made = frameFor(editor, spec)
  if (!made) return null
  if (!editor.apply(made.patch, spec.image ? editor.text.placeImage : editor.text.newFrame)) return null
  editor.select([made.id])
  return made.id
}

/** The patch that puts a frame on a page; `p` is the document it is added to, when that is not yet the editor's. */
export function frameFor(editor: FolioEditor, spec: NewFrameSpec, p: FolioPayload | null = editor.payload): { patch: FolioPatch; id: string; storyId: string | null } | null {
  const { rect } = spec
  if (!p) return null
  const placed = pageAt(editor.layout.pages, rect.x + rect.width / 2, rect.y + rect.height / 2) ?? editor.currentPage
  if (!placed) return null
  const story = spec.content === 'text' ? newStory(spec.text ?? withDefaults(editor)) : null
  const names = editor.text
  const name = spec.name ? spec.name : spec.content === 'text' ? names.textFrame : spec.image ? spec.image.name : spec.content === 'image' ? names.imageFrame : spec.shape === 'ellipse' ? names.ellipse : spec.shape === 'path' ? names.shape : names.rectangle
  const size = { width: Math.max(MIN, rect.width), height: Math.max(MIN, rect.height) }
  const graphic = spec.content === 'graphic'
  const domain = frameDomain({
    ...size,
    content: spec.content,
    shape: spec.shape ?? 'rect',
    path: spec.path ?? null,
    fill: spec.fill !== undefined ? spec.fill : graphic ? fromHex('#d9d9d9') : null,
    stroke: null,
    ...spec.stroke,
    text: story ? frameText(story.id) : null,
    image: spec.image ?? null,
  })
  const last = lastOrder(p.tree, placed.page.id)
  const frame = newFrame(placed.page.id, keyBetween(last === null ? null : ({ order: last } as FolioObject), null), name, { x: rect.x - placed.x, y: rect.y - placed.y }, domain)
  return {
    id: frame.id,
    storyId: story?.id ?? null,
    patch: batch([story ? { op: 'stories', before: { [story.id]: null }, after: { [story.id]: story } } : null, { op: 'insert', objects: [frame] }])!,
  }
}

/** What a frame can be made as without drawing it. */
export type InsertKind = 'text' | 'image' | 'rectangle' | 'ellipse'

/**
 * Put a frame on the current page without a pointer: a text frame as large as
 * the margins, anything else in their upper half. Its fields say where it goes
 * from there. One already in just that place moves the new one aside.
 */
export function insertFrame(editor: FolioEditor, kind: InsertKind): string | null {
  const rect = freeArea(editor, kind === 'text')
  return rect && addFrame(editor, { content: kind === 'text' || kind === 'image' ? kind : 'graphic', shape: kind === 'ellipse' ? 'ellipse' : 'rect', rect })
}

/** The margins of the page being worked on, all of them or the upper half, moved clear of the corner of a frame already there. */
export function freeArea(editor: FolioEditor, whole: boolean): Rect | null {
  const placed = editor.currentPage
  if (!placed) return null
  const { margins } = gridOf(editor, placed)
  const area = marginBox(placed, margins, placed.side)
  const rect = { x: placed.x + area.x, y: placed.y + area.y, width: Math.max(MIN, area.width), height: Math.max(MIN, whole ? area.height : area.height / 2) }
  const taken = editor.layout.items(placed).filter((i) => i.origin !== 'master').map((i) => i.frame.transform)
  while (taken.some((t) => Math.abs(t[4] + placed.x - rect.x) < 1 && Math.abs(t[5] + placed.y - rect.y) < 1)) {
    rect.x += 12
    rect.y += 12
  }
  return rect
}

/** The frames on this spread and the next one a frame's text could go on in, in reading order. */
export function linkTargets(editor: FolioEditor, fromId: string): Located[] {
  const p = editor.payload
  const from = editor.locate(fromId)
  if (!p || !from) return []
  const { spreads } = editor.layout.pages
  return spreads
    .slice(from.placed.spread, from.placed.spread + 2)
    .flatMap((s) => s.pages)
    .flatMap((placed) => editor.layout.items(placed).filter((i) => i.origin === 'page' && i.frame.domain.content === 'text' && canLink(p, fromId, i.frame.id)).map((i) => editor.locate(i.frame.id)!))
}

const withDefaults = (editor: FolioEditor): RichText => (Object.keys(editor.textDefaults).length ? richFromPlain('', editor.textDefaults) : EMPTY_RICH)

/** Turn frames into frames of another kind; what they held goes with the kind that held it. */
export function convertFrames(editor: FolioEditor, ids: readonly string[], content: FrameContent): boolean {
  const p = editor.payload
  if (!p) return false
  const stories: Record<string, FolioStory> = {}
  const chosen = unlocked(editor, ids)
  // a text no frame shows any more goes with the frame that showed it
  const silent = content === 'text' ? null : orphanedStories(p, new Set(chosen.filter((id) => (p.tree.objects[id] as FolioFrame).domain.content !== content)))
  const patch = editDomains(p, chosen, (d) => {
    if (d.content === content) return {}
    if (content !== 'text') return { content, text: null, image: content === 'image' ? d.image : null }
    const story = newStory(withDefaults(editor))
    stories[story.id] = story
    return { content, image: null, text: d.text ?? frameText(story.id) }
  })
  if (!patch) return false
  return editor.apply(batch([Object.keys(stories).length ? { op: 'stories', before: Object.fromEntries(Object.keys(stories).map((id) => [id, null])), after: stories } : null, patch, silent]), editor.text.frame)
}

/* ------------------------------ pointing ------------------------------ */

/** Whether a point of a frame's own space is on it, with room to spare around its edge. */
export function insideFrame(d: Shaped, x: number, y: number, room = 0): boolean {
  if (x < -room || y < -room || x > d.width + room || y > d.height + room) return false
  if (d.shape === 'rect') return true
  if (d.shape === 'path') return insideShape(d, x, y) || (room > 0 && nearEdge(d, x, y, room))
  const rx = d.width / 2 + room
  const ry = d.height / 2 + room
  return ((x - d.width / 2) / rx) ** 2 + ((y - d.height / 2) / ry) ** 2 <= 1
}

function nearEdge(d: Shaped, x: number, y: number, room: number): boolean {
  const near = nearestOnGeometry(frameGeometry(d), { x, y })
  return !!near && near.distance <= room
}

/** The frame under a point of the pasteboard. A master's items answer only when asked for. */
export function hitFrame(editor: FolioEditor, at: Point, options: { masters?: boolean; below?: string } = {}): { id: string; placed: PlacedPage; master: boolean } | null {
  const p = editor.shown
  if (!p) return null
  const room = 3 / editor.viewport.scale
  let passed = !options.below
  // a frame may hang off its page, so every page near is asked
  for (const placed of editor.layout.pages.pages) {
    if (at.y < placed.y - placed.height || at.y > placed.y + placed.height * 2) continue
    for (const { frame, origin } of editor.itemsAbove(placed)) {
      const master = origin === 'master'
      if (frame.flags.hidden || frame.flags.locked || (master && !options.masters)) continue
      const local = applyToPoint(invert(frame.transform) ?? frame.transform, { x: at.x - placed.x, y: at.y - placed.y })
      if (!insideFrame(frame.domain, local.x, local.y, room)) continue
      if (!passed) {
        if (frame.id === options.below) passed = true
        continue
      }
      return { id: frame.id, placed, master }
    }
  }
  return null
}

/** The frames a marquee touches. */
export function framesIn(editor: FolioEditor, area: Rect): string[] {
  const out = new Set<string>()
  for (const placed of editor.layout.pages.pages) {
    if (area.y + area.height < placed.y - placed.height || area.y > placed.y + placed.height * 2) continue
    for (const { frame, origin } of editor.layout.items(placed)) {
      if (origin === 'master' || frame.flags.hidden || frame.flags.locked) continue
      const r = transformRect(compose(translation(placed.x, placed.y), frame.transform), { x: 0, y: 0, width: frame.domain.width, height: frame.domain.height })
      if (r.x < area.x + area.width && r.x + r.width > area.x && r.y < area.y + area.height && r.y + r.height > area.y) out.add(frame.id)
    }
  }
  return [...out]
}

/** Take a master's item onto a page and select it there. */
export function takeFromMaster(editor: FolioEditor, pageId: string, itemId: string): string | null {
  const p = editor.payload
  const made = p && overrideItem(p, pageId, itemId)
  if (!made || !editor.apply(made.patch, editor.text.overrideItem)) return null
  editor.select([made.id])
  return made.id
}

/* ------------------------------ moving, sizing, turning ------------------------------ */

const EPS = 1e-6

/** Frames moved on the pasteboard. One whose middle comes over another page of the spread goes to live on it. */
export function movedBy(editor: FolioEditor, payload: FolioPayload, ids: readonly string[], dx: number, dy: number, settle: boolean): FolioPatch | null {
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return null
  // one that goes with a text moves in it; along with frames that do not, it is carried
  const free = ids.filter((id) => !isAnchored(payload, id))
  const patch = editFrames(payload, free.length ? free : ids, (f) => (f.domain.anchor ? nudged(f, dx, dy) : { ...f, transform: compose(translation(dx, dy), f.transform) }))
  return patch && settle ? batch([patch, rehomed(editor, applyFolioPatch(payload, patch), ids)]) : patch
}

const isAnchored = (p: FolioPayload, id: string) => {
  const f = p.tree.objects[id]
  return isFrame(f) && !!f.domain.anchor
}

/** A frame in the text, moved: up and down its line, or from where it is put. */
function nudged(f: FolioFrame, dx: number, dy: number): FolioFrame {
  const a = f.domain.anchor!
  return { ...f, domain: { ...f.domain, anchor: a.mode === 'inline' ? { ...a, shift: a.shift - dy } : { ...a, dx: a.dx + dx, dy: a.dy + dy } } }
}

/** Give frames to the page their middle is over. */
function rehomed(editor: FolioEditor, next: FolioPayload, ids: readonly string[]): FolioPatch | null {
  const { pages } = editor.layout
  const last = new Map<string, FolioObject>()
  const homes = ids.flatMap((id) => {
    const o = next.tree.objects[id]
    const from = o?.parentId ? pages.byId.get(o.parentId) : null
    // a version of a master's item belongs to the page that has the master
    if (!isFrame(o) || !from || o.domain.override) return []
    const mid = applyToPoint(o.transform, { x: o.domain.width / 2, y: o.domain.height / 2 })
    const to = pageAt(pages, from.x + mid.x, from.y + mid.y)
    if (!to || to.page.id === from.page.id) return []
    const key = lastOrder(next.tree, to.page.id)
    const moved: FolioFrame = { ...o, parentId: to.page.id, order: keyBetween(last.get(to.page.id) ?? (key === null ? null : ({ order: key } as FolioObject)), null), transform: compose(translation(from.x - to.x, from.y - to.y), o.transform) }
    last.set(to.page.id, moved)
    return [moved]
  })
  return updateIn(next.tree, homes)
}

export function moveSelection(editor: FolioEditor, dx: number, dy: number, merge?: string): boolean {
  const p = editor.payload
  if (!p) return false
  if (editor.contentOf) return moveContent(editor, dx, dy, merge)
  return editor.apply(movedBy(editor, p, unlocked(editor, editor.selected), dx, dy, true), editor.text.move, merge)
}

/** Move a picture in its frame, which stays where it is. */
export function contentMoved(editor: FolioEditor, payload: FolioPayload, id: string, dx: number, dy: number): FolioPatch | null {
  const at = editor.locate(id)
  const back = at && invert(at.matrix)
  if (!back) return null
  const d = applyToVector(back, { x: dx, y: dy })
  return editDomains(payload, [id], (f) => (f.image ? { image: { ...f.image, x: f.image.x + d.x, y: f.image.y + d.y, autoFit: 'none' } } : {}))
}

export function moveContent(editor: FolioEditor, dx: number, dy: number, merge?: string): boolean {
  const p = editor.payload
  return !!p && !!editor.contentOf && editor.apply(contentMoved(editor, p, editor.contentOf, dx, dy), editor.text.image, merge)
}

export type Handle = readonly [-1 | 0 | 1, -1 | 0 | 1]
export const HANDLES: readonly Handle[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]

/**
 * A frame sized by one of its handles, `to` in its own space: the opposite side
 * stays where it is, or with `centred` the middle does. What is in it is not
 * scaled — a frame is a window on it.
 */
export function sizedBy(f: FolioFrame, handle: Handle, to: Point, options: { keep?: boolean; centred?: boolean } = {}): FolioFrame {
  const { width: w, height: h } = f.domain
  const [hx, hy] = handle
  const k = options.centred ? 2 : 1
  const cx = w / 2
  const cy = h / 2
  let width = hx === 0 ? w : Math.max(MIN, options.centred ? Math.abs(to.x - cx) * 2 : hx > 0 ? to.x : w - to.x)
  let height = hy === 0 ? h : Math.max(MIN, options.centred ? Math.abs(to.y - cy) * 2 : hy > 0 ? to.y : h - to.y)
  if (options.keep) {
    const s = hx !== 0 && hy !== 0 ? Math.max(width / w, height / h) : hx !== 0 ? width / w : height / h
    width = Math.max(MIN, w * s)
    height = Math.max(MIN, h * s)
  }
  const grow = { x: width - w, y: height - h }
  const ox = hx < 0 ? -grow.x / k : hx === 0 || options.centred ? -grow.x / 2 : 0
  const oy = hy < 0 ? -grow.y / k : hy === 0 || options.centred ? -grow.y / 2 : 0
  return resized({ ...f, transform: compose(f.transform, translation(ox, oy)) }, width, height)
}

export function resized(f: FolioFrame, width: number, height: number): FolioFrame {
  const size = { width: Math.max(MIN, width), height: Math.max(MIN, height) }
  return { ...f, domain: { ...f.domain, ...size, image: refit(f.domain.image, size) } }
}

/** Frames turned about a point of the pasteboard. */
export function turnedBy(editor: FolioEditor, payload: FolioPayload, ids: readonly string[], radians: number, about: Point): FolioPatch | null {
  return editFrames(payload, ids, (f) => {
    const placed = editor.layout.pages.byId.get(f.parentId ?? '')
    if (!placed) return f
    const c = { x: about.x - placed.x, y: about.y - placed.y }
    return { ...f, transform: compose(translation(c.x, c.y), compose(rotation(radians), compose(translation(-c.x, -c.y), f.transform))) }
  })
}

/* ------------------------------ what the panels set ------------------------------ */

export interface FrameReading {
  x: number
  y: number
  width: number
  height: number
  /** Degrees, clockwise as seen. */
  angle: number
}

/** Where a frame is on its page: the corner of its box, its own size, its turn. */
export function readFrame(f: FolioFrame): FrameReading {
  const r = transformRect(f.transform, { x: 0, y: 0, width: f.domain.width, height: f.domain.height })
  return { x: r.x, y: r.y, width: f.domain.width, height: f.domain.height, angle: (Math.atan2(f.transform[1], f.transform[0]) * 180) / Math.PI }
}

export function writeFrame(editor: FolioEditor, ids: readonly string[], change: Partial<FrameReading>): boolean {
  const p = editor.payload
  if (!p) return false
  const patch = editFrames(p, unlocked(editor, ids), (f) => {
    let next = f
    const at = readFrame(f)
    if (change.width !== undefined || change.height !== undefined) next = resized(next, change.width ?? at.width, change.height ?? at.height)
    if (change.angle !== undefined) {
      const c = applyToPoint(next.transform, { x: next.domain.width / 2, y: next.domain.height / 2 })
      const by = ((change.angle - at.angle) * Math.PI) / 180
      next = { ...next, transform: compose(translation(c.x, c.y), compose(rotation(by), compose(translation(-c.x, -c.y), next.transform))) as Matrix }
    }
    if (f.domain.anchor) {
      const seen = editor.locate(f.id)
      const from = seen && readFrame(seen.frame)
      return from && (change.x !== undefined || change.y !== undefined) ? nudged(next, change.x === undefined ? 0 : change.x - from.x, change.y === undefined ? 0 : change.y - from.y) : next
    }
    const now = readFrame(next)
    const dx = change.x !== undefined ? change.x - now.x : 0
    const dy = change.y !== undefined ? change.y - now.y : 0
    return dx || dy ? { ...next, transform: compose(translation(dx, dy), next.transform) } : next
  })
  return editor.apply(patch, change.angle !== undefined ? editor.text.rotate : change.width !== undefined || change.height !== undefined ? editor.text.resize : editor.text.move)
}

/** Change what frames are, by the frames as they read. */
export function setFrames(editor: FolioEditor, change: Partial<FrameDomain> | ((d: FrameDomain) => Partial<FrameDomain>), label: string, merge?: string, ids: Iterable<string> = editor.selected): boolean {
  const p = editor.payload
  // a colour takes the place of a gradient
  const flat = (c: Partial<FrameDomain>) => ('fill' in c && !('gradient' in c) ? { ...c, gradient: null } : c)
  return !!p && editor.apply(editDomains(p, unlocked(editor, ids), typeof change === 'function' ? (d) => flat(change(d)) : flat(change)), label, merge)
}

export function fitSelection(editor: FolioEditor, fit: Exclude<ImageFit, 'none'> | 'frame'): boolean {
  const p = editor.payload
  if (!p) return false
  if (fit !== 'frame') return setFrames(editor, (d) => (d.image ? { image: fitImage(d.image, d, fit) } : {}), editor.text.fit)
  // the frame to its content: the picture's own box
  return editor.apply(
    editFrames(p, unlocked(editor, editor.selected), (f) => {
      const i = f.domain.image
      if (!i) return f
      // a mirrored picture runs back from where it is placed
      const [w, h] = [i.width * i.scaleX, i.height * i.scaleY]
      const size = { width: Math.max(MIN, Math.abs(w)), height: Math.max(MIN, Math.abs(h)) }
      return { ...f, transform: compose(f.transform, translation(i.x + Math.min(0, w), i.y + Math.min(0, h))), domain: { ...f.domain, ...size, image: { ...i, x: Math.max(0, -w), y: Math.max(0, -h) } } }
    }),
    editor.text.fit,
  )
}

/** The look a new stroke has when one is switched on. */
export const NEW_STROKE = { stroke: DEFAULT_STROKE, strokeWidth: 1 }

/* ------------------------------ order, copies ------------------------------ */

export function arrange(editor: FolioEditor, to: 'front' | 'forward' | 'backward' | 'back'): boolean {
  const p = editor.payload
  if (!p) return false
  const byPage = new Map<string, FolioFrame[]>()
  for (const id of unlocked(editor, editor.selected)) {
    const f = p.tree.objects[id]
    if (isFrame(f) && f.parentId) byPage.set(f.parentId, [...(byPage.get(f.parentId) ?? []), f])
  }
  const after: FolioObject[] = []
  for (const [pageId, chosen] of byPage) {
    const all = childrenOf(p.tree, pageId) as FolioFrame[]
    const ids = new Set(chosen.map((f) => f.id))
    const rest = all.filter((f) => !ids.has(f.id))
    const moving = all.filter((f) => ids.has(f.id))
    const lowest = rest.findIndex((f) => all.indexOf(f) > all.indexOf(moving[0]))
    const low = lowest < 0 ? rest.length : lowest
    const high = rest.filter((f) => all.indexOf(f) < all.indexOf(moving[moving.length - 1])).length
    const at = to === 'front' ? rest.length : to === 'back' ? 0 : to === 'forward' ? Math.min(rest.length, high + 1) : Math.max(0, low - 1)
    if ([...rest.slice(0, at), ...moving, ...rest.slice(at)].every((f, i) => f === all[i])) continue
    const keys = keysBetween(rest[at - 1] ?? null, rest[at] ?? null, moving.length)
    moving.forEach((f, i) => after.push({ ...f, order: keys[i] }))
  }
  return editor.apply(updateIn(p.tree, after), editor.text.arrange)
}

/** Put frames before or after another in the stack, on its page: what dragging in the Objects panel does. */
export function restack(editor: FolioEditor, ids: readonly string[], targetId: string, position: 'above' | 'below'): boolean {
  const p = editor.payload
  const target = p?.tree.objects[targetId]
  if (!p || !isFrame(target) || !target.parentId) return false
  const moving = (childrenOf(p.tree, target.parentId) as FolioFrame[]).filter((o) => ids.includes(o.id) && o.id !== targetId)
  if (!moving.length) return false
  const rest = (childrenOf(p.tree, target.parentId) as FolioFrame[]).filter((f) => !moving.includes(f))
  const at = rest.indexOf(target) + (position === 'above' ? 1 : 0)
  const keys = keysBetween(rest[at - 1] ?? null, rest[at] ?? null, moving.length)
  return editor.apply(updateIn(p.tree, moving.map((f, i) => ({ ...f, order: keys[i] }))), editor.text.arrange)
}

export type AlignEdge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom'

/** Line frames up with each other; one alone, with its page. */
export function alignSelection(editor: FolioEditor, edge: AlignEdge): boolean {
  const p = editor.payload
  const ids = unlocked(editor, editor.selected)
  if (!p || !ids.length) return false
  const to = ids.length > 1 ? editor.boundsOf(ids)! : editor.locate(ids[0])!.placed
  let next = p
  const patches: FolioPatch[] = []
  for (const id of ids) {
    const b = editor.boundsOf([id])!
    const dx = edge === 'left' ? to.x - b.x : edge === 'centre' ? to.x + to.width / 2 - b.x - b.width / 2 : edge === 'right' ? to.x + to.width - b.x - b.width : 0
    const dy = edge === 'top' ? to.y - b.y : edge === 'middle' ? to.y + to.height / 2 - b.y - b.height / 2 : edge === 'bottom' ? to.y + to.height - b.y - b.height : 0
    const patch = movedBy(editor, next, [id], dx, dy, true)
    if (patch) {
      patches.push(patch)
      next = applyFolioPatch(next, patch)
    }
  }
  return editor.apply(batch(patches), editor.text.align)
}

export function deleteSelection(editor: FolioEditor): boolean {
  const p = editor.payload
  if (!p) return false
  if (editor.contentOf) return setFrames(editor, { image: null }, editor.text.remove, undefined, [editor.contentOf])
  const ids = unlocked(editor, editor.selected)
  const own = ids.filter((id) => !(p.tree.objects[id] as FolioFrame).domain.override)
  // a version of a master's item is hidden on this page, not given back: deleting it must make it go
  const taken = ids.filter((id) => !own.includes(id)).map((id) => {
    const f = p.tree.objects[id] as FolioFrame
    return { ...f, domain: { ...f.domain, override: { ...f.domain.override!, removed: true } } }
  })
  const ok = editor.apply(batch([updateIn(p.tree, taken), own.length ? removeObjects(p, own) : null]), editor.text.remove)
  if (ok) editor.select([])
  return ok
}

interface Clip {
  payload: FolioPayload
  frames: FolioFrame[]
  /** Which page each came from, to paste them in place. */
  pages: string[]
}
let clipboard: Clip | null = null
const NO_TREE = treeFromObjects<FolioDomain>([])

export function copySelection(editor: FolioEditor): boolean {
  const p = editor.payload
  const chosen = editor.selection()
  if (!p || !chosen.length) return false
  const frames = chosen.map((l) => ({ ...l.frame, domain: { ...l.frame.domain, override: null, anchor: null } }))
  // only the texts copied, and what stands in them: the rest of the document is not kept alive by a copy
  const stories: Record<string, FolioStory> = {}
  const standing: FolioFrame[] = []
  for (const f of frames.concat() as FolioFrame[]) carry(p, f, stories, standing)
  clipboard = { payload: { ...p, tree: standing.length ? treeFromObjects<FolioDomain>(standing) : NO_TREE, stories }, frames, pages: chosen.map((l) => l.placed.page.id) }
  return true
}

/** The text of a frame and the frames standing in it, and theirs. */
function carry(p: FolioPayload, f: FolioFrame, stories: Record<string, FolioStory>, standing: FolioFrame[]): void {
  const story = f.domain.text && p.stories[f.domain.text.storyId]
  if (!story || stories[story.id]) return
  const take = (s: FolioStory) => {
    stories[s.id] = s
    for (const id of objectsIn(s.content).keys()) {
      const o = p.tree.objects[id]
      if (!isFrame(o)) continue
      standing.push(o)
      carry(p, o, stories, standing)
    }
  }
  take(story)
  for (const id of [...(story.table ? allStories(story.table) : []), ...fieldsIn(story.content).flatMap(({ field }) => (isNote(field.kind) ? [field.id] : []))]) if (p.stories[id]) take(p.stories[id])
}

/** Stand what was copied in the text, at the caret. */
export function pasteInText(editor: FolioEditor): boolean {
  const p = editor.payload
  const te = editor.textEdit
  const story = te && p?.stories[te.storyId]
  if (!p || !te || !story || !clipboard) return false
  const copied = copyObjects(sourceOf(clipboard), clipboard.frames, () => ({ order: 'V', parentId: null }))
  const { objects, stories, patch: styles } = pastedStyles(p, clipboard.payload, copied.objects, copied.stories)
  const roots = objects.slice(0, clipboard.frames.length) as FolioFrame[]
  let { content } = story
  let at = Math.min(te.caret.anchor, te.caret.focus)
  const typed = commonAttributes(content, at, at).attributes
  const made = roots.map((f) => ({ ...f, domain: { ...f.domain, anchor: { ...INLINE } } }))
  for (const f of made) content = insertObject(content, at++, f, typed)
  const ok = editor.apply(batch([styles, storiesPatch(stories), { op: 'insert', objects: [...made, ...objects.slice(roots.length)] }, textPatch(story.id, story.content, content)]), editor.text.anchor)
  if (ok) editor.setTextEdit({ ...te, caret: { anchor: at, focus: at }, pending: null })
  return ok
}

/** Take frames out of the text they stand in: each stays where it was seen, on that page. */
export function releaseFrames(editor: FolioEditor): boolean {
  const p = editor.payload
  if (!p) return false
  const free = editor.selection().filter((l) => l.frame.domain.anchor)
  const after = free.map(({ frame, placed }) => {
    const last = lastOrder(p.tree, placed.page.id)
    return { ...frame, parentId: placed.page.id, order: keyBetween(last === null ? null : ({ order: last } as FolioObject), null), domain: { ...frame.domain, anchor: null } }
  })
  return editor.apply(updateIn(p.tree, after), editor.text.release)
}

const vectorsWaiting = () => readVectorClip(creativeClipboard.read()?.representations.find((r) => r.kind === 'vector')?.data)
export const shapesWaiting = (): boolean => !!vectorsWaiting()

/** What another environment put on the suite's clipboard as paths, as frames of those shapes. */
export function pasteShapes(editor: FolioEditor): boolean {
  const clip = vectorsWaiting()
  const page = editor.currentPage
  if (!clip || !page || !editor.payload) return false
  const shapes = clip.items.flatMap((i) => {
    const at = fitPath(i.matrix ? transformGeometry(i.geometry, i.matrix) : i.geometry)
    return at ? [{ item: i, ...at }] : []
  })
  if (!shapes.length) return false
  const all = unionAll(shapes)
  const [ox, oy] = [page.x + page.width / 2 - all.x - all.width / 2, page.y + page.height / 2 - all.y - all.height / 2]
  let p = editor.payload
  const ids: string[] = []
  const patches: FolioPatch[] = []
  for (const s of shapes) {
    const made = frameFor(editor, { content: 'graphic', shape: 'path', path: s.path, rect: { x: s.x + ox, y: s.y + oy, width: s.width, height: s.height }, fill: s.item.fill ?? null, stroke: { stroke: s.item.stroke?.color ?? null, strokeWidth: s.item.stroke?.width ?? 1 }, name: s.item.name }, p)
    if (!made) continue
    ids.push(made.id)
    patches.push(made.patch)
    p = applyFolioPatch(p, made.patch)
  }
  const ok = editor.apply(batch(patches), editor.text.paste)
  if (ok) editor.select(ids)
  return ok
}

const sourceOf = (clip: Clip): FolioPayload => ({ ...clip.payload, tree: { ...clip.payload.tree, objects: { ...clip.payload.tree.objects, ...Object.fromEntries(clip.frames.map((f) => [f.id, f])) } } as FolioPayload['tree'] })
const storiesPatch = (stories: Record<string, FolioStory>): FolioPatch | null => (Object.keys(stories).length ? { op: 'stories', before: Object.fromEntries(Object.keys(stories).map((id) => [id, null])), after: stories } : null)

export const canPaste = (): boolean => !!clipboard

/** Paste on the current page: `inPlace` where they were on theirs, else a little aside. With `by`, on the pages they came from, that far away. */
export function paste(editor: FolioEditor, inPlace = false, label = editor.text.paste, by: Point | null = null): boolean {
  const p = editor.payload
  const page = editor.currentPage
  const clip = clipboard
  if (!p || !page || !clip) return false
  const homes = clip.pages.map((id) => (by && editor.layout.pages.byId.has(id) ? id : page.page.id))
  // above everything on every page they go to
  const last = homes.map((id) => lastOrder(p.tree, id)).reduce((a, b) => (a === null || (b !== null && b > a) ? b : a), null)
  const keys = keysBetween(last === null ? null : ({ order: last } as FolioObject), null, clip.frames.length)
  const copied = copyObjects(sourceOf(clip), clip.frames, (_, i) => ({ order: keys[i], parentId: homes[i] }))
  const { rootIds } = copied
  const { objects, stories, patch: styles } = pastedStyles(p, clip.payload, copied.objects, copied.stories)
  const off = by ?? (inPlace ? { x: 0, y: 0 } : { x: 12, y: 12 })
  const roots = new Set(rootIds)
  const placed = objects.map((o) => (roots.has(o.id) && (off.x || off.y) ? { ...o, transform: compose(translation(off.x, off.y), o.transform) } : o))
  const made = batch([styles, storiesPatch(stories), { op: 'insert', objects: placed }])!
  // dragged away to another page, a copy is that page's
  const ok = editor.apply(by ? batch([made, rehomed(editor, applyFolioPatch(p, made), rootIds)]) : made, label)
  if (ok) editor.select(rootIds)
  return ok
}

/** Copies of the selection, a little aside or `by` as far as they were dragged; what was copied before stays copied. */
export function duplicateSelection(editor: FolioEditor, by: Point = { x: 12, y: 12 }): boolean {
  const held = clipboard
  const ok = copySelection(editor) && paste(editor, false, editor.text.duplicate, by)
  clipboard = held
  return ok
}

export function setFlags(editor: FolioEditor, ids: readonly string[], flags: Partial<FolioFrame['flags']>, label: string): boolean {
  const p = editor.payload
  return !!p && editor.apply(editFrames(p, ids, (f) => ({ ...f, flags: { ...f.flags, ...flags } })), label)
}

/** Unlock everything on the spread being worked on, and select it. */
export function unlockAll(editor: FolioEditor): boolean {
  const at = editor.currentPage
  const spread = at && editor.layout.pages.spreads[at.spread]
  const locked = (spread?.pages ?? []).flatMap((pl) => editor.layout.items(pl).filter((i) => i.origin !== 'master' && i.frame.flags.locked).map((i) => i.frame.id))
  const ok = locked.length > 0 && setFlags(editor, locked, { locked: false }, editor.text.lock)
  if (ok) editor.select(locked)
  return ok
}

export function renameFrame(editor: FolioEditor, id: string, name: string): boolean {
  const p = editor.payload
  const clean = name.trim()
  return !!p && !!clean && editor.apply(editFrames(p, [id], (f) => (f.name === clean ? f : { ...f, name: clean })), editor.text.rename)
}

export function selectAll(editor: FolioEditor): void {
  const at = editor.currentPage
  const spread = at && editor.layout.pages.spreads[at.spread]
  if (!spread) return
  editor.select(spread.pages.flatMap((pl) => editor.layout.items(pl).filter((i) => i.origin !== 'master' && !i.frame.flags.hidden && !i.frame.flags.locked).map((i) => i.frame.id)))
}

/** Put the text waiting in `editor.threading` in another frame: one already there, or a new one drawn at `rect`. */
export function threadInto(editor: FolioEditor, target: { id: string } | { rect: Rect }): boolean {
  const start = editor.payload
  const from = editor.threading
  if (!start || !from) return false
  editor.threading = null
  // the text a master lends is copied the first time a page carries it on
  const own = ownStory(start, from)?.patch ?? null
  const p = own ? applyFolioPatch(start, own) : start
  if ('id' in target) {
    const patch = linkFrames(p, from, target.id)
    if (!patch) {
      editor.say('cannotLink')
      return false
    }
    const ok = editor.apply(batch([own, patch]), editor.text.link)
    if (ok) editor.select([target.id])
    return ok
  }
  const made = frameFor(editor, { content: 'text', rect: target.rect })
  if (!made) return false
  const next = applyFolioPatch(p, made.patch)
  const model = resolveFrame(p.tree, p.tree.objects[from] as FolioFrame).domain.text
  const link = linkFrames(next, from, made.id)
  if (!link) {
    editor.say('cannotLink')
    return false
  }
  const linked = applyFolioPatch(next, link)
  // it carries on in columns like the ones it comes from
  const like = model ? editDomains(linked, [made.id], (d) => ({ text: { ...d.text!, columns: model.columns, gutter: model.gutter, insets: model.insets, firstBaseline: model.firstBaseline, firstBaselineMin: model.firstBaselineMin } })) : null
  const ok = editor.apply(batch([own, made.patch, link, like]), editor.text.link)
  if (ok) editor.select([made.id])
  return ok
}
