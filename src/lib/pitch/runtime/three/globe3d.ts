import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  SphereGeometry,
  TextureLoader,
  TubeGeometry,
  Vector3,
} from 'three'
import { globeColours, greatCircle, labelSizeOf, shownMarkers, stopOf, type LiveMap, type MapEnv, type MapView } from '../maps'
import type { MapPoint } from '../../model'
import { createStage, tween } from './stage'

/**
 * A globe (43.10): the deck's picture wrapped round a sphere — or, without
 * one, the continents painted over the sea (after 43) — with a graticule.
 */

/** The continents on an equirectangular canvas, left edge at -180°, as a picture would be. */
function landTexture(doc: Document, rings: MapPoint[][], ocean: string, land: string): CanvasTexture | null {
  const canvas = doc.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const g = canvas.getContext('2d')
  if (!g) return null
  g.fillStyle = ocean
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.fillStyle = land
  g.beginPath()
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const x = ((p.x + 180) / 360) * canvas.width
      const y = ((90 - p.y) / 180) * canvas.height
      if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    })
    g.closePath()
  }
  g.fill('evenodd')
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}

const RAD = Math.PI / 180

/** lon/lat to the position three's SphereGeometry gives the same texel. */
export const onSphere = (p: MapPoint, r = 1): Vector3 =>
  new Vector3(r * Math.cos(p.y * RAD) * Math.cos(p.x * RAD), r * Math.sin(p.y * RAD), -r * Math.cos(p.y * RAD) * Math.sin(p.x * RAD))

const distance = (zoom: number) => 1 + 3 / Math.max(1, zoom)

export function mountGlobe(host: HTMLElement, v: MapView, env: MapEnv): LiveMap | null {
  const stage = createStage(host)
  if (!stage) return null
  const { theme } = env
  const { ocean, land } = globeColours(v, theme)
  const material = new MeshStandardMaterial({ color: new Color(ocean), roughness: 0.85, metalness: 0 })
  stage.track(new Mesh(new SphereGeometry(1, 96, 64), material))
  const painted = !v.imageAssetId && env.land ? landTexture(host.ownerDocument, env.land, ocean, land) : null
  if (painted) {
    material.map = painted
    material.color = new Color(0xffffff)
  }
  if (v.imageAssetId) {
    void env.resolveAsset(v.imageAssetId).then((url) => {
      if (!url) return
      new TextureLoader().load(url, (tex) => {
        tex.colorSpace = SRGBColorSpace
        material.map = tex
        material.color = new Color(0xffffff)
        material.needsUpdate = true
        stage.dirty()
      })
    })
  }
  // graticule every 30 degrees
  const lines: number[] = []
  const seg = (pts: MapPoint[]) => {
    for (let i = 1; i < pts.length; i++) lines.push(...onSphere(pts[i - 1], 1.002).toArray(), ...onSphere(pts[i], 1.002).toArray())
  }
  for (let lon = -180; lon < 180; lon += 30) seg(Array.from({ length: 61 }, (_, i) => ({ x: lon, y: -90 + i * 3 })))
  for (let lat = -60; lat <= 60; lat += 30) seg(Array.from({ length: 121 }, (_, i) => ({ x: -180 + i * 3, y: lat })))
  const grid = new BufferGeometry()
  grid.setAttribute('position', new Float32BufferAttribute(lines, 3))
  if (v.grid !== false) stage.track(new LineSegments(grid, new LineBasicMaterial({ color: new Color(theme.textMuted), transparent: true, opacity: v.imageAssetId || painted ? 0.18 : 0.35 })))

  // the route, drawn again when it grows (a route through the markers, after 43)
  let route: Mesh | null = null
  let routeKey = ''
  const drawRoute = (points: MapPoint[]) => {
    const key = points.map((p) => `${p.x},${p.y}`).join(' ')
    if (key === routeKey) return
    routeKey = key
    if (route) {
      stage.scene.remove(route)
      route.geometry.dispose()
      ;(route.material as MeshBasicMaterial).dispose()
      route = null
    }
    if (points.length < 2) return
    const pts = points.slice(1).flatMap((p, i) => greatCircle(points[i], p)).map((p) => onSphere(p, 1.01))
    route = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts), pts.length * 2, 0.0035, 6, false), new MeshBasicMaterial({ color: new Color(theme.accent) }))
    stage.scene.add(route)
  }
  drawRoute(v.route)
  let current = v
  const pins = v.markers.map((m, k) => {
    const at = onSphere(m, 1.012)
    const pin = new Mesh(new SphereGeometry(0.011, 16, 12), new MeshBasicMaterial({ color: new Color(theme.accent) }))
    pin.position.copy(at)
    stage.track(pin)
    const facing = () => at.clone().normalize().dot(stage.camera.position.clone().normalize()) > 0.15
    if (m.label) {
      const tag = stage.addTag(m.label, at, () => k < shownMarkers(current) && facing())
      tag.node.style.fontSize = `${labelSizeOf(v)}px`
    }
    return pin
  })

  stage.scene.add(new AmbientLight(0xffffff, 1.4))
  const sun = new DirectionalLight(0xffffff, 1.6)
  stage.scene.add(sun)

  let lon = stopOf(v).x
  let lat = stopOf(v).y
  let zoom = stopOf(v).zoom
  const place = () => {
    stage.camera.position.copy(onSphere({ x: lon, y: lat }, distance(zoom)))
    stage.camera.lookAt(0, 0, 0)
    sun.position.copy(stage.camera.position).add(new Vector3(1, 1, 0))
  }
  const reveal = () => pins.forEach((p, k) => (p.visible = k < shownMarkers(current)))
  place()
  reveal()
  stage.dirty()

  let target = v.stop
  return {
    update(next, animate, ms) {
      current = next
      reveal()
      drawRoute(next.route)
      stage.dirty()
      if (next.stop === target) return
      target = next.stop
      const to = stopOf(next)
      const dLon = ((to.x - lon + 540) % 360) - 180
      tween(stage, [lon, lat, zoom], [lon + dLon, to.y, to.zoom], animate ? ms : 0, ([a, b, c]) => {
        lon = a
        lat = b
        zoom = c
        place()
      })
    },
  }
}
