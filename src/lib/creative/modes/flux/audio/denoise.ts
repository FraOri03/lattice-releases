import type { FileBytes } from '@/lib/storage/fileBytes'
import { Fft, hann } from './fft'
import { breathe } from '../../../services/breathe'
import { samplesOf, type Stretch } from './listen'

/**
 * Taking a steady noise out of a recording (30.9): a hiss, a hum, a fan. What the
 * noise is like is learned from the quietest moments of the clip, and as much of
 * it as was there is taken from every moment, frequency by frequency.
 */

const SIZE = 2048
const HOP = SIZE / 4
const BINS = SIZE / 2 + 1

/** The power of the noise at each frequency. */
export class NoiseProfile {
  private readonly fft = new Fft(SIZE)
  private readonly window = hann(SIZE)
  private readonly quiet: { energy: number; power: Float32Array }[] = []
  private readonly re = new Float32Array(SIZE)
  private readonly im = new Float32Array(SIZE)

  /** One moment of the recording: `SIZE` samples. */
  hear(samples: Float32Array): void {
    let energy = 0
    for (const x of samples) energy += x * x
    energy /= SIZE
    // digital silence says nothing of the noise
    if (energy < 1e-10) return
    const { quiet } = this
    if (quiet.length >= 48 && energy >= quiet[quiet.length - 1].energy) return
    for (let i = 0; i < SIZE; i++) (this.re[i] = samples[i] * this.window[i]), (this.im[i] = 0)
    this.fft.forward(this.re, this.im)
    const power = Float32Array.from({ length: BINS }, (_, k) => this.re[k] ** 2 + this.im[k] ** 2)
    quiet.push({ energy, power })
    quiet.sort((a, b) => a.energy - b.energy)
    if (quiet.length > 48) quiet.pop()
  }

  power(): Float32Array | null {
    const { quiet } = this
    if (quiet.length < 4) return null
    return Float32Array.from({ length: BINS }, (_, k) => quiet.reduce((a, q) => a + q.power[k], 0) / quiet.length)
  }
}

/** One channel of it, cleaned as it comes. What goes in comes out `SIZE` samples later. */
export class Denoiser {
  private readonly fft = new Fft(SIZE)
  private readonly window = hann(SIZE)
  private readonly line = new Float32Array(SIZE)
  private readonly sum = new Float32Array(SIZE)
  private readonly gains = new Float32Array(BINS).fill(1)
  private readonly re = new Float32Array(SIZE)
  private readonly im = new Float32Array(SIZE)
  private filled = 0
  private readonly over: number
  private readonly least: number

  /** `amount` 0 to 1. */
  constructor(
    private readonly noise: Float32Array,
    amount: number,
  ) {
    this.over = 1 + amount * 3
    this.least = 10 ** (-(4 + amount * 26) / 20)
  }

  push(samples: Float32Array): Float32Array {
    const out = new Float32Array(samples.length)
    for (let i = 0; i < samples.length; i++) {
      const at = SIZE - HOP + this.filled
      this.line[at] = samples[i]
      out[i] = this.sum[this.filled]
      if (++this.filled < HOP) continue
      this.sum.copyWithin(0, HOP)
      this.sum.fill(0, SIZE - HOP)
      this.moment()
      this.line.copyWithin(0, HOP)
      this.filled = 0
    }
    return out
  }

  private moment(): void {
    const { re, im, gains, noise, window } = this
    for (let i = 0; i < SIZE; i++) (re[i] = this.line[i] * window[i]), (im[i] = 0)
    this.fft.forward(re, im)
    let before = 1
    // a thin tone is not taken for noise by its neighbours being noise
    for (let k = 0; k < BINS; k++) {
      const power = re[k] ** 2 + im[k] ** 2
      const wanted = Math.max(this.least, Math.sqrt(Math.max(0, 1 - (this.over * noise[k]) / (power + 1e-20))))
      // it opens at once and shuts slowly, and close frequencies go together: else what is left of the noise sings
      const held = Math.max(wanted, gains[k] * 0.72 + wanted * 0.28)
      gains[k] = held
      const g = Math.max(held, (before + held * 2) / 3)
      before = held
      re[k] *= g
      im[k] *= g
      if (k && k < SIZE / 2) (re[SIZE - k] = re[k]), (im[SIZE - k] = -im[k])
    }
    this.fft.back(re, im)
    // windowed going in and coming out, four at a time come to one and a half
    for (let i = 0; i < SIZE; i++) this.sum[i] += (re[i] * window[i]) / 1.5
  }
}

export const DENOISE_DELAY = SIZE

/** A whole file without its noise, learned from `quietIn`; null when there was none to learn. */
export async function denoised(blob: FileBytes, seconds: number, quietIn: Stretch, amount: number, onProgress: (part: number) => void, signal?: AbortSignal): Promise<Blob | null> {
  const profile = new NoiseProfile()
  const frame = new Float32Array(SIZE)
  let filled = 0
  const rest = async (part: number) => {
    onProgress(part)
    await breathe()
    signal?.throwIfAborted()
  }
  const learned = { from: quietIn.from, to: Math.min(quietIn.to, quietIn.from + 600) }
  for await (const { channels, at } of samplesOf(blob, learned, signal)) {
    for (const x of channels[0]) {
      frame[filled++] = x
      if (filled < SIZE) continue
      profile.hear(frame)
      filled = 0
    }
    await rest(((at - learned.from) / (learned.to - learned.from)) * 0.2)
  }
  const noise = profile.power()
  if (!noise) return null
  const { AudioBufferSource, BufferTarget, Output, WavOutputFormat } = await import('../output/writing')
  const target = new BufferTarget()
  const output = new Output({ format: new WavOutputFormat({ large: seconds > 3 * 3600 }), target })
  const source = new AudioBufferSource({ codec: 'pcm-s16' })
  output.addAudioTrack(source)
  await output.start()
  let sides: Denoiser[] = []
  let late = DENOISE_DELAY
  const put = async (channels: readonly Float32Array[], rate: number) => {
    const skip = Math.min(late, channels[0].length)
    late -= skip
    const length = channels[0].length - skip
    if (!length) return
    const buffer = new AudioBuffer({ numberOfChannels: channels.length, length, sampleRate: rate })
    channels.forEach((c, i) => buffer.copyToChannel(c.subarray(skip) as Float32Array<ArrayBuffer>, i))
    await source.add(buffer)
  }
  let rate = 48000
  try {
    for await (const piece of samplesOf(blob, { from: 0, to: seconds + 1 }, signal)) {
      rate = piece.rate
      if (sides.length !== piece.channels.length) {
        sides = piece.channels.map(() => new Denoiser(noise, amount))
        // a sound that starts after its picture still does
        const before = Math.round(Math.min(60, Math.max(0, piece.at)) * rate)
        if (before) await put(sides.map((s) => s.push(new Float32Array(before))), rate)
      }
      await put(piece.channels.map((c, i) => sides[i].push(c)), rate)
      await rest(0.2 + (piece.at / seconds) * 0.8)
    }
    if (sides.length) await put(sides.map((s) => s.push(new Float32Array(DENOISE_DELAY))), rate)
    await output.finalize()
  } catch (e) {
    await output.cancel().catch(() => undefined)
    throw e
  }
  return target.buffer && new Blob([target.buffer], { type: 'audio/wav' })
}
