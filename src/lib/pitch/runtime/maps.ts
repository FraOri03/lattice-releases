import { MAP_LABEL_SIZE, type MapComponent, type MapPoint, type MapStop, type PitchTheme } from '../model'
import { el, withAsset, type LiveNode } from './dom'
import type { RenderContext } from './render'
import { looks, mapInk } from './mapStyle'
import { landRings } from './world'

/**
 * Maps (43.10), drawn without WebGL: a marker map or a terrain as its picture
 * with pins and the route, a globe as an orthographic SVG. That is what the
 * editor, PDF, print and a viewer without WebGL see. A live render of a globe
 * or a terrain hands over to the 3D runtime when the file carries it (only a
 * deck with one does) and WebGL works; the flat drawing stays underneath.
 *
 * A step moves the camera with `props.stop` and reveals markers with
 * `props.revealed`; the player calls `pitchUpdate` on the drawing, which
 * animates to the new stop or jumps when motion is off.
 */

const SVG = 'http://www.w3.org/2000/svg'

/** The fields a step can change, merged over the component's own. */
export type MapView = MapComponent

export const mapView = (c: MapComponent & { stepProps?: Record<string, unknown> }): MapView => {
  const p = c.stepProps ?? {}
  const stop = typeof p.stop === 'number' ? p.stop : c.stop
  const revealed = typeof p.revealed === 'number' ? p.revealed : c.revealed
  const { stepProps: _, ...own } = c as MapComponent & { stepProps?: unknown }
  const view = { ...own, stop: Math.max(0, Math.min(c.stops.length - 1, Math.floor(stop))), revealed }
  // a route through the markers grows as they are revealed (after 43)
  return own.routeFromMarkers ? { ...view, route: own.markers.slice(0, shownMarkers(view)).map(({ x, y }) => ({ x, y })) } : view
}

export const stopOf = (v: MapView): MapStop => v.stops[v.stop] ?? v.stops[0] ?? { label: '', x: 0, y: 0, zoom: 1 }
export const shownMarkers = (v: MapView) => (v.revealed === undefined ? v.markers.length : v.revealed)

/** What a 3D drawing does once mounted. */
export interface LiveMap {
  update(v: MapView, animate: boolean, ms: number): void
  /** the camera `t` of the way from one view's stop to the other's, as a flight would pass it (after 43) */
  pose?(from: MapView, to: MapView, t: number): void
  dispose?(): void
}

export interface MapEnv {
  resolveAsset: (id: string) => Promise<string | undefined>
  theme: PitchTheme
  onView?: (stop: MapStop) => void
  onPoint?: (point: MapPoint) => void
  gesture?: () => 'pan' | 'orbit' | 'pin'
  /** a globe without a picture paints these continents (after 43): the core runtime hands them over */
  land?: MapPoint[][]
}

/** `a` and `b` mixed, `t` of `a`; a colour that is not #rrggbb is returned as it is. */
export function mixHex(a: string, b: string, t: number): string {
  const hex = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null)
  const [x, y] = [hex(a), hex(b)]
  if (!x || !y) return a
  return `#${x.map((v, i) => Math.round(v * t + y[i] * (1 - t)).toString(16).padStart(2, '0')).join('')}`
}

/** The sea and the land a globe paints: the deck's own, else drawn from the theme. */
export function globeColours(v: Pick<MapComponent, 'landColor' | 'oceanColor'>, theme: PitchTheme): { ocean: string; land: string } {
  const ocean = v.oceanColor ?? theme.surface
  return { ocean, land: v.landColor ?? mixHex(theme.textMuted, ocean, 0.5) }
}

/** Whether a globe paints the continents: no picture of its own, and not turned off. */
export const paintsLand = (v: Pick<MapComponent, 'kind' | 'imageAssetId' | 'land'>): boolean => v.kind === 'globe' && !v.imageAssetId && v.land !== false

/** A marker label's size in stage pixels. */
export const labelSizeOf = (v: Pick<MapComponent, 'labelSize'>): number => v.labelSize ?? MAP_LABEL_SIZE

/** The 3D runtime registers itself as `window.__pitch3d` (see three/entry3d.ts). */
export interface Pitch3d {
  supported(): boolean
  mount(host: HTMLElement, v: MapView, env: MapEnv): LiveMap | null
}

/** A drawing the player can move without redrawing it (after 43): shared with the other live components. */
export type { LiveNode }

/** What both drawings do: move to a view, or stand `t` of the way between two. */
interface Drawing {
  node: HTMLElement
  update: (v: MapView, animate: boolean, ms: number) => void
  pose: (from: MapView, to: MapView, t: number) => void
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

/* ---------------- flat: a picture, its pins and its route ---------------- */

/** translate(%) scale(z) that brings `stop` to the middle without showing past the picture's edge. */
export function flatCamera(stop: MapStop): string {
  const { tx, ty, z } = flatOffset(stop)
  return `translate(${tx * 100}%, ${ty * 100}%) scale(${z})`
}

/** A flat map's plane at a stop: shifted by `tx`, `ty` of the box, scaled `z` from its top left; never past the picture's edges. */
export function flatOffset(stop: MapStop): { tx: number; ty: number; z: number } {
  const z = Math.max(1, stop.zoom)
  const clamp = (v: number) => Math.max(1 - z, Math.min(0, v))
  return { tx: clamp(0.5 - stop.x * z), ty: clamp(0.5 - stop.y * z), z }
}

function flat(v: MapView, ctx: RenderContext): Drawing {
  const node = el(ctx.doc, 'div', 'pmap-flat')
  const plane = el(ctx.doc, 'div', 'pmap-plane')
  const img = el(ctx.doc, 'img', 'pmap-img')
  img.alt = ''
  img.draggable = false
  const picture = v.imageAssetId ?? v.heightAssetId
  if (picture) withAsset(ctx, picture, (u) => { img.src = u })
  else img.hidden = true
  img.style.filter = looks[v.look ?? 'natural'].filter
  plane.append(img)
  for (const layer of v.layers ?? []) {
    if (layer.hidden) continue
    const overlay = el(ctx.doc, 'img', 'pmap-img')
    overlay.draggable = false
    overlay.alt = ''
    Object.assign(overlay.style, { position: 'absolute', inset: '0', opacity: String(layer.opacity) })
    withAsset(ctx, layer.assetId, (url) => { overlay.src = url })
    plane.append(overlay)
  }
  const svg = ctx.doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('class', 'pmap-route')
  const line = ctx.doc.createElementNS(SVG, 'polyline')
  line.setAttribute('vector-effect', 'non-scaling-stroke')
  svg.append(line)
  plane.append(svg)
  const size = labelSizeOf(v)
  const pins = v.markers.map((m, k) => {
    const pin = el(ctx.doc, 'span', 'pmap-pin')
    pin.style.left = `${m.x * 100}%`
    pin.style.top = `${m.y * 100}%`
    if (size !== MAP_LABEL_SIZE) {
      // the pin follows its label: 22 px of label, 22 px of pin
      pin.style.width = pin.style.height = `${size}px`
      pin.style.margin = `${-size / 2}px 0 0 ${-size / 2}px`
    }
    const label = el(ctx.doc, 'span', 'pmap-label', m.label || String(k + 1))
    if (size !== MAP_LABEL_SIZE) {
      label.style.fontSize = `${size}px`
      label.style.left = `${size * 1.2}px`
    }
    if (!v.hideLabels) pin.append(label)
    plane.append(pin)
    return pin
  })
  node.append(plane)
  let at = -1
  let route = ''
  const update = (next: MapView, animate: boolean, ms: number) => {
    const shown = shownMarkers(next)
    pins.forEach((p, k) => p.classList.toggle('pmap-off', k >= shown))
    const points = next.route.length > 1 ? next.route.map((p) => `${p.x * 100},${p.y * 100}`).join(' ') : ''
    if (points !== route) {
      route = points
      line.setAttribute('points', points)
      svg.style.display = points ? '' : 'none'
    }
    if (next.stop === at) return
    at = next.stop
    plane.style.transition = animate ? `transform ${ms}ms ease-in-out` : 'none'
    plane.style.transform = flatCamera(stopOf(next))
  }
  update(v, false, 0)
  const pose = (from: MapView, to: MapView, t: number) => {
    update(t > 0 ? to : from, false, 0)
    const [a, b] = [flatOffset(stopOf(from)), flatOffset(stopOf(to))]
    const e = ease(t)
    const mix = (p: number, q: number) => p + (q - p) * e
    plane.style.transition = 'none'
    plane.style.transform = `translate(${mix(a.tx, b.tx) * 100}%, ${mix(a.ty, b.ty) * 100}%) scale(${mix(a.z, b.z)})`
    // the next update sets its stop's transform again
    at = -1
  }
  return { node, update, pose }
}

/* ---------------- globe: orthographic SVG ---------------- */

const RAD = Math.PI / 180

export interface Centre {
  lon: number
  lat: number
  zoom: number
}

/** Project lon/lat onto a globe facing `c`, with `cosc` < 0 on the far side. */
function project(p: MapPoint, c: Centre): { x: number; y: number; cosc: number } {
  const λ = (p.x - c.lon) * RAD
  const φ = p.y * RAD
  const φ0 = c.lat * RAD
  const cosc = Math.sin(φ0) * Math.sin(φ) + Math.cos(φ0) * Math.cos(φ) * Math.cos(λ)
  return { x: Math.cos(φ) * Math.sin(λ), y: -(Math.cos(φ0) * Math.sin(φ) - Math.sin(φ0) * Math.cos(φ) * Math.cos(λ)), cosc }
}

/** Project lon/lat onto a globe facing `c`; null on the far side. */
export function orthographic(p: MapPoint, c: Centre): { x: number; y: number } | null {
  const q = project(p, c)
  return q.cosc < 0 ? null : { x: q.x, y: q.y }
}

/** Where a point of a globe facing `centre` lands on the drawing, -1..1 across; the inverse of `orthographic`. */
export function unproject(x: number, y: number, c: Centre): MapPoint | null {
  const ρ = Math.hypot(x, y)
  if (ρ > 1) return null
  const φ0 = c.lat * RAD
  const cz = Math.sqrt(Math.max(0, 1 - ρ * ρ))
  const lat = Math.asin(Math.max(-1, Math.min(1, cz * Math.sin(φ0) - y * Math.cos(φ0)))) / RAD
  const lon = c.lon + Math.atan2(x, cz * Math.cos(φ0) + y * Math.sin(φ0)) / RAD
  return { x: ((lon + 540) % 360) - 180, y: lat }
}

/**
 * A land ring as a closed path on the globe. The part on the far side is laid
 * along the horizon, where the sphere's edge hides it, so what is filled is
 * the visible part of the continent; a ring with nothing in view is skipped.
 */
export function ringPath(ring: MapPoint[], c: Centre, k: number): string {
  let d = ''
  let seen = false
  for (const p of ring) {
    const q = project(p, c)
    let { x, y } = q
    if (q.cosc < 0) {
      const r = Math.hypot(x, y) || 1
      x /= r
      y /= r
    } else seen = true
    d += `${d ? 'L' : 'M'}${(x * k).toFixed(3)} ${(y * k).toFixed(3)}`
  }
  return seen ? `${d}Z` : ''
}

/** Points along the great circle from a to b, for routes and graticule lines alike. */
export function greatCircle(a: MapPoint, b: MapPoint, n = 32): MapPoint[] {
  const v = (p: MapPoint) => [Math.cos(p.y * RAD) * Math.cos(p.x * RAD), Math.cos(p.y * RAD) * Math.sin(p.x * RAD), Math.sin(p.y * RAD)]
  const [A, B] = [v(a), v(b)]
  const dot = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]))
  const ω = Math.acos(dot)
  if (ω < 1e-6) return [a, b]
  const out: MapPoint[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const s1 = Math.sin((1 - t) * ω) / Math.sin(ω)
    const s2 = Math.sin(t * ω) / Math.sin(ω)
    const [x, y, z] = [0, 1, 2].map((k) => s1 * A[k] + s2 * B[k])
    out.push({ x: Math.atan2(y, x) / RAD, y: Math.asin(Math.max(-1, Math.min(1, z))) / RAD })
  }
  return out
}

/** The centre and zoom a globe faces at a stop. */
export const centreOf = (stop: MapStop): Centre => ({ lon: stop.x, lat: stop.y, zoom: stop.zoom })

/** `e` of the way from a centre to a stop, the shorter way round: a flight's frame and a playhead's alike. */
const towards = (a: Centre, b: MapStop, e: number): Centre => {
  const d = ((b.x - a.lon + 540) % 360) - 180
  return { lon: a.lon + d * e, lat: a.lat + (b.y - a.lat) * e, zoom: a.zoom + (b.zoom - a.zoom) * e }
}

/** The globe's radius on the drawing, -1..1 across, at a zoom. */
export const globeRadius = (zoom: number): number => 0.92 * zoom

function globe(v: MapView, ctx: RenderContext, box: { w: number; h: number }): Drawing {
  const node = el(ctx.doc, 'div', 'pmap-flat')
  const svg = ctx.doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '-1 -1 2 2')
  svg.setAttribute('class', 'pmap-globe')
  node.append(svg)
  const theme = ctx.body.theme
  let centre: Centre = centreOf(stopOf(v))
  let current = v
  // stage pixels per unit of the drawing: the square viewBox meets the box
  const unit = Math.max(1, Math.min(box.w, box.h) / 2)
  const path = (points: MapPoint[], k: number) => {
    let d = ''
    let pen = false
    for (const p of points) {
      const q = orthographic(p, centre)
      if (!q) {
        pen = false
        continue
      }
      d += `${pen ? 'L' : 'M'}${(q.x * k).toFixed(4)} ${(q.y * k).toFixed(4)}`
      pen = true
    }
    return d
  }
  const draw = () => {
    const k = globeRadius(current.world ? Math.max(1, Math.min(7, centre.zoom)) : centre.zoom)
    const { ocean, land } = globeColours(current, theme)
    const parts: string[] = [`<circle r="${k}" fill="${ocean}" stroke="${theme.textMuted}" stroke-opacity=".6" stroke-width="${(1.2 / unit).toFixed(4)}"/>`]
    if (paintsLand(current)) {
      const d = landRings().map((r) => ringPath(r, centre, k)).join('')
      if (d) parts.push(`<path class="pmap-land" d="${d}" fill="${land}"/>`)
    }
    if (current.grid !== false) {
      let grid = ''
      for (let lon = -180; lon < 180; lon += 30) grid += path(Array.from({ length: 61 }, (_, i) => ({ x: lon, y: -90 + i * 3 })), k)
      for (let lat = -60; lat <= 60; lat += 30) grid += path(Array.from({ length: 121 }, (_, i) => ({ x: -180 + i * 3, y: lat })), k)
      parts.push(`<path d="${grid}" fill="none" stroke="${theme.textMuted}" stroke-opacity=".3" stroke-width="${(1 / unit).toFixed(4)}"/>`)
    }
    if (current.route.length > 1) {
      const pts = current.route.slice(1).flatMap((p, i) => greatCircle(current.route[i], p))
      parts.push(`<path d="${path(pts, k)}" fill="none" stroke="${theme.accent}" stroke-width="${(4 / unit).toFixed(4)}" stroke-linecap="round" stroke-linejoin="round"/>`)
    }
    const shown = shownMarkers(current)
    const size = labelSizeOf(current) / unit
    current.markers.forEach((m, i) => {
      const q = i < shown ? orthographic(m, centre) : null
      if (!q) return
      const [x, y] = [q.x * k, q.y * k]
      parts.push(`<circle cx="${x}" cy="${y}" r="${(size * 0.36).toFixed(4)}" fill="${theme.accent}" stroke="#fff" stroke-width="${(size * 0.14).toFixed(4)}"/>`)
      // a halo in the sea's colour keeps a label legible over land and lines alike
      if (m.label)
        parts.push(
          `<text x="${x + size * 0.6}" y="${y + size * 0.34}" font-size="${size.toFixed(4)}" fill="${theme.text}" stroke="${ocean}" stroke-width="${(size * 0.22).toFixed(4)}" stroke-linejoin="round" paint-order="stroke">${escape(m.label)}</text>`,
        )
    })
    svg.innerHTML = parts.join('')
  }
  let frame = 0
  let target = -1
  let drawn = ''
  const update = (next: MapView, animate: boolean, ms: number) => {
    // a marker revealed, a route grown: redraw in place
    const look = `${shownMarkers(next)}|${next.route.length}`
    const changed = look !== drawn
    drawn = look
    current = next
    if (next.stop === target) {
      if (changed) draw()
      return
    }
    target = next.stop
    const to = stopOf(next)
    const from = { ...centre }
    const raf = ctx.doc.defaultView?.requestAnimationFrame
    if (frame && ctx.doc.defaultView) ctx.doc.defaultView.cancelAnimationFrame(frame)
    if (!animate || !raf || ms <= 0) {
      centre = centreOf(to)
      draw()
      return
    }
    const t0 = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ms)
      centre = towards(from, to, ease(t))
      draw()
      frame = t < 1 ? raf(tick) : 0
    }
    frame = raf(tick)
  }
  update(v, false, 0)
  const pose = (from: MapView, to: MapView, t: number) => {
    if (frame && ctx.doc.defaultView) ctx.doc.defaultView.cancelAnimationFrame(frame)
    frame = 0
    current = t > 0 ? to : from
    drawn = `${shownMarkers(current)}|${current.route.length}`
    // the next update moves on from here
    target = -1
    centre = towards(centreOf(stopOf(from)), stopOf(to), ease(t))
    draw()
  }
  return { node, update, pose }
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/* ---------------- the component ---------------- */

export function renderMap(c: MapComponent & { stepProps?: Record<string, unknown> }, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `pmap pmap-${c.kind}`) as LiveNode
  box.setAttribute('role', 'img')
  box.setAttribute('aria-label', c.alt || c.markers.map((m) => m.label).filter(Boolean).join(', ') || c.kind)
  const v = mapView(c)
  const drawing = c.kind === 'globe' ? globe(v, ctx, c) : flat(v, ctx)
  box.append(drawing.node)
  if (v.ink || v.look) box.style.setProperty('--p-accent', mapInk(v, ctx.body.theme.accent))
  if (v.credits) box.append(el(ctx.doc, 'small', 'pmap-credit', v.credits))
  let live: LiveMap | null = null
  if (v.world) {
    // a world map is a picture in its box: the globe drawn under the poster must not spill past it, as a classic globe's halo may
    box.classList.add('pmap-world')
    box.style.background = '#0c1826'
    if (v.worldPoster) {
      const poster = el(ctx.doc, 'img', 'pw-poster')
      poster.alt = ''
      poster.draggable = false
      // the poster's sky is transparent: once it has loaded, the stand-in globe under it would show through as a second one
      poster.onload = () => { drawing.node.style.visibility = 'hidden' }
      withAsset(ctx, v.worldPoster, (src) => { poster.src = src })
      box.append(poster)
    }
    const mount = (ctx.doc.defaultView as (Window & { __pitchWorld?: (host: HTMLElement, v: MapView) => LiveMap | null }) | null)?.__pitchWorld
    if (!ctx.still && ctx.live !== false && v.worldLive && mount) {
      try {
        live = mount(box, v)
        if (live) box.dataset.interactive = 'map'
      } catch { /* The poster or SVG remains available without WebGL. */ }
    }
  }
  // a WebGL globe only where the context mounts everything: the preview poses the SVG one
  const three = !ctx.still && (ctx.live ?? true) === true && !c.world && c.kind !== 'markers' ? (ctx.doc.defaultView as (Window & { __pitch3d?: Pitch3d }) | null)?.__pitch3d : undefined
  if (three?.supported()) {
    try {
      live = three.mount(box, v, { resolveAsset: ctx.resolveAsset, theme: ctx.body.theme, land: paintsLand(v) ? landRings() : undefined })
      if (live) box.classList.add('pmap-gl')
    } catch {
      live = null
    }
  }
  box.pitchUpdate = (next, animate, ms = 900) => {
    if (next.type !== 'map') return
    const nv = mapView(next)
    if (!v.world || (!v.worldPoster && !box.classList.contains('pw-ready'))) drawing.update(nv, animate && !v.world, ms)
    live?.update(nv, animate, ms)
  }
  box.pitchPose = (from, to, t) => {
    if (from.type !== 'map' || to.type !== 'map') return
    const [a, b] = [mapView(from), mapView(to)]
    if (!v.world || (!v.worldPoster && !box.classList.contains('pw-ready'))) drawing.pose(a, b, t)
    // only the editor's preview poses, and it mounts no WebGL globe: a world map is the live one there
    live?.pose?.(a, b, t)
  }
  box.pitchDispose = () => {
    live?.dispose?.()
    live = null
  }
  return box
}
