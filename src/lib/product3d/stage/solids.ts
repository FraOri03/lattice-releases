import { BufferAttribute, BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from 'three'

/**
 * The few solids every product is made of (28.18), in millimetres: a ribbon
 * (a cover, a block of pages, a banner), a plate (a card, a backing) and a sheet
 * that can bend. Each has its faces in groups, so that the artwork goes on one
 * and the paper on the others: 0 the face, 1 the reverse, 2 the edges.
 */

class Builder {
  private readonly position: number[] = []
  private readonly uv: number[] = []
  private readonly faces: number[][] = [[], [], []]

  point(x: number, y: number, z: number, u: number, v: number): number {
    this.position.push(x, y, z)
    this.uv.push(u, v)
    return this.position.length / 3 - 1
  }

  triangle(group: 0 | 1 | 2, a: number, b: number, c: number): void {
    this.faces[group].push(a, b, c)
  }

  quad(group: 0 | 1 | 2, a: number, b: number, c: number, d: number): void {
    this.faces[group].push(a, b, c, a, c, d)
  }

  /** `mirror`: the same thing for a book bound on the right. */
  done(mirror = false): BufferGeometry {
    const g = new BufferGeometry()
    const position = mirror ? this.position.map((v, i) => (i % 3 === 0 ? -v : v)) : this.position
    const uv = mirror ? this.uv.map((v, i) => (i % 2 === 0 ? 1 - v : v)) : this.uv
    g.setAttribute('position', new Float32BufferAttribute(position, 3))
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    const index: number[] = []
    this.faces.forEach((list, i) => {
      g.addGroup(index.length, list.length, i)
      for (let k = 0; k < list.length; k += 3) index.push(list[k], list[k + (mirror ? 2 : 1)], list[k + (mirror ? 1 : 2)])
    })
    g.setIndex(new BufferAttribute(new Uint32Array(index), 1))
    g.computeVertexNormals()
    return g
  }
}

export type Profile = readonly (readonly [x: number, z: number])[]

/**
 * What lies between two lines seen from above, as tall as it is: `outer` is the
 * face, looking along +z when it runs along +x, `inner` the reverse. The u of
 * the face follows the line, from 0 to 1.
 */
export function ribbon(outer: Profile, inner: Profile, y0: number, y1: number, mirror = false): BufferGeometry {
  const b = new Builder()
  const n = outer.length
  const along = (line: Profile) => {
    const at = [0]
    for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
    return at.map((v) => (at[n - 1] ? v / at[n - 1] : 0))
  }
  const side = (line: Profile, group: 0 | 1) => {
    const u = along(line)
    const ids = line.map(([x, z], i) => [b.point(x, y0, z, group ? 1 - u[i] : u[i], 0), b.point(x, y1, z, group ? 1 - u[i] : u[i], 1)])
    for (let i = 0; i + 1 < n; i++) {
      const [[a, d], [c, e]] = [ids[i], ids[i + 1]]
      if (group === 0) b.quad(0, a, c, e, d)
      else b.quad(1, c, a, d, e)
    }
  }
  side(outer, 0)
  side(inner, 1)
  // top and bottom: u runs through the thickness, so that a block of pages shows its sheets
  for (const [y, up] of [[y1, true], [y0, false]] as const) {
    const ids = outer.map(([x, z], i) => [b.point(x, y, z, 1, i / n), b.point(inner[i][0], y, inner[i][1], 0, i / n)])
    for (let i = 0; i + 1 < n; i++) {
      const [[a, d], [c, e]] = [ids[i], ids[i + 1]]
      if (up) b.quad(2, a, c, e, d)
      else b.quad(2, c, a, d, e)
    }
  }
  for (const [i, end] of [[0, false], [n - 1, true]] as const) {
    const [ox, oz] = outer[i]
    const [ix, iz] = inner[i]
    const [p, q, r, s] = [b.point(ox, y0, oz, 1, 0), b.point(ix, y0, iz, 0, 0), b.point(ix, y1, iz, 0, 1), b.point(ox, y1, oz, 1, 1)]
    if (end) b.quad(2, p, q, r, s)
    else b.quad(2, q, p, s, r)
  }
  return b.done(mirror)
}

/** A straight-edged or rounded piece, `depth` thick, its face at z = `depth`, standing on y = 0. */
export function plate(width: number, height: number, depth: number, radius = 0): BufferGeometry {
  const b = new Builder()
  const r = Math.min(radius, width / 2, height / 2)
  const outline: [number, number][] = []
  const steps = r > 0.01 ? 10 : 0
  for (const [cx, cy, from] of [[width / 2 - r, r, -90], [width / 2 - r, height - r, 0], [-width / 2 + r, height - r, 90], [-width / 2 + r, r, 180]] as const) {
    for (let i = 0; i <= steps; i++) {
      const a = ((from + (steps ? (90 * i) / steps : 0)) * Math.PI) / 180
      outline.push(steps ? [cx + Math.cos(a) * r, cy + Math.sin(a) * r] : [cx, cy])
    }
  }
  const faces = ShapeUtils.triangulateShape(outline.map(([x, y]) => new Vector2(x, y)), [])
  const u = (x: number) => x / width + 0.5
  const front = outline.map(([x, y]) => b.point(x, y, depth, u(x), y / height))
  const back = outline.map(([x, y]) => b.point(x, y, 0, 1 - u(x), y / height))
  for (const [i, j, k] of faces) {
    b.triangle(0, front[i], front[j], front[k])
    b.triangle(1, back[i], back[k], back[j])
  }
  outline.forEach(([x, y], i) => {
    const [x2, y2] = outline[(i + 1) % outline.length]
    b.quad(2, b.point(x, y, 0, 0, 0), b.point(x2, y2, 0, 0, 1), b.point(x2, y2, depth, 1, 1), b.point(x, y, depth, 1, 0))
  })
  return b.done()
}

/** A sheet of `columns` by `rows`, each point moved by `bend`; the reverse is a hair behind the face. `mirror`: as for a ribbon. */
export function sheet(width: number, height: number, thickness: number, bend: (x: number, y: number) => readonly [number, number, number], columns = 40, rows = 56, mirror = false): BufferGeometry {
  const b = new Builder()
  const at = (i: number, j: number) => [(i / columns - 0.5) * width, (j / rows) * height] as const
  const face: number[][] = []
  const reverse: number[][] = []
  for (let j = 0; j <= rows; j++) {
    face.push([])
    reverse.push([])
    for (let i = 0; i <= columns; i++) {
      const [x, y] = at(i, j)
      const p = bend(x, y)
      // which way the sheet looks here: from how it bends a little further on
      const px = bend(x + width / columns, y)
      const py = bend(x, y + height / rows)
      const [ax, ay, az] = [px[0] - p[0], px[1] - p[1], px[2] - p[2]]
      const [bx, by, bz] = [py[0] - p[0], py[1] - p[1], py[2] - p[2]]
      const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
      const size = Math.hypot(n[0], n[1], n[2]) || 1
      const [nx, ny, nz] = n.map((v) => (v / size) * thickness)
      face[j].push(b.point(p[0], p[1], p[2], i / columns, j / rows))
      reverse[j].push(b.point(p[0] - nx, p[1] - ny, p[2] - nz, 1 - i / columns, j / rows))
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      b.quad(0, face[j][i], face[j][i + 1], face[j + 1][i + 1], face[j + 1][i])
      b.quad(1, reverse[j][i + 1], reverse[j][i], reverse[j + 1][i], reverse[j + 1][i + 1])
    }
  }
  return b.done(mirror)
}

/** Turn up the corner of a sheet beyond a line across it, round a roll of `radius`. */
export function curlCorner(width: number, height: number, amount: number, corner: 1 | -1 = 1) {
  // measured from the opposite corner, along the diagonal of a square
  const d = Math.SQRT1_2
  const from = (width / 2 + height) * d - amount * Math.min(width, height) * 0.95
  const radius = Math.max(2, Math.min(width, height) * (0.1 + amount * 0.18))
  return (x: number, y: number): readonly [number, number, number] => {
    const t = (x * corner + y) * d - from
    if (amount <= 0 || t <= 0) return [x, y, 0]
    const angle = Math.min(t / radius, Math.PI * 0.92)
    const rest = t - angle * radius
    const run = radius * Math.sin(angle) + rest * Math.cos(angle)
    const rise = radius * (1 - Math.cos(angle)) + rest * Math.sin(angle)
    return [x + (run - t) * d * corner, y + (run - t) * d, rise]
  }
}
