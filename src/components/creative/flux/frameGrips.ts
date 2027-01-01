import { applyToPoint, applyToVector, invert, linearPart, type Matrix } from '@/lib/creative/object/transform'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { valuesPatch } from '@/lib/creative/modes/flux/editor/motion'
import { bendPatch, pointAt, pointPatch, turnsOf } from '@/lib/creative/modes/flux/editor/shaping'
import { parentWorld, sizeOf } from '@/lib/creative/modes/flux/model/evaluate'
import { PINS } from '@/lib/creative/modes/flux/model/look'
import type { FluxPatch } from '@/lib/creative/modes/flux/model/patch'
import { keysOf, propertyAt } from '@/lib/creative/modes/flux/model/properties'
import type { ClipObject } from '@/lib/creative/modes/flux/model/types'

/** Where on the screen the film is within its canvas: on a monitor wider or lower than it, the canvas has bands beside the film. */
export function filmOn(canvas: HTMLCanvasElement | null): { left: number; top: number; width: number; height: number } | null {
  const box = canvas?.getBoundingClientRect()
  if (!box?.width || !box.height || !canvas!.width || !canvas!.height) return null
  const k = Math.min(box.width / canvas!.width, box.height / canvas!.height)
  const [width, height] = [canvas!.width * k, canvas!.height * k]
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}

/**
 * What a clip has on the frame to take hold of besides its box (30.6–30.8): the
 * handles of the way it goes, the four corners it is pinned by, the points of a
 * mask drawn by hand. Where each is, in the frame's pixels, and what moving it does.
 */

export interface P {
  x: number
  y: number
}
export type Grip =
  | { kind: 'bend'; at: number; side: 'into' | 'out'; p: P; root: P }
  | { kind: 'pin'; fx: string; pin: number; p: P }
  | { kind: 'mask'; i: number; what: 'point' | 'in' | 'out'; p: P; root: P }

/** Sequence pixels to one of the clip's own, as the effects count them. */
const unitOf = ([a, b, c, d]: Matrix): number => Math.max(Math.hypot(a, b), Math.hypot(c, d)) || 1
const middleOf = (editor: FluxEditor, c: ClipObject): P | null => {
  const size = sizeOf(editor.shown!.tree, c.domain.source, editor.sequence?.domain)
  const [k, d] = [editor.frame - c.domain.start, c.domain]
  return size && { x: size.width / 2 + propertyAt(d, 'mask.x', k), y: size.height / 2 + propertyAt(d, 'mask.y', k) }
}

export function gripsOf(editor: FluxEditor, c: ClipObject, m: Matrix): Grip[] {
  const out: Grip[] = []
  const d = c.domain
  const k = editor.frame - d.start
  const s = editor.sequence!.domain
  const tree = editor.shown!.tree
  const size = sizeOf(tree, d.source, s)
  if (!size) return out
  const middle = middleOf(editor, c)!
  if (d.mask?.shape === 'path') {
    d.mask.points?.forEach((_, i) => {
      const q = pointAt(c, i, k)
      const at = (x: number, y: number) => applyToPoint(m, { x: middle.x + x, y: middle.y + y })
      const root = at(q.x, q.y)
      out.push({ kind: 'mask', i, what: 'point', p: root, root })
      if (q.inX || q.inY) out.push({ kind: 'mask', i, what: 'in', p: at(q.x + q.inX, q.y + q.inY), root })
      if (q.outX || q.outY) out.push({ kind: 'mask', i, what: 'out', p: at(q.x + q.outX, q.y + q.outY), root })
    })
  }
  const pinned = d.effects?.find((e) => e.on && e.kind === 'cornerPin')
  if (pinned) {
    const unit = unitOf(m)
    PINS.forEach((pin, i) => out.push({ kind: 'pin', fx: pinned.id, pin: i, p: applyToPoint(m, { x: cornerX(i) * size.width + propertyAt(d, `fx.${pinned.id}.${pin}X`, k) / unit, y: cornerY(i) * size.height + propertyAt(d, `fx.${pinned.id}.${pin}Y`, k) / unit }) }))
  }
  for (const at of turnsOf(d)) {
    const parent = parentWorld(tree, d, d.start + at, s)
    const [x, y] = [keysOf(d, 'x').find((q) => q.at === at)!, keysOf(d, 'y').find((q) => q.at === at)!]
    const place = (dx: number, dy: number) => applyToPoint(parent, { x: s.width / 2 + x.v + dx, y: s.height / 2 + y.v + dy })
    const root = place(0, 0)
    for (const side of ['into', 'out'] as const) if (x[side] || y[side]) out.push({ kind: 'bend', at, side, p: place(x[side] ?? 0, y[side] ?? 0), root })
  }
  return out
}
const cornerX = (i: number) => (i === 1 || i === 2 ? 1 : 0)
const cornerY = (i: number) => (i > 1 ? 1 : 0)

/** What taking a grip somewhere comes to; `alone`: one handle, and not the one across from it. */
export function gripPatch(editor: FluxEditor, c: ClipObject, m: Matrix, grip: Grip, to: P, alone: boolean): FluxPatch | null {
  const back = invert(m)
  if (!back) return null
  if (grip.kind === 'bend') {
    const parent = invert(parentWorld(editor.payload!.tree, c.domain, c.domain.start + grip.at, editor.sequence!.domain))
    return parent && bendPatch(editor, c, grip.at, grip.side, applyToVector(linearPart(parent), { x: to.x - grip.root.x, y: to.y - grip.root.y }), alone)
  }
  const own = applyToPoint(back, to)
  if (grip.kind === 'pin') {
    const size = sizeOf(editor.payload!.tree, c.domain.source, editor.sequence?.domain)!
    const unit = unitOf(m)
    const name = `fx.${grip.fx}.${PINS[grip.pin]}`
    return valuesPatch(editor, new Map([[c.id, { [`${name}X`]: (own.x - cornerX(grip.pin) * size.width) * unit, [`${name}Y`]: (own.y - cornerY(grip.pin) * size.height) * unit }]]))
  }
  const middle = middleOf(editor, c)!
  const k = editor.frame - c.domain.start
  const q = pointAt(c, grip.i, k)
  const at = (what: string) => `mask.p${grip.i}.${what}`
  if (grip.what === 'point') return pointPatch(editor, c, { [at('x')]: own.x - middle.x, [at('y')]: own.y - middle.y })
  const [dx, dy] = [own.x - middle.x - q.x, own.y - middle.y - q.y]
  const across = grip.what === 'in' ? 'out' : 'in'
  const [far, was] = [Math.hypot(dx, dy) || 1, Math.hypot(...(across === 'in' ? [q.inX, q.inY] : [q.outX, q.outY]))]
  return pointPatch(editor, c, { [at(`${grip.what}X`)]: dx, [at(`${grip.what}Y`)]: dy, ...(alone ? {} : { [at(`${across}X`)]: (-dx * was) / far, [at(`${across}Y`)]: (-dy * was) / far }) })
}

/** A place of the frame in a mask's own terms: from its middle, in the picture's pixels. */
export function inMask(editor: FluxEditor, c: ClipObject, m: Matrix, p: P): P | null {
  const back = invert(m)
  const middle = middleOf(editor, c)
  if (!back || !middle) return null
  const own = applyToPoint(back, p)
  return { x: own.x - middle.x, y: own.y - middle.y }
}

/** The outline of a mask drawn by hand, as a way to draw in the frame's pixels. */
export function maskWay(editor: FluxEditor, c: ClipObject, m: Matrix, to: (p: P) => P): Path2D | null {
  const points = c.domain.mask?.shape === 'path' ? c.domain.mask.points : null
  const middle = points && middleOf(editor, c)
  if (!points || !middle) return null
  const k = editor.frame - c.domain.start
  const all = points.map((_, i) => pointAt(c, i, k))
  const at = (x: number, y: number) => to(applyToPoint(m, { x: middle.x + x, y: middle.y + y }))
  const way = new Path2D()
  const first = at(all[0].x, all[0].y)
  way.moveTo(first.x, first.y)
  all.forEach((a, i) => {
    const b = all[(i + 1) % all.length]
    const [p, q, r] = [at(a.x + a.outX, a.y + a.outY), at(b.x + b.inX, b.y + b.inY), at(b.x, b.y)]
    way.bezierCurveTo(p.x, p.y, q.x, q.y, r.x, r.y)
  })
  way.closePath()
  return way
}
