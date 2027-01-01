import { inputDef, nodeDef, outputDef } from './catalogue'
import { linkInto, outputType } from './graph'
import { convertValue, hexToLinear, hsvToRgb, isHexColor, luminance, rgbToHsv, srgbToLinear, type DataValue } from './sockets'
import type { CurveSet, GraphNode, MaterialGraph, NodeValue, RampStop, SocketRef, Vec3 } from './types'

/**
 * Constant folding: the value an input or output has everywhere on the
 * surface, when it has one. A value, an RGB, maths on them, a colour mix, a
 * ramp at a fixed factor — all fold; anything that reads the surface (a
 * texture, a coordinate, the geometry) does not, and gives `undefined`.
 *
 * This is what lets `reduceToPbr` hand an engine that only reads flat
 * parameters the colour a small graph actually makes, rather than the value
 * typed into a socket that a link has since replaced. Colours come out
 * linear, as three channels; vectors as three numbers; floats as numbers.
 */

type Values = Record<string, NodeValue>

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
const fract = (n: number) => n - Math.floor(n)
const safe = (n: number) => (Number.isFinite(n) ? n : 0)
const lerp = (a: number, b: number, t: number) => a * (1 - t) + b * t
const map3 = (v: Vec3, f: (c: number, i: number) => number): Vec3 => [safe(f(v[0], 0)), safe(f(v[1], 1)), safe(f(v[2], 2))]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const length = (a: Vec3) => Math.sqrt(dot(a, a))
const normalize = (a: Vec3): Vec3 => {
  const l = length(a)
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
const scale3 = (a: Vec3, s: number): Vec3 => map3(a, (c) => c * s)
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

function asNumber(value: DataValue | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function asVec(value: DataValue | undefined): Vec3 | undefined {
  return Array.isArray(value) ? value : undefined
}

/* ---------------- maths ---------------- */

function smoothMin(a: number, b: number, k: number): number {
  if (k === 0) return Math.min(a, b)
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * h * k * (1 / 6)
}

function wrap(value: number, max: number, min: number): number {
  const range = max - min
  return range !== 0 ? value - range * Math.floor((value - min) / range) : min
}

function fmod(a: number, b: number): number {
  return b !== 0 ? a % b : 0
}

export const MATH: Record<string, (a: number, b: number, c: number) => number> = {
  add: (a, b) => a + b,
  subtract: (a, b) => a - b,
  multiply: (a, b) => a * b,
  divide: (a, b) => (b !== 0 ? a / b : 0),
  multiplyAdd: (a, b, c) => a * b + c,
  power: (a, b) => (a >= 0 || Number.isInteger(b) ? a ** b : 0),
  logarithm: (a, b) => (a > 0 && b > 0 && b !== 1 ? Math.log(a) / Math.log(b) : 0),
  sqrt: (a) => (a > 0 ? Math.sqrt(a) : 0),
  inverseSqrt: (a) => (a > 0 ? 1 / Math.sqrt(a) : 0),
  absolute: (a) => Math.abs(a),
  exponent: (a) => Math.exp(a),
  minimum: (a, b) => Math.min(a, b),
  maximum: (a, b) => Math.max(a, b),
  lessThan: (a, b) => (a < b ? 1 : 0),
  greaterThan: (a, b) => (a > b ? 1 : 0),
  sign: (a) => Math.sign(a),
  compare: (a, b, c) => (Math.abs(a - b) <= Math.max(c, 1e-5) ? 1 : 0),
  smoothMin: (a, b, c) => smoothMin(a, b, c),
  smoothMax: (a, b, c) => -smoothMin(-a, -b, c),
  round: (a) => Math.floor(a + 0.5),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  truncate: (a) => Math.trunc(a),
  fraction: (a) => fract(a),
  truncatedModulo: (a, b) => fmod(a, b),
  flooredModulo: (a, b) => (b !== 0 ? a - Math.floor(a / b) * b : 0),
  wrap: (a, b, c) => wrap(a, b, c),
  snap: (a, b) => (b !== 0 ? Math.floor(a / b) * b : 0),
  pingPong: (a, b) => (b !== 0 ? Math.abs(fract((a - b) / (b * 2)) * b * 2 - b) : 0),
  sine: (a) => Math.sin(a),
  cosine: (a) => Math.cos(a),
  tangent: (a) => Math.tan(a),
  arcsine: (a) => (a >= -1 && a <= 1 ? Math.asin(a) : 0),
  arccosine: (a) => (a >= -1 && a <= 1 ? Math.acos(a) : 0),
  arctangent: (a) => Math.atan(a),
  arctan2: (a, b) => Math.atan2(a, b),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  radians: (a) => (a * Math.PI) / 180,
  degrees: (a) => (a * 180) / Math.PI,
}

function refract(i: Vec3, n: Vec3, eta: number): Vec3 {
  const d = dot(n, i)
  const k = 1 - eta * eta * (1 - d * d)
  return k < 0 ? [0, 0, 0] : map3(i, (c, j) => eta * c - (eta * d + Math.sqrt(k)) * n[j])
}

export function vectorMath(op: string, a: Vec3, b: Vec3, c: Vec3, s: number): { vector: Vec3; value: number } {
  const v = (vector: Vec3) => ({ vector, value: 0 })
  const f = (value: number) => ({ vector: [0, 0, 0] as Vec3, value: safe(value) })
  switch (op) {
    case 'add': return v(map3(a, (x, i) => x + b[i]))
    case 'subtract': return v(map3(a, (x, i) => x - b[i]))
    case 'multiply': return v(map3(a, (x, i) => x * b[i]))
    case 'divide': return v(map3(a, (x, i) => (b[i] !== 0 ? x / b[i] : 0)))
    case 'multiplyAdd': return v(map3(a, (x, i) => x * b[i] + c[i]))
    case 'cross': return v(cross(a, b))
    case 'project': {
      const bb = dot(b, b)
      return v(bb !== 0 ? scale3(b, dot(a, b) / bb) : [0, 0, 0])
    }
    case 'reflect': {
      const n = normalize(b)
      return v(map3(a, (x, i) => x - 2 * dot(n, a) * n[i]))
    }
    case 'refract': return v(refract(a, normalize(b), s))
    case 'faceforward': return v(dot(c, b) < 0 ? a : scale3(a, -1))
    case 'dot': return f(dot(a, b))
    case 'distance': return f(length(map3(a, (x, i) => x - b[i])))
    case 'length': return f(length(a))
    case 'scale': return v(scale3(a, s))
    case 'normalize': return v(normalize(a))
    case 'absolute': return v(map3(a, Math.abs))
    case 'power': return v(map3(a, (x, i) => MATH.power(x, b[i], 0)))
    case 'sign': return v(map3(a, Math.sign))
    case 'minimum': return v(map3(a, (x, i) => Math.min(x, b[i])))
    case 'maximum': return v(map3(a, (x, i) => Math.max(x, b[i])))
    case 'floor': return v(map3(a, Math.floor))
    case 'ceil': return v(map3(a, Math.ceil))
    case 'fraction': return v(map3(a, fract))
    case 'modulo': return v(map3(a, (x, i) => fmod(x, b[i])))
    case 'wrap': return v(map3(a, (x, i) => wrap(x, b[i], c[i])))
    case 'snap': return v(map3(a, (x, i) => (b[i] !== 0 ? Math.floor(x / b[i]) * b[i] : 0)))
    case 'sine': return v(map3(a, Math.sin))
    case 'cosine': return v(map3(a, Math.cos))
    case 'tangent': return v(map3(a, Math.tan))
    default: return v([0, 0, 0])
  }
}

/** Euler XYZ rotation (radians), applied X then Y then Z. */
export function rotateEuler(v: Vec3, r: Vec3): Vec3 {
  let [x, y, z] = v
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(r[0]), Math.sin(r[0]), Math.cos(r[1]), Math.sin(r[1]), Math.cos(r[2]), Math.sin(r[2])]
  ;[y, z] = [y * cx - z * sx, y * sx + z * cx]
  ;[x, z] = [x * cy + z * sy, -x * sy + z * cy]
  ;[x, y] = [x * cz - y * sz, x * sz + y * cz]
  return [x, y, z]
}

function inverseRotateEuler(v: Vec3, r: Vec3): Vec3 {
  let [x, y, z] = v
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(-r[0]), Math.sin(-r[0]), Math.cos(-r[1]), Math.sin(-r[1]), Math.cos(-r[2]), Math.sin(-r[2])]
  ;[x, y] = [x * cz - y * sz, x * sz + y * cz]
  ;[x, z] = [x * cy + z * sy, -x * sy + z * cy]
  ;[y, z] = [y * cx - z * sx, y * sx + z * cx]
  return [x, y, z]
}

export function mapping(type: string, v: Vec3, location: Vec3, rotation: Vec3, scale: Vec3): Vec3 {
  switch (type) {
    case 'texture':
      return map3(inverseRotateEuler(map3(v, (c, i) => c - location[i]), rotation), (c, i) => (scale[i] !== 0 ? c / scale[i] : 0))
    case 'vector':
      return rotateEuler(map3(v, (c, i) => c * scale[i]), rotation)
    case 'normal':
      return normalize(rotateEuler(map3(v, (c, i) => (scale[i] !== 0 ? c / scale[i] : 0)), rotation))
    default:
      return map3(rotateEuler(map3(v, (c, i) => c * scale[i]), rotation), (c, i) => c + location[i])
  }
}

/* ---------------- colour ---------------- */

/** Blend `b` over `a` by `t`, per the mix node's blend mode, in linear space. */
export function blend(mode: string, t: number, a: Vec3, b: Vec3): Vec3 {
  const m = 1 - t
  switch (mode) {
    case 'add': return map3(a, (x, i) => x + t * b[i])
    case 'multiply': return map3(a, (x, i) => x * (m + t * b[i]))
    case 'screen': return map3(a, (x, i) => 1 - (m + t * (1 - b[i])) * (1 - x))
    case 'overlay': return map3(a, (x, i) => (x < 0.5 ? x * (m + 2 * t * b[i]) : 1 - (m + 2 * t * (1 - b[i])) * (1 - x)))
    case 'subtract': return map3(a, (x, i) => x - t * b[i])
    case 'divide': return map3(a, (x, i) => (b[i] !== 0 ? m * x + (t * x) / b[i] : x))
    case 'difference': return map3(a, (x, i) => m * x + t * Math.abs(x - b[i]))
    case 'exclusion': return map3(a, (x, i) => Math.max(m * x + t * (x + b[i] - 2 * x * b[i]), 0))
    case 'darken': return map3(a, (x, i) => m * x + t * Math.min(x, b[i]))
    case 'lighten': return map3(a, (x, i) => m * x + t * Math.max(x, b[i]))
    case 'dodge':
      return map3(a, (x, i) => {
        if (x === 0) return 0
        const tmp = 1 - t * b[i]
        return tmp <= 0 ? 1 : Math.min(x / tmp, 1)
      })
    case 'burn':
      return map3(a, (x, i) => {
        const tmp = m + t * b[i]
        return tmp <= 0 ? 0 : clamp01(1 - (1 - x) / tmp)
      })
    case 'softLight':
      return map3(a, (x, i) => {
        const screen = 1 - (1 - b[i]) * (1 - x)
        return m * x + t * ((1 - x) * b[i] * x + x * screen)
      })
    case 'linearLight': return map3(a, (x, i) => (b[i] > 0.5 ? x + t * (2 * (b[i] - 0.5)) : x + t * (2 * b[i] - 1)))
    case 'hue':
    case 'saturation':
    case 'value':
    case 'color': {
      const ha = rgbToHsv(a)
      const hb = rgbToHsv(b)
      let target: Vec3
      if (mode === 'hue') target = hb[1] !== 0 ? hsvToRgb([hb[0], ha[1], ha[2]]) : a
      else if (mode === 'saturation') return ha[1] !== 0 ? hsvToRgb([ha[0], m * ha[1] + t * hb[1], ha[2]]) : a
      else if (mode === 'value') return hsvToRgb([ha[0], ha[1], m * ha[2] + t * hb[2]])
      else target = hb[1] !== 0 ? hsvToRgb([hb[0], hb[1], ha[2]]) : a
      return map3(a, (x, i) => lerp(x, target[i], t))
    }
    default: return map3(a, (x, i) => lerp(x, b[i], t))
  }
}

/** A colour ramp read at a factor: linear colour and alpha. */
export function sampleRamp(stops: readonly RampStop[], interpolation: string, at: number): { color: Vec3; alpha: number } {
  if (!stops.length) return { color: [0, 0, 0], alpha: 1 }
  const t = clamp01(at)
  const linear = (stop: RampStop) => ({ color: hexToLinear(stop.color), alpha: stop.alpha })
  if (t <= stops[0].position) return linear(stops[0])
  const last = stops[stops.length - 1]
  if (t >= last.position) return linear(last)
  let i = 0
  while (i < stops.length - 1 && stops[i + 1].position < t) i++
  const a = stops[i]
  const b = stops[i + 1]
  if (interpolation === 'constant') return linear(a)
  const span = b.position - a.position
  let f = span > 0 ? (t - a.position) / span : 0
  if (interpolation === 'ease') f = f * f * (3 - 2 * f)
  const ca = hexToLinear(a.color)
  const cb = hexToLinear(b.color)
  return { color: map3(ca, (x, j) => lerp(x, cb[j], f)), alpha: lerp(a.alpha, b.alpha, f) }
}

/**
 * A curve through its control points (28.16.12): monotone cubic, so it never
 * overshoots between two points; flat before the first and after the last.
 */
export function sampleCurve(points: readonly (readonly [number, number])[], x: number): number {
  const n = points.length
  if (!n) return x
  if (x <= points[0][0]) return points[0][1]
  if (x >= points[n - 1][0]) return points[n - 1][1]
  const slope = (i: number) => (points[i + 1][1] - points[i][1]) / Math.max(1e-6, points[i + 1][0] - points[i][0])
  const tangent = (i: number) => {
    if (i === 0) return slope(0)
    if (i === n - 1) return slope(n - 2)
    const [a, b] = [slope(i - 1), slope(i)]
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  let i = 0
  while (points[i + 1][0] < x) i++
  const h = Math.max(1e-6, points[i + 1][0] - points[i][0])
  const t = (x - points[i][0]) / h
  const [t2, t3] = [t * t, t * t * t]
  return (2 * t3 - 3 * t2 + 1) * points[i][1] + (t3 - 2 * t2 + t) * h * tangent(i) + (3 * t2 - 2 * t3) * points[i + 1][1] + (t3 - t2) * h * tangent(i + 1)
}

/** RGB curves on one value of each channel: the combined curve, then the channel's own. */
export function sampleCurves(curves: CurveSet, color: Vec3): Vec3 {
  return map3(color, (x, i) => sampleCurve([curves.r, curves.g, curves.b][i], sampleCurve(curves.c, x)))
}

/** The colour of a black body at a temperature (kelvin), linear. An approximation good to the eye. */
export function blackbody(kelvin: number): Vec3 {
  const t = Math.min(40000, Math.max(800, kelvin)) / 100
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  return [srgbToLinear(clamp01(r / 255)), srgbToLinear(clamp01(g / 255)), srgbToLinear(clamp01(b / 255))]
}

/* ---------------- the evaluator ---------------- */

/** An input's value: what is linked into it (converted to the input's type), or what it holds. */
export function evaluateInput(graph: MaterialGraph, nodeId: string, socket: string, seen: ReadonlySet<string> = new Set()): DataValue | undefined {
  const node = graph.nodes[nodeId]
  if (!node) return undefined
  const def = inputDef(node.type, socket)
  if (!def || def.type === 'shader') return undefined
  const link = linkInto(graph, { node: nodeId, socket })
  if (link) {
    const value = evaluateOutput(graph, link.from, seen)
    const from = outputType(graph, link.from)
    return value === undefined || !from ? undefined : convertValue(value, from, def.type)
  }
  if (def.implicit) return undefined
  return stored(node.values[socket] ?? def.default ?? null, def.type)
}

function stored(value: NodeValue, type: string): DataValue | undefined {
  if (type === 'float') return typeof value === 'number' ? value : undefined
  if (type === 'color') return isHexColor(value) ? hexToLinear(value) : undefined
  return Array.isArray(value) && value.length === 3 && value.every((c) => typeof c === 'number') ? (value as Vec3) : undefined
}

/** An output's value, when it is the same everywhere on the surface. */
export function evaluateOutput(graph: MaterialGraph, ref: SocketRef, seen: ReadonlySet<string> = new Set()): DataValue | undefined {
  const node = graph.nodes[ref.node]
  if (!node || seen.has(node.id)) return undefined
  const def = nodeDef(node.type)
  if (!def) return undefined
  if (def.passThrough) {
    const link = linkInto(graph, { node: node.id, socket: def.inputs[0].id })
    return link ? evaluateOutput(graph, link.from, new Set(seen).add(node.id)) : undefined
  }
  if (!outputDef(node.type, ref.socket)) return undefined
  const inner = new Set(seen).add(node.id)
  return fold(graph, node, ref.socket, inner)
}

function fold(graph: MaterialGraph, node: GraphNode, socket: string, seen: ReadonlySet<string>): DataValue | undefined {
  const v: Values = node.values
  const num = (id: string) => asNumber(evaluateInput(graph, node.id, id, seen))
  const vec = (id: string) => asVec(evaluateInput(graph, node.id, id, seen))
  const option = (id: string) => (typeof v[id] === 'string' ? (v[id] as string) : '')
  const flag = (id: string) => v[id] === true
  switch (node.type) {
    case 'value':
      return typeof v.value === 'number' ? v.value : undefined
    case 'rgb':
      return isHexColor(v.color) ? hexToLinear(v.color) : undefined
    case 'math': {
      const [a, b, c] = [num('a'), num('b'), num('c')]
      const op = MATH[option('operation')]
      if (a === undefined || b === undefined || c === undefined || !op) return undefined
      const result = safe(op(a, b, c))
      return flag('clamp') ? clamp01(result) : result
    }
    case 'mapRange': {
      const [value, fromMin, fromMax, toMin, toMax, steps] = ['value', 'fromMin', 'fromMax', 'toMin', 'toMax', 'steps'].map(num)
      if ([value, fromMin, fromMax, toMin, toMax, steps].some((n) => n === undefined)) return undefined
      const span = fromMax! - fromMin!
      let f = span !== 0 ? (value! - fromMin!) / span : 0
      const mode = option('interpolation')
      if (mode === 'stepped') f = steps! > 0 ? Math.floor(f * (steps! + 1)) / steps! : 0
      else if (mode === 'smoothstep') f = clamp01(f) * clamp01(f) * (3 - 2 * clamp01(f))
      else if (mode === 'smootherstep') {
        const x = clamp01(f)
        f = x * x * x * (x * (x * 6 - 15) + 10)
      }
      let result = toMin! + f * (toMax! - toMin!)
      if (flag('clamp') && (mode === 'linear' || mode === 'stepped')) result = Math.min(Math.max(result, Math.min(toMin!, toMax!)), Math.max(toMin!, toMax!))
      return safe(result)
    }
    case 'clamp': {
      const [value, min, max] = [num('value'), num('min'), num('max')]
      if (value === undefined || min === undefined || max === undefined) return undefined
      const [lo, hi] = option('clampType') === 'range' && min > max ? [max, min] : [min, max]
      return Math.min(Math.max(value, lo), hi)
    }
    case 'compare': {
      const [a, b, epsilon] = [num('a'), num('b'), num('epsilon')]
      if (a === undefined || b === undefined || epsilon === undefined) return undefined
      const near = Math.abs(a - b) <= Math.max(0, epsilon)
      const holds: Record<string, boolean> = {
        greaterThan: a > b,
        greaterEqual: a >= b || near,
        lessThan: a < b,
        lessEqual: a <= b || near,
        equal: near,
        notEqual: !near,
      }
      const result = holds[option('operation')]
      return result === undefined ? undefined : result ? 1 : 0
    }
    case 'vectorTransform': {
      // a space to itself is the identity; between spaces it depends on where the surface is
      const vector = vec('vector')
      return vector && option('from') === option('to') ? vector : undefined
    }
    case 'mixFloat': {
      const [fac, a, b] = [num('fac'), num('a'), num('b')]
      if (fac === undefined || a === undefined || b === undefined) return undefined
      return lerp(a, b, flag('clampFactor') ? clamp01(fac) : fac)
    }
    case 'mixVector': {
      const [fac, a, b] = [num('fac'), vec('a'), vec('b')]
      if (fac === undefined || !a || !b) return undefined
      const t = flag('clampFactor') ? clamp01(fac) : fac
      return map3(a, (x, i) => lerp(x, b[i], t))
    }
    case 'mixColor': {
      const [fac, a, b] = [num('fac'), vec('a'), vec('b')]
      if (fac === undefined || !a || !b) return undefined
      const result = blend(option('blend'), flag('clampFactor') ? clamp01(fac) : fac, a, b)
      return flag('clampResult') ? map3(result, clamp01) : result
    }
    case 'invert': {
      const [fac, color] = [num('fac'), vec('color')]
      if (fac === undefined || !color) return undefined
      return map3(color, (x) => lerp(x, 1 - x, fac))
    }
    case 'gamma': {
      const [color, gamma] = [vec('color'), num('gamma')]
      if (!color || gamma === undefined) return undefined
      return map3(color, (x) => (x > 0 ? x ** gamma : x))
    }
    case 'brightContrast': {
      const [color, bright, contrast] = [vec('color'), num('bright'), num('contrast')]
      if (!color || bright === undefined || contrast === undefined) return undefined
      const a = 1 + contrast
      const b = bright - contrast * 0.5
      return map3(color, (x) => Math.max(a * x + b, 0))
    }
    case 'hueSaturation': {
      const [hue, saturation, value, fac, color] = [num('hue'), num('saturation'), num('value'), num('fac'), vec('color')]
      if (hue === undefined || saturation === undefined || value === undefined || fac === undefined || !color) return undefined
      const hsv = rgbToHsv(color)
      const shifted = hsvToRgb([fract(hsv[0] + hue + 0.5), clamp01(hsv[1] * saturation), hsv[2] * value])
      return map3(color, (x, i) => lerp(x, shifted[i], fac))
    }
    case 'rgbToBw': {
      const color = vec('color')
      return color ? luminance(color) : undefined
    }
    case 'colorRamp': {
      const fac = num('fac')
      if (fac === undefined || !Array.isArray(v.ramp)) return undefined
      const sample = sampleRamp(v.ramp as RampStop[], option('interpolation'), fac)
      return socket === 'alpha' ? sample.alpha : sample.color
    }
    case 'rgbCurves': {
      const [fac, color] = [num('fac'), vec('color')]
      if (fac === undefined || !color || !v.curves) return undefined
      const curved = sampleCurves(v.curves as CurveSet, color)
      return map3(color, (x, i) => lerp(x, curved[i], fac))
    }
    case 'separateXyz':
    case 'separateRgb': {
      const value = vec(node.type === 'separateXyz' ? 'vector' : 'color')
      if (!value) return undefined
      return value[['x', 'r'].includes(socket) ? 0 : ['y', 'g'].includes(socket) ? 1 : 2]
    }
    case 'combineXyz':
    case 'combineRgb': {
      const ids = node.type === 'combineXyz' ? ['x', 'y', 'z'] : ['r', 'g', 'b']
      const parts = ids.map(num)
      return parts.every((p): p is number => p !== undefined) ? [parts[0], parts[1], parts[2]] : undefined
    }
    case 'separateHsv': {
      const color = vec('color')
      if (!color) return undefined
      return rgbToHsv(color)[socket === 'h' ? 0 : socket === 's' ? 1 : 2]
    }
    case 'combineHsv': {
      const parts = ['h', 's', 'v'].map(num)
      return parts.every((p): p is number => p !== undefined) ? hsvToRgb([parts[0], parts[1], parts[2]]) : undefined
    }
    case 'vectorMath': {
      const [a, b, c, s] = [vec('a'), vec('b'), vec('c'), num('scale')]
      if (!a || !b || !c || s === undefined) return undefined
      const result = vectorMath(option('operation'), a, b, c, s)
      return socket === 'value' ? result.value : result.vector
    }
    case 'mapping': {
      const [vector, location, rotation, scale] = [vec('vector'), vec('location'), vec('rotation'), vec('scale')]
      if (!vector || !location || !rotation || !scale) return undefined
      return mapping(option('mappingType'), vector, location, rotation, scale)
    }
    case 'blackbody': {
      const t = num('temperature')
      return t === undefined ? undefined : blackbody(t)
    }
    default:
      return undefined
  }
}
