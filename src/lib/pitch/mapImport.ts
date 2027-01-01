import { snapshotArea, terrarium } from './geo'
import type { MapPoint } from './model'

// Only the editor contacts providers, after a deliberate import. Never put tile URLs in decks.
export const mapCredits = 'EOxCloudless · https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016) · CC BY 4.0 · Elevation © Mapzen, USGS, SRTM and contributors · https://github.com/tilezen/joerd/blob/master/docs/attribution.md'

export async function importArea(centre: MapPoint, zoom: number, signal: AbortSignal) {
  const { left, top, bounds } = snapshotArea(centre, zoom)
  const raster = async (dem: boolean) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 576
    const ctx = canvas.getContext('2d', { willReadFrequently: dem })!
    ctx.imageSmoothingEnabled = false
    const queue: { x: number; y: number }[] = []
    for (let y = Math.floor(top); y < top + 2.25; y++)
      for (let x = Math.floor(left); x < left + 4; x++) queue.push({ x, y })
    const worker = async () => {
      while (queue.length) {
        const { x, y } = queue.shift()!
        const url = dem
          ? 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/' + [zoom, x, y].join('/') + '.png'
          : 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/' + [zoom, y, x].join('/') + '.jpg'
        const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
        if (!res.ok) throw Error(String(res.status))
        const tile = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' })
        ctx.drawImage(tile, Math.round((x - left) * 256), Math.round((y - top) * 256), 256, 256)
        tile.close()
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    return ctx
  }
  const satellite = await raster(false)
  const model = await raster(true)
  const pixels = model.getImageData(0, 0, 1024, 576)
  const d = pixels.data
  let min = Infinity, max = -Infinity
  const value = (i: number) => terrarium(d[i], d[i + 1], d[i + 2])
  for (let i = 0; i < d.length; i += 4) {
    min = Math.min(min, value(i))
    max = Math.max(max, value(i))
  }
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 * (value(i) - min) / Math.max(1, max - min)
  model.putImageData(pixels, 0, 0)
  const file = (ctx: CanvasRenderingContext2D, name: string, type: string) =>
    new Promise<File>((resolve, reject) => ctx.canvas.toBlob((b) => b ? resolve(new File([b], name, { type })) : reject(Error(name)), type, 0.94))
  const files = await Promise.all([file(satellite, 'Sentinel-2.jpg', 'image/jpeg'), file(model, 'DEM.png', 'image/png')])
  return { files, bounds, elevation: { min: Math.round(min), max: Math.round(max) } }
}
