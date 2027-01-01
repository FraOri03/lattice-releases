/**
 * Flux's time (30.1): whole frames, and rates as fractions.
 *
 * A time is a **whole number of frames** of a sequence, and a rate is the
 * fraction it really is — 30000/1001, never 29.97 — so nothing here adds up a
 * rounded number. Seconds, samples and microseconds are what other machinery
 * asks for, made at the edge from the whole count, each in one division: the
 * error of a frame ten hours in is the error of the first one.
 *
 * Everything stays inside the integers a double holds exactly: a day at 60
 * frames a second times 1001 times 192000 samples is under 2^53.
 */

export interface Rate {
  readonly num: number
  readonly den: number
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

export function rate(num: number, den = 1): Rate {
  const g = gcd(num, den)
  return { num: num / g, den: den / g }
}

/** The rates a sequence can have. */
export const RATES: readonly Rate[] = [rate(24000, 1001), rate(24), rate(25), rate(30000, 1001), rate(30), rate(48), rate(50), rate(60000, 1001), rate(60)]

export const sameRate = (a: Rate, b: Rate): boolean => a.num * b.den === b.num * a.den

/** Frames a second, as a number: for a label or a comparison, never to add up. */
export const fpsOf = (r: Rate): number => r.num / r.den

/** `23.976`, `25`, `29.97`: a rate as people say it. */
export function rateLabel(r: Rate): string {
  return String(Math.round(fpsOf(r) * 1000) / 1000)
}

/** The rate a file's measured one stands for: the known one within a few parts in ten thousand, or the number itself. */
export function rateFrom(fps: number): Rate | null {
  if (!Number.isFinite(fps) || fps <= 0) return null
  const near = RATES.reduce((a, b) => (Math.abs(fpsOf(b) - fps) < Math.abs(fpsOf(a) - fps) ? b : a))
  if (Math.abs(fpsOf(near) - fps) / fps < 0.0004) return near
  return rate(Math.max(1, Math.round(fps * 1000)), 1000)
}

/** The frames a second counted in a timecode: 30 for 29.97. */
export const nominal = (r: Rate): number => Math.round(fpsOf(r))

/* ------------------------------ other clocks ------------------------------ */

export const framesToSeconds = (frames: number, r: Rate): number => (frames * r.den) / r.num

/** The frame on screen at a moment: the last one that has begun. A moment that is a frame's own start, give or take a double's error, is that frame. */
export const secondsToFrame = (seconds: number, r: Rate): number => Math.floor((seconds * r.num) / r.den + 1e-6)

/** The sample a frame begins on. */
export const frameToSample = (frame: number, r: Rate, sampleRate: number): number => Math.round((frame * r.den * sampleRate) / r.num)

/** The frame a sample is heard during: the inverse of `frameToSample` for the sample a frame begins on. */
export function sampleToFrame(sample: number, r: Rate, sampleRate: number): number {
  const frame = Math.floor((sample * r.num) / (r.den * sampleRate))
  return frameToSample(frame + 1, r, sampleRate) <= sample ? frame + 1 : frame
}

/** A count of frames at one rate, as the nearest count at another. */
export const convertFrames = (frames: number, from: Rate, to: Rate, round: (n: number) => number = Math.round): number =>
  sameRate(from, to) ? frames : round((frames * from.den * to.num) / (from.num * to.den))

/** How many whole frames a number of microseconds holds. */
export const framesInMicros = (micros: number, r: Rate): number => Math.floor((micros * r.num) / (r.den * 1e6) + 1e-3)

/* -------------------------------- timecode -------------------------------- */

/** Drop-frame counting exists for the two rates it was made for. */
export const canDrop = (r: Rate): boolean => r.den === 1001 && (r.num === 30000 || r.num === 60000)

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** Labels skipped a minute: 2 at 29.97, 4 at 59.94. */
const dropped = (r: Rate): number => nominal(r) / 15

/** The count a timecode reads for a frame: the frame's own, plus the labels skipped before it. */
function labelled(frames: number, r: Rate, drop: boolean): number {
  if (!drop || !canDrop(r)) return frames
  const n = nominal(r)
  const d = dropped(r)
  const minute = n * 60 - d
  const tenMinutes = n * 600 - d * 9
  const tens = Math.floor(frames / tenMinutes)
  const rest = frames % tenMinutes
  return frames + d * 9 * tens + (rest >= n * 60 ? d * Math.floor((rest - d) / minute) : 0)
}

/** `01:00:00:00`, with `;` before the frames when labels are skipped, so the two can never be read for each other. Hours go on past 24. */
export function timecode(frames: number, r: Rate, drop = false): string {
  const n = nominal(r)
  const at = labelled(Math.abs(Math.round(frames)), r, drop)
  const seconds = Math.floor(at / n)
  const sep = drop && canDrop(r) ? ';' : ':'
  return `${frames < 0 ? '-' : ''}${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${sep}${pad(at % n)}`
}

/** The frame a timecode names. A label drop-frame counting skips is the first one after it. */
function fromParts(h: number, m: number, s: number, f: number, r: Rate, drop: boolean): number {
  const n = nominal(r)
  const total = n * (3600 * h + 60 * m + s) + f
  if (!drop || !canDrop(r)) return total
  const d = dropped(r)
  // what was typed may carry: 90 seconds is a minute and a half
  const seconds = Math.floor(total / n)
  const minutes = Math.floor(seconds / 60)
  const skipped = seconds % 60 === 0 && total % n < d && minutes % 10 !== 0
  return (skipped ? total - (total % n) + d : total) - d * (minutes - Math.floor(minutes / 10))
}

export const TIME_FORMATS = ['timecode', 'frames', 'seconds'] as const
export type TimeFormat = (typeof TIME_FORMATS)[number]

export function formatTime(frames: number, r: Rate, drop = false, format: TimeFormat = 'timecode'): string {
  if (format === 'frames') return String(Math.round(frames))
  if (format === 'seconds') return framesToSeconds(frames, r).toFixed(3)
  return timecode(frames, r, drop)
}

/**
 * What was typed as a time: a timecode with any of its fields left out from the
 * front, digits alone read from the right as editors type them (`1200` is
 * twelve seconds), `12f` as frames, and `+` or `-` in front as so much from
 * where one is. Null when it is none of these.
 */
export function parseTime(text: string, r: Rate, drop = false, format: TimeFormat = 'timecode'): { frames: number; relative: boolean } | null {
  const s = text.trim()
  const m = /^([+-]?)\s*(.+)$/.exec(s)
  if (!m) return null
  const [, sign, body] = m
  const as = (frames: number) => ({ frames: sign === '-' ? -frames : frames, relative: sign !== '' })
  const whole = /^(\d+)\s*f$/i.exec(body)
  if (whole) return as(Number(whole[1]))
  if (/^\d+([:;]\d+){1,3}$/.test(body)) {
    const parts = body.split(/[:;]/).map(Number)
    while (parts.length < 4) parts.unshift(0)
    return as(fromParts(parts[0], parts[1], parts[2], parts[3], r, drop))
  }
  if (format === 'seconds' && /^\d+([.,]\d+)?$/.test(body)) return as(Math.round((Number(body.replace(',', '.')) * r.num) / r.den))
  if (!/^\d+$/.test(body)) return null
  // so many from here is counted in frames, as every trim is
  if (format === 'frames' || sign) return as(Number(body))
  const digits = body.padStart(8, '0')
  const at = (from: number, to?: number) => Number(digits.slice(from, to))
  return as(fromParts(at(0, -6), at(-6, -4), at(-4, -2), at(-2), r, drop))
}
