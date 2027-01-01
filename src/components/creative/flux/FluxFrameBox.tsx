import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { applyToPoint, applyToVector, invert, linearPart, type Matrix } from '@/lib/creative/object/transform'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { valuesPatch } from '@/lib/creative/modes/flux/editor/motion'
import { bendWay, drawMask, editPoints, isSmooth } from '@/lib/creative/modes/flux/editor/shaping'
import { clipsOf, endOf, tracksOfKind } from '@/lib/creative/modes/flux/model/document'
import { clipMatrix, parentWorld, sizeOf } from '@/lib/creative/modes/flux/model/evaluate'
import type { MaskPoint } from '@/lib/creative/modes/flux/model/look'
import { isCorner, nearestOn, roundedAt, withPoint } from '@/lib/creative/modes/flux/model/maskPath'
import { applyFluxPatch, type FluxPatch } from '@/lib/creative/modes/flux/model/patch'
import { keysOf, propertyAt } from '@/lib/creative/modes/flux/model/properties'
import { insetRect, SAFE_AREAS, safeFor } from '@/lib/creative/modes/flux/model/safe'
import { isClip, type ClipObject } from '@/lib/creative/modes/flux/model/types'
import type { FluxPlayer } from '@/lib/creative/modes/flux/playback/player'
import { boundsOf, type Box } from '@/lib/creative/modes/flux/render/graphic'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { filmOn, gripPatch, gripsOf, inMask, maskWay, type Grip, type P } from './frameGrips'
import { useFluxText } from './useFlux'

/**
 * Taking hold of what is on the picture (30.6): a click selects the clip under it,
 * and the box round it moves, resizes and turns it. A clip that goes somewhere has
 * its way drawn, a point for each key. Everything here is in the panel too, in
 * numbers.
 *
 * The handles of its way, the corners it is pinned by and the points of its mask are
 * `frameGrips.ts`'s. A press twice on a point makes it round, or a corner again; twice
 * on the outline of a mask, puts a point there; with Alt, takes one away. While an
 * outline is being drawn every press is a point of it, a drag its handles, and the
 * first point, or Enter, closes it.
 */

type Hold = { kind: 'move' } | { kind: 'scale' } | { kind: 'rotate' } | { kind: 'point'; at: number } | { kind: 'grip'; grip: Grip }

let measuring: CanvasRenderingContext2D | null = null
/** What a clip covers of its own picture. */
function coverOf(editor: FluxEditor, c: ClipObject): Box | null {
  const tree = editor.shown?.tree
  const size = tree && sizeOf(tree, c.domain.source, editor.sequence?.domain)
  if (!size) return null
  if (c.domain.source.kind !== 'graphic') return { x: 0, y: 0, width: size.width, height: size.height }
  measuring ??= document.createElement('canvas').getContext('2d')
  return measuring && boundsOf(measuring, c.domain.source.graphic, size.width, size.height, { frame: editor.frame - c.domain.start, length: c.domain.duration })
}

const HANDLE = 7
const TURN = 26

export function FluxFrameBox({ editor, player, canvas, scroller, readOnly }: { editor: FluxEditor; player: FluxPlayer; canvas: RefObject<HTMLCanvasElement | null>; scroller: RefObject<HTMLElement | null>; readOnly: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const label = useFluxText().motion.frame
  const drag = useRef<{ hold: Hold; from: P; clips: { c: ClipObject; x: number; y: number; scale: number; rotation: number; into: Matrix; anchor: P }[]; moved: boolean; guides: { x?: number; y?: number } } | null>(null)

  /** The outline being drawn: its points so far, and the one under the hand. */
  const pen = useRef<{ points: MaskPoint[]; down: boolean; at: P | null }>({ points: [], down: false, at: null })
  const penned = () => {
    const c = editor.drawing ? editor.shown?.tree.objects[editor.drawing] : null
    return isClip(c) && here(c) ? c : null
  }

  /** From the frame's pixels to the overlay's. */
  const view = () => {
    const s = editor.sequence?.domain
    const [o, c] = [ref.current?.getBoundingClientRect(), filmOn(canvas.current)]
    if (!s || !o || !c) return null
    const k = c.width / s.width
    const [dx, dy] = [c.left - o.left, c.top - o.top]
    return { k, to: (p: P): P => ({ x: dx + p.x * k, y: dy + p.y * k }), from: (p: P): P => ({ x: (p.x - dx) / k, y: (p.y - dy) / k }) }
  }
  const matrixOf = (c: ClipObject) => clipMatrix(editor.shown!.tree, c, editor.frame, editor.sequence!.domain)
  const cornersOf = (c: ClipObject): P[] | null => {
    const [box, m] = [coverOf(editor, c), matrixOf(c)]
    if (!box || !m) return null
    const { x, y, width, height } = box
    return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }].map((p) => applyToPoint(m, p))
  }
  const here = (c: ClipObject) => c.domain.start <= editor.frame && endOf(c) > editor.frame
  /** The pictures under the playhead, the one in front first. */
  const seen = (): ClipObject[] => {
    const tree = editor.shown?.tree
    if (!tree || !editor.sequenceId) return []
    return tracksOfKind(tree, editor.sequenceId, 'video')
      .reverse()
      .filter((t) => !t.flags.hidden && !t.flags.locked)
      .flatMap((t) => clipsOf(tree, t.id).filter((c) => here(c) && c.domain.enabled))
  }
  const chosen = () => {
    const all = seen()
    return all.filter((c) => editor.selected.has(c.id))
  }
  /** The way a clip goes: the place of its anchor at each of its keys, in the frame. */
  const wayOf = (c: ClipObject) => {
    const at = [...new Set([...keysOf(c.domain, 'x'), ...keysOf(c.domain, 'y')].map((k) => k.at))].sort((a, b) => a - b)
    if (at.length < 2) return null
    const s = editor.sequence!.domain
    const place = (k: number): P => applyToPoint(parentWorld(editor.shown!.tree, c.domain, c.domain.start + k, s), { x: s.width / 2 + propertyAt(c.domain, 'x', k), y: s.height / 2 + propertyAt(c.domain, 'y', k) })
    return { keys: at.map((k) => ({ at: k, p: place(k) })), line: Array.from({ length: 121 }, (_, i) => place(at[0] + ((at[at.length - 1] - at[0]) * i) / 120)) }
  }

  const draw = useRef<() => void>(() => {})
  draw.current = () => {
    const o = ref.current
    const ctx = o?.getContext('2d')
    if (!o || !ctx) return
    const dpr = window.devicePixelRatio || 1
    const [w, h] = [Math.round(o.clientWidth * dpr), Math.round(o.clientHeight * dpr)]
    if (o.width !== w) o.width = w
    if (o.height !== h) o.height = h
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, o.clientWidth, o.clientHeight)
    const v = view()
    if (!v || !editor.payload) return
    const ink = getComputedStyle(o).color
    drawSafe(ctx, v)
    if (player.state.playing) return
    ctx.strokeStyle = ink
    ctx.lineWidth = 1.5
    const drawn = penned()
    if (drawn) return drawPen(ctx, v, drawn, ink)
    pen.current = { points: [], down: false, at: null }
    const all = chosen()
    for (const c of all) {
      const corners = cornersOf(c)?.map(v.to)
      if (!corners) continue
      ctx.beginPath()
      corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.stroke()
      if (all.length > 1) continue
      const knob = turnOf(corners)
      ctx.beginPath()
      ctx.moveTo((corners[0].x + corners[1].x) / 2, (corners[0].y + corners[1].y) / 2)
      ctx.lineTo(knob.x, knob.y)
      ctx.stroke()
      ctx.fillStyle = '#fff'
      for (const p of corners) ctx.fillRect(p.x - 4, p.y - 4, 8, 8), ctx.strokeRect(p.x - 4, p.y - 4, 8, 8)
      ctx.beginPath()
      ctx.arc(knob.x, knob.y, 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      const m = matrixOf(c)!
      const outline = maskWay(editor, c, m, v.to)
      if (outline) ctx.stroke(outline)
      for (const g of gripsOf(editor, c, m)) {
        const p = v.to(g.p)
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        if (g.kind === 'pin') {
          for (const [i, [x, y]] of [[0, -6], [6, 0], [0, 6], [-6, 0]].entries()) ctx[i ? 'lineTo' : 'moveTo'](p.x + x, p.y + y)
          ctx.closePath()
        } else if (g.kind === 'mask' && g.what === 'point') ctx.rect(p.x - 3.5, p.y - 3.5, 7, 7)
        else {
          const root = v.to(g.root)
          ctx.moveTo(root.x, root.y)
          ctx.lineTo(p.x, p.y)
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2)
        }
        ctx.fill()
        ctx.stroke()
      }
      const way = wayOf(c)
      if (!way) continue
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      way.line.map(v.to).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.stroke()
      ctx.setLineDash([])
      for (const k of way.keys) {
        const p = v.to(k.p)
        ctx.fillStyle = k.at === editor.frame - c.domain.start ? ink : '#fff'
        ctx.beginPath()
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }
    const { guides } = drag.current ?? {}
    const s = editor.sequence!.domain
    ctx.lineWidth = 1
    for (const [x, y] of [[guides?.x, undefined], [undefined, guides?.y]]) {
      if (x === undefined && y === undefined) continue
      const [a, b] = x !== undefined ? [v.to({ x, y: 0 }), v.to({ x, y: s.height })] : [v.to({ x: 0, y: y! }), v.to({ x: s.width, y: y! })]
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
  }
  /** What of the frame is sure to be seen: what happens within the outer line, what is read within the inner one. */
  const drawSafe = (ctx: CanvasRenderingContext2D, v: NonNullable<ReturnType<typeof view>>) => {
    const { safe } = editor.preferences
    const s = editor.sequence!.domain
    if (safe === 'off') return
    const { action, title } = SAFE_AREAS[safe === 'auto' ? safeFor(s) : safe]
    ctx.save()
    for (const [insets, dash] of [[action, []], [title, [6, 4]]] as const) {
      const r = insetRect(s, insets)
      const a = v.to(r)
      // light on dark and dark on light: seen on any picture
      for (const [colour, width] of [['rgba(0,0,0,.55)', 3], ['rgba(255,255,255,.85)', 1]] as const) {
        ctx.setLineDash([...dash])
        ctx.strokeStyle = colour
        ctx.lineWidth = width
        ctx.strokeRect(a.x, a.y, r.width * v.k, r.height * v.k)
      }
    }
    ctx.restore()
  }
  const drawPen = (ctx: CanvasRenderingContext2D, v: NonNullable<ReturnType<typeof view>>, c: ClipObject, ink: string) => {
    const size = sizeOf(editor.shown!.tree, c.domain.source, editor.sequence!.domain)!
    const m = matrixOf(c)!
    const at = (x: number, y: number) => v.to(applyToPoint(m, { x: size.width / 2 + x, y: size.height / 2 + y }))
    const { points, at: hand } = pen.current
    ctx.beginPath()
    points.forEach((q, i) => {
      const p = at(q.x, q.y)
      if (!i) return ctx.moveTo(p.x, p.y)
      const was = points[i - 1]
      const [a, b] = [at(was.x + was.outX, was.y + was.outY), at(q.x + q.inX, q.y + q.inY)]
      ctx.bezierCurveTo(a.x, a.y, b.x, b.y, p.x, p.y)
    })
    if (hand && points.length && !pen.current.down) ctx.lineTo(hand.x, hand.y)
    ctx.stroke()
    points.forEach((q, i) => {
      const p = at(q.x, q.y)
      ctx.fillStyle = i ? '#fff' : ink
      ctx.fillRect(p.x - 4, p.y - 4, 8, 8)
      ctx.strokeRect(p.x - 4, p.y - 4, 8, 8)
    })
  }
  /** Where the pen is in the terms of the mask it draws, whose middle is the picture's. */
  const penPlace = (c: ClipObject, p: P): P | null => {
    const [v, m] = [view(), matrixOf(c)]
    const size = sizeOf(editor.shown!.tree, c.domain.source, editor.sequence!.domain)
    const back = m && invert(m)
    if (!v || !back || !size) return null
    const own = applyToPoint(back, v.from(p))
    return { x: own.x - size.width / 2, y: own.y - size.height / 2 }
  }
  const penDone = useRef<(keep: boolean) => void>(() => {})
  penDone.current = (keep) => {
    const c = penned()
    const { points } = pen.current
    pen.current = { points: [], down: false, at: null }
    editor.drawing = null
    if (keep && c && points.length >= 3) drawMask(editor, points)
    else editor.touch()
  }

  useEffect(() => {
    let raf = 0
    const later = () => void (raf ||= requestAnimationFrame(() => ((raf = 0), draw.current())))
    later()
    const offs = [editor.subscribe(later), player.onDrawn(later)]
    const size = new ResizeObserver(later)
    size.observe(ref.current!)
    if (canvas.current) size.observe(canvas.current)
    const box = scroller.current
    box?.addEventListener('scroll', later, { passive: true })
    return () => {
      offs.forEach((off) => off())
      size.disconnect()
      box?.removeEventListener('scroll', later)
      cancelAnimationFrame(raf)
      if (drag.current?.moved) editor.setPreview(null)
      drag.current = null
    }
  }, [editor, player, canvas, scroller])
  // Escape puts back what a hand is moving, before it means anything else
  useEffect(() => {
    const back = (e: KeyboardEvent) => {
      if (editor.drawing && (e.key === 'Escape' || e.key === 'Enter')) {
        e.preventDefault()
        e.stopPropagation()
        return penDone.current(e.key === 'Enter')
      }
      if (e.key !== 'Escape' || !drag.current) return
      e.preventDefault()
      e.stopPropagation()
      finish.current(false)
    }
    window.addEventListener('keydown', back, true)
    return () => window.removeEventListener('keydown', back, true)
  }, [editor])

  const point = (e: { clientX: number; clientY: number }): P => {
    const b = ref.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  const holdAt = (p: P): Hold | null => {
    const v = view()
    const all = chosen()
    if (!v || !all.length) return null
    const near = (q: P) => Math.hypot(q.x - p.x, q.y - p.y) <= HANDLE + 2
    if (all.length === 1) {
      const m = matrixOf(all[0])
      // the last drawn is the one in front
      const grip = m && gripsOf(editor, all[0], m).reverse().find((g) => near(v.to(g.p)))
      if (grip) return { kind: 'grip', grip }
      const corners = cornersOf(all[0])?.map(v.to)
      if (corners?.some(near)) return { kind: 'scale' }
      if (corners && near(turnOf(corners))) return { kind: 'rotate' }
      const key = wayOf(all[0])?.keys.find((k) => near(v.to(k.p)))
      if (key) return { kind: 'point', at: key.at }
    }
    return all.some((c) => covers(c, v.from(p))) ? { kind: 'move' } : null
  }
  const covers = (c: ClipObject, p: P): boolean => {
    const [box, m] = [coverOf(editor, c), matrixOf(c)]
    const back = m && invert(m)
    if (!box || !back) return false
    const q = applyToPoint(back, p)
    return q.x >= box.x && q.y >= box.y && q.x <= box.x + box.width && q.y <= box.y + box.height
  }

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    const v = view()
    if (e.button !== 0 || !v || player.state.playing || editor.tool !== 'select') return
    const p = point(e)
    const drawn = penned()
    if (drawn && !readOnly) {
      const at = penPlace(drawn, p)
      const first = pen.current.points[0]
      const near = first && at && pen.current.points.length >= 3 && Math.hypot(first.x - at.x, first.y - at.y) * scaleTo(drawn) * v.k <= HANDLE + 2
      if (near) return penDone.current(true)
      if (at) pen.current.points.push({ ...at, inX: 0, inY: 0, outX: 0, outY: 0 }), (pen.current.down = true)
      e.currentTarget.setPointerCapture(e.pointerId)
      return draw.current()
    }
    let hold = holdAt(p)
    if (!hold || (hold.kind === 'move' && (e.shiftKey || e.ctrlKey || e.metaKey))) {
      const c = seen().find((x) => covers(x, v.from(p)))
      const next = new Set(e.shiftKey || e.ctrlKey || e.metaKey ? editor.selected : [])
      if (c && !next.delete(c.id)) next.add(c.id)
      editor.select(next)
      hold = c && next.has(c.id) ? { kind: 'move' } : null
    }
    if (!hold || readOnly) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const s = editor.sequence!.domain
    const clips = chosen().map((c) => {
      const k = editor.frame - c.domain.start
      const parent = parentWorld(editor.shown!.tree, c.domain, editor.frame, s)
      const [x, y] = [propertyAt(c.domain, 'x', k), propertyAt(c.domain, 'y', k)]
      return { c, x, y, scale: propertyAt(c.domain, 'scale', k), rotation: propertyAt(c.domain, 'rotation', k), into: linearPart(invert(parent) ?? [1, 0, 0, 1, 0, 0]), anchor: applyToPoint(parent, { x: s.width / 2 + x, y: s.height / 2 + y }) }
    })
    drag.current = { hold, from: v.from(p), clips, moved: false, guides: {} }
  }

  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    const v = view()
    const p = point(e)
    const drawn = penned()
    if (drawn) {
      const { points, down: pulling } = pen.current
      pen.current.at = p
      e.currentTarget.style.cursor = 'crosshair'
      const [q, at] = [points[points.length - 1], penPlace(drawn, p)]
      if (pulling && q && at) Object.assign(q, { outX: at.x - q.x, outY: at.y - q.y, inX: q.x - at.x, inY: q.y - at.y })
      return draw.current()
    }
    if (!d || !v) {
      const hold = player.state.playing || editor.tool !== 'select' ? null : holdAt(p)
      e.currentTarget.style.cursor = !hold ? 'default' : hold.kind === 'move' ? 'move' : hold.kind === 'scale' ? 'nwse-resize' : 'grab'
      return
    }
    const to = v.from(p)
    let by = { x: to.x - d.from.x, y: to.y - d.from.y }
    if (!d.moved && Math.hypot(by.x, by.y) * v.k < 3) return
    d.moved = true
    d.guides = {}
    const [one] = d.clips
    if (!one) return
    const values = new Map<string, Record<string, number>>()
    if (d.hold.kind === 'grip') {
      const { grip } = d.hold
      const m = matrixOf(one.c)
      // it is as far from the hand as it was when it was taken
      const place = { x: grip.p.x + by.x, y: grip.p.y + by.y }
      const patch = m && gripPatch(editor, one.c, m, grip, place, e.altKey)
      last.current = () => patch ?? null
      return editor.setPreview(patch ? applyFluxPatch(editor.payload!, patch) : null)
    }
    if (d.hold.kind === 'move' || d.hold.kind === 'point') {
      if (e.shiftKey) by = Math.abs(by.x) > Math.abs(by.y) ? { x: by.x, y: 0 } : { x: 0, y: by.y }
      if (d.hold.kind === 'move' && !e.ctrlKey && !e.metaKey) {
        const snapped = snap(d, by, 6 / v.k)
        by = snapped.by
        d.guides = snapped.guides
      }
      for (const q of d.clips) {
        const own = applyToVector(q.into, by)
        if (d.hold.kind === 'point') values.set(q.c.id, { x: propertyAt(q.c.domain, 'x', d.hold.at) + own.x, y: propertyAt(q.c.domain, 'y', d.hold.at) + own.y })
        else values.set(q.c.id, { x: q.x + own.x, y: q.y + own.y })
      }
    } else {
      const a = one.anchor
      if (d.hold.kind === 'scale') {
        const was = Math.hypot(d.from.x - a.x, d.from.y - a.y)
        if (was > 1) values.set(one.c.id, { scale: Math.max(0.001, (one.scale * Math.hypot(to.x - a.x, to.y - a.y)) / was) })
      } else {
        const turn = ((Math.atan2(to.y - a.y, to.x - a.x) - Math.atan2(d.from.y - a.y, d.from.x - a.x)) * 180) / Math.PI
        const r = one.rotation + (turn > 180 ? turn - 360 : turn < -180 ? turn + 360 : turn)
        values.set(one.c.id, { rotation: e.shiftKey ? Math.round(r / 15) * 15 : r })
      }
    }
    const at = d.hold.kind === 'point' ? d.hold.at : undefined
    last.current = () => valuesPatch(editor, values, at)
    const patch = last.current()
    editor.setPreview(patch ? applyFluxPatch(editor.payload!, patch) : null)
  }
  const last = useRef<(() => FluxPatch | null) | null>(null)

  /** The middle and the edges of the frame hold what is brought near them. */
  const snap = (d: NonNullable<typeof drag.current>, by: P, reach: number): { by: P; guides: { x?: number; y?: number } } => {
    const s = editor.sequence!.domain
    const corners = corner.current.get(d) ?? d.clips.flatMap((q) => cornersIn(q.c))
    corner.current.set(d, corners)
    if (!corners.length) return { by, guides: {} }
    const guides: { x?: number; y?: number } = {}
    const out = { ...by }
    for (const axis of ['x', 'y'] as const) {
      const all = corners.map((p) => p[axis])
      const [lo, hi] = [Math.min(...all), Math.max(...all)]
      const whole = axis === 'x' ? s.width : s.height
      let best = reach
      for (const own of [lo, (lo + hi) / 2, hi])
        for (const line of [0, whole / 2, whole]) {
          const off = line - (own + by[axis])
          if (Math.abs(off) < best) (best = Math.abs(off)), (out[axis] = by[axis] + off), (guides[axis] = line)
        }
    }
    return { by: out, guides }
  }
  const corner = useRef(new WeakMap<object, P[]>())
  const cornersIn = (c: ClipObject): P[] => cornersOf(c) ?? []

  const scaleTo = (c: ClipObject) => {
    const [a, b] = matrixOf(c) ?? [1, 0]
    return Math.hypot(a, b)
  }

  const end = (keep: boolean) => {
    if (editor.drawing) return void (pen.current.down = false)
    const d = drag.current
    const made = last.current
    drag.current = null
    last.current = null
    if (!d?.moved) return
    const patch = keep && made ? made() : null
    if (!patch || !editor.apply(patch, d.hold.kind !== 'grip' ? 'placement' : d.hold.grip.kind === 'mask' ? 'mask' : d.hold.grip.kind === 'pin' ? 'effect' : 'motion')) editor.setPreview(null)
    draw.current()
  }
  const twice = (e: MouseEvent<HTMLCanvasElement>) => {
    const v = view()
    const [c, more] = chosen()
    if (editor.drawing || !v) return
    const hold = holdAt(point(e))
    if (c && !more && !readOnly) {
      if (hold?.kind === 'point') return void bendWay(editor, isSmooth(c.domain, hold.at) ? 'straight' : 'smooth', [c.id], hold.at)
      if (hold?.kind === 'grip' && hold.grip.kind === 'mask' && hold.grip.what === 'point') {
        const { i } = hold.grip
        return void editPoints(editor, c.id, (points) => (e.altKey ? points.filter((_, j) => j !== i) : roundedAt(points, i, isCorner(points[i]))))
      }
      const m = matrixOf(c)
      const own = m && c.domain.mask?.points ? inMask(editor, c, m, v.from(point(e))) : null
      const on = own && nearestOn(c.domain.mask!.points!, own.x, own.y)
      if (on && on.far * scaleTo(c) * v.k <= HANDLE) return void editPoints(editor, c.id, (points) => withPoint(points, on.i, on.t))
    }
    if (editor.selection().some((x) => x.domain.source.kind === 'graphic')) requestPanel({ panelId: 'flux.text' })
  }
  const finish = useRef(end)
  finish.current = end
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      className="absolute inset-0 h-full w-full touch-none text-accent"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onWheel={(e) => scroller.current?.scrollBy(e.deltaX, e.deltaY)}
      onDoubleClick={twice}
    />
  )
}

/** Where the box is turned by: over the middle of its top. */
function turnOf([a, b, , d]: readonly P[]): P {
  const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2]
  const [ux, uy] = [a.x - d.x, a.y - d.y]
  const far = Math.hypot(ux, uy) || 1
  return { x: mx + (ux / far) * TURN, y: my + (uy / far) * TURN }
}
