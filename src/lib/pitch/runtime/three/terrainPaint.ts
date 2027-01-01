import { CanvasTexture, SRGBColorSpace, type MeshStandardMaterial } from 'three'
import { looks } from '../mapStyle'
import type { MapEnv, MapView } from '../maps'

export async function surfaceTexture(doc: Document, v: MapView, env: MapEnv) {
  const base = v.imageAssetId ?? v.heightAssetId
  const layers = (v.layers ?? []).filter((l) => !l.hidden)
  const load = async (id?: string) => {
    if (!id) return
    const url = await env.resolveAsset(id)
    if (!url) return
    const img = doc.createElement('img')
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    return img
  }
  const [image, ...overlays] = await Promise.all([load(base), ...layers.map((l) => load(l.assetId).catch(() => undefined))])
  if (!image && !overlays.some(Boolean)) return
  const canvas = doc.createElement('canvas')
  const source = image ?? overlays.find(Boolean)!
  const scale = Math.min(1, 4096 / Math.max(source.naturalWidth, source.naturalHeight))
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale))
  const g = canvas.getContext('2d')!
  const look = looks[v.look ?? 'natural']
  g.fillStyle = look.low
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.filter = look.filter
  if (image) g.drawImage(image, 0, 0, canvas.width, canvas.height)
  g.filter = 'none'
  overlays.forEach((img, i) => {
    g.globalAlpha = layers[i].opacity
    if (img) g.drawImage(img, 0, 0, canvas.width, canvas.height)
  })
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** Elevation is independent of vertical exaggeration. Fade minor lines when too dense. */
export function contourMaterial(material: MeshStandardMaterial, v: MapView, lift: number) {
  const intensity = { value: 0 }
  if (!v.contours || !v.heightAssetId || !lift) return intensity
  const range = v.elevation ?? { min: 0, max: 1000 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.isolineStrength = intensity
    shader.uniforms.heightScale = { value: (range.max - range.min) / lift }
    shader.uniforms.heightOffset = { value: range.min }
    shader.vertexShader = 'varying float landHeight;\nuniform float heightScale, heightOffset;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nlandHeight = position.y * heightScale + heightOffset;')
    shader.fragmentShader = 'varying float landHeight;\nuniform float isolineStrength;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', `
        float pixel = max(0.02, fwidth(landHeight));
        vec2 intervalM = vec2(20.,100.);
        vec2 edge = abs(fract(landHeight / intervalM + 0.5) - 0.5) * intervalM;
        vec2 lines = (1.0 - smoothstep(vec2(0.), vec2(pixel), edge)) *
          (1.0 - smoothstep(intervalM * 0.25, intervalM * 0.85, vec2(pixel)));
        outgoingLight = mix(outgoingLight, vec3(.32,.68,.84), isolineStrength * max(lines.x * .105, lines.y * .42));
        #include <opaque_fragment>`)
  }
  return intensity
}
