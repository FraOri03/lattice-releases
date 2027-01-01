import * as TSL from 'three/tsl'

/**
 * The shader code of the material nodes (28.16.12): noise, cells, bricks,
 * colour maths, in TSL — three's shading language, which becomes WGSL on
 * WebGPU and GLSL on WebGL 2. Each function here is the GPU's side of what
 * `lib/studio3d/material/evaluate.ts` folds on the CPU, with the same formulas.
 *
 * TSL's own types describe nodes too loosely to check an expression built at
 * run time and too strictly to let one through, so a node is `N` here.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any

const { abs, acos, asin, atan, clamp, cos, cross, degrees, dot, exp, float, floor, Fn, fract, If, int, length, log, Loop, max, min, mix, mod, mx_noise_float, normalize, pow, radians, reflect, refract, select, sign, sin, smoothstep, sqrt, step, tan, vec2, vec3, vec4, ceil, trunc } = TSL as unknown as Record<string, N>

export const t = { abs, clamp, cos, cross, dot, exp, float, floor, Fn, fract, length, log, max, min, mix, mod, normalize, pow, select, sign, sin, smoothstep, sqrt, step, vec2, vec3, vec4 }

/** Division that gives 0 by 0, as the nodes' maths does. */
export const safeDiv = (a: N, b: N): N => select(b.equal(0), float(0), a.div(select(b.equal(0), float(1), b)))

/** One function on each of three channels. */
export const each = (f: (...channels: N[]) => N, ...vectors: N[]): N => vec3(f(...vectors.map((v) => v.x)), f(...vectors.map((v) => v.y)), f(...vectors.map((v) => v.z)))

const power = (a: N, b: N): N => {
  const whole = fract(b).equal(0)
  const odd = mod(abs(b), 2).equal(1)
  const p = pow(abs(a), b)
  return select(a.greaterThanEqual(0), p, select(whole, select(odd, p.negate(), p), float(0)))
}
const wrap = (value: N, hi: N, lo: N): N => {
  const range = hi.sub(lo)
  return select(range.equal(0), lo, value.sub(range.mul(floor(safeDiv(value.sub(lo), range)))))
}
const truncatedMod = (a: N, b: N): N => select(b.equal(0), float(0), a.sub(b.mul(trunc(safeDiv(a, b)))))
const smoothMin = (a: N, b: N, c: N): N => {
  const h = safeDiv(max(c.sub(abs(a.sub(b))), 0), c)
  return min(a, b).sub(h.mul(h).mul(h).mul(c).div(6))
}

export const MATH_NODES: Record<string, (a: N, b: N, c: N) => N> = {
  add: (a, b) => a.add(b),
  subtract: (a, b) => a.sub(b),
  multiply: (a, b) => a.mul(b),
  divide: (a, b) => safeDiv(a, b),
  multiplyAdd: (a, b, c) => a.mul(b).add(c),
  power: (a, b) => power(a, b),
  logarithm: (a, b) => select(a.greaterThan(0).and(b.greaterThan(0)).and(b.notEqual(1)), safeDiv(log(max(a, 1e-30)), log(max(b, 1e-30))), float(0)),
  sqrt: (a) => sqrt(max(a, 0)),
  inverseSqrt: (a) => select(a.greaterThan(0), float(1).div(sqrt(max(a, 1e-30))), float(0)),
  absolute: (a) => abs(a),
  exponent: (a) => exp(a),
  minimum: (a, b) => min(a, b),
  maximum: (a, b) => max(a, b),
  lessThan: (a, b) => select(a.lessThan(b), float(1), float(0)),
  greaterThan: (a, b) => select(a.greaterThan(b), float(1), float(0)),
  sign: (a) => sign(a),
  compare: (a, b, c) => select(abs(a.sub(b)).lessThanEqual(max(c, 1e-5)), float(1), float(0)),
  smoothMin,
  smoothMax: (a, b, c) => smoothMin(a.negate(), b.negate(), c).negate(),
  round: (a) => floor(a.add(0.5)),
  floor: (a) => floor(a),
  ceil: (a) => ceil(a),
  truncate: (a) => trunc(a),
  fraction: (a) => fract(a),
  truncatedModulo: truncatedMod,
  flooredModulo: (a, b) => a.sub(floor(safeDiv(a, b)).mul(b)).mul(select(b.equal(0), float(0), float(1))),
  wrap,
  snap: (a, b) => floor(safeDiv(a, b)).mul(b),
  pingPong: (a, b) => abs(fract(safeDiv(a.sub(b), b.mul(2))).mul(b).mul(2).sub(b)),
  sine: (a) => sin(a),
  cosine: (a) => cos(a),
  tangent: (a) => tan(a),
  arcsine: (a) => select(abs(a).lessThanEqual(1), asin(clamp(a, -1, 1)), float(0)),
  arccosine: (a) => select(abs(a).lessThanEqual(1), acos(clamp(a, -1, 1)), float(0)),
  arctangent: (a) => atan(a),
  arctan2: (a, b) => atan(a, b),
  sinh: (a) => exp(a).sub(exp(a.negate())).mul(0.5),
  cosh: (a) => exp(a).add(exp(a.negate())).mul(0.5),
  tanh: (a) => float(1).sub(exp(clamp(a, -20, 20).mul(-2))).div(float(1).add(exp(clamp(a, -20, 20).mul(-2)))),
  radians: (a) => radians(a),
  degrees: (a) => degrees(a),
}

const unit = (v: N): N => select(dot(v, v).greaterThan(0), v.div(max(length(v), 1e-20)), vec3(0))

export const VECTOR_NODES: Record<string, (a: N, b: N, c: N, s: N) => { vector?: N; value?: N }> = {
  add: (a, b) => ({ vector: a.add(b) }),
  subtract: (a, b) => ({ vector: a.sub(b) }),
  multiply: (a, b) => ({ vector: a.mul(b) }),
  divide: (a, b) => ({ vector: each(safeDiv, a, b) }),
  multiplyAdd: (a, b, c) => ({ vector: a.mul(b).add(c) }),
  cross: (a, b) => ({ vector: cross(a, b) }),
  project: (a, b) => ({ vector: b.mul(safeDiv(dot(a, b), dot(b, b))) }),
  reflect: (a, b) => ({ vector: reflect(a, unit(b)) }),
  refract: (a, b, _c, s) => ({ vector: refract(a, unit(b), s) }),
  faceforward: (a, b, c) => ({ vector: select(dot(c, b).lessThan(0), a, a.negate()) }),
  dot: (a, b) => ({ value: dot(a, b) }),
  distance: (a, b) => ({ value: length(a.sub(b)) }),
  length: (a) => ({ value: length(a) }),
  scale: (a, _b, _c, s) => ({ vector: a.mul(s) }),
  normalize: (a) => ({ vector: unit(a) }),
  absolute: (a) => ({ vector: abs(a) }),
  power: (a, b) => ({ vector: each(power, a, b) }),
  sign: (a) => ({ vector: sign(a) }),
  minimum: (a, b) => ({ vector: min(a, b) }),
  maximum: (a, b) => ({ vector: max(a, b) }),
  floor: (a) => ({ vector: floor(a) }),
  ceil: (a) => ({ vector: ceil(a) }),
  fraction: (a) => ({ vector: fract(a) }),
  modulo: (a, b) => ({ vector: each(truncatedMod, a, b) }),
  wrap: (a, b, c) => ({ vector: each(wrap, a, b, c) }),
  snap: (a, b) => ({ vector: each((x, y) => floor(safeDiv(x, y)).mul(y), a, b) }),
  sine: (a) => ({ vector: sin(a) }),
  cosine: (a) => ({ vector: cos(a) }),
  tangent: (a) => ({ vector: tan(a) }),
}

/* ---------------- rotation ---------------- */

const turn2 = (a: N, b: N, angle: N): [N, N] => [a.mul(cos(angle)).sub(b.mul(sin(angle))), a.mul(sin(angle)).add(b.mul(cos(angle)))]

/** Euler XYZ, X first, as `rotateEuler` on the CPU. */
export function rotateEuler(v: N, r: N): N {
  const [y1, z1] = turn2(v.y, v.z, r.x)
  const [z2, x2] = turn2(z1, v.x, r.y)
  const [x3, y3] = turn2(x2, y1, r.z)
  return vec3(x3, y3, z2)
}

export function inverseRotateEuler(v: N, r: N): N {
  const [x1, y1] = turn2(v.x, v.y, r.z.negate())
  const [z2, x2] = turn2(v.z, x1, r.y.negate())
  const [y3, z3] = turn2(y1, z2, r.x.negate())
  return vec3(x2, y3, z3)
}

export function rotateAxis(v: N, axis: N, angle: N): N {
  const k = unit(axis)
  return v.mul(cos(angle)).add(cross(k, v).mul(sin(angle))).add(k.mul(dot(k, v)).mul(float(1).sub(cos(angle))))
}

export function mapping(type: string, v: N, location: N, rotation: N, scale: N): N {
  if (type === 'texture') return each(safeDiv, inverseRotateEuler(v.sub(location), rotation), scale)
  if (type === 'vector') return rotateEuler(v.mul(scale), rotation)
  if (type === 'normal') return unit(rotateEuler(each(safeDiv, v, scale), rotation))
  return rotateEuler(v.mul(scale), rotation).add(location)
}

/* ---------------- colour ---------------- */

export const luminance = (c: N): N => dot(c, vec3(0.2126, 0.7152, 0.0722))

export const rgbToHsv: N = Fn(([c]: [N]) => {
  const K = vec4(0, -1 / 3, 2 / 3, -1)
  const p = mix(vec4(c.z, c.y, K.w, K.z), vec4(c.y, c.z, K.x, K.y), step(c.z, c.y))
  const q = mix(vec4(p.x, p.y, p.w, c.x), vec4(c.x, p.y, p.z, p.x), step(p.x, c.x))
  const d = q.x.sub(min(q.w, q.y))
  return vec3(abs(q.z.add(q.w.sub(q.y).div(d.mul(6).add(1e-10)))), d.div(q.x.add(1e-10)), q.x)
}).setLayout({ name: 'studioRgbToHsv', type: 'vec3', inputs: [{ name: 'c', type: 'vec3' }] })

export const hsvToRgb: N = Fn(([c]: [N]) => {
  const p = abs(fract(vec3(c.x, c.x, c.x).add(vec3(1, 2 / 3, 1 / 3))).mul(6).sub(3))
  return mix(vec3(1), clamp(p.sub(1), 0, 1), c.y).mul(c.z)
}).setLayout({ name: 'studioHsvToRgb', type: 'vec3', inputs: [{ name: 'c', type: 'vec3' }] })

/** `b` over `a` by `f`, per the mix node's mode: `blend` on the CPU. */
export function blendNode(mode: string, f: N, a: N, b: N): N {
  const m = float(1).sub(f)
  switch (mode) {
    case 'add': return a.add(b.mul(f))
    case 'multiply': return a.mul(b.mul(f).add(m))
    case 'screen': return vec3(1).sub(vec3(1).sub(b).mul(f).add(m).mul(vec3(1).sub(a)))
    case 'overlay': return each((x, y) => select(x.lessThan(0.5), x.mul(m.add(f.mul(y).mul(2))), float(1).sub(m.add(f.mul(2).mul(float(1).sub(y))).mul(float(1).sub(x)))), a, b)
    case 'subtract': return a.sub(b.mul(f))
    case 'divide': return each((x, y) => select(y.equal(0), x, m.mul(x).add(safeDiv(f.mul(x), y))), a, b)
    case 'difference': return a.mul(m).add(abs(a.sub(b)).mul(f))
    case 'exclusion': return max(a.mul(m).add(a.add(b).sub(a.mul(b).mul(2)).mul(f)), vec3(0))
    case 'darken': return a.mul(m).add(min(a, b).mul(f))
    case 'lighten': return a.mul(m).add(max(a, b).mul(f))
    case 'dodge':
      return each((x, y) => {
        const d = float(1).sub(f.mul(y))
        return select(x.equal(0), float(0), select(d.lessThanEqual(0), float(1), min(safeDiv(x, d), 1)))
      }, a, b)
    case 'burn':
      return each((x, y) => {
        const d = m.add(f.mul(y))
        return select(d.lessThanEqual(0), float(0), clamp(float(1).sub(safeDiv(float(1).sub(x), d)), 0, 1))
      }, a, b)
    case 'softLight':
      return each((x, y) => {
        const s = float(1).sub(float(1).sub(y).mul(float(1).sub(x)))
        return m.mul(x).add(f.mul(float(1).sub(x).mul(y).mul(x).add(x.mul(s))))
      }, a, b)
    case 'linearLight': return a.add(b.mul(2).sub(1).mul(f))
    case 'hue':
    case 'saturation':
    case 'value':
    case 'color': {
      const ha = rgbToHsv(a)
      const hb = rgbToHsv(b)
      if (mode === 'saturation') return select(ha.y.equal(0), a, hsvToRgb(vec3(ha.x, m.mul(ha.y).add(f.mul(hb.y)), ha.z)))
      if (mode === 'value') return hsvToRgb(vec3(ha.x, ha.y, m.mul(ha.z).add(f.mul(hb.z))))
      const target = mode === 'hue' ? hsvToRgb(vec3(hb.x, ha.y, ha.z)) : hsvToRgb(vec3(hb.x, hb.y, ha.z))
      return mix(a, select(hb.y.equal(0), a, target), f)
    }
    default: return mix(a, b, f)
  }
}

const toLinear = (c: N): N => select(c.lessThanEqual(0.04045), c.div(12.92), pow(max(c, 0).add(0.055).div(1.055), 2.4))

export function blackbodyNode(kelvin: N): N {
  const k = clamp(kelvin, 800, 40000).div(100)
  const hot = max(k.sub(60), 1)
  const r = select(k.lessThanEqual(66), float(255), pow(hot, -0.1332047592).mul(329.698727446))
  const g = select(k.lessThanEqual(66), log(k).mul(99.4708025861).sub(161.1195681661), pow(hot, -0.0755148492).mul(288.1221695283))
  const b = select(k.greaterThanEqual(66), float(255), select(k.lessThanEqual(19), float(0), log(max(k.sub(10), 1)).mul(138.5177312231).sub(305.0447927307)))
  return each((c) => toLinear(clamp(c.div(255), 0, 1)), vec3(r, g, b))
}

/* ---------------- procedural textures ---------------- */

// a function of the shader's own, called rather than written out at each use: `setLayout`

/** Three pseudo-random numbers in 0…1 from a point (Dave Hoskins's hash without sine). */
export const hash33: N = Fn(([p]: [N]) => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973)))
  const r = q.add(dot(q, q.yxz.add(33.33)))
  return fract(r.xxy.add(r.yxx).mul(r.zyx))
}).setLayout({ name: 'studioHash33', type: 'vec3', inputs: [{ name: 'p', type: 'vec3' }] })

/** Octaves of gradient noise at a point, about −1…1; a fractional detail fades its last octave in. */
export const fractalNoise: N = Fn(([point, detail, roughness, lacunarity]: N[]) => {
  const q = vec3(point).toVar()
  const sum = float(0).toVar()
  const amplitude = float(1).toVar()
  const total = float(0).toVar()
  const octaves = int(clamp(detail, 0, 15))
  Loop({ start: int(0), end: octaves, type: 'int', condition: '<=' }, () => {
    sum.addAssign(mx_noise_float(q).mul(amplitude))
    total.addAssign(amplitude)
    amplitude.mulAssign(roughness)
    q.mulAssign(lacunarity)
  })
  const whole = sum.div(total)
  const more = sum.add(mx_noise_float(q).mul(amplitude)).div(total.add(amplitude))
  return mix(whole, more, fract(clamp(detail, 0, 15)))
}).setLayout({
  name: 'studioFractalNoise',
  type: 'float',
  inputs: ['point', 'detail', 'roughness', 'lacunarity'].map((name, i) => ({ name, type: i ? 'float' : 'vec3' })),
})

/** A coordinate in as many dimensions as a texture has; the fourth slides through the third. */
export function dimensional(dimensions: string, p: N, w: N): N {
  if (dimensions === '1d') return vec3(w, 0, 0)
  if (dimensions === '2d') return vec3(p.x, p.y, 0)
  if (dimensions === '4d') return p.add(vec3(w.mul(0.7), w.mul(0.49), w.mul(1.31)))
  return p
}

function metricOf(metric: string, d: N, exponent: N): N {
  const a = abs(d)
  if (metric === 'manhattan') return a.x.add(a.y).add(a.z)
  if (metric === 'chebychev') return max(a.x, max(a.y, a.z))
  if (metric === 'minkowski') {
    const e = max(exponent, 0.05)
    return pow(pow(a.x, e).add(pow(a.y, e)).add(pow(a.z, e)), float(1).div(e))
  }
  return length(d)
}

/**
 * The nearest cell to a point (28.16.12): xyz the cell, w the distance the
 * feature asks for. The cell's point is `cell + jitter(cell)`.
 */
export function voronoiCell(feature: string, metric: string, dimensions: string, point: N, randomness: N, exponent: N): N {
  const flat = dimensions === '1d' ? vec3(1, 0, 0) : dimensions === '2d' ? vec3(1, 1, 0) : vec3(1)
  const range = (on: boolean, name: string) => ({ start: int(on ? -1 : 0), end: int(on ? 1 : 0), type: 'int', condition: '<=', name })
  const around = (body: (offset: N) => void) =>
    Loop(range(true, 'i'), range(dimensions !== '1d', 'j'), range(dimensions === '3d' || dimensions === '4d', 'k'), ({ i, j, k }: { i: N; j: N; k: N }) => {
      body(vec3(float(i), float(j), float(k)))
    })
  return Fn(() => {
    const p = vec3(point).mul(flat).toVar()
    const cell = floor(p).toVar()
    const local = p.sub(cell).toVar()
    const jitter = (c: N) => hash33(c).mul(randomness).mul(flat)
    const near = float(1e3).toVar()
    const second = float(1e3).toVar()
    const nearCell = vec3(0).toVar()
    const secondCell = vec3(0).toVar()
    const toNear = vec3(0).toVar()
    const smooth = float(0).toVar()
    around((offset) => {
      const to = offset.add(jitter(cell.add(offset))).sub(local).toVar()
      const d = metricOf(metric, to, exponent).toVar()
      if (feature === 'smoothF1') smooth.addAssign(exp(d.mul(-16)))
      If(d.lessThan(near), () => {
        second.assign(near)
        secondCell.assign(nearCell)
        near.assign(d)
        nearCell.assign(cell.add(offset))
        toNear.assign(to)
      }).ElseIf(d.lessThan(second), () => {
        second.assign(d)
        secondCell.assign(cell.add(offset))
      })
    })
    if (feature === 'f2') return vec4(secondCell, second)
    if (feature === 'smoothF1') return vec4(nearCell, max(log(max(smooth, 1e-9)).div(-16), 0))
    if (feature === 'distanceToEdge' || feature === 'nSphereRadius') {
      const edge = float(1e3).toVar()
      around((offset) => {
        const to = offset.add(jitter(cell.add(offset))).sub(local).toVar()
        const apart = to.sub(toNear).toVar()
        If(dot(apart, apart).greaterThan(1e-5), () => {
          edge.assign(min(edge, feature === 'distanceToEdge' ? dot(toNear.add(to).mul(0.5), normalize(apart)) : length(apart).mul(0.5)))
        })
      })
      return vec4(nearCell, edge)
    }
    return vec4(nearCell, near)
  })()
}

export interface BrickInputs {
  point: N
  color1: N
  color2: N
  mortar: N
  mortarSize: N
  mortarSmooth: N
  bias: N
  brickWidth: N
  rowHeight: N
  offset: N
  offsetFrequency: N
  squash: N
  squashFrequency: N
}

export function brick(b: BrickInputs): { color: N; fac: N } {
  const row = floor(b.point.y.div(b.rowHeight))
  const every = (frequency: N) => mod(row, max(floor(frequency), 1)).lessThan(0.5)
  const width = b.brickWidth.mul(select(every(b.squashFrequency), b.squash, float(1))).max(1e-3)
  const shift = select(every(b.offsetFrequency), width.mul(b.offset), float(0))
  const x0 = b.point.x.add(shift)
  const column = floor(x0.div(width))
  const x = x0.sub(column.mul(width))
  const y = b.point.y.sub(row.mul(b.rowHeight))
  const tint = clamp(hash33(vec3(column, row, 7)).x.add(b.bias), 0, 1)
  const edge = min(min(x, y), min(width.sub(x), b.rowHeight.sub(y)))
  const inMortar = clamp(safeDiv(float(1).sub(safeDiv(edge, b.mortarSize)), b.mortarSmooth), 0, 1)
  const soft = select(b.mortarSmooth.lessThanEqual(0), float(1), inMortar.mul(inMortar).mul(float(3).sub(inMortar.mul(2))))
  const fac = select(edge.greaterThanEqual(b.mortarSize), float(0), soft)
  return { color: mix(mix(b.color1, b.color2, tint), b.mortar, fac), fac }
}

export function gradient(type: string, p: N): N {
  const ball = max(float(1).sub(length(p)), 0)
  switch (type) {
    case 'quadratic': return max(p.x, 0).mul(max(p.x, 0))
    case 'easing': return smoothstep(0, 1, p.x)
    case 'diagonal': return p.x.add(p.y).mul(0.5)
    case 'spherical': return ball
    case 'quadraticSphere': return ball.mul(ball)
    case 'radial': return atan(p.y, p.x).div(Math.PI * 2).add(0.5)
    default: return p.x
  }
}

/** The Fresnel reflectance of a dielectric, seen at this cosine. */
export function fresnelDielectric(cosine: N, eta: N): N {
  const c = abs(cosine)
  const g2 = eta.mul(eta).sub(1).add(c.mul(c))
  const g = sqrt(max(g2, 0))
  const a = safeDiv(g.sub(c), g.add(c))
  const b = safeDiv(g.add(c).mul(c).sub(1), g.sub(c).mul(c).add(1))
  return select(g2.greaterThan(0), a.mul(a).mul(0.5).mul(b.mul(b).add(1)), float(1))
}

export { unit }
