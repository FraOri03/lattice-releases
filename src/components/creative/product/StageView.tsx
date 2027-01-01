import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { SurfaceRole } from '@/lib/product3d/catalogue'
import { DEFAULT_VIEWS, linksOf, linkState, withLink, type CameraPose, type ProductDoc, type SourceAnswer, type ViewId } from '@/lib/product3d/model'
import { loadPictures, onPictures, pictureEpoch, pictureOf } from '@/lib/product3d/stage/pictures'
import { productStage, type Hold, type Shot } from '@/lib/product3d/stage/stage'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { LeafBar } from './LeafBar'
import { useLeafing } from './useLeafing'
import { useCanvasWheel } from '../useCanvasWheel'
import { useProductWords, type ToolId } from './words'

/** What may be seen of a product here: a surface whose source is not for this person is blank, not its last picture. */
export function visible(doc: ProductDoc, answers: ReadonlyMap<string, SourceAnswer>): ProductDoc {
  return linksOf(doc).reduce((d, p) => (linkState(p.link, answers.get(p.link.documentId)) === 'forbidden' ? withLink(d, p, { ...p.link, blobId: '' }) : d), doc)
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export const zoomed = (c: CameraPose, by: number): CameraPose => ({ ...c, zoom: clamp(c.zoom * by, 0.2, 12) })

export interface StageProps {
  doc: ProductDoc
  view: ViewId
  camera: CameraPose
  onCamera?: (camera: CameraPose) => void
  tool?: ToolId
  onPick?: (role: SurfaceRole | 'support' | null) => void
  /** The product is turned or moved, while it is held and when it is let go. */
  onPose?: (change: (doc: ProductDoc) => ProductDoc) => void
  onSettle?: () => void
  /** How its sources stand: a book is leafed through with the pages of the document as it is. */
  answers?: ReadonlyMap<string, SourceAnswer>
  /** The book was left open somewhere else. */
  onLeave?: (openAt: number, opening: number) => void
  /** The arrows and where the book is open, under it. */
  bar?: boolean
  className?: string
}

/** From where, out of 1, a page is within reach of a hand that is not there to turn it. */
const EDGE = 0.74

/** The product in 3D: drawn when something of it changes, and never otherwise. */
export function StageView({ doc, view, camera, onCamera, tool = 'select', onPick, onPose, onSettle, answers, onLeave, bar, className = '' }: StageProps) {
  const words = useProductWords()
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  const [, arrived] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => onPictures(arrived), [])
  useEffect(() => void loadPictures(doc), [doc])

  const ratio = typeof devicePixelRatio === 'number' ? Math.min(2, devicePixelRatio) : 1
  const epoch = pictureEpoch()
  const inside = doc.inside && answers?.get(doc.inside.documentId)
  const leafing = useLeafing({ doc, view, source: inside?.state === 'here' ? inside.source : null, epoch, onLeave })
  const leaf = leafing?.leaf ?? null
  // what turns is its own picture: a book at rest is one, whoever asks for it
  const pages = useMemo(() => (leaf ? leafing!.pages : null), [leaf, leafing])
  const shot: Shot = { doc, view, camera, width: Math.max(2, Math.round(size.width * ratio)), height: Math.max(2, Math.round(size.height * ratio)), leaf, pages }
  const latest = useRef(shot)
  latest.current = shot
  useEffect(() => {
    if (!size.width || !size.height) return
    // one drawing for all the changes of a frame
    const frame = requestAnimationFrame(() => {
      const stage = productStage()
      if (!stage || !canvas.current) return setFailed(!stage)
      stage.draw(canvas.current, latest.current, pictureOf, pictureEpoch())
    })
    return () => cancelAnimationFrame(frame)
  }, [doc, view, camera, size, epoch, ratio, leaf])

  useCanvasWheel(box, ({ dy }) => onCamera?.(zoomed(camera, Math.exp(-dy * 0.0015))))

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }
  /** The page under the pointer, where this tool takes one. */
  const under = (e: { clientX: number; clientY: number }) => {
    if (!leafing || !(tool === 'leaf' || tool === 'select')) return null
    const hold = productStage()?.hold(latest.current, at(e), pictureOf, pictureEpoch())
    return hold && Math.abs(hold.across) < 1.08 && (tool === 'leaf' || Math.abs(hold.across) > EDGE) ? hold : null
  }
  const [reach, setReach] = useState(false)
  const hovering = useRef(0)
  useEffect(() => () => cancelAnimationFrame(hovering.current), [])

  const drag = useRef<{ x: number; y: number; camera: CameraPose; doc: ProductDoc; as: ToolId | 'orbit'; hold: Hold | null; moved: boolean } | null>(null)
  const down = (e: ReactPointerEvent) => {
    if (e.button === 2 || !onCamera) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const as = e.button === 1 || e.shiftKey ? 'pan' : tool
    const hold = as === 'pan' ? null : under(e)
    drag.current = { x: e.clientX, y: e.clientY, camera, doc, as: hold ? 'leaf' : as === 'leaf' ? 'orbit' : as, hold, moved: false }
  }
  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) {
      if (!leafing || !onCamera || e.pointerType === 'touch') return
      const point = { clientX: e.clientX, clientY: e.clientY }
      cancelAnimationFrame(hovering.current)
      hovering.current = requestAnimationFrame(() => setReach(!!box.current && !!under(point)))
      return
    }
    const [dx, dy] = [e.clientX - d.x, e.clientY - d.y]
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved && d.hold && !leafing?.grab(d.hold)) Object.assign(d, { hold: null, as: 'orbit' })
    d.moved = true
    if (d.hold) return leafing?.drag(dx / size.width, dy / size.height)
    const { pose } = d.doc
    if (d.as === 'pan') onCamera?.({ ...d.camera, panX: d.camera.panX + dx / size.width, panY: d.camera.panY + dy / size.height })
    else if (d.as === 'zoom') onCamera?.(zoomed(d.camera, Math.exp(-dy * 0.006)))
    else if (d.as === 'rotate' && onPose) onPose((p) => ({ ...p, pose: { ...p.pose, yaw: wrap(pose.yaw + dx * 0.5), pitch: clamp(pose.pitch + dy * 0.35, -90, 90) } }))
    else if (d.as === 'move' && onPose) {
      // millimetres across the frame, near enough to follow the pointer
      const mm = (Math.max(doc.width, doc.height) * 1.35) / Math.min(size.width, size.height) / d.camera.zoom
      const yaw = (d.camera.yaw * Math.PI) / 180
      onPose((p) => ({ ...p, pose: { ...p.pose, x: Math.round(pose.x + dx * mm * Math.cos(yaw)), z: Math.round(pose.z - dx * mm * Math.sin(yaw)), y: Math.max(0, Math.round(pose.y - dy * mm)) } }))
    } else onCamera?.({ ...d.camera, yaw: wrap(d.camera.yaw - dx * 0.4), pitch: clamp(d.camera.pitch + dy * 0.3, -85, 85) })
  }
  const up = (e: ReactPointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) {
      if (d.hold) return leafing?.release()
      if (d.as === 'rotate' || d.as === 'move') onSettle?.()
      return
    }
    if (d.as === 'zoom') return onCamera?.(zoomed(camera, e.altKey ? 1 / 1.4 : 1.4))
    // with the hand for pages, a click on a side is that side turned
    if (tool === 'leaf') return d.hold ? leafing?.go(d.hold.across > 0 !== doc.rtl ? 1 : -1) : undefined
    if (d.as !== 'pan') onPick?.(productStage()?.pick(shot, at(e), pictureOf, epoch) ?? null)
  }
  const key = (e: KeyboardEvent) => {
    if (!onCamera || e.ctrlKey || e.metaKey) return
    if (leafing) {
      const side = e.shiftKey ? 0 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      const by = side ? side * (doc.rtl ? -1 : 1) : e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0
      if (by || e.key === 'Home' || e.key === 'End') {
        e.preventDefault()
        e.stopPropagation()
        return by ? leafing.go(by) : leafing.to(e.key === 'Home' ? 0 : leafing.last)
      }
    }
    // a book is turned round with Shift, and by as much
    const step = e.shiftKey && !leafing ? 45 : 10
    const next: CameraPose | null =
      e.key === 'ArrowLeft' ? { ...camera, yaw: wrap(camera.yaw - step) }
      : e.key === 'ArrowRight' ? { ...camera, yaw: wrap(camera.yaw + step) }
      : e.key === 'ArrowUp' ? { ...camera, pitch: clamp(camera.pitch + step, -85, 85) }
      : e.key === 'ArrowDown' ? { ...camera, pitch: clamp(camera.pitch - step, -85, 85) }
      : e.key === '+' || e.key === '=' ? zoomed(camera, 1.2)
      : e.key === '-' ? zoomed(camera, 1 / 1.2)
      : e.key === '0' ? DEFAULT_VIEWS[view]
      : null
    if (!next) return
    e.preventDefault()
    e.stopPropagation()
    onCamera(next)
  }

  const name = words.viewNames[view]
  return (
    <div
      ref={box}
      role={onCamera ? 'application' : 'img'}
      aria-label={onCamera ? (leafing ? words.canvasBook(name) : words.canvas(name)) : name}
      tabIndex={onCamera ? 0 : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        if (drag.current?.hold && drag.current.moved) leafing?.release()
        drag.current = null
        onSettle?.()
      }}
      onPointerLeave={() => setReach(false)}
      onDoubleClick={(e) => tool === 'select' && !under(e) && onCamera?.(DEFAULT_VIEWS[view])}
      onKeyDown={key}
      className={`relative min-h-0 min-w-0 touch-none overflow-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset ${onCamera ? (reach ? 'cursor-grab active:cursor-grabbing' : CURSOR[tool]) : ''} ${className}`}
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden />
      {bar && leafing && !failed && <LeafBar doc={doc} leafing={leafing} />}
      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
          <CreativeIcon id="product.mockup" size={28} className="text-muted" />
          <p className="text-[12px] font-medium text-ink">{words.noWebgl}</p>
          <p className="max-w-xs text-[11px] text-muted">{words.noWebglBody}</p>
        </div>
      )}
    </div>
  )
}

const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180

const CURSOR: Record<ToolId, string> = { select: 'cursor-default', leaf: 'cursor-default', rotate: 'cursor-grab active:cursor-grabbing', move: 'cursor-move', surface: 'cursor-pointer', mask: 'cursor-crosshair', pan: 'cursor-grab active:cursor-grabbing', zoom: 'cursor-zoom-in' }
