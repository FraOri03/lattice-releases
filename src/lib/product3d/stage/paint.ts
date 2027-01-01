import { AdditiveBlending, CanvasTexture, Color, DoubleSide, MeshPhysicalMaterial, SRGBColorSpace, Vector2, type Material, type Texture } from 'three'
import type { FinishId } from '../catalogue'
import { isSheet, finishingFor, registerOn, type ProductDoc, type Register, type SurfaceLink } from '../model'
import { groundOf, paperOf } from '../paper'
import type { PaperLook } from '../papers.js'
import { grainOf } from './grain'

/**
 * The faces of a product: its artwork laid on its paper, as large as the face
 * is, and over it the finishes: a varnish that stands up from the sheet, a foil,
 * each a skin of its own that the light of the studio moves on. The artwork is
 * pictures the document already keeps; nothing here asks another environment for one.
 */

/** Longest side of a face's picture, in pixels. */
const FACE = 2048
const FOIL: Partial<Record<FinishId, string>> = { foilGold: '#e2ab45', foilSilver: '#dfe2e6' }

/** The room a mirror needs: the stage's, made once it has a renderer. */
let mirrored: Texture | null = null
export const setMirrorRoom = (room: Texture): void => {
  mirrored = room
}

export type Pictures = (blobId: string) => ImageBitmap | null

const canvasOf = (width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(width))
  canvas.height = Math.max(2, Math.round(height))
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })!]
}

/** A picture, and where on the artwork it lies when it is not the artwork itself. */
export interface Overlay {
  image: ImageBitmap
  on: Register | null
}

/** A picture on a face of another shape: cut to fill it, whole inside it, or pulled to it. One laid over it goes as the artwork under it went. */
function lay(ctx: CanvasRenderingContext2D, { image, on }: Overlay, doc: ProductDoc, box: { x: number; y: number; width: number; height: number }): void {
  const { x, y, width, height } = box
  const from = on ?? { width: image.width, height: image.height, x: 0, y: 0, of: image }
  const [fx, fy] = [width / from.width, height / from.height]
  const [kx, ky] = doc.fit === 'stretch' ? [fx, fy] : doc.fit === 'fill' ? [Math.max(fx, fy), Math.max(fx, fy)] : [Math.min(fx, fy), Math.min(fx, fy)]
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, width, height)
  ctx.clip()
  ctx.drawImage(image, x + (width - from.width * kx) / 2 + from.x * kx, y + (height - from.height * ky) / 2 + from.y * ky, from.of.width * kx, from.of.height * ky)
  ctx.restore()
}

const texture = (canvas: HTMLCanvasElement, color: boolean): Texture => {
  const t = new CanvasTexture(canvas)
  if (color) t.colorSpace = SRGBColorSpace
  t.anisotropy = 8
  t.generateMipmaps = true
  return t
}

export interface FaceOptions {
  /** Millimetres. */
  width: number
  height: number
  image: ImageBitmap | null
  /** The picture is of a whole page: white where nothing is, unless the print on the paper is shown. */
  sheet?: boolean
  /** What it is printed on. Absent: what the product is. */
  ground?: PaperLook
  /** Where the finish of the product goes. */
  mask?: Overlay | null
  /** The finishes drawn in the document. */
  plates?: readonly Plate[]
  /** Millimetres of the artwork that go under something at the foot. */
  hidden?: number
  /** Cut to a shape, with paper this far round the artwork. */
  cut?: { shape: ProductDoc['build']['cut']; margin: number; outline: Overlay | null }
  /** Longest side of its picture. */
  longest?: number
  /** Which edge goes into a spine: less light gets there. */
  gutter?: 'left' | 'right'
  /** The pages of a book are not laminated with its cover. */
  bare?: boolean
  /** It is the reverse of a soft cover: a page, on the paper of the cover. */
  reverse?: boolean
}

/** A finish, and where it is. */
export interface Plate {
  finish: FinishId
  where: Overlay
}

/** A face as it is drawn: its own material, and the skins laid on it. */
export interface Face {
  material: MeshPhysicalMaterial
  skins: readonly MeshPhysicalMaterial[]
}

/** The finishes of a surface that have a picture and something to be made of. */
export function platesOf(doc: ProductDoc, link: SurfaceLink | null | undefined, pictures: Pictures): Plate[] {
  return (link?.finishing ?? []).flatMap((f) => {
    const [finish, image] = [finishingFor(doc, f.name), pictures(f.blobId)]
    return finish === 'none' || !image ? [] : [{ finish, where: { image, on: null } }]
  })
}

/** A mask or a cut line, where it is on the front. */
export function overlayOf(doc: ProductDoc, role: 'mask' | 'cut', pictures: Pictures): Overlay | null {
  const link = doc.surfaces[role]
  const picture = link?.blobId ? pictures(link.blobId) : null
  return link && picture ? { image: picture, on: registerOn(link, doc.surfaces.front) } : null
}

/** A printed face. */
export function faceOf(doc: ProductDoc, o: FaceOptions): Face {
  const longest = o.longest ?? FACE
  const k = longest / Math.max(o.width, o.height)
  const [canvas, ctx] = canvasOf(o.width * k, o.height * k)
  const { width, height } = canvas
  const hidden = (o.hidden ?? 0) * k
  const box = { x: 0, y: 0, width, height: height + hidden }
  const margin = o.cut ? o.cut.margin * k : 0
  const inner = { x: margin, y: margin, width: width - margin * 2, height: height - margin * 2 }
  const ground = o.ground ?? groundOf(doc)
  ctx.fillStyle = ground.color
  ctx.fillRect(0, 0, width, height)
  if (o.image) {
    const simulated = doc.simulate && (o.bare && !o.reverse ? doc.insidePaper : doc.paper)
    const [printed, pc] = simulated ? canvasOf(width, height) : [canvas, ctx]
    const image = o.image
    const draw = (c: CanvasRenderingContext2D) => {
      c.save()
      if (o.cut && o.cut.shape !== 'artwork' && o.cut.shape !== 'rectangle') {
        c.beginPath()
        outline(c, o.cut.shape, inner)
        c.clip()
      }
      lay(c, { image, on: null }, doc, o.cut ? inner : box)
      c.restore()
    }
    if (simulated || o.sheet) {
      pc.fillStyle = '#ffffff'
      pc.fillRect(0, 0, width, height)
    }
    draw(pc)
    if (simulated) press(ctx, printed, pc, ground, doc.underprint ? draw : null)
  }
  const finish = o.bare ? 'none' : doc.finish
  const laminated = finish === 'matte' || finish === 'gloss'
  const material = new MeshPhysicalMaterial({ roughness: finish === 'matte' ? 0.82 : ground.roughness, metalness: 0, side: DoubleSide, envMapIntensity: 1 })
  if (finish === 'gloss') Object.assign(material, { clearcoat: 1, clearcoatRoughness: 0.08 })
  else if (!laminated) ofPaper(material, ground)
  const grain = grainOf(ground.grain, o.width, o.height)
  if (grain) Object.assign(material, { bumpMap: grain.map, bumpScale: grain.depth * (laminated ? 0.35 : 1) })

  const plates = [...(o.plates ?? []), ...(o.mask && !o.bare ? [{ finish, where: { ...o.mask, image: o.mask.image }, mask: true }] : [])]
  const skins: MeshPhysicalMaterial[] = []
  for (const plate of plates) {
    const [where, wc] = canvasOf(width, height)
    lay(wc, plate.where, doc, o.cut ? inner : box)
    if ('mask' in plate) coverage(wc)
    else whole(wc)
    if (plate.finish === 'emboss') {
      grain?.map.dispose()
      Object.assign(material, { bumpMap: null, normalMap: normals(where, k, { rise: 0.6 + doc.relief * 3.4, spread: 0.9, ripple: 0 }), normalScale: new Vector2(1, 1) })
      continue
    }
    under(ctx, where, k, plate.finish === 'spotVarnish')
    skins.push(skin(plate.finish, where, k, doc.relief))
  }
  if (o.gutter) shade(ctx, width, height, o.gutter)
  if (o.cut) {
    cutOut(ctx, doc, o.cut, inner, margin, o.image)
    material.alphaTest = 0.5
  }
  material.map = texture(canvas, true)
  return { material, skins }
}

/** The fall of light towards the spine, which a flat sheet of paper has none of. */
function shade(ctx: CanvasRenderingContext2D, width: number, height: number, edge: 'left' | 'right'): void {
  const reach = width * 0.17
  const [from, to] = edge === 'left' ? [0, reach] : [width, width - reach]
  const g = ctx.createLinearGradient(from, 0, to, 0)
  for (const [at, a] of [[0, 0.34], [0.07, 0.2], [0.25, 0.09], [0.6, 0.025], [1, 0]] as const) g.addColorStop(at, `rgba(40,32,28,${a})`)
  ctx.fillStyle = g
  ctx.fillRect(Math.min(from, to), 0, reach, height)
}

/* ------------------------------ ink on paper ------------------------------ */

/**
 * The artwork as a press leaves it on this paper: ink is clear, so the paper is
 * in every colour; on an uncoated one it sinks, so tones close up, colours calm
 * down and black is a dark grey. `white`: draws what has white under it, which hides the paper.
 */
function press(ctx: CanvasRenderingContext2D, art: HTMLCanvasElement, ac: CanvasRenderingContext2D, paper: PaperLook, white: ((c: CanvasRenderingContext2D) => void) | null): void {
  const { width, height } = art
  const wash = (mode: GlobalCompositeOperation, color: string, alpha: number) => {
    ac.globalCompositeOperation = mode
    ac.globalAlpha = alpha
    ac.fillStyle = color
    ac.fillRect(0, 0, width, height)
  }
  if (!paper.coated) {
    ac.globalCompositeOperation = 'multiply'
    ac.globalAlpha = 0.2
    ac.drawImage(art, 0, 0)
    wash('saturation', '#808080', 0.16)
  }
  wash('screen', paper.coated ? '#0b0b0b' : '#2b2a29', 1)
  ac.globalCompositeOperation = 'source-over'
  ac.globalAlpha = 1
  if (white) {
    // white goes under all that is drawn, what is drawn white too, and not under the bare sheet
    const [there, tc] = canvasOf(width, height)
    white(tc)
    ac.globalCompositeOperation = 'destination-in'
    ac.drawImage(there, 0, 0)
    ac.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 0.96
    ctx.drawImage(art, 0, 0)
    ctx.globalAlpha = 1
    return
  }
  ctx.globalCompositeOperation = 'multiply'
  ctx.drawImage(art, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
}

/** A paper that has a light of its own. */
function ofPaper(material: MeshPhysicalMaterial, { grain }: PaperLook): void {
  if (grain === 'gloss') Object.assign(material, { clearcoat: 0.7, clearcoatRoughness: 0.12 })
  if (grain === 'pearl') Object.assign(material, { metalness: 0.5, envMap: mirrored, envMapIntensity: 0.95 })
  if (grain === 'metal') Object.assign(material, { metalness: 0.92, envMap: mirrored, envMapIntensity: 1.1 })
  if (material.envMap) material.userData.mirror = true
  if (grain === 'soft') Object.assign(material, { sheen: 0.5, sheenRoughness: 0.6, sheenColor: new Color('#ffffff') })
}

/* ------------------------------ finishes ------------------------------ */

/** A mask as how much of the finish there is: what is dark and opaque in it, or simply what is there when it has no ground. */
function coverage(mc: CanvasRenderingContext2D): void {
  const px = mc.getImageData(0, 0, mc.canvas.width, mc.canvas.height)
  const d = px.data
  // a picture that does not reach the edges has no ground either
  let clear = 0
  for (let i = 3; i < d.length; i += 4 * 97) if (d[i] < 128) clear++
  if (clear >= d.length / (4 * 97) / 50) return
  for (let i = 0; i < d.length; i += 4) d[i + 3] *= 1 - (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255
  mc.putImageData(px, 0, 0)
}

/** A finish drawn half clear, to see what is under it while it is drawn, is laid on whole: only its edges are less. */
function whole(wc: CanvasRenderingContext2D): void {
  const px = wc.getImageData(0, 0, wc.canvas.width, wc.canvas.height)
  const d = px.data
  let most = 0
  for (let i = 3; i < d.length; i += 4) if (d[i] > most) most = d[i]
  if (!most || most > 250) return
  for (let i = 3; i < d.length; i += 4) d[i] = (d[i] * 255) / most
  wc.putImageData(px, 0, 0)
}

/** The shape a finish is, all of one colour. */
function shapeIn(where: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(where.width, where.height)
  ctx.drawImage(where, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

/** What a finish does to the print under it: a varnish deepens the colour, and both leave a thread of shadow at their foot. */
function under(ctx: CanvasRenderingContext2D, where: HTMLCanvasElement, k: number, varnish: boolean): void {
  const black = shapeIn(where, '#000000')
  const step = Math.max(1, k * 0.12)
  ctx.save()
  ctx.globalAlpha = varnish ? 0.07 : 0.05
  for (let i = 1; i <= 4; i++) ctx.drawImage(black, step * i * 0.7, step * i)
  if (varnish) {
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = 0.16
    ctx.drawImage(black, 0, 0)
  }
  ctx.restore()
}

/** A varnish or a foil: nothing but what the light does on it. */
function skin(finish: FinishId, where: HTMLCanvasElement, k: number, relief: number): MeshPhysicalMaterial {
  const foil = FOIL[finish]
  const common = { map: texture(shapeIn(where, '#ffffff'), true), transparent: true, depthWrite: false, side: DoubleSide, envMap: mirrored, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -2 }
  const material = foil
    ? new MeshPhysicalMaterial({ ...common, color: foil, metalness: 1, roughness: 0.2, envMapIntensity: 1.25, normalMap: normals(where, k, { rise: 0.35 + relief * 0.9, spread: 0.35, ripple: 0.07 }) })
    : // black, and added to what is under it: clear, with a skin that shines. It stands up from the sheet, round at its edges
      new MeshPhysicalMaterial({ ...common, color: '#000000', metalness: 0, roughness: 0.07, ior: 1.75, envMapIntensity: 1.6, blending: AdditiveBlending, normalMap: normals(where, k, { rise: 1.2 + relief * 4.6, spread: 0.55 + relief * 0.9, ripple: 0.02 }) })
  material.userData.mirror = true
  return material
}

/** Longest side of a relief: light bends slowly, and its edge is in the picture of the finish. */
const RELIEF = 1100

/**
 * The slopes of something raised: from the shape seen from above, rounded over
 * `spread` millimetres at its edge, `rise` how steep, and `ripple` how far from
 * flat it lies where it is flat.
 */
function normals(where: HTMLCanvasElement, k: number, o: { rise: number; spread: number; ripple: number }): Texture {
  const scale = Math.min(1, RELIEF / Math.max(where.width, where.height))
  const [canvas, ctx] = canvasOf(where.width * scale, where.height * scale)
  ctx.drawImage(where, 0, 0, canvas.width, canvas.height)
  const { width: w, height: h } = canvas
  const image = ctx.getImageData(0, 0, w, h)
  let from = new Float32Array(w * h)
  for (let i = 0; i < from.length; i++) from[i] = image.data[i * 4 + 3] / 255
  let to = new Float32Array(w * h)
  const r = Math.max(1, Math.round(o.spread * k * scale))
  for (let pass = 0; pass < 2; pass++) {
    blurRows(from, to, w, h, r)
    blurColumns(to, from, w, h, r)
  }
  to = from
  from = new Float32Array(0)
  const steep = o.rise * r
  const at = (x: number, y: number) => to[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]
  const wave = (a: number, b: number) => Math.sin(a * 0.021 + Math.sin(b * 0.013) * 2) + 0.6 * Math.sin(a * 0.047 + b * 0.031)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * steep * 0.5 + o.ripple * wave(x, y)
      const ny = (at(x, y + 1) - at(x, y - 1)) * steep * 0.5 + o.ripple * wave(y, x)
      const size = Math.hypot(nx, ny, 1)
      const i = (y * w + x) * 4
      image.data[i] = (nx / size) * 127.5 + 127.5
      image.data[i + 1] = (ny / size) * 127.5 + 127.5
      image.data[i + 2] = 127.5 / size + 127.5
      image.data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return texture(canvas, false)
}

function blurRows(from: Float32Array, to: Float32Array, w: number, h: number, r: number): void {
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = from[row] * r
    for (let x = 0; x <= r; x++) sum += from[row + Math.min(w - 1, x)]
    for (let x = 0; x < w; x++) {
      to[row + x] = sum / (2 * r + 1)
      sum += from[row + Math.min(w - 1, x + r + 1)] - from[row + Math.max(0, x - r)]
    }
  }
}

function blurColumns(from: Float32Array, to: Float32Array, w: number, h: number, r: number): void {
  for (let x = 0; x < w; x++) {
    let sum = from[x] * r
    for (let y = 0; y <= r; y++) sum += from[Math.min(h - 1, y) * w + x]
    for (let y = 0; y < h; y++) {
      to[y * w + x] = sum / (2 * r + 1)
      sum += from[Math.min(h - 1, y + r + 1) * w + x] - from[Math.max(0, y - r) * w + x]
    }
  }
}

function outline(ctx: CanvasRenderingContext2D, shape: 'ellipse' | 'rounded' | 'rectangle' | 'artwork', b: { x: number; y: number; width: number; height: number }): void {
  if (shape === 'ellipse') ctx.ellipse(b.x + b.width / 2, b.y + b.height / 2, b.width / 2, b.height / 2, 0, 0, Math.PI * 2)
  else ctx.roundRect(b.x, b.y, b.width, b.height, shape === 'rounded' ? Math.min(b.width, b.height) * 0.16 : 0)
}

/** What is outside the cut is not there. By the artwork's own edge, the paper goes on round it for the margin. */
function cutOut(ctx: CanvasRenderingContext2D, doc: ProductDoc, cut: NonNullable<FaceOptions['cut']>, inner: { x: number; y: number; width: number; height: number }, margin: number, image: ImageBitmap | null): void {
  const { width, height } = ctx.canvas
  const [, shape] = canvasOf(width, height)
  const by = cut.outline ?? (image && { image, on: null })
  if (cut.shape === 'artwork' && by) {
    const steps = margin > 1 ? 24 : 1
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2
      const [dx, dy] = steps > 1 ? [Math.cos(a) * margin, Math.sin(a) * margin] : [0, 0]
      lay(shape, by, doc, { ...inner, x: inner.x + dx, y: inner.y + dy })
    }
    lay(shape, by, doc, inner)
  } else {
    shape.beginPath()
    const m = margin
    outline(shape, cut.shape === 'artwork' ? 'rounded' : cut.shape, { x: inner.x - m, y: inner.y - m, width: inner.width + m * 2, height: inner.height + m * 2 })
    shape.fill()
  }
  ctx.globalCompositeOperation = 'destination-in'
  ctx.drawImage(shape.canvas, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
}

export function plainMaterial(color: string, roughness = 0.8, metalness = 0): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({ color, roughness, metalness, side: DoubleSide })
}

export const metal = (): MeshPhysicalMaterial => plainMaterial('#c9ccd1', 0.28, 1)

/** The edge of a block of pages: a line for each few sheets. */
export function sheetsMaterial(color: string): MeshPhysicalMaterial {
  const [canvas, ctx] = canvasOf(256, 4)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 4)
  for (let x = 0; x < 256; x += 3) {
    ctx.fillStyle = `rgba(60,50,40,${0.08 + ((x * 7919) % 13) / 90})`
    ctx.fillRect(x, 0, 1, 4)
  }
  const material = plainMaterial('#ffffff', 0.95)
  material.map = texture(canvas, true)
  return material
}

/** Bare paper: the reverse of a cover, the edge of a card, an endpaper. */
export function paperMaterial(ground: PaperLook, width = 0, height = 0): MeshPhysicalMaterial {
  const material = plainMaterial(ground.color, ground.roughness)
  ofPaper(material, ground)
  const grain = width && height ? grainOf(ground.grain, width, height) : null
  return grain ? Object.assign(material, { bumpMap: grain.map, bumpScale: grain.depth }) : material
}

/* ------------------------------ what is kept ------------------------------ */

/** Faces that several pictures of a product share: a page is painted once, however often it is turned. */
const MOST = 26
const kept = new Map<string, readonly Material[]>()

export function keep<T extends readonly Material[]>(key: string, make: () => T): T {
  const had = kept.get(key) as T | undefined
  const made = had ?? make()
  for (const m of made) m.userData.kept = true
  kept.delete(key)
  kept.set(key, made)
  while (kept.size > MOST) {
    const [oldest, materials] = kept.entries().next().value!
    kept.delete(oldest)
    for (const m of materials) letGo(m)
  }
  return made
}

/** A material and its pictures, off the graphics card. The room is everybody's. */
export function letGo(material: Material): void {
  for (const value of Object.values(material)) if (value && typeof value === 'object' && 'isTexture' in value && value !== mirrored) (value as Texture).dispose()
  material.dispose()
}

/** The spine goes on from the edge of the cover beside it, as a cover printed in one piece does. */
export function spineMaterial(doc: ProductDoc, cover: ImageBitmap | null, atRight: boolean): MeshPhysicalMaterial {
  const [canvas, ctx] = canvasOf(16, 512)
  ctx.fillStyle = paperOf(doc)
  ctx.fillRect(0, 0, 16, 512)
  if (cover) {
    const strip = Math.max(1, cover.width * 0.02)
    const onPaper = doc.simulate && !!doc.paper
    if (!onPaper && isSheet(doc.surfaces.front)) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 16, 512)
    }
    // ink is clear, unless there is white under it
    if (onPaper && !doc.underprint) ctx.globalCompositeOperation = 'multiply'
    ctx.drawImage(cover, atRight ? cover.width - strip : 0, 0, strip, cover.height, 0, 0, 16, 512)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = 'rgba(0,0,0,.12)'
    ctx.fillRect(0, 0, 16, 512)
  }
  const ground = groundOf(doc)
  const material = plainMaterial('#ffffff', ground.roughness)
  ofPaper(material, ground)
  if (doc.finish === 'gloss') Object.assign(material, { clearcoat: 1, clearcoatRoughness: 0.08 })
  material.map = texture(canvas, true)
  return material
}
