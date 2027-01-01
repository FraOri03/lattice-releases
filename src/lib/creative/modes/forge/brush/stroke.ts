import { curveTable, lookup } from '../raster/curve'
import type { BrushSettings, Dynamic, Symmetry } from './brush'

/**
 * The stroke engine (28.5): pointer samples in, stamps ("dabs") out.
 *
 * - **Steadying.** The stroke follows a point pulled behind the pointer on a
 *   string (the "lazy mouse"): it moves only when the pointer is further than
 *   the string's length, and by the excess. Strength 0 is no string; at full
 *   strength the string is long enough to iron out a hand's tremor without
 *   bending the stroke's intent — it is let out to the pointer when the
 *   stroke ends, so the line still reaches where the pen lifted.
 * - **Spacing by arc length**, never per event. A fast stroke delivers events
 *   far apart; stamping at each would leave gaps, so stamps are placed every
 *   `spacing × size` along the path however the events fall (#163).
 * - **Dynamics** per stamp from the interpolated pressure, tilt, rotation and
 *   speed at that point on the path, through the brush's pressure curve.
 *
 * Deterministic: a stroke's random jitter comes from a seed, so the same
 * input makes the same stamps — what a regression test and a collaborator's
 * replay need.
 */

export interface InputSample {
  /** Document pixels. */
  x: number
  y: number
  /** 0..1. A mouse reports 1 while pressed: a mouse paints at full pressure. */
  pressure: number
  /** Degrees, −90..90, the pen's tilt in x and y (0 upright). */
  tiltX: number
  tiltY: number
  /** Degrees, 0..359, the pen's rotation about its own axis. */
  twist: number
  /** Milliseconds. */
  time: number
}

export interface Dab {
  x: number
  y: number
  /** Diameter, document pixels. */
  size: number
  /** 0..1, multiplies the brush's flow for this stamp. */
  flow: number
  /** 0..1, multiplies the stroke's opacity cap at this stamp (an opacity dynamic). */
  opacity: number
  /** Degrees. */
  angle: number
  roundness: number
  /** Straight RGB in 0..1. */
  color: readonly [number, number, number]
}

/** A small, fast, seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
    if (h < 0) h += 1
  }
  return [h, max ? d / max : 0, max]
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  switch (((i % 6) + 6) % 6) {
    case 0:
      return [v, t, p]
    case 1:
      return [q, v, p]
    case 2:
      return [p, v, t]
    case 3:
      return [p, q, v]
    case 4:
      return [t, p, v]
    default:
      return [v, p, q]
  }
}

export interface StrokeContext {
  foreground: readonly [number, number, number]
  background: readonly [number, number, number]
  /** Document pixels per screen pixel: the steadying string is measured on screen. */
  docPerScreen: number
  seed?: number
}

/** How fast a stroke has to go, in document px per ms, to count as fully fast for a velocity dynamic. */
const FAST = 3

export class StrokeEngine {
  private readonly pressureTable: Float32Array
  private readonly random: () => number
  /** The steadied point the stroke is drawn from. */
  private pen: InputSample | null = null
  /** Distance left along the path to the next stamp. */
  private toNext = 0
  /** Distance travelled since the stroke began (for the start taper). */
  private travelled = 0
  private lastDir = { x: 1, y: 0 }
  private lastTime = 0
  private speed = 0
  readonly count = { dabs: 0 }

  constructor(
    readonly brush: BrushSettings,
    private readonly ctx: StrokeContext,
  ) {
    this.pressureTable = curveTable(brush.pressureCurve, 256)
    this.random = rng(ctx.seed ?? 1)
  }

  /** The length of the steadying string, in document pixels. */
  private get stringLength(): number {
    return this.brush.smoothing * this.brush.smoothing * 60 * this.ctx.docPerScreen
  }

  /** The control value a dynamic reads, 0..1, at a sample. */
  private control(d: Dynamic, s: InputSample): number {
    switch (d.control) {
      case 'pressure':
        return lookup(this.pressureTable, s.pressure)
      case 'tilt':
        return Math.min(1, Math.hypot(s.tiltX, s.tiltY) / 90)
      case 'rotation':
        return (((s.twist % 360) + 360) % 360) / 360
      case 'velocity':
        return 1 - Math.min(1, this.speed / FAST)
      case 'random':
        return this.random()
      default:
        return 1
    }
  }

  private factor(d: Dynamic, s: InputSample): number {
    const c = d.control === 'off' ? 1 : this.control(d, s)
    let f = d.min + (1 - d.min) * c
    if (d.jitter > 0) f *= 1 - d.jitter * this.random()
    return Math.min(1, Math.max(0, f))
  }

  /** The size a stamp at this sample would have — what spacing is measured in. */
  private sizeAt(s: InputSample): number {
    let size = this.brush.size * this.factor(this.brush.dynamics.size, s)
    if (this.brush.taper > 0 && this.travelled < this.brush.taper) size *= Math.max(0.05, this.travelled / this.brush.taper)
    return Math.max(0.5, size)
  }

  private dabAt(s: InputSample): Dab[] {
    const b = this.brush
    const dyn = b.dynamics
    const size = this.sizeAt(s)
    const flow = this.factor(dyn.flow, s)
    const opacity = this.factor(dyn.opacity, s)
    let angle = b.tip.angle
    if (dyn.angle.control === 'tilt') angle += (Math.atan2(s.tiltY, s.tiltX) * 180) / Math.PI
    else if (dyn.angle.control === 'rotation') angle += s.twist
    else if (dyn.angle.control === 'pressure') angle += 360 * this.control(dyn.angle, s)
    else if (dyn.angle.control === 'velocity') angle += (Math.atan2(this.lastDir.y, this.lastDir.x) * 180) / Math.PI
    if (dyn.angle.jitter > 0) angle += (this.random() * 2 - 1) * dyn.angle.jitter * 180
    const roundness = Math.max(0.01, b.tip.roundness * (dyn.roundness.control === 'off' && !dyn.roundness.jitter ? 1 : this.factor(dyn.roundness, s)))
    // colour: foreground towards background by the dynamic, then hue, saturation and brightness jitter
    let color: [number, number, number] = [...this.ctx.foreground] as [number, number, number]
    const fgBg = dyn.color.fgBg
    if (fgBg.control !== 'off' || fgBg.jitter > 0) {
      const t = fgBg.control === 'off' ? fgBg.jitter * this.random() : 1 - this.factor(fgBg, s)
      color = [0, 1, 2].map((i) => this.ctx.foreground[i] + (this.ctx.background[i] - this.ctx.foreground[i]) * t) as [number, number, number]
    }
    if (dyn.color.hue || dyn.color.saturation || dyn.color.brightness) {
      const [h, sa, v] = rgbToHsv(color[0], color[1], color[2])
      color = hsvToRgb((h + (this.random() * 2 - 1) * dyn.color.hue + 1) % 1, Math.min(1, Math.max(0, sa + (this.random() * 2 - 1) * dyn.color.saturation)), Math.min(1, Math.max(0, v + (this.random() * 2 - 1) * dyn.color.brightness)))
    }
    const out: Dab[] = []
    const scatter = dyn.scatter
    const copies = scatter.amount > 0 ? Math.max(1, scatter.count) : 1
    for (let k = 0; k < copies; k++) {
      let x = s.x
      let y = s.y
      if (scatter.amount > 0) {
        // across the stroke, and along it too when both axes scatter
        const across = (this.random() * 2 - 1) * scatter.amount * size
        x += -this.lastDir.y * across
        y += this.lastDir.x * across
        if (scatter.bothAxes) {
          const along = (this.random() * 2 - 1) * scatter.amount * size
          x += this.lastDir.x * along
          y += this.lastDir.y * along
        }
      }
      out.push({ x, y, size, flow, opacity, angle, roundness, color })
    }
    this.count.dabs += out.length
    return out
  }

  private lerp(a: InputSample, b: InputSample, t: number): InputSample {
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      pressure: a.pressure + (b.pressure - a.pressure) * t,
      tiltX: a.tiltX + (b.tiltX - a.tiltX) * t,
      tiltY: a.tiltY + (b.tiltY - a.tiltY) * t,
      twist: a.twist + (b.twist - a.twist) * t,
      time: a.time + (b.time - a.time) * t,
    }
  }

  /** Walk the steadied pen from where it is to `to`, stamping by arc length. */
  private walk(to: InputSample): Dab[] {
    const from = this.pen as InputSample
    const dx = to.x - from.x
    const dy = to.y - from.y
    const len = Math.hypot(dx, dy)
    const dt = Math.max(1e-3, to.time - this.lastTime)
    this.speed = this.speed * 0.6 + (len / dt) * 0.4
    this.lastTime = to.time
    const out: Dab[] = []
    if (len < 1e-6) {
      this.pen = to
      return out
    }
    this.lastDir = { x: dx / len, y: dy / len }
    let at = 0
    while (len - at >= this.toNext) {
      at += this.toNext
      const s = this.lerp(from, to, at / len)
      this.travelled += this.toNext
      out.push(...this.dabAt(s))
      this.toNext = Math.max(0.5, this.brush.spacing * this.sizeAt(s))
    }
    this.toNext -= len - at
    this.travelled += len - at
    this.pen = to
    return out
  }

  /** The first sample: a stamp where the pen came down. */
  begin(s: InputSample): Dab[] {
    this.pen = s
    this.lastTime = s.time
    this.travelled = 0
    const dabs = this.dabAt(s)
    this.toNext = Math.max(0.5, this.brush.spacing * this.sizeAt(s))
    return dabs
  }

  /** More samples (a move's coalesced events, in order). The stamps they make. */
  add(samples: readonly InputSample[]): Dab[] {
    const out: Dab[] = []
    for (const raw of samples) {
      if (!this.pen) {
        out.push(...this.begin(raw))
        continue
      }
      // the string: the steadied point moves only by how far the pointer is beyond it
      const L = this.stringLength
      const dx = raw.x - this.pen.x
      const dy = raw.y - this.pen.y
      const d = Math.hypot(dx, dy)
      if (L > 0 && d <= L) {
        this.lastTime = raw.time
        continue
      }
      const k = L > 0 ? (d - L) / d : 1
      const target: InputSample = { ...raw, x: this.pen.x + dx * k, y: this.pen.y + dy * k }
      out.push(...this.walk(target))
    }
    return out
  }

  /** The pen resting (an airbrush builds up): one stamp at where it is, per call. */
  rest(time: number): Dab[] {
    if (!this.pen || !this.brush.buildUp) return []
    this.lastTime = time
    return this.dabAt({ ...this.pen, time })
  }

  /** The pen lifted: the string let out, so the line reaches where the pen was. */
  finish(last: InputSample | null): Dab[] {
    if (!this.pen || !last) return []
    return this.walk({ ...last, time: Math.max(last.time, this.lastTime) })
  }
}

/** Every stamp and its mirrors, about the canvas's centre. */
export function mirrored(dabs: readonly Dab[], symmetry: Symmetry, canvas: { width: number; height: number }, radial = 6): Dab[] {
  if (symmetry === 'none') return [...dabs]
  const cx = canvas.width / 2
  const cy = canvas.height / 2
  const out: Dab[] = []
  for (const d of dabs) {
    out.push(d)
    if (symmetry === 'vertical' || symmetry === 'both') out.push({ ...d, x: 2 * cx - d.x, angle: 180 - d.angle })
    if (symmetry === 'horizontal' || symmetry === 'both') out.push({ ...d, y: 2 * cy - d.y, angle: -d.angle })
    if (symmetry === 'both') out.push({ ...d, x: 2 * cx - d.x, y: 2 * cy - d.y, angle: d.angle + 180 })
    if (symmetry === 'radial') {
      for (let k = 1; k < radial; k++) {
        const a = (k / radial) * Math.PI * 2
        const c = Math.cos(a)
        const s = Math.sin(a)
        out.push({ ...d, x: cx + (d.x - cx) * c - (d.y - cy) * s, y: cy + (d.x - cx) * s + (d.y - cy) * c, angle: d.angle + (a * 180) / Math.PI })
      }
    }
  }
  return out
}
