import { useEffect, useRef, type PointerEvent } from 'react'
import * as THREE from 'three'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { StudioEngine } from './viewport/engine'
import type { StudioWords } from './words'

/**
 * The view's orientation in the corner: the three axes as they point now,
 * their positive ends labelled. Click an end to look along that axis (click
 * it again for the other side), drag across the gizmo to orbit. Below it,
 * four handles for a pointer without a middle button: drag to zoom, drag to
 * pan, look through the camera, switch the projection.
 */

const SIZE = 88
const RADIUS = 30
const COLORS = ['#e8505b', '#7bc95a', '#4b8df0']
const AXES = [
  { axis: new THREE.Vector3(1, 0, 0), label: 'X', color: 0, positive: true, view: 'right' },
  { axis: new THREE.Vector3(-1, 0, 0), label: '-X', color: 0, positive: false, view: 'left' },
  { axis: new THREE.Vector3(0, 1, 0), label: 'Y', color: 1, positive: true, view: 'top' },
  { axis: new THREE.Vector3(0, -1, 0), label: '-Y', color: 1, positive: false, view: 'bottom' },
  { axis: new THREE.Vector3(0, 0, 1), label: 'Z', color: 2, positive: true, view: 'front' },
  { axis: new THREE.Vector3(0, 0, -1), label: '-Z', color: 2, positive: false, view: 'back' },
] as const

type AxisView = (typeof AXES)[number]['view']

export function NavGizmo({ engine, words, subscribe, onCamera }: { engine: StudioEngine; words: StudioWords; subscribe(listener: () => void): () => void; onCamera(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const hover = useRef<number | null>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null)
  const points = useRef<{ x: number; y: number; z: number; index: number }[]>([])

  useEffect(() => {
    const draw = () => {
      const element = canvas.current
      if (!element) return
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      if (element.width !== SIZE * ratio) {
        element.width = SIZE * ratio
        element.height = SIZE * ratio
      }
      const context = element.getContext('2d')
      if (!context) return
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, SIZE, SIZE)
      const inverse = engine.navigator.camera.quaternion.clone().invert()
      const projected = AXES.map((entry, index) => {
        const v = entry.axis.clone().applyQuaternion(inverse)
        return { x: SIZE / 2 + v.x * RADIUS, y: SIZE / 2 - v.y * RADIUS, z: v.z, index }
      })
      points.current = projected
      if (hover.current !== null || drag.current) {
        context.fillStyle = 'rgba(128,128,136,0.18)'
        context.beginPath()
        context.arc(SIZE / 2, SIZE / 2, RADIUS + 12, 0, Math.PI * 2)
        context.fill()
      }
      // back to front
      for (const p of [...projected].sort((a, b) => a.z - b.z)) {
        const entry = AXES[p.index]
        const color = COLORS[entry.color]
        const hovered = hover.current === p.index
        if (entry.positive) {
          context.strokeStyle = color
          context.lineWidth = 2
          context.beginPath()
          context.moveTo(SIZE / 2, SIZE / 2)
          context.lineTo(p.x, p.y)
          context.stroke()
        }
        context.beginPath()
        context.arc(p.x, p.y, entry.positive ? 8 : 6.5, 0, Math.PI * 2)
        context.fillStyle = entry.positive ? color : hovered ? color : 'rgba(30,30,34,0.85)'
        context.fill()
        context.lineWidth = 1.5
        context.strokeStyle = color
        context.stroke()
        if (hovered) {
          context.lineWidth = 2
          context.strokeStyle = '#ffffff'
          context.stroke()
        }
        if (entry.positive || hovered) {
          context.fillStyle = entry.positive ? '#141416' : '#ffffff'
          context.font = '600 9px Inter, ui-sans-serif, system-ui, sans-serif'
          context.textAlign = 'center'
          context.textBaseline = 'middle'
          context.fillText(entry.label, p.x, p.y + 0.5)
        }
      }
    }
    draw()
    return subscribe(draw)
  }, [engine, subscribe])

  const hit = (event: PointerEvent<HTMLCanvasElement>): number | null => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - bounds.left
    const y = event.clientY - bounds.top
    let best: number | null = null
    let bestZ = -Infinity
    for (const p of points.current) {
      if (Math.hypot(p.x - x, p.y - y) <= 9 && p.z > bestZ) {
        best = p.index
        bestZ = p.z
      }
    }
    return best
  }

  const redraw = () => engine.requestRender()

  const lookAlong = (view: AxisView) => {
    const named = engine.navigator.named
    // a second click on the end already faced turns to the other side
    if (named === view) engine.navigator.opposite()
    else engine.navigator.setView(view)
  }

  return (
    <div className="pointer-events-auto flex flex-col items-center gap-1">
      <canvas
        ref={canvas}
        role="img"
        aria-label={words.nav.gizmo}
        title={words.nav.gizmo}
        style={{ width: SIZE, height: SIZE }}
        className="cursor-pointer touch-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, y: event.clientY, moved: false, id: event.pointerId }
        }}
        onPointerMove={(event) => {
          const d = drag.current
          if (d && d.id === event.pointerId) {
            const dx = event.clientX - d.x
            const dy = event.clientY - d.y
            if (!d.moved && Math.hypot(dx, dy) < 3) return
            d.moved = true
            engine.navigator.orbit(dx * 1.6, dy * 1.6)
            d.x = event.clientX
            d.y = event.clientY
            return
          }
          const next = hit(event)
          if (next !== hover.current) {
            hover.current = next
            redraw()
          }
        }}
        onPointerLeave={() => {
          hover.current = null
          redraw()
        }}
        onPointerUp={(event) => {
          const d = drag.current
          drag.current = null
          if (!d || d.moved) {
            redraw()
            return
          }
          const index = hit(event)
          if (index !== null) lookAlong(AXES[index].view)
        }}
      />
      <div className="flex flex-col gap-1">
        {AXES.filter((entry) => entry.positive).map((entry) => (
          <button key={entry.label} type="button" className="sr-only" onClick={() => lookAlong(entry.view)}>
            {words.nav.axis(entry.label)}
          </button>
        ))}
        <DragButton icon="studio3d.zoom" label={words.nav.zoom} onDrag={(_, dy) => engine.navigator.dolly(Math.pow(1.01, dy))} />
        <DragButton icon="studio3d.pan" label={words.nav.pan} onDrag={(dx, dy) => engine.navigator.pan(-dx, -dy)} />
        <button type="button" className="grid size-7 place-items-center rounded-full bg-black/25 text-white/85 hover:bg-black/45" aria-label={words.nav.camera} title={words.nav.camera} onClick={onCamera}>
          <CreativeIcon id="studio3d.camera" size={14} />
        </button>
        <button type="button" className="grid size-7 place-items-center rounded-full bg-black/25 text-white/85 hover:bg-black/45" aria-label={words.nav.projection} title={words.nav.projection} onClick={() => engine.navigator.toggleProjection()}>
          <CreativeIcon id="studio3d.perspective" size={14} />
        </button>
      </div>
    </div>
  )
}

function DragButton({ icon, label, onDrag }: { icon: string; label: string; onDrag(dx: number, dy: number): void }) {
  const last = useRef<{ x: number; y: number; id: number } | null>(null)
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-7 cursor-grab touch-none place-items-center rounded-full bg-black/25 text-white/85 hover:bg-black/45 active:cursor-grabbing"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        last.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
      }}
      onPointerMove={(event) => {
        const l = last.current
        if (!l || l.id !== event.pointerId) return
        onDrag(event.clientX - l.x, event.clientY - l.y)
        last.current = { x: event.clientX, y: event.clientY, id: l.id }
      }}
      onPointerUp={() => {
        last.current = null
      }}
    >
      <CreativeIcon id={icon} size={14} />
    </button>
  )
}
