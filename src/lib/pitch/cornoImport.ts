import type { GeoBounds, MapComponent } from './model'
import { projectGPS } from './geo'

type Grid = { bounds: number[]; n: number; values: number[] }
type Path = number[][]

/** Read numeric data only. No DOM insertion, script execution or network requests. */
export function cornoData(html: string) {
  const section = (start: string, end: string) => {
    const a = html.indexOf(start), b = html.indexOf(end, a + start.length)
    if (a < 0 || b < 0) throw Error('Corno360')
    return html.slice(a, b)
  }
  const grids = section('grids:{region:{bounds:', 'sources:{railway:')
  const grid = (name: string): Grid => {
    const m = /bounds:\[([-\d.,]+)\],n:(\d+),values:\[([-\d.,e+]+)\]/.exec(grids.split(name + ':{')[1] ?? '')
    if (!m) throw Error(name)
    const n = Number(m[2]), bounds = m[1].split(',').map(Number), values = m[3].split(',').map(Number)
    if (n < 2 || n > 2048 || values.length !== n * n || bounds.length !== 4 || !bounds.every(Number.isFinite) ||
        !values.every(Number.isFinite) || !(bounds[2] > bounds[0] && bounds[3] > bounds[1])) throw Error(name)
    return { n, bounds, values }
  }
  const paths = (text: string): Path[] => {
    const out: Path[] = []
    for (const match of text.matchAll(/geometry:(\[\[[-\d.,\[\]]+?\]\])/g)) {
      const points: Path = JSON.parse(match[1])
      if (points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) out.push(points)
    }
    return out
  }
  const lifts = html.indexOf('name:"Cavone - Rocce",geometry:')
  return {
    grids: [grid('context'), grid('region'), grid('local')],
    rail: paths(section('railway:[{id:', 'places:[{id:')),
    road: paths(section('road:{geometry:[[', ']]').concat(']]')),
    lifts: lifts === -1 ? [] : paths(html.slice(lifts, lifts + 2200)).slice(0, 4),
  }
}

export function sampleDEM(grids: Grid[], x: number, y: number) {
  let height = 0
  for (const { bounds: [w, s, e, n], values, n: size } of grids) {
    if (x < w || x > e || y < s || y > n) continue
    const u = (x - w) / (e - w) * (size - 1), v = (n - y) / (n - s) * (size - 1)
    const i = Math.min(size - 2, Math.floor(u)), j = Math.min(size - 2, Math.floor(v))
    const k = i + j * size
    const a = values[k] + (values[k + 1] - values[k]) * (u - i)
    const b = values[k + size] + (values[k + size + 1] - values[k + size]) * (u - i)
    const blend = Math.min(1, u / 8, v / 8, (size - 1 - u) / 8, (size - 1 - v) / 8)
    height += ((a + (b - a) * (v - j)) - height) * (height ? blend : 1)
  }
  return height
}

export async function importCorno(file: File) {
  if (file.size > 200_000_000) throw Error('Size')
  const { grids, rail, road, lifts } = cornoData(await file.text())
  const bounds: GeoBounds = { west: 10.1, east: 11.96, south: 43.84, north: 44.59, projection: 'linear' }
  const W = 3072, H = 1728
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')!
  const png = (name: string) => new Promise<File>((resolve, reject) =>
    canvas.toBlob((blob) => blob ? resolve(new File([blob], name + '.png', { type: 'image/png' })) : reject(Error(name))))
  const pixels = g.createImageData(W, H)
  const d = pixels.data
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const height = sampleDEM(grids, bounds.west + 1.86 * i / (W - 1), bounds.north - 0.75 * j / (H - 1))
    const k = 4 * (j * W + i)
    d[k] = d[k + 1] = d[k + 2] = height * 255 / 2400
    d[k + 3] = 255
  }
  g.putImageData(pixels, 0, 0)
  const dem = await png('DEM 0-2400 m')
  for (let i = 0; i < d.length; i += 4) {
    const h = d[i] / 255
    const shade = Math.max(-18, Math.min(18, ((d[i - 4] ?? d[i]) - d[i]) * 2))
    d[i] = 20 + h * 80 + shade
    d[i + 1] = 41 + h * 100 + shade
    d[i + 2] = 59 + h * 105 + shade
  }
  g.putImageData(pixels, 0, 0)
  const files = [await png('Appennino'), dem]
  for (const [name, lines, color, width] of [
    ['Ferrovie', rail, '#e1ecff', 2], ['Porretta – Cavone', road, '#ffb35a', 1.5], ['Seggiovie', lifts, '#6dffff', 2],
  ] as const) {
    if (!lines.length) continue
    g.clearRect(0, 0, W, H)
    g.lineWidth = width
    g.strokeStyle = color
    g.beginPath()
    for (const line of lines) line.forEach(([lon, lat], index) => {
      const x = W * (lon - bounds.west) / 1.86, y = H * (bounds.north - lat) / 0.75
      if (index) g.lineTo(x, y)
      else g.moveTo(x, y)
    })
    g.stroke()
    files.push(await png(name))
  }
  const marker = (label: string, x: number, y: number) => ({ label, ...projectGPS(bounds, { x, y })! })
  const markers = [marker('Bologna', 11.342818, 44.507188), marker('Porretta Terme', 10.978107, 44.155966),
    marker('Vidiciatico', 10.873883, 44.170569), marker('Corno alle Scale', 10.8301904, 44.1195401)]
  const peak = markers[3]
  const patch: Partial<MapComponent> = {
    bounds, relief: 0.092, elevation: { min: 0, max: 2400 }, contours: true, look: 'natural', ink: '#82efff',
    credits: '© OpenStreetMap contributors · Mapzen / Copernicus EU-DEM · USGS',
    markers, routeFromMarkers: false, route: [], stops: [
      { label: 'Reti', x: 0.5, y: 0.5, zoom: 1.26, tilt: 85, heading: 0 },
      { ...markers[1], zoom: 4, tilt: 58, heading: 25 },
      { ...peak, zoom: 18, tilt: 34, heading: 62 },
      { ...peak, label: 'Orbita 360°', zoom: 18, tilt: 34, heading: 62, orbit: true },
    ],
  }
  return { files, patch }
}
