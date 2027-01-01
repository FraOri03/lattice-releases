/**
 * How loud a programme is (30.9), as broadcasters measure it: ITU-R BS.1770 and
 * EBU R 128. The two filters are the standard's own, for 48 000 samples a second,
 * so that is the rate it is given.
 */

export const LOUDNESS_RATE = 48000
/** A tenth of a second: every block the standard asks for is some of these. */
const STEP = LOUDNESS_RATE / 10

export interface Loudness {
  /** LUFS; −Infinity for silence. */
  integrated: number
  /** The loudest three seconds. */
  shortTerm: number
  /** LU. */
  range: number
  /** dBTP: between the samples too. */
  peak: number
  /** dB of full scale: all of it, unweighted. A sine as loud as can be is at −3.01. */
  rms: number
}

const SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585] as const
const PASS = [1, -2, 1, -1.99004745483398, 0.99007225036621] as const

const lufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity)
const powerAt = (l: number) => 10 ** ((l + 0.691) / 10)
const mean = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / (list.length || 1)

/** Three moments between each two samples. */
const BETWEEN = [0.25, 0.5, 0.75].map((d) =>
  Array.from({ length: 12 }, (_, i) => {
    const x = i - 5 - d
    return x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 6.5))
  }),
)

class Side {
  private readonly state = new Float64Array(8)
  private readonly last = new Float32Array(12)
  peak = 0
  /** All its samples squared, and how many. */
  power = 0
  count = 0

  /** The power of these samples, as an ear hears it. */
  push(samples: Float32Array, from: number, to: number): number {
    const z = this.state
    const { last } = this
    let sum = 0
    for (let i = from; i < to; i++) {
      const x = samples[i]
      const y = SHELF[0] * x + SHELF[1] * z[0] + SHELF[2] * z[1] - SHELF[3] * z[2] - SHELF[4] * z[3]
      z[1] = z[0]
      z[0] = x
      z[3] = z[2]
      z[2] = y
      const w = PASS[0] * y + PASS[1] * z[4] + PASS[2] * z[5] - PASS[3] * z[6] - PASS[4] * z[7]
      z[5] = z[4]
      z[4] = y
      z[7] = z[6]
      z[6] = w
      sum += w * w
      this.power += x * x
      last.copyWithin(0, 1)
      last[11] = x
      const at = Math.abs(x)
      if (at > this.peak) this.peak = at
      // between samples it can be a little louder than either: looked at only where it could be the loudest
      if (Math.max(Math.abs(last[5]), Math.abs(last[6])) > this.peak * 0.6)
        for (const taps of BETWEEN) {
          let v = 0
          for (let k = 0; k < 12; k++) v += last[k] * taps[k]
          if (Math.abs(v) > this.peak) this.peak = Math.abs(v)
        }
    }
    this.count += to - from
    return sum
  }
}

export class LoudnessMeter {
  private readonly sides = [new Side(), new Side()]
  private readonly steps: number[] = []
  private sum = 0
  private filled = 0

  push(left: Float32Array, right: Float32Array): void {
    for (let i = 0; i < left.length; ) {
      const to = Math.min(left.length, i + STEP - this.filled)
      this.sum += this.sides[0].push(left, i, to) + this.sides[1].push(right, i, to)
      this.filled += to - i
      i = to
      if (this.filled < STEP) continue
      this.steps.push(this.sum / STEP)
      this.sum = this.filled = 0
    }
  }

  private blocks(length: number, by: number): number[] {
    const { steps } = this
    const out: number[] = []
    let sum = 0
    for (let i = 0; i < steps.length; i++) {
      sum += steps[i]
      if (i >= length) sum -= steps[i - length]
      if (i >= length - 1 && (i - length + 1) % by === 0) out.push(Math.max(0, sum) / length)
    }
    return out
  }

  result(): Loudness {
    const heard = this.blocks(4, 1).filter((p) => lufs(p) > -70)
    const gate = lufs(mean(heard)) - 10
    const integrated = heard.length ? lufs(mean(heard.filter((p) => lufs(p) > gate))) : -Infinity
    const short = this.blocks(30, 1)
    const spread = this.blocks(30, 10).filter((p) => lufs(p) > -70)
    const floor = powerAt(lufs(mean(spread)) - 20)
    const kept = spread.filter((p) => p > floor).sort((a, b) => a - b)
    const at = (part: number) => lufs(kept[Math.min(kept.length - 1, Math.round((kept.length - 1) * part))])
    const peak = Math.max(...this.sides.map((s) => s.peak))
    const [power, count] = this.sides.reduce(([p, c], s) => [p + s.power, c + s.count], [0, 0])
    return { integrated, rms: power ? 10 * Math.log10(power / count) : -Infinity, shortTerm: short.length ? lufs(short.reduce((a, b) => Math.max(a, b), 0)) : integrated, range: kept.length > 1 ? at(0.95) - at(0.1) : 0, peak: peak ? 20 * Math.log10(peak) : -Infinity }
  }
}

export const TARGETS = { web: { loudness: -14, peak: -1 }, podcast: { loudness: -16, peak: -1 }, broadcast: { loudness: -23, peak: -1 } } as const
export type TargetName = keyof typeof TARGETS
export const TARGET_NAMES = Object.keys(TARGETS) as readonly TargetName[]
