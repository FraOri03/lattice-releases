import {
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import { shownMarkers, stopOf, type LiveMap, type MapEnv, type MapView } from '../maps'
import type { MapPoint } from '../../model'
import { createStage, ease } from './stage'
import { mapInk } from '../mapStyle'
import { terrainControls } from './terrainControls'
import { contourMaterial, surfaceTexture } from './terrainPaint'
import type { MapStop } from '../../model'

/**
 * A terrain (43.10): a plane raised by a height picture — the colour
 * picture's own brightness when there is none — with pins, a route that
 * follows the ground, and camera stops that tilt and turn.
 */

const RAD = Math.PI / 180
const SAMPLE = 3072

/** Brightness of a picture on a SAMPLE-wide grid, 0..1. */
async function heights(url: string, doc: Document): Promise<{ w: number; h: number; at: (u: number, v: number) => number } | null> {
  const img = doc.createElement('img')
  img.crossOrigin = 'anonymous'
  img.src = url
  try {
    await img.decode()
  } catch {
    return null
  }
  const w = Math.min(SAMPLE, img.naturalWidth)
  const h = Math.min(2048, Math.max(1, Math.round((SAMPLE * img.naturalHeight) / Math.max(1, img.naturalWidth))))
  const canvas = doc.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) return null
  g.drawImage(img, 0, 0, w, h)
  const data = g.getImageData(0, 0, w, h).data
  const lum = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) lum[i] = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255
  // bilinear, so pins and the route sit on the ground between samples
  const at = (u: number, v: number) => {
    const x = Math.max(0, Math.min(w - 1, u * (w - 1)))
    const y = Math.max(0, Math.min(h - 1, v * (h - 1)))
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const x1 = Math.min(w - 1, x0 + 1)
    const y1 = Math.min(h - 1, y0 + 1)
    const fx = x - x0
    const fy = y - y0
    const top = lum[y0 * w + x0] * (1 - fx) + lum[y0 * w + x1] * fx
    const bottom = lum[y1 * w + x0] * (1 - fx) + lum[y1 * w + x1] * fx
    return top * (1 - fy) + bottom * fy
  }
  return { w, h, at }
}

export function mountTerrain(host: HTMLElement, v: MapView, env: MapEnv): LiveMap | null {
  const stage = createStage(host)
  if (!stage) return null
  const doc = host.ownerDocument
  const { theme } = env
  // the plane has the box's proportions: 1 wide, `depth` deep
  const depth = Math.max(0.1, Math.min(5, v.h / Math.max(1, v.w)))
  const lift = 0.25 * v.relief
  let ground: (u: number, v: number) => number = () => 0
  const world = (p: MapPoint, above = 0) => new Vector3(p.x - 0.5, ground(p.x, p.y) * lift + above, (p.y - 0.5) * depth)

  const resolution = v.elevation ? 768 : 320
  const geometry = new PlaneGeometry(1, depth, resolution, Math.min(768, Math.max(2, Math.round(resolution * depth))))
  geometry.rotateX(-Math.PI / 2)
  // Concentrate samples near the tightest shot, without adding GPU vertices.
  // Warp positions and UVs together so route and GPS coordinates stay aligned.
  const focus = v.stops.reduce((a, b) => a.zoom > b.zoom ? a : b)
  if (focus.zoom >= 8 && v.elevation) {
    const dense = (u: number, x: number) => {
      const t = u - x
      const extent = Math.max(0.00001, t < 0 ? x : 1 - x)
      return x + t * (0.25 + 0.75 * (t / extent) ** 2)
    }
    const { uv, position } = geometry.attributes
    for (let i = 0; i < uv.count; i++) {
      const x = dense(uv.getX(i), focus.x)
      const y = dense(1 - uv.getY(i), focus.y)
      uv.setXY(i, x, 1 - y)
      position.setXYZ(i, x - 0.5, 0, (y - 0.5) * depth)
    }
  }
  const material = new MeshStandardMaterial({ color: new Color(theme.surface), roughness: 0.95, metalness: 0 })
  const surface = new Mesh(geometry, material)
  stage.track(surface)
  const contours = contourMaterial(material, v, lift)
  const ink = mapInk(v, theme.accent)
  let disposed = false
  stage.scene.add(new HemisphereLight(0xffffff, 0x445566, 1.04))
  const sun = new DirectionalLight(0xfff9ee, 2.8)
  sun.position.set(-0.9, 0.62, -0.5)
  stage.scene.add(sun)

  let current = v
  const pins: Mesh[] = []
  let route: Mesh | undefined
  let routeKey = ''
  const dress = () => {
    const key = JSON.stringify(current.route)
    if (key !== routeKey || !route) {
      routeKey = key
      if (route) { route.visible = false; route.geometry.dispose() }
      if (current.route.length > 1) {
        const pts: Vector3[] = []
        const path = current.route
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i]
          const count = Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) * 400))
          for (let k = 0; k < count; k++) pts.push(world({ x: a.x + (b.x - a.x) * k / count, y: a.y + (b.y - a.y) * k / count }, 0.003))
        }
        pts.push(world(path[path.length - 1], 0.003))
        const tube = new TubeGeometry(new CatmullRomCurve3(pts), pts.length, 0.0016, 6, false)
        if (!route) {
          route = new Mesh(tube, new MeshBasicMaterial({ color: new Color(ink) }))
          stage.track(route)
        } else route.geometry = tube
        route.visible = true
      }
    }
    v.markers.forEach((m, k) => {
      if (!pins[k]) {
        const pin = new Mesh(new ConeGeometry(0.008, 0.03, 16), new MeshBasicMaterial({ color: new Color(ink) }))
        pin.rotation.x = Math.PI
        pins.push(pin)
        stage.track(pin)
        if (m.label && !v.hideLabels) {
          const tag = stage.addTag(m.label, world(m), () => k < shownMarkers(current))
          tag.node.style.fontSize = (v.labelSize ?? 22) + 'px'
          pin.userData.tag = tag
        }
      }
      pins[k].visible = k < shownMarkers(current)
    })
  }

  const raise = (at: (u: number, v: number) => number) => {
    ground = at
    const pos = geometry.attributes.position
    const uv = geometry.attributes.uv
    for (let i = 0; i < pos.count; i++) pos.setY(i, at(uv.getX(i), 1 - uv.getY(i)) * lift)
    pos.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    routeKey = ''
    dress()
    place()
    stage.dirty()
  }
  // Preserve luminance relief only on old decks. New satellite maps stay flat until a DEM is supplied.
  const heightId = v.heightAssetId ?? (v.interactive === undefined ? v.imageAssetId : undefined)
  if (heightId && lift > 0) {
    void env.resolveAsset(heightId).then(async (url) => {
      const h = url ? await heights(url, doc) : null
      if (h && !disposed) raise(h.at)
    }).catch(() => undefined)
  }
  void surfaceTexture(doc, v, env).then((tex) => {
    if (!tex) return
    if (disposed) { tex.dispose(); return }
    material.map = tex
    material.color.set(0xffffff)
    material.needsUpdate = true
    stage.dirty()
  }).catch(() => undefined)

  let cam = stopOf(v)
  const place = () => {
    const { x, y, zoom, tilt = 50, heading = 0 } = cam
    const target = world({ x, y })
    const d = 1.05 / zoom
    const side = d * Math.cos(tilt * RAD)
    const cx = target.x + side * Math.sin(heading * RAD)
    const cz = target.z + side * Math.cos(heading * RAD)
    const floor = ground(cx + 0.5, cz / depth + 0.5) * lift
    stage.camera.position.set(cx, Math.max(floor + 0.012, target.y + d * Math.sin(tilt * RAD)), cz)
    stage.camera.lookAt(target)
    stage.camera.updateMatrixWorld()
    contours.value = Math.max(0, Math.min(1, (zoom - 2) / 7))
    pins.forEach((pin, k) => {
      const m = v.markers[k]
      const size = Math.min(1, stage.camera.position.distanceTo(world(m)))
      pin.scale.setScalar(size)
      pin.position.copy(world(m, 0.015 * size))
      pin.userData.tag?.at.copy(world(m, 0.032 * size))
    })
    stage.dirty()
  }
  dress()
  place()
  let motion = 0
  const go = (to: MapStop, ms: number) => {
    const generation = ++motion
    const from = cam
    const start = performance.now()
    const h = from.heading ?? 0
    const delta = (((to.heading ?? 0) - h + 540) % 360) - 180 + (to.orbit ? 360 : 0)
    if (!ms) { cam = to; place(); return }
    stage.animate((now) => {
      if (motion !== generation) return false
      const t = ease(Math.max(0, Math.min(1, (now - start) / ms)))
      const mix = (a: number, b: number) => a + (b - a) * t
      cam = t === 1 ? to : { ...to, x: mix(from.x, to.x), y: mix(from.y, to.y),
        zoom: Math.exp(mix(Math.log(from.zoom), Math.log(to.zoom))),
        tilt: mix(from.tilt ?? 50, to.tilt ?? 50), heading: (h + t * delta + 360) % 360 }
      place()
      return t < 1
    })
  }
  const disconnect = v.interactive || env.onView ? terrainControls(host, stage, surface, env, () => cam,
    (s) => { go(s, 0); env.onView?.(s) }, () => go(stopOf(current), 0)) : undefined
  return {
    dispose() { disposed = true; disconnect?.(); stage.dispose() },
    update(next, animate, ms) {
      const changed = next.stop !== current.stop || JSON.stringify(stopOf(next)) !== JSON.stringify(stopOf(current))
      current = next
      dress()
      if (changed) go(stopOf(next), animate ? ms : 0)
      else stage.dirty()
    },
  }
}
