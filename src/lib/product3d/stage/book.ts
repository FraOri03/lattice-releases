import { Box3, CatmullRomCurve3, CylinderGeometry, Group, Mesh, TubeGeometry, Vector3, type Material } from 'three'
import { pairsOf, restIn, type Leafing } from '../leafing'
import { blockThickness, isSheet, registerOn, type ProductDoc, type SurfaceLink, type ViewId } from '../model'
import { groundOf } from '../paper'
import { dressed, mesh, type Dress } from './mesh'
import { faceOf, keep, metal, paperMaterial, plainMaterial, platesOf, sheetsMaterial, spineMaterial, type Pictures } from './paint'
import { ribbon, sheet, type Profile } from './solids'

/**
 * A book (28.18), seen from its foot: a half that lies, a half that turns round
 * the spine, and what is in the air between them. The pages stand on the spine
 * and curve away from it, so the gutter, the slope of the fore-edge and the
 * height of either side come from how many sheets lie on each.
 *
 * What it is made of is how it moves. A case is board: its covers turn in one
 * piece round the groove, slowly. A soft cover bends like the heavy sheet it is.
 * A page bends the more the lighter it is, tip ahead in a hand and behind in the air.
 *
 * All is worked out for a book closed on its front, bound at its left. Bound at
 * the right, or closing on its back, is the same thing seen in a mirror.
 */

const rad = (deg: number) => (deg * Math.PI) / 180
const ease = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}
type Point = readonly [x: number, z: number]

/** Where the spine is, for a hand that takes hold of a page. Millimetres in the product's own space. */
export interface Spine {
  x: number
  width: number
  height: number
  /** Lying on a table: its height goes away from who looks. */
  flat: boolean
}

/**
 * The page that lies on the inside of a cover, at the first pair and at the
 * last: pasted down in a case, printed on the reverse of a soft cover. Millimetres.
 */
const PLY = 0.15

/** How much a sheet gives, 0–1: from its caliper, as a coated text paper and a board do. */
const give = (caliper: number): number => Math.min(1, Math.max(0.12, 1.25 - caliper / 330))

export function buildBook(doc: ProductDoc, view: ViewId, pictures: Pictures, leaf: Leafing | null, taken: ReadonlyMap<string, SurfaceLink> | null): Group {
  const { width: W, height: H, build, binding, rtl, inside } = doc
  const hard = binding === 'bind-case'
  const spiral = !!binding?.startsWith('bind-spiral')
  const flat = view === 'detail'
  const pairs = pairsOf(doc)
  const wanted = leaf ?? restIn(doc, view)
  // left open at pages that somebody has taken out since, it is closed on its back
  const at: Leafing = wanted.at > pairs + 1 ? { ...wanted, at: pairs + 1 } : wanted

  /* where it is */
  const closing = at.at > pairs
  const coverTurn = closing ? pairs + 1 - at.at : Math.min(1, at.at)
  const angle = coverTurn * at.ajar
  const open = angle / 180
  const [turned, inAir] = closing ? [pairs - 1, 0] : [Math.max(0, Math.floor(at.at - 1)), at.at > 1 ? (at.at - 1) % 1 : 0]
  const air = inAir > 0.0005 && inAir < 0.9995
  const mirror = rtl !== closing

  /* how thick it is */
  const cover = hard ? 2.6 : Math.max(0.35, build.coverCaliper / 1000)
  const over = hard ? 3 : 0
  const [py0, py1] = [over, H - over]
  const pageW = W - over
  const block = build.showParts ? Math.max(1.4, blockThickness(doc)) : 0.2
  const leaves = Math.max(1, pairs - 1)
  const share = (n: number) => (block * n) / leaves
  // closed on its back, all of it lies on the half that stays
  const lying = closing ? block : pairs === 1 ? block : block - share(turned + (air ? 1 : 0))
  const over2 = closing ? 0 : pairs === 1 ? 0 : share(turned)

  /* the spine, and what stands on it */
  const hinge = hard || spiral ? angle : angle * Math.pow(open, 1.5)
  const round = rad(90 + hinge / 2)
  const d: Point = [Math.cos(round), Math.sin(round)]
  const gap = spiral ? 2.4 : 0
  const base: Point = [0, cover]
  const far: Point = spiral ? [-gap * (1 - Math.cos(rad(angle))), cover + (block * (1 + Math.cos(rad(angle)))) / 2] : [d[0] * block, base[1] + d[1] * block]
  const lean = at.lean * Math.sin(Math.PI * open)

  /* a half: a line away from the spine, and heights over it */
  const steps = 44
  const span = (w: number) => Array.from({ length: steps + 1 }, (_, i) => w * Math.pow(i / steps, 1.7))
  interface Half {
    /** The point `s` from the spine, `h` over the cover. */
    at(s: number, h: number): Point
  }
  const stays: Half = {
    at: (s, h) => {
      const f = spiral ? 0 : bend(s, h)
      return [base[0] + s + d[0] * h * f, base[1] + h * (1 - f) + d[1] * h * f]
    },
  }
  const line = turningLine()
  const turns: Half = {
    at: (s, h) => {
      const [[x, z], a] = line(s)
      const [mx, mz] = [Math.sin(a), -Math.cos(a)]
      const f = spiral ? 0 : bend(s, h)
      return [x + h * (mx * (1 - f) - d[0] * f), z + h * (mz * (1 - f) - d[1] * f)]
    },
  }
  function bend(s: number, h: number): number {
    const reach = Math.max(5, h * 2.4 + W * 0.035)
    return s >= reach ? 0 : Math.pow(1 - s / reach, 2)
  }
  /** Where the turning cover's inner side is, from the hinge out, and which way it goes there. */
  function turningLine(): (s: number) => [Point, number] {
    const soft = Math.max(10, W * 0.24)
    const sway = hard ? 0 : spiral ? 10 : 22 * give(build.coverCaliper * 0.6)
    const direction = (s: number) => {
      const from = hard || spiral ? 1 : ease(s / soft)
      return rad(Math.min(180, Math.max(0, angle * (from + (1 - from) * Math.pow(open, 2.5)) + lean * sway * (2 * Math.min(1, s / W) - 1))))
    }
    const n = 120
    const points: [Point, number][] = [[far, direction(0)]]
    for (let i = 1; i <= n; i++) {
      const [[x, z]] = points[i - 1]
      const a = direction(((i - 0.5) / n) * W)
      points.push([[x + (Math.cos(a) * W) / n, z + (Math.sin(a) * W) / n], direction((i / n) * W)])
    }
    return (s) => {
      const t = Math.min(n - 1e-6, Math.max(0, (s / W) * n))
      const [i, f] = [Math.floor(t), t % 1]
      const [[p, a], [q, b]] = [points[i], points[i + 1]]
      return [[p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], a + (b - a) * f]
    }
  }

  /* what it is made of */
  const ground = groundOf(doc)
  const pages = groundOf(doc, 'insidePaper')
  const look = JSON.stringify([doc.fit, doc.simulate, doc.underprint, doc.finishings, doc.relief, W, H])
  const paint = (link: SurfaceLink | null | undefined, bare: boolean, half: 'lies' | 'turns' = 'lies', reverse = false): Dress => {
    const gutter = bare ? ((half === 'lies') !== mirror ? 'left' : 'right') : undefined
    const own = bare ? null : doc.surfaces.mask
    const ready = [link?.blobId, ...(link?.finishing ?? []).map((f) => f.blobId), own?.blobId].map((id) => (id && pictures(id) ? id : ''))
    const width = bare ? pageW : W
    const key = `face|${bare}|${reverse}|${gutter ?? ''}|${JSON.stringify([bare && !reverse ? pages : ground, bare ? '' : doc.finish, own && link && registerOn(own, link), ready])}|${look}`
    const [material, ...skins] = keep(key, () => {
      const mask = own && link === doc.surfaces.front && own.blobId && pictures(own.blobId)
      const face = faceOf(doc, {
        width,
        height: bare ? py1 - py0 : H,
        image: link?.blobId ? pictures(link.blobId) : null,
        sheet: isSheet(link),
        ground: bare && !reverse ? pages : ground,
        bare,
        reverse,
        gutter,
        plates: platesOf(doc, link, pictures),
        mask: mask ? { image: mask, on: registerOn(own, link) } : null,
        longest: bare ? 1536 : undefined,
      })
      return [face.material, ...face.skins]
    })
    return { material, skins }
  }
  const only = (name: string, make: () => Material): Material => keep(`${name}|${JSON.stringify([ground, pages, W, H])}`, () => [make()])[0]
  const page = (view: string | null | undefined): SurfaceLink | null => (view ? (doc.insideShown.find((l) => l?.view === view && l.blobId) ?? taken?.get(view) ?? null) : null)
  const leafOf = (i: number) => (build.showParts ? page(inside?.pages[i]?.view) : null)
  const edges = only('edges', () => sheetsMaterial(pages.color))
  // the inside of a case is lined with a sheet of the pages; that of a soft cover is its own reverse
  const lining = only(hard ? 'endpaper' : 'reverse', () => paperMaterial(hard ? pages : ground, W, H))
  // printed in one piece with the covers, and on a case turned in over the edges of its boards
  const cloth = keep(`spine|${mirror}|${JSON.stringify([ground, doc.finish, doc.simulate, doc.underprint, doc.surfaces.front?.blobId && pictures(doc.surfaces.front.blobId) ? doc.surfaces.front.blobId : ''])}`, () => [spineMaterial(doc, doc.surfaces.front?.blobId ? pictures(doc.surfaces.front.blobId) : null, rtl)])[0]
  const turnedIn = hard ? cloth : lining
  const thin = only('sheet', () => paperMaterial(pages))

  const group = new Group()
  const add = (o: Mesh) => group.add(o)
  // which cover is which: closing, the back is the one that turns
  const [lies, moves] = closing ? (['front', 'back'] as const) : (['back', 'front'] as const)
  const groove = (s: number) => (hard ? 0.9 * Math.exp(-(((s - 7) / 2.4) ** 2)) : 0)

  /* the half that lies */
  const under = span(W)
  add(dressed(ribbon(under.map((s) => [s, base[1]]), under.map((s) => [s, groove(s)]), 0, H, mirror), [lining, paint(doc.surfaces[lies], false), turnedIn], lies))
  const heap = (half: Half, h: number, dress: Dress, face: 0 | 1) => {
    if (h < 0.02) return
    // pages turned back on the spine come out shorter, sheet by sheet
    const short = h * open * 0.55
    const [top, foot]: [Profile, Profile] = [span(pageW - short).map((s) => half.at(s, h)), span(pageW).map((s) => half.at(s, 0))]
    add(dressed(face === 0 ? ribbon(top, foot, py0, py1, mirror) : ribbon(foot, top, py0, py1, mirror), face === 0 ? [dress, thin, edges] : [thin, dress, edges], 'inside'))
  }
  const bare = paint(null, true)
  const lyingPage = closing ? leafOf(2 * (pairs - 1)) : leafOf(2 * (turned + (air ? 1 : 0)) + 1)
  const shows = angle > 0.5 && lyingPage
  if (shows && lying < PLY) heap(stays, PLY, paint(lyingPage, true, 'lies', !hard), 0)
  else heap(stays, lying, shows ? paint(lyingPage, true) : bare, 0)

  /* the half that turns */
  const outline = span(W)
  const outer = outline.map((s): Point => {
    const [[x, z], a] = line(s)
    const t = cover - groove(s)
    return [x - Math.sin(a) * t, z + Math.cos(a) * t]
  })
  const turnedPage = leafOf(closing ? 2 * pairs - 1 : 2 * turned)
  if (over2 >= PLY) heap(turns, over2, paint(turnedPage, true, 'turns'), 1)
  else if (angle > 0.5 && turnedPage) heap(turns, PLY, paint(turnedPage, true, 'turns', !hard), 1)
  add(dressed(ribbon(outer, outline.map((s) => line(s)[0]), 0, H, mirror), [paint(doc.surfaces[moves], false), lining, turnedIn], moves))

  /* the page in the air */
  if (air) {
    const lift = give(build.insideCaliper) * (spiral ? 0.8 : 1)
    const [top, back] = [2 * turned + 1, 2 * turned + 2].map((i) => leafOf(i))
    const caliper = Math.max(0.1, build.insideCaliper / 1000)
    const floor = reachOf(stays, lying)
    const wall = angle > 179 ? reachOf(turns, over2) : null
    const columns = 40
    const rows = 22
    const profile = (v: number) => {
      const p = Math.min(1, Math.max(0, inAir + at.corner * 0.17 * (v - 0.5) * Math.sin(Math.PI * inAir)))
      const sway = 74 * lift * at.lean * Math.sin(Math.PI * p)
      const root: Point = spiral ? [-gap * (1 - Math.cos(rad(angle * p))), base[1] + lying + (far[1] + 0 - base[1] - lying) * p] : [base[0] + d[0] * lying, base[1] + d[1] * lying]
      const out: Point[] = [root]
      let [x, z] = root
      for (let i = 1; i <= columns + 1; i++) {
        const u = (i - 0.5) / columns
        const a = rad(Math.min(angle, Math.max(0, angle * p + sway * (1.7 * Math.pow(u, 1.25) - 0.8))))
        x += (Math.cos(a) * pageW) / columns
        z += (Math.sin(a) * pageW) / columns
        // it rests on what is under it, on either side
        const rest = Math.max(floor(x), wall ? wall(x) : -Infinity) + caliper
        if (z < rest) z = rest
        out.push([x, z])
      }
      return out
    }
    const lines = Array.from({ length: rows + 2 }, (_, j) => profile(j / rows))
    const height = py1 - py0
    const g = sheet(
      pageW,
      height,
      caliper,
      (x, y) => {
        const [px, pz] = lines[Math.round((y / height) * rows)][Math.round((x / pageW + 0.5) * columns)]
        return [px, y, pz]
      },
      columns,
      rows,
      mirror,
    )
    g.translate(0, py0, 0)
    add(dressed(g, [top ? paint(top, true) : bare, paint(back, true, 'turns'), thin], 'inside'))
  }

  /* what holds it */
  if (spiral) add(coil(-gap, H, cover + block / 2, block + cover * 2, open))
  else {
    const spare = (1 - open) * cover
    const out: Point = [-d[1], d[0]]
    const deep = hard ? 2.4 : cover
    const stapled = binding?.startsWith('bind-staple')
    // a cover folded round few sheets is round; one glued to a block is square
    const bulge = (hard ? Math.min(6, block * 0.2) : stapled ? block * 0.45 : 0) * (1 - open * 0.85)
    const arc = (depth: number): Profile =>
      Array.from({ length: 13 }, (_, i) => {
        const t = -spare + (i / 12) * (block + spare * 2)
        const r = depth + (depth ? Math.sin((i / 12) * Math.PI) * bulge : 0)
        return [base[0] + d[0] * t + out[0] * r, base[1] + d[1] * t + out[1] * r]
      })
    add(dressed(ribbon(arc(deep), arc(0), 0, H, mirror), [cloth, lining, turnedIn], 'support'))
    const middle = (depth: number): Point => [base[0] + (d[0] * block) / 2 + out[0] * depth, base[1] + (d[1] * block) / 2 + out[1] * depth]
    const side = mirror ? -1 : 1
    if (stapled) for (const y of [0.24, 0.76]) add(staple(middle(deep + bulge + 0.25), side, H * y))
    if (binding === 'bind-sewn') for (const m of stitches(H, [0.3, 0.7].map((t) => [base[0] + d[0] * block * t + out[0] * (deep + 0.2), base[1] + d[1] * block * t + out[1] * (deep + 0.2)] as const), side)) add(m)
  }

  /* where it stands: closed, its cover is in the middle; open, its spine is */
  const side = mirror ? -1 : 1
  const middle = ease(open)
  const shift = side * (-W / 2 + (W / 2 + block / 2) * middle)
  const spine: Spine = { x: shift - (side * block * middle) / 2, width: W, height: H, flat }
  const half = W / 2 + (W / 2 + block / 2) * middle
  const deep = cover * 2 + block + W * 0.45 * Math.sin(Math.PI * open)
  // the frame it is seen in does not follow a page about
  const box = new Box3(new Vector3(-half - cover, 0, spiral ? -4 : 0), new Vector3(half + cover, H, deep))
  const inner = new Group()
  for (const child of [...group.children]) inner.add(child)
  inner.position.x = shift
  group.add(inner)
  if (flat) lay(group, box, spiral ? 5 : 0)
  group.userData.box = box
  group.userData.spine = spine
  return group

  /** How high a half stands at a place across. */
  function reachOf(half: Half, h: number): (x: number) => number {
    const top = span(pageW).map((s) => half.at(s, h))
    const rising = top[top.length - 1][0] > top[0][0] ? top : [...top].reverse()
    return (x) => {
      if (x < rising[0][0] || x > rising[rising.length - 1][0]) return -Infinity
      let i = 1
      while (i < rising.length - 1 && rising[i][0] < x) i++
      const [a, b] = [rising[i - 1], rising[i]]
      const t = b[0] > a[0] ? (x - a[0]) / (b[0] - a[0]) : 0
      return a[1] + (b[1] - a[1]) * t
    }
  }
}

/** On its back, on the table. */
function lay(group: Group, box: Box3, lift: number): void {
  const inner = new Group()
  inner.add(...group.children)
  inner.rotation.x = -Math.PI / 2
  inner.position.y = lift
  group.add(inner)
  inner.updateMatrixWorld(true)
  box.applyMatrix4(inner.matrix)
}

function staple([x, z]: Point, side: number, y: number): Mesh {
  const m = mesh(new CylinderGeometry(0.55, 0.55, 13, 10), keep('metal', () => [metal()])[0])
  m.position.set(x * side, y, z)
  return m
}

function stitches(H: number, places: readonly Point[], side: number): Mesh[] {
  const thread = keep('thread', () => [plainMaterial('#efe6d2', 0.9)])[0]
  const [n, length] = [5, H * 0.055]
  return places.flatMap(([x, z]) =>
    Array.from({ length: n }, (_, i) => {
      const m = mesh(new CylinderGeometry(0.4, 0.4, length, 8), thread)
      m.position.set(x * side, H * (0.14 + (0.72 * i) / (n - 1)), z)
      return m
    }),
  )
}

/** The wire of a spiral: round both halves, wide enough for the pages to go over. */
function coil(x: number, H: number, z: number, total: number, open: number): Mesh {
  const r = Math.max(5.6, total / 2 + 2.6)
  const turns = Math.max(8, Math.round(H / 8.5))
  const points: Vector3[] = []
  for (let i = 0; i <= turns * 14; i++) {
    const a = (i / 14) * Math.PI * 2
    points.push(new Vector3(x + Math.cos(a) * r, 6 + ((H - 12) * i) / (turns * 14), z + Math.sin(a) * r * (1 - open * 0.1)))
  }
  return mesh(new TubeGeometry(new CatmullRomCurve3(points), turns * 28, 0.62, 7), keep('metal', () => [metal()])[0])
}
