import { useEffect, useRef, useState } from 'react'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { DistanceQuotes, ElementGlyph, LightingLayer, RoomLayer } from '@/components/photo/PhotoSceneRender'
import { photoIconBox, resolvePhotoIcon } from '@/lib/photo/icons'
import { elementCode, formatLength, formatNumber } from '@/lib/photo/room'
import { useStudioWords } from '@/components/photo/studioWords'
import type { PhotoElement } from '@/types/photo'

/** The art box of an element, or the symbolic square a schematic glyph fits. */
function boxOf(el: PhotoElement) {
  const icon = resolvePhotoIcon(el)
  if (icon) return photoIconBox(el, icon)
  return { w: 56, h: 56, stretch: false }
}

/** How far below an element's center its label goes, so it clears the box however the box is turned. */
function labelOffset(rotation: number, half: { w: number; h: number }) {
  const rad = (rotation * Math.PI) / 180
  return Math.abs(Math.sin(rad)) * half.w + Math.abs(Math.cos(rad)) * half.h
}

/**
 * The 2D top-down set canvas: SVG world in centimeters with pan/zoom,
 * drag-to-move, a rotation handle and a distance tool. The set's room and its
 * dimension lines, the glyphs and the dynamic lighting layer are shared with
 * the board card preview (PhotoSceneRender).
 */
export function PhotoCanvas({ showLighting = true }: { showLighting?: boolean }) {
  const w = useStudioWords()
  const locale = useLocale()
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const selectedElementId = usePhotoStore((s) => s.selectedElementId)
  const canvasScale = usePhotoStore((s) => s.canvasScale)
  const canvasTranslateX = usePhotoStore((s) => s.canvasTranslateX)
  const canvasTranslateY = usePhotoStore((s) => s.canvasTranslateY)
  const tool = usePhotoStore((s) => s.tool)
  const gridVisible = usePhotoStore((s) => s.gridVisible)
  const gridSnap = usePhotoStore((s) => s.gridSnap)
  const snapObjects = usePhotoStore((s) => s.snapObjects)
  const snapRotation = usePhotoStore((s) => s.snapRotation)
  const showQuotes = usePhotoStore((s) => s.showQuotes)
  const room = usePhotoStore((s) => s.room)
  const viewCommand = usePhotoStore((s) => s.viewCommand)
  const selectElement = usePhotoStore((s) => s.selectElement)
  const updateElement = usePhotoStore((s) => s.updateElement)
  const pushHistory = usePhotoStore((s) => s.pushHistory)
  const setCanvasTransform = usePhotoStore((s) => s.setCanvasTransform)

  const currentShot = shots.find((s) => s.id === activeShotId) ?? shots[0]
  const elements = currentShot?.elements ?? []

  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<SVGSVGElement | null>(null)

  const [draggedElementId, setDraggedElementId] = useState<string | null>(null)
  const [dragStartOffset, setDragStartOffset] = useState({ x: 0, y: 0 })
  const [isRotating, setIsRotating] = useState(false)
  const [panStart, setPanStart] = useState<{ x: number; y: number } | null>(null)
  const [spacePressed, setSpacePressed] = useState(false)
  const [measure, setMeasure] = useState<{ a: { x: number; y: number }; b: { x: number; y: number }; live: boolean } | null>(null)

  // a measurement belongs to the tool that drew it
  useEffect(() => {
    if (tool !== 'measure') setMeasure(null)
  }, [tool])

  // Space = temporary hand tool (ignored while typing in a field)
  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) {
        setSpacePressed(true)
        e.preventDefault()
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // Wheel zoom around the pointer. Native non-passive listener — React's
  // root wheel handler is passive, so preventDefault would be ignored there.
  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const st = usePhotoStore.getState()
      const rect = node.getBoundingClientRect()
      const pointerX = e.clientX - rect.left
      const pointerY = e.clientY - rect.top
      const canvasX = (pointerX - st.canvasTranslateX) / st.canvasScale
      const canvasY = (pointerY - st.canvasTranslateY) / st.canvasScale
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9
      const newScale = Math.max(0.05, Math.min(20, st.canvasScale * zoomFactor))
      st.setCanvasTransform(newScale, pointerX - canvasX * newScale, pointerY - canvasY * newScale)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])

  // fit / center / 100% — commands the menus send, and the fit the plan opens with
  const lastCommand = useRef<number | null>(null)
  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const st = usePhotoStore.getState()
    const fit = () => {
      // the room, the dimension lines around it, and the toolbar's strip below
      const margin = st.showQuotes ? 180 : 60
      const sx = rect.width / (st.room.width + margin * 2)
      const sy = (rect.height - 72) / (st.room.depth + margin * 2)
      const scale = Math.max(0.05, Math.min(20, Math.min(sx, sy)))
      st.setCanvasTransform(scale, rect.width / 2, (rect.height - 72) / 2 + 12)
    }
    if (lastCommand.current === null) {
      // the first time the plan shows: fit it, and ignore what was asked before it did
      lastCommand.current = viewCommand?.n ?? 0
      fit()
      return
    }
    if (!viewCommand || viewCommand.n === lastCommand.current) return
    lastCommand.current = viewCommand.n
    if (viewCommand.kind === 'fit') fit()
    else if (viewCommand.kind === 'zoom100') st.setCanvasTransform(1, st.canvasTranslateX, st.canvasTranslateY)
    else if (viewCommand.kind === 'center') {
      const shot = st.shots.find((s) => s.id === st.activeShotId) ?? st.shots[0]
      const el = shot?.elements.find((e) => e.id === st.selectedElementId)
      if (el) st.setCanvasTransform(st.canvasScale, rect.width / 2 - el.x * st.canvasScale, rect.height / 2 - el.y * st.canvasScale)
    }
  }, [viewCommand])

  /** Screen pixels → world centimeters. */
  const getCanvasCoords = (e: React.MouseEvent) => {
    if (!canvasRef.current) return { x: 0, y: 0 }
    const rect = canvasRef.current.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left - canvasTranslateX) / canvasScale,
      y: (e.clientY - rect.top - canvasTranslateY) / canvasScale,
    }
  }

  const handleMouseDown = (e: React.MouseEvent) => {
    if (spacePressed || tool === 'pan' || e.button === 1) {
      setPanStart({ x: e.clientX - canvasTranslateX, y: e.clientY - canvasTranslateY })
      e.preventDefault()
      return
    }
    if (tool === 'measure' && e.button === 0) {
      const p = getCanvasCoords(e)
      setMeasure({ a: p, b: p, live: true })
      return
    }
    if (e.target === canvasRef.current || (e.target as SVGElement).id === 'photo-grid-bg') {
      selectElement(null)
    }
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (panStart) {
      setCanvasTransform(canvasScale, e.clientX - panStart.x, e.clientY - panStart.y)
      return
    }
    if (measure?.live) {
      setMeasure({ ...measure, b: getCanvasCoords(e) })
      return
    }
    if (!draggedElementId) return
    const coords = getCanvasCoords(e)
    const targetEl = elements.find((el) => el.id === draggedElementId)
    if (!targetEl) return

    if (isRotating) {
      const angleRad = Math.atan2(coords.y - targetEl.y, coords.x - targetEl.x)
      // The handle sits ABOVE the element (local −y), whose world angle is
      // rotation − 90°; solving pointerAngle = rotation − 90 gives +90 here.
      let angleDeg = Math.round((angleRad * 180) / Math.PI) + 90
      angleDeg = ((angleDeg % 360) + 360) % 360
      if (e.shiftKey || snapRotation) angleDeg = Math.round(angleDeg / 15) * 15
      updateElement(draggedElementId, { rotation: angleDeg })
    } else {
      let newX = coords.x - dragStartOffset.x
      let newY = coords.y - dragStartOffset.y
      if (gridSnap) {
        const snap = e.shiftKey ? room.gridStep * 5 : room.gridStep
        newX = Math.round(newX / snap) * snap
        newY = Math.round(newY / snap) * snap
      }
      if (snapObjects && !e.altKey) {
        // within 8 screen pixels of another object's center line, line up with it
        const reach = 8 / canvasScale
        let bestX = reach
        let bestY = reach
        let snappedX = newX
        let snappedY = newY
        for (const other of elements) {
          if (other.id === draggedElementId || other.hidden) continue
          if (Math.abs(other.x - newX) < bestX) {
            bestX = Math.abs(other.x - newX)
            snappedX = other.x
          }
          if (Math.abs(other.y - newY) < bestY) {
            bestY = Math.abs(other.y - newY)
            snappedY = other.y
          }
        }
        newX = snappedX
        newY = snappedY
      }
      updateElement(draggedElementId, { x: newX, y: newY })
    }
  }

  const handleMouseUp = () => {
    if (panStart) setPanStart(null)
    if (measure?.live) setMeasure({ ...measure, live: false })
    if (draggedElementId) {
      setDraggedElementId(null)
      setIsRotating(false)
      pushHistory() // one undo step per completed drag/rotate
    }
  }

  const handleElementMouseDown = (el: PhotoElement, e: React.MouseEvent, isRotationTrigger = false) => {
    e.stopPropagation()
    if (spacePressed || tool === 'pan' || tool === 'measure') return
    selectElement(el.id)
    const coords = getCanvasCoords(e)
    if (isRotationTrigger) {
      setIsRotating(true)
      setDraggedElementId(el.id)
    } else {
      if (el.locked) return
      setIsRotating(false)
      setDraggedElementId(el.id)
      setDragStartOffset({ x: coords.x - el.x, y: coords.y - el.y })
    }
  }

  /** One screen pixel, in world centimeters: what keeps handles and text the same size at any zoom. */
  const px = 1 / canvasScale
  const gridStepLabel = formatLength(room.gridStep, room.unit === 'ft' ? 'ft' : 'cm', locale)
  const measureLength = measure ? Math.hypot(measure.b.x - measure.a.x, measure.b.y - measure.a.y) : 0

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-bg select-none"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      style={{ cursor: spacePressed || tool === 'pan' ? 'grab' : tool === 'measure' ? 'crosshair' : 'default' }}
    >
      <svg ref={canvasRef} className="absolute top-0 left-0 h-full w-full" role="img" aria-label={w.plan}>
        {gridVisible && (
          <defs>
            {/* the grid step as dots, the meter as a line */}
            <pattern id="photo-minor-grid" width={room.gridStep * canvasScale} height={room.gridStep * canvasScale} patternUnits="userSpaceOnUse">
              <circle cx={(room.gridStep * canvasScale) / 2} cy={(room.gridStep * canvasScale) / 2} r={0.8} style={{ fill: 'var(--ink)' }} fillOpacity={0.09} />
            </pattern>
            <pattern
              id="photo-major-grid"
              width={100 * canvasScale}
              height={100 * canvasScale}
              patternUnits="userSpaceOnUse"
              x={canvasTranslateX}
              y={canvasTranslateY}
            >
              <rect width={100 * canvasScale} height={100 * canvasScale} fill="url(#photo-minor-grid)" />
              <line x1={0} y1={0} x2={100 * canvasScale} y2={0} style={{ stroke: 'var(--bord)' }} strokeOpacity={0.7} strokeWidth={1} />
              <line x1={0} y1={0} x2={0} y2={100 * canvasScale} style={{ stroke: 'var(--bord)' }} strokeOpacity={0.7} strokeWidth={1} />
            </pattern>
          </defs>
        )}

        <rect id="photo-grid-bg" width="100%" height="100%" fill={gridVisible ? 'url(#photo-major-grid)' : 'transparent'} />

        <g transform={`translate(${canvasTranslateX}, ${canvasTranslateY}) scale(${canvasScale})`}>
          <RoomLayer room={room} quotes={showQuotes} fontSize={10 * px} locale={locale} />

          {/* dynamic light: beams clipped by walls & co., with bounce glow */}
          {showLighting && <LightingLayer elements={elements} />}

          {elements
            .filter((el) => !el.hidden)
            .slice()
            .sort((a, b) => a.zIndex - b.zIndex)
            .map((el) => {
              const isSelected = selectedElementId === el.id
              const box = boxOf(el)
              const half = { w: box.w / 2, h: box.h / 2 }
              const labelRole = el.type === 'light' && el.lightRole ? w.rolesShort[el.lightRole] : el.label || el.name

              return (
                <g
                  key={el.id}
                  transform={`translate(${el.x}, ${el.y}) rotate(${el.rotation})`}
                  onMouseDown={(e) => handleElementMouseDown(el, e)}
                  style={{ cursor: tool === 'measure' ? 'crosshair' : el.locked ? 'not-allowed' : 'move' }}
                >
                  {/* the whole box grabs, not only the inked part of the drawing */}
                  <rect x={-half.w} y={-half.h} width={box.w} height={box.h} fill="transparent" />
                  <ElementGlyph el={el} selected={isSelected} />

                  {/* the code and name, kept horizontal and haloed so it reads on anything */}
                  <g transform={`rotate(${-el.rotation})`} style={{ pointerEvents: 'none' }}>
                    <text
                      x={0}
                      y={labelOffset(el.rotation, half) + 13 * px}
                      textAnchor="middle"
                      fontSize={10 * px}
                      fontFamily="sans-serif"
                      fontWeight={isSelected ? 600 : 400}
                      style={{ fill: isSelected ? 'var(--accent)' : 'var(--muted)', stroke: 'var(--bg)' }}
                      strokeWidth={3 * px}
                      paintOrder="stroke"
                    >
                      {`${elementCode(el, elements)} · ${labelRole}`}
                    </text>
                  </g>

                  {/* the selection box, its corners and the rotation handle */}
                  {isSelected && (
                    <g style={{ pointerEvents: 'none' }}>
                      <rect
                        x={-half.w}
                        y={-half.h}
                        width={box.w}
                        height={box.h}
                        fill="none"
                        style={{ stroke: 'var(--accent)' }}
                        strokeWidth={1.5 * px}
                        strokeDasharray={el.locked ? `${4 * px},${3 * px}` : undefined}
                      />
                      {!el.locked &&
                        [
                          [-half.w, -half.h],
                          [half.w, -half.h],
                          [-half.w, half.h],
                          [half.w, half.h],
                        ].map(([cx, cy]) => (
                          <rect
                            key={`${cx},${cy}`}
                            x={cx - 3 * px}
                            y={cy - 3 * px}
                            width={6 * px}
                            height={6 * px}
                            style={{ fill: 'var(--panel)', stroke: 'var(--accent)' }}
                            strokeWidth={1.5 * px}
                          />
                        ))}
                    </g>
                  )}
                  {isSelected && !el.locked && (
                    <g style={{ pointerEvents: 'auto' }}>
                      <line x1={0} y1={-half.h} x2={0} y2={-half.h - 22 * px} style={{ stroke: 'var(--accent)' }} strokeWidth={1.5 * px} />
                      <circle
                        cx={0}
                        cy={-half.h - 22 * px}
                        r={6 * px}
                        style={{ fill: 'var(--accent)', stroke: 'var(--panel)' }}
                        strokeWidth={1.5 * px}
                        className="cursor-alias"
                        onMouseDown={(e) => handleElementMouseDown(el, e, true)}
                      >
                        <title>{`${w.fRotation} (Shift: 15°)`}</title>
                      </circle>
                    </g>
                  )}
                </g>
              )
            })}

          {showQuotes && <DistanceQuotes elements={elements} room={room} fontSize={10 * px} locale={locale} />}

          {measure && (
            <g style={{ pointerEvents: 'none' }} fontFamily="sans-serif">
              <line x1={measure.a.x} y1={measure.a.y} x2={measure.b.x} y2={measure.b.y} style={{ stroke: 'var(--accent)' }} strokeWidth={1.5 * px} strokeDasharray={`${5 * px},${3 * px}`} />
              <circle cx={measure.a.x} cy={measure.a.y} r={3 * px} style={{ fill: 'var(--accent)' }} />
              <circle cx={measure.b.x} cy={measure.b.y} r={3 * px} style={{ fill: 'var(--accent)' }} />
              {measureLength > 2 && (
                <text
                  x={(measure.a.x + measure.b.x) / 2}
                  y={(measure.a.y + measure.b.y) / 2 - 8 * px}
                  textAnchor="middle"
                  fontSize={11 * px}
                  fontWeight={600}
                  style={{ fill: 'var(--accent)', stroke: 'var(--bg)' }}
                  strokeWidth={3 * px}
                  paintOrder="stroke"
                >
                  {formatLength(measureLength, room.unit, locale)}
                </text>
              )}
            </g>
          )}
        </g>
      </svg>

      {tool === 'measure' && !measure && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border border-bord bg-panel/95 px-3 py-1 text-[11px] text-muted">
          {w.measureHint}
        </div>
      )}

      {/* the canvas footer of the frames: zoom, grid step, snapping */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-10 flex h-9 items-center gap-2 rounded-lg border border-bord bg-panel/95 px-2.5 text-[10px] font-medium text-muted shadow-md">
        <span className="text-xs text-ink">{formatNumber(canvasScale * 100, locale, 0)}%</span>
        <span aria-hidden>·</span>
        <span>{w.grid(gridStepLabel)}</span>
        <span aria-hidden>·</span>
        <span className={gridSnap ? 'text-accent' : ''}>{gridSnap ? w.snapActive : w.snapOff}</span>
      </div>
      {showLighting && (
        <div className="pointer-events-none absolute right-4 bottom-4 z-10 text-[10px] font-medium text-muted">{w.indicativeCones}</div>
      )}
    </div>
  )
}
