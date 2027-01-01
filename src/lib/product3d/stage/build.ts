import { BoxGeometry, CylinderGeometry, Group, type BufferGeometry } from 'three'
import { productType } from '../catalogue'
import type { Leafing } from '../leafing'
import { isSheet, type ProductDoc, type SurfaceLink, type ViewId } from '../model'
import { groundOf, paperOf } from '../paper'
import { buildBook } from './book'
import { dressed, mesh } from './mesh'
import { faceOf, overlayOf, paperMaterial, plainMaterial, platesOf, type Face, type Pictures } from './paint'
import { curlCorner, plate, sheet } from './solids'

/**
 * Each product as solids, in millimetres, standing on the ground with its front
 * looking along +z (28.18). A book opens round its spine: what is turned goes
 * with the cover, so the same book is closed, ajar, or flat on the table.
 */

const rad = (deg: number) => (deg * Math.PI) / 180

/** `leaf`: where a book is open while it is leafed through; `taken`: the pages it needs for that, by their ids. */
export function buildProduct(doc: ProductDoc, view: ViewId, pictures: Pictures, leaf: Leafing | null = null, taken: ReadonlyMap<string, SurfaceLink> | null = null): Group {
  const type = productType(doc.type)
  if (type.form === 'book') return buildBook(doc, view, pictures, leaf, taken)
  const group = new Group()
  switch (type.form) {
    case 'card':
    case 'strip':
      cards(group, doc, view, pictures)
      break
    case 'foldCard':
      fold(group, doc, pictures)
      break
    case 'sticker':
    case 'stickerSheet':
      sticker(group, doc, pictures)
      break
    case 'rollup':
      rollup(group, doc, pictures, !!type.double)
      break
    case 'sheet':
      poster(group, doc, pictures)
      break
    case 'counter':
    case 'floor':
      easel(group, doc, pictures, type.form === 'floor')
      break
    case 'totem':
      totem(group, doc, pictures)
      break
  }
  return group
}

const face = (doc: ProductDoc, pictures: Pictures, role: 'front' | 'back', width = doc.width, height = doc.height, hidden = 0): Face => {
  const link = doc.surfaces[role]
  return faceOf(doc, { width, height, hidden, image: link?.blobId ? pictures(link.blobId) : null, sheet: isSheet(link), plates: platesOf(doc, link, pictures), mask: role === 'front' ? overlayOf(doc, 'mask', pictures) : null })
}
/** The support where nothing is printed on it. */
const bare = (doc: ProductDoc) => paperMaterial(groundOf(doc), doc.width, doc.height)

/* ------------------------------ cards ------------------------------ */

/** A card or a bookmark: from an angle, its two faces side by side; from the front or the back, the one asked for. */
function cards(group: Group, doc: ProductDoc, view: ViewId, pictures: Pictures): void {
  const { width: W, height: H, build } = doc
  const edge = plainMaterial(paperOf(doc), 0.85)
  const one = () => dressed(plate(W, H, build.thickness, build.corner), [face(doc, pictures, 'front'), face(doc, pictures, 'back'), edge], 'front')
  const front = one()
  if (view === 'front' || view === 'back' || !build.showParts) {
    group.add(front)
    return
  }
  const back = one()
  back.userData.role = 'back'
  const wide = W > H
  front.rotation.z = rad(wide ? -4 : 3)
  front.position.set(-W * (wide ? 0.16 : 0.62), H * 0.06, W * 0.12)
  const turned = new Group()
  back.rotation.set(0, Math.PI, 0)
  turned.add(back)
  turned.rotation.z = rad(wide ? 7 : -5)
  turned.position.set(W * (wide ? 0.3 : 0.62), H * (wide ? 0.42 : 0.1), -W * 0.12)
  group.add(front, turned)
}

function fold(group: Group, doc: ProductDoc, pictures: Pictures): void {
  const { width: W, height: H, build } = doc
  const inside = bare(doc)
  const t = build.thickness
  const half = rad(Math.min(170, build.opening)) / 2
  for (const role of ['front', 'back'] as const) {
    const leaf = dressed(plate(W, H, t, Math.min(build.corner, 2)), [face(doc, pictures, role), inside, inside], role)
    // the front is bound at its left; seen from behind, the back is bound at its right
    leaf.position.x = role === 'front' ? W / 2 : -W / 2
    const arm = new Group()
    arm.add(leaf)
    arm.rotation.y = role === 'front' ? -half : Math.PI + half
    group.add(arm)
  }
  group.children.forEach((c) => (c.position.x = -W / 2))
}

/* ------------------------------ stickers ------------------------------ */

function sticker(group: Group, doc: ProductDoc, pictures: Pictures): void {
  const { width: W, height: H, build } = doc
  const cutToShape = productType(doc.type).form === 'sticker'
  const m = cutToShape ? build.margin : 0
  const [w, h] = [W + m * 2, H + m * 2]
  const art = cutToShape
    ? faceOf(doc, {
        width: w,
        height: h,
        image: doc.surfaces.front?.blobId ? pictures(doc.surfaces.front.blobId) : null,
        sheet: isSheet(doc.surfaces.front),
        plates: platesOf(doc, doc.surfaces.front, pictures),
        mask: overlayOf(doc, 'mask', pictures),
        cut: { shape: doc.surfaces.cut ? 'artwork' : build.cut, margin: m, outline: overlayOf(doc, 'cut', pictures) },
      })
    : face(doc, pictures, 'front')
  const reverse = plainMaterial('#e9e6df', 0.6)
  if (cutToShape) {
    // the reverse is cut as the face is
    reverse.alphaTest = 0.5
    reverse.map = art.material.map!.clone()
    reverse.map.repeat.x = -1
    reverse.map.offset.x = 1
    reverse.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= texture2D( map, vMapUv ).a;')
    }
  }
  // a round one leaves by its edge, not by a corner that is not there
  const reach = cutToShape && build.cut !== 'rectangle' ? 0.16 : 0
  const body = dressed(sheet(w, h, 0.12, curlCorner(w, h, build.curl ? build.curl * 0.85 + reach : 0), 64, 64), [art, reverse, reverse], 'front')
  body.position.z = 0.5
  group.add(body)
  if (build.showParts) {
    const pad = cutToShape ? Math.min(w, h) * 0.09 : 4
    const backing = mesh(plate(w + pad * 2, h + pad * 2, 0.25, cutToShape ? 3 : 1.5), plainMaterial(cutToShape ? '#d9d4c8' : '#efece4', 0.55))
    backing.position.y = -pad
    group.add(backing)
    group.children.forEach((c) => (c.position.y += pad))
  }
}

/* ------------------------------ large ------------------------------ */

function rollup(group: Group, doc: ProductDoc, pictures: Pictures, double: boolean): void {
  const { width: W, height: H, build } = doc
  const [baseH, baseD] = [78, double ? 230 : 170]
  const y = build.showParts ? baseH : 0
  const white = plainMaterial('#f4f4f2', 0.7)
  const z = double ? 34 : 8
  const front = dressed(sheet(W, H, 0.6, (x, yy) => [x, yy, 0], 2, 2), [face(doc, pictures, 'front', W, H, build.margin), white, white], 'front')
  front.position.set(0, y, z)
  group.add(front)
  if (double) {
    const back = dressed(sheet(W, H, 0.6, (x, yy) => [x, yy, 0], 2, 2), [face(doc, pictures, 'back', W, H, build.margin), white, white], 'back')
    back.position.set(0, y, -z)
    back.rotation.y = Math.PI
    group.add(back)
  }
  if (!build.showParts) return
  const aluminium = plainMaterial('#c4c7cb', 0.34, 0.9)
  const dark = plainMaterial('#3b3d41', 0.6)
  const base = mesh(capsuleBar(W + 40, baseH, baseD * 0.62), aluminium)
  const caps = [-1, 1].map((s) => {
    const cap = mesh(capsuleBar(12, baseH + 3, baseD * 0.62 + 3), dark)
    cap.position.x = s * (W / 2 + 25)
    return cap
  })
  const feet = [-1, 1].map((s) => {
    const foot = mesh(new BoxGeometry(46, 9, baseD * 1.7), dark)
    foot.position.set(s * W * 0.32, 4.5, 0)
    return foot
  })
  const rail = mesh(new BoxGeometry(W + 8, 22, double ? 80 : 20), aluminium)
  rail.position.set(0, y + H + 6, double ? 0 : z)
  const pole = mesh(new CylinderGeometry(8, 8, H, 14), aluminium)
  pole.position.set(0, y + H / 2, double ? 0 : -18)
  group.add(base, ...caps, ...feet, rail, pole)
}

/** A bar with its long edges rounded: the housing a banner comes out of. */
function capsuleBar(width: number, height: number, depth: number): BufferGeometry {
  const g = plate(depth, height, width, Math.min(height, depth) * 0.36)
  g.translate(0, 0, -width / 2)
  g.rotateY(Math.PI / 2)
  return g
}

function poster(group: Group, doc: ProductDoc, pictures: Pictures): void {
  const { width: W, height: H, build } = doc
  const paper = bare(doc)
  const back = doc.surfaces.back ? face(doc, pictures, 'back') : paper
  const [top, foot] = [curlCorner(W, H, build.onWall ? 0 : build.curl * 1.7, 1), curlCorner(W, H, build.onWall ? 0 : build.curl * 0.9, -1)]
  const bow = build.onWall ? 0 : build.curl * W * 0.28
  const bend = (x: number, y: number): readonly [number, number, number] => {
    const a = top(x, y)
    // the other corner is at the foot: turned over, curled and turned back
    const b = foot(a[0], H - a[1])
    return [b[0], H - b[1], a[2] + b[2] + bow * (1 - Math.cos((x / W) * Math.PI))]
  }
  group.add(dressed(sheet(W, H, Math.max(0.15, build.thickness), bend, 60, 80), [face(doc, pictures, 'front'), back, paper], 'front'))
}

function easel(group: Group, doc: ProductDoc, pictures: Pictures, tall: boolean): void {
  const { width: W, height: H, build } = doc
  const t = build.thickness
  const board = plainMaterial(paperOf(doc), 0.85)
  const lean = rad(tall ? 7 : 12)
  const panel = new Group()
  panel.add(dressed(plate(W, H, t, tall ? 0 : Math.min(8, build.corner)), [face(doc, pictures, 'front'), doc.surfaces.back ? face(doc, pictures, 'back') : board, board], 'front'))
  panel.rotation.x = -lean
  group.add(panel)
  if (!build.showParts) return
  // the foot behind: as long as reaches the ground from where it is hinged
  const hinge = H * (tall ? 0.72 : 0.78)
  const [hy, hz] = [hinge * Math.cos(lean), -hinge * Math.sin(lean)]
  const open = rad(Math.min(70, build.opening)) + 0.001
  const strutW = W * (tall ? 0.5 : 0.44)
  const strut = mesh(plate(strutW, hy / Math.cos(open), t), board)
  strut.position.set(0, -hy / Math.cos(open), -t)
  const arm = new Group()
  arm.add(strut)
  arm.rotation.x = open
  arm.position.set(0, hy, hz)
  group.add(arm)
  const lip = mesh(new BoxGeometry(W, t * 1.5, Math.max(16, W * 0.09)), board)
  lip.position.set(0, t * 0.75, Math.max(8, W * 0.045))
  if (!tall) group.add(lip)
}

/** Two bowed faces that meet at their edges, as a totem stands by itself. */
function totem(group: Group, doc: ProductDoc, pictures: Pictures): void {
  const { width: W, height: H, build } = doc
  const deep = W * (0.12 + build.opening / 260)
  const inside = bare(doc)
  const bow = (x: number, y: number): readonly [number, number, number] => [x, y, deep * Math.cos((x / W) * Math.PI)]
  for (const role of ['front', 'back'] as const) {
    const panel = dressed(sheet(W, H, build.thickness, bow, 36, 2), [face(doc, pictures, role), inside, inside], role)
    if (role === 'back') panel.rotation.y = Math.PI
    group.add(panel)
  }
}
