import { D50_WHITE, fromXyzD50, labToXyz, toXyzD50, xyzToLab } from './color'

/**
 * ICC profiles (26.11) — reading them, and moving colour through them. One
 * implementation for every environment (25.5): a drawing's CMYK, a raster's
 * proof and a layout's output intent are the same arithmetic.
 *
 * ## What is read
 *
 * Version 2 and version 4 profiles of the classes that describe a device —
 * input, display, output and colour space — for RGB, CMYK and grey devices,
 * with either connection space (XYZ or Lab). Every way a profile can say how
 * a device maps to the connection space is read:
 *
 * - **matrix and tone curves** (`rXYZ`… with `rTRC`…), the shape of most
 *   display and RGB working-space profiles, and a grey profile's `kTRC`;
 * - **lookup tables** — `mft1` and `mft2` (version 2) and `mAB ` / `mBA `
 *   (version 4): curves, a matrix and a multi-dimensional grid, which is how
 *   every printing profile describes its inks;
 * - curves as `curv` (identity, a gamma or a table) and `para` (the five
 *   parametric forms).
 *
 * Device links, abstract and named-colour profiles are refused, by name: they
 * are not descriptions of a device a document can be in.
 *
 * ## Rendering intents
 *
 * A profile's tables are per intent — `A2B0`/`B2A0` perceptual, `A2B1`/`B2A1`
 * colorimetric, `A2B2`/`B2A2` saturation — and a profile that lacks one falls
 * back to its perceptual table, then to its matrix, as the specification
 * says. **Absolute colorimetric** is the colorimetric table with the media
 * white restored: paper is simulated rather than mapped to white. **Black
 * point compensation** (Adobe's, as every CMM implements it) scales the
 * connection space so the source's black lands on the destination's, for the
 * relative colorimetric intent and for perceptual between version 2 profiles,
 * where the tables do not already do it.
 *
 * Everything here works in floating point, in D50 XYZ; nothing is quantised
 * to eight bits on the way through. A table is interpolated multilinearly.
 */

export type RenderingIntent = 'perceptual' | 'relative' | 'saturation' | 'absolute'

export const RENDERING_INTENTS: readonly RenderingIntent[] = ['perceptual', 'relative', 'saturation', 'absolute']

export type IccSpace = 'RGB' | 'CMYK' | 'GRAY'
export type IccClass = 'input' | 'display' | 'output' | 'colorspace'

/** The ICC D50, as profiles encode it: the white of the profile connection space. */
export const ICC_D50: readonly number[] = [0.9642, 1, 0.8249]

/** Black of the version 4 perceptual reference medium, D50 XYZ. */
const PERCEPTUAL_BLACK: readonly number[] = [0.00336, 0.0034731, 0.00287]

/** One step of a transform: numbers in, numbers out. */
export type Stage = (v: readonly number[]) => number[]

export interface IccProfile {
  /** The profile's own description, as it names itself. */
  name: string
  copyright: string
  /** 2.1, 4.3 … */
  version: number
  deviceClass: IccClass
  space: IccSpace
  /** Device channels: 3, 4 or 1. */
  channels: number
  pcs: 'XYZ' | 'LAB'
  /** The media white, D50 XYZ — what absolute colorimetric restores. */
  mediaWhite: readonly number[]
  /** The intents it has device-to-connection tables for, besides its fallbacks. */
  intents: readonly RenderingIntent[]
  /** True for the profiles this build computes (sRGB, Display P3, grey) rather than reads. */
  builtIn?: boolean
  /** Described by a matrix and curves (or a grey curve) alone: one mapping, whatever the intent. */
  matrixShaper?: boolean
  /** Device values, 0..1, to D50 XYZ, media-relative. Null when the profile cannot go that way. */
  toXyz(intent: RenderingIntent): Stage | null
  /** D50 XYZ, media-relative, to device values clamped to 0..1. */
  fromXyz(intent: RenderingIntent): Stage | null
}

export type IccRefusal = 'short' | 'signature' | 'class' | 'space' | 'pcs' | 'tags' | 'damaged'

export type IccParse = { ok: true; profile: IccProfile } | { ok: false; reason: IccRefusal }

/* ------------------------------------------------------------------ */
/* Curves                                                              */
/* ------------------------------------------------------------------ */

interface Curve {
  f: (x: number) => number
  inv: (y: number) => number
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x)

const IDENTITY: Curve = { f: clamp01, inv: clamp01 }

/** Invert a monotonic function on 0..1: bracket on a coarse table, then bisect on the function itself. */
function inverter(f: (x: number) => number): (y: number) => number {
  const N = 256
  const table = new Float64Array(N + 1)
  for (let i = 0; i <= N; i++) table[i] = f(i / N)
  const rising = table[N] >= table[0]
  return (y: number) => {
    if (rising ? y <= table[0] : y >= table[0]) return 0
    if (rising ? y >= table[N] : y <= table[N]) return 1
    let lo = 0
    let hi = N
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (rising ? table[mid] <= y : table[mid] >= y) lo = mid
      else hi = mid
    }
    let a = lo / N
    let b = hi / N
    for (let k = 0; k < 24; k++) {
      const m = (a + b) / 2
      if (rising ? f(m) <= y : f(m) >= y) a = m
      else b = m
    }
    return (a + b) / 2
  }
}

function gammaCurve(g: number): Curve {
  if (Math.abs(g - 1) < 1e-9) return IDENTITY
  return { f: (x) => Math.pow(clamp01(x), g), inv: (y) => Math.pow(clamp01(y), 1 / g) }
}

/** A sampled curve: linear between entries; its inverse is exact on the same polyline. */
function tableCurve(values: ArrayLike<number>): Curve {
  const n = values.length
  if (n === 0) return IDENTITY
  if (n === 1) return { f: () => values[0], inv: () => 0 }
  const last = n - 1
  const f = (x: number) => {
    const p = clamp01(x) * last
    const i = Math.min(last - 1, Math.floor(p))
    const t = p - i
    return values[i] + (values[i + 1] - values[i]) * t
  }
  const rising = values[last] >= values[0]
  const inv = (y: number) => {
    // the first segment that contains y, scanning in the curve's direction
    if (rising ? y <= values[0] : y >= values[0]) return 0
    if (rising ? y >= values[last] : y <= values[last]) return 1
    let lo = 0
    let hi = last
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (rising ? values[mid] <= y : values[mid] >= y) lo = mid
      else hi = mid
    }
    const a = values[lo]
    const b = values[hi]
    const t = b === a ? 0 : (y - a) / (b - a)
    return (lo + t) / last
  }
  return { f, inv }
}

const PARA_COUNTS = [1, 3, 4, 5, 7]

function paraCurve(type: number, p: readonly number[]): Curve | null {
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, ff = 0] = p
  let f: (x: number) => number
  switch (type) {
    case 0:
      return gammaCurve(g)
    case 1:
      f = (x) => (x >= -b / a ? Math.pow(Math.max(0, a * x + b), g) : 0)
      break
    case 2:
      f = (x) => (x >= -b / a ? Math.pow(Math.max(0, a * x + b), g) + c : c)
      break
    case 3:
      f = (x) => (x >= d ? Math.pow(Math.max(0, a * x + b), g) : c * x)
      break
    case 4:
      f = (x) => (x >= d ? Math.pow(Math.max(0, a * x + b), g) + e : c * x + ff)
      break
    default:
      return null
  }
  const fc = (x: number) => f(clamp01(x))
  return { f: fc, inv: inverter(fc) }
}

/* ------------------------------------------------------------------ */
/* Grids                                                               */
/* ------------------------------------------------------------------ */

/** A multi-dimensional lookup table, values normalised to 0..1. The first input varies slowest. */
export interface Grid {
  points: readonly number[]
  inputs: number
  outputs: number
  data: Float32Array
}

function strides(g: Grid): number[] {
  const s = new Array<number>(g.inputs)
  let acc = g.outputs
  for (let d = g.inputs - 1; d >= 0; d--) {
    s[d] = acc
    acc *= g.points[d]
  }
  return s
}

const STRIDES = new WeakMap<Grid, number[]>()

/** Multilinear interpolation of a grid at `input` (each 0..1). */
export function gridAt(g: Grid, input: readonly number[]): number[] {
  let s = STRIDES.get(g)
  if (!s) {
    s = strides(g)
    STRIDES.set(g, s)
  }
  const n = g.inputs
  const m = g.outputs
  let base = 0
  const frac = new Array<number>(n)
  for (let d = 0; d < n; d++) {
    const last = g.points[d] - 1
    if (last <= 0) {
      frac[d] = 0
      continue
    }
    const x = clamp01(input[d] ?? 0) * last
    const i = Math.min(last - 1, Math.floor(x))
    frac[d] = x - i
    base += i * s[d]
  }
  const out = new Array<number>(m).fill(0)
  const corners = 1 << n
  for (let corner = 0; corner < corners; corner++) {
    let w = 1
    let o = base
    for (let d = 0; d < n && w !== 0; d++) {
      if (corner & (1 << d)) {
        w *= frac[d]
        o += s[d]
      } else w *= 1 - frac[d]
    }
    if (w === 0) continue
    for (let k = 0; k < m; k++) out[k] += w * g.data[o + k]
  }
  return out
}

/**
 * Bake a stage into a grid of `size` points per input, for work done per
 * pixel: a proof or a separations composite looks up the grid instead of
 * walking a profile's tables for every pixel.
 */
export function bakeGrid(stage: Stage, inputs: number, outputs: number, size: number): Grid {
  const total = Math.pow(size, inputs)
  const data = new Float32Array(total * outputs)
  const v = new Array<number>(inputs).fill(0)
  for (let idx = 0; idx < total; idx++) {
    let r = idx
    for (let d = inputs - 1; d >= 0; d--) {
      v[d] = (r % size) / (size - 1)
      r = Math.floor(r / size)
    }
    const out = stage(v)
    for (let k = 0; k < outputs; k++) data[idx * outputs + k] = out[k]
  }
  return { points: new Array(inputs).fill(size), inputs, outputs, data }
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

class Reader {
  constructor(readonly v: DataView) {}
  get length() {
    return this.v.byteLength
  }
  u8(o: number) {
    return this.v.getUint8(o)
  }
  u16(o: number) {
    return this.v.getUint16(o, false)
  }
  u32(o: number) {
    return this.v.getUint32(o, false)
  }
  s15(o: number) {
    return this.v.getInt32(o, false) / 65536
  }
  sig(o: number) {
    return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3))
  }
  xyz(o: number): number[] {
    return [this.s15(o), this.s15(o + 4), this.s15(o + 8)]
  }
  check(o: number, n: number) {
    if (o < 0 || o + n > this.v.byteLength) throw new RangeError('icc: outside the profile')
  }
}

/** A curve element at `o`, and how many bytes it takes (4-byte aligned). */
function readCurve(r: Reader, o: number): { curve: Curve; size: number } {
  const type = r.sig(o)
  if (type === 'curv') {
    const n = r.u32(o + 8)
    r.check(o + 12, n * 2)
    const size = 12 + n * 2
    if (n === 0) return { curve: IDENTITY, size }
    if (n === 1) return { curve: gammaCurve(r.u16(o + 12) / 256), size }
    const values = new Float64Array(n)
    for (let i = 0; i < n; i++) values[i] = r.u16(o + 12 + i * 2) / 65535
    return { curve: tableCurve(values), size }
  }
  if (type === 'para') {
    const fn = r.u16(o + 8)
    const count = PARA_COUNTS[fn]
    if (count === undefined) throw new Error('icc: parametric curve of an unknown type')
    const p: number[] = []
    for (let i = 0; i < count; i++) p.push(r.s15(o + 12 + i * 4))
    const curve = paraCurve(fn, p)
    if (!curve) throw new Error('icc: parametric curve of an unknown type')
    return { curve, size: 12 + count * 4 }
  }
  throw new Error(`icc: not a curve: ${type}`)
}

const align4 = (n: number) => (n + 3) & ~3

function readCurves(r: Reader, o: number, count: number): Curve[] {
  const out: Curve[] = []
  let at = o
  for (let i = 0; i < count; i++) {
    const { curve, size } = readCurve(r, at)
    out.push(curve)
    at += align4(size)
  }
  return out
}

/** How a table's connection-space end is encoded, to and from D50 XYZ. */
interface PcsCoding {
  decode(v: readonly number[]): number[]
  encode(xyz: readonly number[]): number[]
}

function labCoding(lScale: number, abScale: number): PcsCoding {
  return {
    decode: (v) => labToXyz([v[0] * lScale, v[1] * abScale - 128, v[2] * abScale - 128], ICC_D50),
    encode: (xyz) => {
      const lab = xyzToLab(xyz, ICC_D50)
      return [clamp01(lab[0] / lScale), clamp01((lab[1] + 128) / abScale), clamp01((lab[2] + 128) / abScale)]
    },
  }
}

/** u1Fixed15: 1.0 is 0x8000. */
const XYZ_SCALE = 65535 / 32768

const XYZ_CODING: PcsCoding = {
  decode: (v) => [v[0] * XYZ_SCALE, v[1] * XYZ_SCALE, v[2] * XYZ_SCALE],
  encode: (xyz) => [clamp01(xyz[0] / XYZ_SCALE), clamp01(xyz[1] / XYZ_SCALE), clamp01(xyz[2] / XYZ_SCALE)],
}

/** Lab in version 2's 16-bit tables: 0xFF00 is L* 100, and a*, b* step by 1/256. */
const LAB_V2_16 = labCoding((65535 / 65280) * 100, 65535 / 256)
/** Lab in 8-bit tables and in version 4: 0..1 is 0..100 and −128..127. */
const LAB_V4 = labCoding(100, 255)

function codingFor(pcs: 'XYZ' | 'LAB', tagType: string): PcsCoding {
  if (pcs === 'XYZ') return XYZ_CODING
  return tagType === 'mft2' ? LAB_V2_16 : LAB_V4
}

interface Lut {
  /** Device → PCS (A2B) or PCS → device (B2A) on normalised values. */
  run: Stage
  type: string
  inputs: number
  outputs: number
}

function matrixStage(m: readonly number[], offset?: readonly number[]): Stage {
  return (v) => [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + (offset?.[0] ?? 0),
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2] + (offset?.[1] ?? 0),
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2] + (offset?.[2] ?? 0),
  ]
}

function isIdentity(m: readonly number[]): boolean {
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return m.every((x, i) => Math.abs(x - id[i]) < 1e-6)
}

/** mft1 / mft2: matrix (XYZ input only), input tables, grid, output tables. */
function readLegacyLut(r: Reader, o: number, xyzInput: boolean): Lut {
  const type = r.sig(o)
  const inputs = r.u8(o + 8)
  const outputs = r.u8(o + 9)
  const points = r.u8(o + 10)
  if (!inputs || !outputs || points < 2) throw new Error('icc: an empty table')
  const matrix: number[] = []
  for (let i = 0; i < 9; i++) matrix.push(r.s15(o + 12 + i * 4))
  const wide = type === 'mft2'
  const inEntries = wide ? r.u16(o + 48) : 256
  const outEntries = wide ? r.u16(o + 50) : 256
  const bytes = wide ? 2 : 1
  const max = wide ? 65535 : 255
  const read = (at: number) => (wide ? r.u16(at) : r.u8(at)) / max
  let at = o + (wide ? 52 : 48)
  const gridSize = Math.pow(points, inputs) * outputs
  r.check(at, (inputs * inEntries + gridSize + outputs * outEntries) * bytes)
  const inCurves: Curve[] = []
  for (let c = 0; c < inputs; c++) {
    const values = new Float64Array(inEntries)
    for (let i = 0; i < inEntries; i++) values[i] = read(at + i * bytes)
    inCurves.push(tableCurve(values))
    at += inEntries * bytes
  }
  const data = new Float32Array(gridSize)
  for (let i = 0; i < gridSize; i++) data[i] = read(at + i * bytes)
  at += gridSize * bytes
  const grid: Grid = { points: new Array(inputs).fill(points), inputs, outputs, data }
  const outCurves: Curve[] = []
  for (let c = 0; c < outputs; c++) {
    const values = new Float64Array(outEntries)
    for (let i = 0; i < outEntries; i++) values[i] = read(at + i * bytes)
    outCurves.push(tableCurve(values))
    at += outEntries * bytes
  }
  const pre = xyzInput && inputs === 3 && !isIdentity(matrix) ? matrixStage(matrix) : null
  const run: Stage = (v) => {
    const x = pre ? pre(v) : v
    const a = inCurves.map((c, i) => c.f(x[i] ?? 0))
    const g = gridAt(grid, a)
    return outCurves.map((c, i) => c.f(g[i]))
  }
  return { run, type, inputs, outputs }
}

/** A version 4 grid: its own points per dimension, 8 or 16 bits. */
function readV4Grid(r: Reader, o: number, inputs: number, outputs: number): Grid {
  const points: number[] = []
  for (let d = 0; d < inputs; d++) points.push(r.u8(o + d))
  const precision = r.u8(o + 16)
  const bytes = precision === 1 ? 1 : 2
  const max = bytes === 1 ? 255 : 65535
  const total = points.reduce((a, b) => a * b, 1) * outputs
  r.check(o + 20, total * bytes)
  const data = new Float32Array(total)
  for (let i = 0; i < total; i++) data[i] = (bytes === 1 ? r.u8(o + 20 + i) : r.u16(o + 20 + i * 2)) / max
  return { points, inputs, outputs, data }
}

function readV4Matrix(r: Reader, o: number): Stage {
  const m: number[] = []
  for (let i = 0; i < 12; i++) m.push(r.s15(o + i * 4))
  return matrixStage(m.slice(0, 9), m.slice(9, 12))
}

/** mAB: A curves → grid → M curves → matrix → B curves. mBA: the same, the other way round. */
function readV4Lut(r: Reader, o: number): Lut {
  const type = r.sig(o)
  const inputs = r.u8(o + 8)
  const outputs = r.u8(o + 9)
  const offB = r.u32(o + 12)
  const offMatrix = r.u32(o + 16)
  const offM = r.u32(o + 20)
  const offGrid = r.u32(o + 24)
  const offA = r.u32(o + 28)
  const curves = (off: number, n: number) => (off ? readCurves(r, o + off, n) : null)
  const apply = (cs: Curve[] | null, v: readonly number[]) => (cs ? v.map((x, i) => (cs[i] ? cs[i].f(x) : x)) : [...v])
  if (type === 'mAB ') {
    const A = curves(offA, inputs)
    const grid = offGrid ? readV4Grid(r, o + offGrid, inputs, outputs) : null
    const M = curves(offM, outputs)
    const matrix = offMatrix && outputs === 3 ? readV4Matrix(r, o + offMatrix) : null
    const B = curves(offB, outputs)
    if (!grid && inputs !== outputs) throw new Error('icc: a table without a grid must keep its channels')
    const run: Stage = (v) => {
      let x = apply(A, v)
      if (grid) x = gridAt(grid, x)
      x = apply(M, x)
      if (matrix) x = matrix(x)
      return apply(B, x)
    }
    return { run, type, inputs, outputs }
  }
  // mBA
  const B = curves(offB, inputs)
  const matrix = offMatrix && inputs === 3 ? readV4Matrix(r, o + offMatrix) : null
  const M = curves(offM, inputs)
  const grid = offGrid ? readV4Grid(r, o + offGrid, inputs, outputs) : null
  const A = curves(offA, outputs)
  if (!grid && inputs !== outputs) throw new Error('icc: a table without a grid must keep its channels')
  const run: Stage = (v) => {
    let x = apply(B, v)
    if (matrix) x = matrix(x)
    x = apply(M, x)
    if (grid) x = gridAt(grid, x)
    return apply(A, x)
  }
  return { run, type, inputs, outputs }
}

function readLut(r: Reader, o: number, xyzInput: boolean): Lut {
  const type = r.sig(o)
  if (type === 'mft1' || type === 'mft2') return readLegacyLut(r, o, xyzInput)
  if (type === 'mAB ' || type === 'mBA ') return readV4Lut(r, o)
  throw new Error(`icc: not a table: ${type}`)
}

function readText(r: Reader, o: number, size: number): string {
  const type = r.sig(o)
  try {
    if (type === 'desc') {
      const n = r.u32(o + 8)
      r.check(o + 12, n)
      let s = ''
      for (let i = 0; i < n; i++) {
        const c = r.u8(o + 12 + i)
        if (c === 0) break
        s += String.fromCharCode(c)
      }
      return s.trim()
    }
    if (type === 'mluc') {
      const count = r.u32(o + 8)
      if (!count) return ''
      // the first record; English when there is one
      let pick = 0
      for (let i = 0; i < count; i++) {
        if (String.fromCharCode(r.u8(o + 16 + i * 12), r.u8(o + 17 + i * 12)) === 'en') {
          pick = i
          break
        }
      }
      const len = r.u32(o + 20 + pick * 12)
      const off = r.u32(o + 24 + pick * 12)
      r.check(o + off, len)
      let s = ''
      for (let i = 0; i + 1 < len; i += 2) {
        const c = r.u16(o + off + i)
        if (c === 0) break
        s += String.fromCharCode(c)
      }
      return s.trim()
    }
    if (type === 'text') {
      let s = ''
      for (let i = 8; i < size; i++) {
        const c = r.u8(o + i)
        if (c === 0) break
        s += String.fromCharCode(c)
      }
      return s.trim()
    }
  } catch {
    return ''
  }
  return ''
}

const CLASSES: Record<string, IccClass> = { scnr: 'input', mntr: 'display', prtr: 'output', spac: 'colorspace' }
const SPACES: Record<string, { space: IccSpace; channels: number }> = {
  'RGB ': { space: 'RGB', channels: 3 },
  CMYK: { space: 'CMYK', channels: 4 },
  GRAY: { space: 'GRAY', channels: 1 },
}
const TAG_OF: Record<RenderingIntent, number> = { perceptual: 0, relative: 1, saturation: 2, absolute: 1 }

function invert3(m: readonly number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12) return null
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
}

/**
 * Read a profile from its bytes. Refused — with the reason — when it is not
 * one, is damaged, or is a kind a document cannot be in.
 */
export function parseIcc(bytes: ArrayBuffer | Uint8Array): IccParse {
  const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes)
  const r = new Reader(view)
  if (r.length < 132) return { ok: false, reason: 'short' }
  if (r.sig(36) !== 'acsp') return { ok: false, reason: 'signature' }
  const deviceClass = CLASSES[r.sig(12)]
  if (!deviceClass) return { ok: false, reason: 'class' }
  const space = SPACES[r.sig(16)]
  if (!space) return { ok: false, reason: 'space' }
  const pcsSig = r.sig(20)
  const pcs = pcsSig === 'XYZ ' ? 'XYZ' : pcsSig === 'Lab ' ? 'LAB' : null
  if (!pcs) return { ok: false, reason: 'pcs' }
  const major = r.u8(8)
  const version = major + (r.u8(9) >> 4) / 10
  try {
    const count = r.u32(128)
    if (count > 1000) return { ok: false, reason: 'tags' }
    r.check(132, count * 12)
    const tags = new Map<string, { offset: number; size: number }>()
    for (let i = 0; i < count; i++) {
      const at = 132 + i * 12
      const offset = r.u32(at + 4)
      const size = r.u32(at + 8)
      r.check(offset, Math.max(8, size))
      tags.set(r.sig(at), { offset, size })
    }
    const text = (sig: string) => {
      const t = tags.get(sig)
      return t ? readText(r, t.offset, t.size) : ''
    }
    const xyzTag = (sig: string) => {
      const t = tags.get(sig)
      return t && r.sig(t.offset) === 'XYZ ' ? r.xyz(t.offset + 8) : null
    }
    const mediaWhite = xyzTag('wtpt') ?? [...ICC_D50]
    const luts = new Map<string, Lut | null>()
    const lut = (sig: string, xyzInput: boolean): Lut | null => {
      if (luts.has(sig)) return luts.get(sig)!
      const t = tags.get(sig)
      let out: Lut | null = null
      if (t) out = readLut(r, t.offset, xyzInput)
      luts.set(sig, out)
      return out
    }
    const coding = (l: Lut) => codingFor(pcs, l.type)

    // the matrix and tone curves, or the grey curve
    let matrixForward: Stage | null = null
    let matrixInverse: Stage | null = null
    if (space.space === 'RGB' && tags.has('rXYZ') && tags.has('gXYZ') && tags.has('bXYZ') && tags.has('rTRC') && tags.has('gTRC') && tags.has('bTRC')) {
      const R = xyzTag('rXYZ')!
      const G = xyzTag('gXYZ')!
      const B = xyzTag('bXYZ')!
      const m = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]]
      const inv = invert3(m)
      const trc = ['rTRC', 'gTRC', 'bTRC'].map((s) => readCurve(r, tags.get(s)!.offset).curve)
      matrixForward = (v) => matrixStage(m)(trc.map((c, i) => c.f(v[i] ?? 0)))
      if (inv) matrixInverse = (xyz) => matrixStage(inv)(xyz).map((x, i) => clamp01(trc[i].inv(x)))
    } else if (space.space === 'GRAY' && tags.has('kTRC')) {
      const trc = readCurve(r, tags.get('kTRC')!.offset).curve
      matrixForward = (v) => {
        const y = trc.f(v[0] ?? 0)
        return [ICC_D50[0] * y, y, ICC_D50[2] * y]
      }
      matrixInverse = (xyz) => [clamp01(trc.inv(xyz[1]))]
    }

    const intents: RenderingIntent[] = []
    for (const intent of ['perceptual', 'relative', 'saturation'] as const) if (tags.has(`A2B${TAG_OF[intent]}`)) intents.push(intent)
    if (!intents.length && matrixForward) intents.push('perceptual', 'relative', 'saturation')
    if (tags.has('A2B1') || matrixForward) intents.push('absolute')
    if (!intents.length && !tags.has('A2B0') && !matrixForward) return { ok: false, reason: 'tags' }

    const toXyzFor = (intent: RenderingIntent): Stage | null => {
      const l = lut(`A2B${TAG_OF[intent]}`, false) ?? lut('A2B0', false)
      if (l) {
        const c = coding(l)
        return (v) => c.decode(l.run(v))
      }
      return matrixForward
    }
    const fromXyzFor = (intent: RenderingIntent): Stage | null => {
      const l = lut(`B2A${TAG_OF[intent]}`, pcs === 'XYZ') ?? lut('B2A0', pcs === 'XYZ')
      if (l) {
        const c = coding(l)
        return (xyz) => l.run(c.encode(xyz)).map(clamp01)
      }
      return matrixInverse
    }
    const stages = new Map<string, Stage | null>()
    const cached = (key: string, make: () => Stage | null) => {
      if (!stages.has(key)) stages.set(key, make())
      return stages.get(key)!
    }
    const profile: IccProfile = {
      name: text('desc') || 'ICC profile',
      copyright: text('cprt'),
      version,
      deviceClass,
      space: space.space,
      channels: space.channels,
      pcs,
      mediaWhite,
      intents,
      matrixShaper: !!matrixForward && !tags.has('A2B0') && !tags.has('A2B1') && !tags.has('A2B2'),
      toXyz: (intent) => cached(`to${intent}`, () => toXyzFor(intent)),
      fromXyz: (intent) => cached(`from${intent}`, () => fromXyzFor(intent)),
    }
    // a profile that cannot take its own white somewhere is damaged
    const probe = profile.toXyz('relative') ?? profile.toXyz('perceptual')
    if (!probe) return { ok: false, reason: 'tags' }
    const white = probe(new Array(space.channels).fill(space.space === 'CMYK' ? 0 : 1))
    if (!white.every(Number.isFinite)) return { ok: false, reason: 'damaged' }
    return { ok: true, profile }
  } catch {
    return { ok: false, reason: 'damaged' }
  }
}

/* ------------------------------------------------------------------ */
/* Built-in profiles                                                   */
/* ------------------------------------------------------------------ */

function builtIn(name: string, space: IccSpace, channels: number, to: Stage, from: Stage): IccProfile {
  return {
    name,
    copyright: '',
    version: 4.3,
    deviceClass: 'colorspace',
    space,
    channels,
    pcs: 'XYZ',
    mediaWhite: [...D50_WHITE],
    intents: RENDERING_INTENTS,
    builtIn: true,
    matrixShaper: true,
    toXyz: () => to,
    fromXyz: () => from,
  }
}

/** sRGB, computed from its standard rather than read: what an RGB document is in unless it says otherwise. */
export const SRGB_PROFILE: IccProfile = builtIn(
  'sRGB IEC61966-2.1',
  'RGB',
  3,
  (v) => toXyzD50({ space: 'srgb', components: v, alpha: 1 }),
  (xyz) => fromXyzD50(xyz, 'srgb').components.map(clamp01),
)

export const DISPLAY_P3_PROFILE: IccProfile = builtIn(
  'Display P3',
  'RGB',
  3,
  (v) => toXyzD50({ space: 'display-p3', components: v, alpha: 1 }),
  (xyz) => fromXyzD50(xyz, 'display-p3').components.map(clamp01),
)

/** Adobe RGB (1998) and ProPhoto RGB (28.10), computed from their standards as the two above are. */
export const ADOBE_RGB_PROFILE: IccProfile = builtIn(
  'Adobe RGB (1998)',
  'RGB',
  3,
  (v) => toXyzD50({ space: 'adobe-rgb', components: v, alpha: 1 }),
  (xyz) => fromXyzD50(xyz, 'adobe-rgb').components.map(clamp01),
)

export const PROPHOTO_PROFILE: IccProfile = builtIn(
  'ProPhoto RGB',
  'RGB',
  3,
  (v) => toXyzD50({ space: 'prophoto', components: v, alpha: 1 }),
  (xyz) => fromXyzD50(xyz, 'prophoto').components.map(clamp01),
)

/** Grey on the sRGB tone curve: device value 0 black, 1 white, as ICC grey is. */
export const GRAY_PROFILE: IccProfile = builtIn(
  'Grey, sRGB tone curve',
  'GRAY',
  1,
  (v) => toXyzD50({ space: 'gray', components: [1 - (v[0] ?? 0)], alpha: 1 }),
  (xyz) => [clamp01(1 - fromXyzD50(xyz, 'gray').components[0])],
)

/* ------------------------------------------------------------------ */
/* Transforms                                                          */
/* ------------------------------------------------------------------ */

export interface TransformOptions {
  intent: RenderingIntent
  /** Black point compensation. */
  bpc?: boolean
}

/** Black point compensation applies to relative colorimetric, and to perceptual where a version 2 profile is involved. */
export function bpcApplies(src: IccProfile, dst: IccProfile, options: TransformOptions): boolean {
  if (!options.bpc) return false
  if (options.intent === 'relative') return true
  return options.intent === 'perceptual' && (src.version < 4 || dst.version < 4)
}

/**
 * A profile's black point, D50 XYZ, neutralised: the darkest colour it
 * reproduces. For a printing profile that is the darkest ink it can put down
 * — Lab 0 taken to the device and back — and for a display or an input
 * profile, what device black is. A version 4 profile's perceptual tables
 * already map to the reference medium's black.
 */
export function blackPoint(profile: IccProfile, intent: RenderingIntent): number[] {
  // a version 4 table's perceptual black is the reference medium's; a matrix has only one black, its own
  if (profile.version >= 4 && !profile.matrixShaper && (intent === 'perceptual' || intent === 'saturation')) return [...PERCEPTUAL_BLACK]
  const use = intent === 'absolute' ? 'relative' : intent
  const to = profile.toXyz(use)
  if (!to) return [0, 0, 0]
  let xyz: number[]
  if (profile.space === 'CMYK' || profile.deviceClass === 'output') {
    const from = profile.fromXyz(use)
    if (!from) return [0, 0, 0]
    xyz = to(from([0, 0, 0]))
  } else {
    xyz = to(new Array(profile.channels).fill(0))
  }
  if (!xyz.every(Number.isFinite) || xyz[1] > 0.5 || xyz[1] < 0) return [0, 0, 0]
  // only its lightness counts: a black point with a cast would tint every shadow
  const L = xyzToLab(xyz, ICC_D50)[0]
  return labToXyz([L, 0, 0], ICC_D50)
}

/** Adobe's black point compensation, in D50 XYZ: the source black to the destination's, white fixed. */
function bpcStage(src: readonly number[], dst: readonly number[]): Stage | null {
  if (src.every((c, i) => Math.abs(c - dst[i]) < 1e-9)) return null
  const W = ICC_D50
  const a = [0, 1, 2].map((k) => (dst[k] - W[k]) / (src[k] - W[k]))
  const b = [0, 1, 2].map((k) => (-W[k] * (dst[k] - src[k])) / (src[k] - W[k]))
  return (x) => [a[0] * x[0] + b[0], a[1] * x[1] + b[1], a[2] * x[2] + b[2]]
}

/**
 * Device values in `src` to device values in `dst`, under `options` — or
 * null when either profile cannot go that way.
 */
export function profileTransform(src: IccProfile, dst: IccProfile, options: TransformOptions): Stage | null {
  const use: RenderingIntent = options.intent === 'absolute' ? 'relative' : options.intent
  const into = src.toXyz(use)
  const out = dst.fromXyz(use)
  if (!into || !out) return null
  let middle: Stage | null = null
  if (options.intent === 'absolute') {
    // the source's paper, kept: media-relative to absolute, then absolute to the destination's media-relative
    const ws = src.mediaWhite
    const wd = dst.mediaWhite
    middle = (x) => [(x[0] * ws[0]) / wd[0], (x[1] * ws[1]) / wd[1], (x[2] * ws[2]) / wd[2]]
  } else if (bpcApplies(src, dst, options)) {
    middle = bpcStage(blackPoint(src, use), blackPoint(dst, use))
  }
  return middle ? (v) => out(middle!(into(v))) : (v) => out(into(v))
}

/** A device colour to D50 XYZ, absolute colorimetric included (the media white restored). */
export function deviceToXyz(profile: IccProfile, intent: RenderingIntent): Stage | null {
  if (intent !== 'absolute') return profile.toXyz(intent)
  const to = profile.toXyz('relative')
  if (!to) return null
  const w = profile.mediaWhite
  return (v) => {
    const x = to(v)
    return [(x[0] * w[0]) / ICC_D50[0], (x[1] * w[1]) / ICC_D50[1], (x[2] * w[2]) / ICC_D50[2]]
  }
}
