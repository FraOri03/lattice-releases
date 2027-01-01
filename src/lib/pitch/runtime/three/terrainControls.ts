import { Raycaster, Vector2, type Mesh } from 'three'
import type { MapStop } from '../../model'
import type { MapEnv } from '../maps'
import type { Stage } from './stage'

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))

/** Operate in screen units, even inside a scaled slide. Only the editor persists a view. */
export function terrainControls(host: HTMLElement, stage: Stage, surface: Mesh, env: MapEnv,
  read: () => MapStop, move: (s: MapStop) => void, reset: () => void) {
  const events = new AbortController()
  const signal = events.signal
  host.dataset.interactive = ''
  host.style.touchAction = 'none'
  host.style.cursor = 'grab'
  let start: { id: number; x: number; y: number; view: MapStop; rotate: boolean } | undefined
  host.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  host.addEventListener('pointerdown', (e) => {
    if (start || !e.isPrimary) return
    host.setPointerCapture(e.pointerId)
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, view: read(),
      rotate: e.shiftKey || e.button === 2 || env.gesture?.() === 'orbit' }
    host.style.cursor = 'grabbing'
  }, { signal })
  host.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return
    const box = host.getBoundingClientRect()
    const dx = (e.clientX - start.x) / box.width
    const dy = (e.clientY - start.y) / box.height
    const v = start.view
    const h = v.heading ?? 0
    const tilt = v.tilt ?? 50
    if (start.rotate) {
      move({ ...v, heading: ((h - 240 * dx) % 360 + 360) % 360, tilt: clamp(tilt + 90 * dy, 8, 85) })
    } else {
      const a = h * Math.PI / 180
      const ratio = box.height / box.width
      const forward = dy * ratio / Math.max(0.25, Math.sin(tilt * Math.PI / 180))
      move({ ...v, x: clamp(v.x - (dx * Math.cos(a) + forward * Math.sin(a)) / v.zoom),
        y: clamp(v.y - (forward * Math.cos(a) - dx * Math.sin(a)) / (v.zoom * ratio)) })
    }
  }, { signal })
  host.addEventListener('pointerup', (e) => {
    if (!start || e.pointerId !== start.id) return
    const pin = !start.rotate && env.gesture?.() === 'pin' && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4
    start = undefined
    host.style.cursor = 'grab'
    if (!pin) return
    const b = host.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(2 * (e.clientX - b.left) / b.width - 1, 1 - 2 * (e.clientY - b.top) / b.height), stage.camera)
    const uv = ray.intersectObject(surface, false)[0]?.uv
    if (uv) env.onPoint?.({ x: uv.x, y: 1 - uv.y })
  }, { signal })
  host.addEventListener('lostpointercapture', () => { start = undefined; host.style.cursor = 'grab' }, { signal })
  host.addEventListener('wheel', (e) => {
    e.preventDefault()
    const v = read()
    move({ ...v, zoom: clamp(v.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), 1, 20) })
  }, { passive: false, signal })
  host.addEventListener('dblclick', () => { if (!env.gesture) reset() }, { signal })
  return () => events.abort()
}
