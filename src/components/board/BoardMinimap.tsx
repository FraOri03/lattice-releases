import { memo, useMemo, useRef } from 'react'
import { useReactFlow, useStore as useFlowStore, type ReactFlowState } from '@xyflow/react'
import { CARD_COLORS, type BoardNode } from '@/types/model'
import { IcMaximize, IcZoomIn, IcZoomOut } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { MINIMAP_MIN_PANE_PX } from '@/lib/layout/boardChrome'

/**
 * The Board's corner (37.13): the zoom bar and the minimap, as the owner's
 * frames draw them — *Zoom bar* (9:2716) and *minimap v15* (9:2767).
 *
 * ## The zoom bar is three buttons
 *
 * One vertical pill: zoom in, zoom out, fit. React Flow's `<Controls/>` had a
 * fourth, a lock that stopped cards moving; the frame drops it, and the Hand
 * tool (36.28) is the way to look at a board without changing it.
 *
 * ## The minimap draws the connections
 *
 * React Flow's minimap draws nodes and a mask, and no edges — on a board,
 * where the connections are half of what a board says, the overview left out
 * half. This one draws cards as blocks, the selected ones in the accent with
 * their title strip, every connection as an elbow with its arrow — the
 * selection's in the accent too — and the view as a dashed frame, from the
 * same store React Flow draws from, so it follows every change live.
 *
 * It is drawn in the board's own coordinates through the SVG's `viewBox`:
 * moving the view changes one attribute and one rectangle, not every card,
 * and strokes keep their width with `vector-effect`. Cards and connections
 * are laid out again only when they change. A card is never drawn smaller
 * than two pixels, so a board of 500 stays readable (`BoardMinimap.test.ts`).
 */

export const MINIMAP_WIDTH = 200
export const MINIMAP_HEIGHT = 150
/** The frame's 1 px hairline round the drawing. */
const INNER_WIDTH = MINIMAP_WIDTH - 2
const INNER_HEIGHT = MINIMAP_HEIGHT - 2
/** Room round the content, in minimap pixels. */
const MARGIN = 8
/** The smallest a card is drawn, in minimap pixels. */
const MIN_CARD = 2
/** An arrow's length, in minimap pixels — the frame's 3. */
const ARROW = 3

export interface MinimapRect {
  id: string
  x: number
  y: number
  width: number
  height: number
  selected: boolean
  /** A section's fill, translucent; absent for a card. */
  section?: string
}

export interface MinimapLink {
  id: string
  source: string
  target: string
}

export interface MinimapScene {
  cards: MinimapRect[]
  sections: MinimapRect[]
  links: { id: string; d: string; selected: boolean }[]
  /** The cards' bounds, in board units. */
  bounds: { x: number; y: number; width: number; height: number } | null
}

/** Board units per minimap pixel, for a box to fit in the drawing. */
function scaleFor(box: { width: number; height: number }): number {
  return Math.max(box.width / (INNER_WIDTH - 2 * MARGIN), box.height / (INNER_HEIGHT - 2 * MARGIN), 1e-6)
}

function boundsOf(rects: readonly MinimapRect[]): MinimapScene['bounds'] {
  if (!rects.length) return null
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/**
 * An elbow from one card to another, as the frame draws a connection: out of
 * the side that faces the other card, across, and into the side facing back.
 */
function elbow(a: MinimapRect, b: MinimapRect): string {
  const ax = a.x + a.width / 2
  const ay = a.y + a.height / 2
  const bx = b.x + b.width / 2
  const by = b.y + b.height / 2
  const dx = bx - ax
  const dy = by - ay
  const r = (n: number) => Math.round(n * 10) / 10
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sx = dx >= 0 ? a.x + a.width : a.x
    const ex = dx >= 0 ? b.x : b.x + b.width
    const mx = (sx + ex) / 2
    return `M${r(sx)} ${r(ay)}H${r(mx)}V${r(by)}H${r(ex)}`
  }
  const sy = dy >= 0 ? a.y + a.height : a.y
  const ey = dy >= 0 ? b.y : b.y + b.height
  const my = (sy + ey) / 2
  return `M${r(ax)} ${r(sy)}V${r(my)}H${r(bx)}V${r(ey)}`
}

/**
 * What the minimap draws: sections under cards, each card at least
 * `MIN_CARD` pixels at the scale that fits them all, and each connection as
 * an elbow — the selection's marked. Pure, so it is measured at 500 cards.
 */
export function minimapScene(rects: readonly MinimapRect[], links: readonly MinimapLink[]): MinimapScene {
  const bounds = boundsOf(rects)
  const scale = bounds ? scaleFor(bounds) : 1
  const least = MIN_CARD * scale
  const grown = (r: MinimapRect): MinimapRect =>
    r.width >= least && r.height >= least
      ? r
      : {
          ...r,
          x: r.x - Math.max(0, least - r.width) / 2,
          y: r.y - Math.max(0, least - r.height) / 2,
          width: Math.max(r.width, least),
          height: Math.max(r.height, least),
        }
  const cards: MinimapRect[] = []
  const sections: MinimapRect[] = []
  const byId = new Map<string, MinimapRect>()
  for (const r of rects) {
    const shown = grown(r)
    byId.set(r.id, shown)
    if (r.section) sections.push(shown)
    else cards.push(shown)
  }
  const out: MinimapScene['links'] = []
  for (const l of links) {
    const a = byId.get(l.source)
    const b = byId.get(l.target)
    if (!a || !b || a === b) continue
    out.push({ id: l.id, d: elbow(a, b), selected: a.selected || b.selected })
  }
  return { cards, sections, links: out, bounds }
}

/* ------------------------------------------------------------------ */
/* From React Flow's store                                             */
/* ------------------------------------------------------------------ */

/** Every visible node with its size, where it is on the board, as the minimap draws it. */
function selectRects(s: ReactFlowState): MinimapRect[] {
  const out: MinimapRect[] = []
  for (const n of s.nodeLookup.values()) {
    const user = n.internals.userNode as BoardNode
    if (user.hidden) continue
    const width = n.measured?.width ?? user.width ?? 0
    const height = n.measured?.height ?? user.height ?? 0
    if (!width || !height) continue
    const { x, y } = n.internals.positionAbsolute
    const section = user.type === 'section' ? (CARD_COLORS[user.data.section?.color ?? 'gray'] ?? '#888888') : undefined
    out.push({ id: user.id, x, y, width, height, selected: !!user.selected, ...(section ? { section } : {}) })
  }
  return out
}

function rectsEqual(a: MinimapRect[], b: MinimapRect[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const p = a[i]
    const q = b[i]
    if (p.id !== q.id || p.x !== q.x || p.y !== q.y || p.width !== q.width || p.height !== q.height || p.selected !== q.selected || p.section !== q.section) return false
  }
  return true
}

function selectLinks(s: ReactFlowState): MinimapLink[] {
  return s.edges.map((e) => ({ id: e.id, source: e.source, target: e.target }))
}

function linksEqual(a: MinimapLink[], b: MinimapLink[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].source !== b[i].source || a[i].target !== b[i].target) return false
  return true
}

interface View {
  /** The view, in board units. */
  x: number
  y: number
  width: number
  height: number
  tx: number
  ty: number
  zoom: number
  minZoom: number
  maxZoom: number
  flowWidth: number
  flowHeight: number
}

function selectView(s: ReactFlowState): View {
  const [tx, ty, zoom] = s.transform
  return {
    x: -tx / zoom,
    y: -ty / zoom,
    width: s.width / zoom,
    height: s.height / zoom,
    tx,
    ty,
    zoom,
    minZoom: s.minZoom,
    maxZoom: s.maxZoom,
    flowWidth: s.width,
    flowHeight: s.height,
  }
}

function viewEqual(a: View, b: View): boolean {
  return a.tx === b.tx && a.ty === b.ty && a.zoom === b.zoom && a.flowWidth === b.flowWidth && a.flowHeight === b.flowHeight && a.minZoom === b.minZoom && a.maxZoom === b.maxZoom
}

/** The cards and connections, drawn again only when they change — never on a pan. */
const MinimapContent = memo(function MinimapContent() {
  const rects = useFlowStore(selectRects, rectsEqual)
  const links = useFlowStore(selectLinks, linksEqual)
  const scene = useMemo(() => minimapScene(rects, links), [rects, links])
  return (
    <>
      {scene.sections.map((r) => (
        <rect key={r.id} x={r.x} y={r.y} width={r.width} height={r.height} style={{ fill: `${r.section}66` }} />
      ))}
      {scene.links.map((l) => (
        <path key={l.id} d={l.d} className={l.selected ? 'mm-link mm-link-selected' : 'mm-link'} markerEnd={l.selected ? 'url(#mm-arrow-selected)' : 'url(#mm-arrow)'} vectorEffect="non-scaling-stroke" />
      ))}
      {scene.cards.map((r) =>
        r.selected ? (
          <g key={r.id}>
            <rect x={r.x} y={r.y} width={r.width} height={r.height} className="mm-card-selected" vectorEffect="non-scaling-stroke" />
            {/* its title strip, as the frame marks the selected card */}
            <rect x={r.x + r.width * 0.08} y={r.y + r.height * 0.12} width={r.width * 0.44} height={r.height * 0.22} className="mm-card-bar" />
          </g>
        ) : (
          <rect key={r.id} x={r.x} y={r.y} width={r.width} height={r.height} className="mm-card" />
        ),
      )}
    </>
  )
})

/**
 * The minimap: the board in 200 × 150, the view a dashed frame. Drag it to
 * move the view, click to centre the view there, the wheel to zoom.
 */
export function BoardMinimap({ label }: { label: string }) {
  const view = useFlowStore(selectView, viewEqual)
  const rects = useFlowStore(selectRects, rectsEqual)
  const { setViewport } = useReactFlow()
  const drag = useRef<{ x: number; y: number; moved: boolean; pointer: number } | null>(null)
  const content = useMemo(() => boundsOf(rects), [rects])
  // the cards and the view, fitted: the view is always in sight, as React Flow's minimap keeps it
  const box = content
    ? (() => {
        const x0 = Math.min(content.x, view.x)
        const y0 = Math.min(content.y, view.y)
        const x1 = Math.max(content.x + content.width, view.x + view.width)
        const y1 = Math.max(content.y + content.height, view.y + view.height)
        return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
      })()
    : { x: view.x, y: view.y, width: view.width, height: view.height }
  const scale = scaleFor(box)
  const vbWidth = INNER_WIDTH * scale
  const vbHeight = INNER_HEIGHT * scale
  const vbX = box.x - (vbWidth - box.width) / 2
  const vbY = box.y - (vbHeight - box.height) / 2
  const arrow = ARROW * scale

  /** Where a pointer is, in board units. */
  const at = (svg: SVGSVGElement, clientX: number, clientY: number) => {
    const r = svg.getBoundingClientRect()
    return { x: vbX + ((clientX - r.left) / (r.width || INNER_WIDTH)) * vbWidth, y: vbY + ((clientY - r.top) / (r.height || INNER_HEIGHT)) * vbHeight }
  }
  const centreOn = (p: { x: number; y: number }) =>
    void setViewport({ x: view.flowWidth / 2 - p.x * view.zoom, y: view.flowHeight / 2 - p.y * view.zoom, zoom: view.zoom })

  // its place is the bar's there; the zoom buttons stay above the bar
  if (view.flowWidth && view.flowWidth < MINIMAP_MIN_PANE_PX) return <div aria-hidden className="h-16" />

  return (
    // with no cards there is nothing to map, and it was over the empty board's buttons; its
    // room stays, so the bar does not move when the first card arrives
    <div className={`board-minimap overflow-hidden rounded-xl border border-bord ${rects.length ? '' : 'invisible'}`} style={{ width: MINIMAP_WIDTH, height: MINIMAP_HEIGHT }}>
      <svg
        role="img"
        aria-label={label}
        width={INNER_WIDTH}
        height={INNER_HEIGHT}
        viewBox={`${vbX} ${vbY} ${vbWidth} ${vbHeight}`}
        className="block cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          drag.current = { x: e.clientX, y: e.clientY, moved: false, pointer: e.pointerId }
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            // a pointer the browser no longer tracks: the drag still follows it while it is over the map
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || d.pointer !== e.pointerId) return
          const dx = e.clientX - d.x
          const dy = e.clientY - d.y
          if (!d.moved && Math.hypot(dx, dy) < 3) return
          d.moved = true
          d.x = e.clientX
          d.y = e.clientY
          // the view goes where the frame is dragged
          void setViewport({ x: view.tx - dx * scale * view.zoom, y: view.ty - dy * scale * view.zoom, zoom: view.zoom })
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          if (d && !d.moved) centreOn(at(e.currentTarget, e.clientX, e.clientY))
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onWheel={(e) => {
          const zoom = Math.min(view.maxZoom, Math.max(view.minZoom, view.zoom * Math.pow(2, -e.deltaY * 0.002)))
          if (zoom === view.zoom) return
          // about the middle of the view, which stays where it is
          const cx = view.x + view.width / 2
          const cy = view.y + view.height / 2
          void setViewport({ x: view.flowWidth / 2 - cx * zoom, y: view.flowHeight / 2 - cy * zoom, zoom })
        }}
      >
        <defs>
          {/* sized in board units from the scale, so an arrow is three pixels however far out the map is */}
          <marker id="mm-arrow" viewBox="0 0 6 6" refX="5.4" refY="3" markerWidth={arrow * 1.4} markerHeight={arrow * 1.4} markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0.6 0.6 5.4 3 0.6 5.4" className="mm-arrow" />
          </marker>
          <marker id="mm-arrow-selected" viewBox="0 0 6 6" refX="5.4" refY="3" markerWidth={arrow * 1.4} markerHeight={arrow * 1.4} markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0.6 0.6 5.4 3 0.6 5.4" className="mm-arrow mm-arrow-selected" />
          </marker>
        </defs>
        <rect x={vbX} y={vbY} width={vbWidth} height={vbHeight} className="mm-ground" />
        <MinimapContent />
        <rect x={view.x} y={view.y} width={view.width} height={view.height} rx={3 * scale} className="mm-view" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  )
}

const ZOOM_BUTTON =
  'flex size-[26px] cursor-pointer items-center justify-center border-b border-bord bg-panel text-ink last:border-b-0 hover:bg-panel2 hover:text-accent focus-visible:relative focus-visible:z-10'

/** The zoom bar: one pill of three buttons, as the frame draws it. Each keeps its name. */
export function BoardZoomBar() {
  const t = useI18n().board
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  return (
    <div role="group" aria-label={t.controls} className="flex w-[26px] flex-col overflow-hidden rounded-lg border border-bord shadow-[var(--shadow)]">
      <button type="button" className={ZOOM_BUTTON} aria-label={t.zoomIn} title={t.zoomIn} onClick={() => void zoomIn()}>
        <IcZoomIn size={12} />
      </button>
      <button type="button" className={ZOOM_BUTTON} aria-label={t.zoomOut} title={t.zoomOut} onClick={() => void zoomOut()}>
        <IcZoomOut size={12} />
      </button>
      <button type="button" className={ZOOM_BUTTON} aria-label={t.fitView} title={t.fitView} onClick={() => void fitView()}>
        <IcMaximize size={12} />
      </button>
    </div>
  )
}
