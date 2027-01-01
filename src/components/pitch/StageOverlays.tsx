import { useEffect, useRef, useState } from 'react'
import type { HotspotComponent, MapComponent, MapStop, PitchComponent } from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import { mapView, shownMarkers } from '@/lib/pitch/runtime/maps'
import { boxToPoint, panStop, pointToBox, zoomStop } from '@/lib/pitch/mapEdit'
import { nearestPlace } from '@/lib/pitch/places'
import { mapCopy } from '@/lib/i18n/pitchMapMessages'
import { editCopy } from '@/lib/i18n/pitchEditMessages'
import { useLocale } from '@/lib/i18n'

/**
 * Editing a map's or a picture's points on the stage (after 43), entered by
 * double-clicking the component or from its inspector. A map: drag the
 * background to move the camera stop on show (a globe turns), scroll to zoom,
 * click to drop a marker — named after the nearest city on a globe — and
 * drag a marker to move it. Hotspots: click to add a point, drag to move.
 * Selecting a point shows its label to edit and a delete button; Delete
 * removes it too. Esc or "Done" leaves.
 */

/** live: part of a drag, merged into one undo step until `onSeal`; once: an undo step of its own */
export type StagePatch = (patch: Partial<PitchComponent>, mode: 'live' | 'once') => void

interface OverlayProps<C> {
  c: ResolvedComponent & C
  scale: number
  onPatch: StagePatch
  onSeal: () => void
  onExit: () => void
}

const HANDLE = 18

/** Pointer position in the component's box, in stage pixels. */
function local(e: { clientX: number; clientY: number }, el: HTMLElement, scale: number) {
  const r = el.getBoundingClientRect()
  return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
}

/** The label and delete chip of the selected point. */
function PointChip({ x, y, scale, label, value, deleteLabel, onLabel, onDelete }: { x: number; y: number; scale: number; label: string; value: string; deleteLabel: string; onLabel: (v: string) => void; onDelete: () => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => draft !== value && onLabel(draft)
  return (
    <div
      className="absolute z-20 flex items-center gap-1 rounded-lg border border-bord bg-panel p-1 shadow-lg"
      style={{ left: x, top: y, transform: `translate(-50%, ${16 / scale}px) scale(${1 / scale})`, transformOrigin: 'top center' }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <input
        className="field w-40 !py-0.5 text-[12px]"
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commit()
        }}
      />
      <button className="icon-btn !h-6 !w-6" aria-label={deleteLabel} title={deleteLabel} onClick={onDelete}>
        ×
      </button>
    </div>
  )
}

export function Hint({ text, done, onDone, scale }: { text: string; done: string; onDone: () => void; scale: number }) {
  return (
    <div
      className="absolute top-0 left-1/2 z-20 flex w-max max-w-[460px] items-center gap-2 rounded-lg bg-black/75 px-2.5 py-1 text-[11.5px] leading-snug text-white shadow"
      style={{ transform: `translate(-50%, calc(-100% - ${8 / scale}px)) scale(${1 / scale})`, transformOrigin: 'bottom center' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="min-w-0">{text}</span>
      <button className="flex-none rounded bg-[#ff9a3c] px-2 py-0.5 text-[11px] font-semibold text-black" onClick={onDone}>
        {done}
      </button>
    </div>
  )
}

export function MapOverlay({ c, scale, onPatch, onSeal, onExit }: OverlayProps<MapComponent>) {
  const tx = mapCopy[useLocale()]
  const box = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const drag = useRef<{ kind: 'pan' | 'marker'; k?: number; x: number; y: number; moved: boolean; origin?: MapStop } | null>(null)
  const view = mapView(c)
  const at = view.stop
  const stop = view.stops[at] ?? view.stops[0]
  const shown = shownMarkers(view)
  const { w, h } = c

  const removeMarker = (k: number) => {
    onPatch({ markers: c.markers.filter((_, i) => i !== k), revealed: c.revealed === undefined ? undefined : Math.min(c.revealed, c.markers.length - 1) } as Partial<PitchComponent>, 'once')
    setActive(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,[contenteditable="true"]')) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && active !== null && c.markers[active]) {
        e.preventDefault()
        removeMarker(active)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // a wheel on the map zooms it, and must not scroll the page: a non-passive listener
  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = mapView(c)
      const s = v.stops[v.stop] ?? v.stops[0]
      if (!s) return
      const next = zoomStop(s, Math.exp(-e.deltaY / 400))
      onPatch({ stops: c.stops.map((x, i) => (i === v.stop ? next : x)) } as Partial<PitchComponent>, 'live')
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [c, onPatch])

  const down = (e: React.PointerEvent, k?: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const p = local(e, box.current!, scale)
    // a wheel's zoom before this is an undo step of its own
    onSeal()
    drag.current = { kind: k === undefined ? 'pan' : 'marker', k, x: p.x, y: p.y, moved: false, origin: stop }
    if (k !== undefined) setActive(k)
    box.current!.setPointerCapture?.(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || !stop) return
    const p = local(e, box.current!, scale)
    if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) * scale < 3) return
    d.moved = true
    if (d.kind === 'pan' && d.origin) {
      // from where the drag began, so pointer events that outrun a render lose nothing
      const next = panStop(c.kind, d.origin, p.x - d.x, p.y - d.y, w, h)
      onPatch({ stops: c.stops.map((x, i) => (i === at ? next : x)) } as Partial<PitchComponent>, 'live')
    } else if (d.k !== undefined) {
      const point = boxToPoint(view, p.x, p.y, w, h)
      if (point) onPatch({ markers: c.markers.map((m, i) => (i === d.k ? { ...m, ...point } : m)) } as Partial<PitchComponent>, 'live')
    }
  }
  const up = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) {
      onSeal()
      return
    }
    if (d.kind !== 'pan') return
    // a click on the map drops a marker there
    const p = local(e, box.current!, scale)
    const point = boxToPoint(view, p.x, p.y, w, h)
    if (!point) {
      setActive(null)
      return
    }
    // on a globe, a click near a known city takes its name and its exact place
    const near = c.kind === 'globe' ? nearestPlace(point, Math.max(25, 700 / Math.max(1, stop?.zoom ?? 1))) : null
    const marker = near ? { label: near.name, x: near.x, y: near.y } : { label: tx.marker(c.markers.length + 1), ...point }
    onPatch({ markers: [...c.markers, marker] } as Partial<PitchComponent>, 'once')
    setActive(c.markers.length)
  }

  const chip = active !== null && c.markers[active] ? pointToBox(view, c.markers[active], w, h) : null

  return (
    <div
      ref={box}
      className="absolute z-10 cursor-grab touch-none outline outline-2 outline-[#ff9a3c] active:cursor-grabbing"
      style={{ left: c.x, top: c.y, width: w, height: h }}
      onPointerDown={(e) => down(e)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Hint text={`${tx.stopShown(stop?.label || tx.stop(at + 1))} · ${tx.stageHint}`} done={tx.done} onDone={onExit} scale={scale} />
      {c.markers.map((m, k) => {
        const p = pointToBox(view, m, w, h)
        if (!p.front) return null
        const size = HANDLE / scale
        return (
          <button
            key={k}
            type="button"
            aria-label={m.label || tx.marker(k + 1)}
            aria-pressed={active === k}
            className={`absolute grid cursor-move place-items-center rounded-full border-2 font-semibold tabular-nums ${active === k ? 'border-white bg-[#ff9a3c] text-black' : 'border-[#ff9a3c] bg-white/90 text-black'} ${k >= shown ? 'border-dashed opacity-60' : ''}`}
            style={{ left: p.x - size / 2, top: p.y - size / 2, width: size, height: size, fontSize: 10 / scale, borderWidth: 2 / scale }}
            onPointerDown={(e) => down(e, k)}
          >
            {k + 1}
          </button>
        )
      })}
      {chip && active !== null && (
        <PointChip
          x={chip.x}
          y={chip.y}
          scale={scale}
          label={tx.label}
          value={c.markers[active].label}
          deleteLabel={tx.deleteMarker}
          onLabel={(label) => onPatch({ markers: c.markers.map((m, i) => (i === active ? { ...m, label } : m)) } as Partial<PitchComponent>, 'once')}
          onDelete={() => removeMarker(active)}
        />
      )}
    </div>
  )
}

export function HotspotOverlay({ c, scale, onPatch, onSeal, onExit }: OverlayProps<HotspotComponent>) {
  const locale = useLocale()
  const etx = editCopy[locale]
  const tx = mapCopy[locale]
  const box = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const drag = useRef<{ k?: number; x: number; y: number; moved: boolean } | null>(null)
  const { w, h } = c
  const clamp = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000

  const remove = (k: number) => {
    onPatch({ spots: c.spots.filter((_, i) => i !== k) } as Partial<PitchComponent>, 'once')
    setActive(null)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,[contenteditable="true"]')) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && active !== null && c.spots[active]) {
        e.preventDefault()
        remove(active)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const down = (e: React.PointerEvent, k?: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const p = local(e, box.current!, scale)
    onSeal()
    drag.current = { k, x: p.x, y: p.y, moved: false }
    if (k !== undefined) setActive(k)
    box.current!.setPointerCapture?.(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.k === undefined) return
    const p = local(e, box.current!, scale)
    if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) * scale < 3) return
    d.moved = true
    onPatch({ spots: c.spots.map((s, i) => (i === d.k ? { ...s, x: clamp(p.x / w), y: clamp(p.y / h) } : s)) } as Partial<PitchComponent>, 'live')
  }
  const up = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) return onSeal()
    if (d.k !== undefined) return
    const p = local(e, box.current!, scale)
    onPatch({ spots: [...c.spots, { x: clamp(p.x / w), y: clamp(p.y / h), label: etx.newSpot(c.spots.length + 1), body: '' }] } as Partial<PitchComponent>, 'once')
    setActive(c.spots.length)
  }

  return (
    <div
      ref={box}
      className="absolute z-10 cursor-crosshair touch-none outline outline-2 outline-[#ff9a3c]"
      style={{ left: c.x, top: c.y, width: w, height: h }}
      onPointerDown={(e) => down(e)}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <Hint text={etx.spotsHint} done={tx.done} onDone={onExit} scale={scale} />
      {c.spots.map((s, k) => {
        const size = HANDLE / scale
        return (
          <button
            key={k}
            type="button"
            aria-label={s.label || etx.newSpot(k + 1)}
            aria-pressed={active === k}
            className={`absolute grid cursor-move place-items-center rounded-full border-2 font-semibold tabular-nums ${active === k ? 'border-white bg-[#ff9a3c] text-black' : 'border-[#ff9a3c] bg-white/90 text-black'}`}
            style={{ left: s.x * w - size / 2, top: s.y * h - size / 2, width: size, height: size, fontSize: 10 / scale, borderWidth: 2 / scale }}
            onPointerDown={(e) => down(e, k)}
          >
            {k + 1}
          </button>
        )
      })}
      {active !== null && c.spots[active] && (
        <PointChip
          x={c.spots[active].x * w}
          y={c.spots[active].y * h}
          scale={scale}
          label={tx.label}
          value={c.spots[active].label}
          deleteLabel={tx.remove}
          onLabel={(label) => onPatch({ spots: c.spots.map((s, i) => (i === active ? { ...s, label } : s)) } as Partial<PitchComponent>, 'once')}
          onDelete={() => remove(active)}
        />
      )}
    </div>
  )
}
