import type { FileBytes } from '@/lib/storage/fileBytes'
import { breathe } from '../../../services/breathe'
import { PEAKS_PER_SECOND, type Peaks } from '../media/heights'
import { reading } from '../media/probe'
import { Fft, hann } from './fft'

/** What can be told of a sound by listening to it (30.9): where it is silent, where it beats, what it is made of. */

export interface Stretch {
  /** Seconds of the source. */
  from: number
  to: number
}

/** The stretches of a file no louder than `below` dB for `atLeast` seconds, `keep` seconds of each left at its ends. */
export function silencesOf(peaks: Peaks, span: Stretch, below: number, atLeast: number, keep = 0.12): Stretch[] {
  const most = 255 * 10 ** (below / 20)
  const [first, last] = [Math.max(0, Math.floor(span.from * PEAKS_PER_SECOND)), Math.min(peaks.length, Math.ceil(span.to * PEAKS_PER_SECOND))]
  const out: Stretch[] = []
  let began = -1
  for (let i = first; i <= last; i++) {
    if (i < last && peaks[i] <= most) {
      if (began < 0) began = i
      continue
    }
    if (began < 0) continue
    const [a, b] = [began / PEAKS_PER_SECOND, i / PEAKS_PER_SECOND]
    // at the clip's own ends there is nothing to leave room for
    const from = began === first ? Math.max(a, span.from) : a + keep
    const to = i === last ? Math.min(b, span.to) : b - keep
    if (b - a >= atLeast && to > from) out.push({ from, to })
    began = -1
  }
  return out
}

export interface Beats {
  bpm: number
  /** Seconds of the source. */
  at: number[]
}

/** The beat of a stretch of music, from where it suddenly gets louder; null when nothing comes round steadily. */
export function beatsOf(peaks: Peaks, span: Stretch): Beats | null {
  const first = Math.max(0, Math.floor(span.from * PEAKS_PER_SECOND))
  const n = Math.min(peaks.length, Math.ceil(span.to * PEAKS_PER_SECOND)) - first
  if (n < PEAKS_PER_SECOND * 4) return null
  const loud = Float32Array.from({ length: n }, (_, i) => Math.log1p(peaks[first + i] / 8))
  const onset = new Float32Array(n)
  for (let i = 2; i < n; i++) onset[i] = Math.max(0, loud[i] - Math.max(loud[i - 1], loud[i - 2]) * 0.98)
  const average = onset.reduce((a, b) => a + b, 0) / n
  for (let i = 0; i < n; i++) onset[i] -= average
  const energy = onset.reduce((a, b) => a + b * b, 0)
  if (energy < 1e-3) return null
  const alike = (lag: number) => {
    let sum = 0
    for (let i = lag; i < n; i++) sum += onset[i] * (onset[i - lag] + 0.5 * (onset[i - lag + 1] + onset[i - lag - 1] || 0))
    return sum / energy
  }
  let [lag, score] = [0, 0]
  for (let l = Math.floor((60 / 190) * PEAKS_PER_SECOND); l <= (60 / 60) * PEAKS_PER_SECOND; l++) {
    // between two that fit as well, the one people tap to
    const s = alike(l) * Math.exp(-0.5 * (Math.log2(l / 50) / 0.9) ** 2)
    if (s > score) [lag, score] = [l, s]
  }
  if (score < 0.18) return null
  // a hundredth of a second is not fine enough over a song: the length that fits the whole of it, and where it starts
  let best = { fit: -Infinity, period: lag, phase: 0 }
  for (let period = lag - 1; period <= lag + 1; period += 0.02)
    for (let phase = 0; phase < period; phase += 1) {
      let fit = 0
      for (let t = phase; t < n; t += period) fit += onset[Math.round(t)] || 0
      fit /= n / period
      if (fit > best.fit) best = { fit, period, phase }
    }
  const at: number[] = []
  for (let t = best.phase; t < n; t += best.period) at.push((first + t) / PEAKS_PER_SECOND)
  return { bpm: Math.round((60 * PEAKS_PER_SECOND) / best.period), at }
}

/** The sound of a stretch of a file, piece by piece, as it was recorded. */
export async function* samplesOf(blob: FileBytes, span: Stretch, signal?: AbortSignal): AsyncGenerator<{ channels: Float32Array[]; rate: number; at: number }> {
  const { AudioBufferSink, openMedia } = await reading()
  const input = openMedia(blob)
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) return
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(span.from, span.to)) {
      signal?.throwIfAborted()
      const rate = buffer.sampleRate
      const a = Math.max(0, Math.round((span.from - timestamp) * rate))
      const b = Math.min(buffer.length, Math.round((span.to - timestamp) * rate))
      if (b > a) yield { channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).subarray(a, b)), rate, at: timestamp + a / rate }
    }
  } finally {
    input.dispose()
  }
}

/** How much there is of each frequency over a stretch: `rows` of them for each column, low first, 0 to 255. */
export async function spectrogramOf(blob: FileBytes, span: Stretch, columns: number, rows: number, signal?: AbortSignal): Promise<Uint8Array> {
  const SIZE = 2048
  const out = new Uint8Array(columns * rows)
  const [fft, window] = [new Fft(SIZE), hann(SIZE)]
  const ring = new Float32Array(SIZE)
  const [re, im] = [new Float32Array(SIZE), new Float32Array(SIZE)]
  const each = (span.to - span.from) / columns
  let [filled, column] = [0, 0]
  for await (const { channels, rate, at } of samplesOf(blob, span, signal)) {
    for (let i = 0; i < channels[0].length; i++) {
      ring[filled++ % SIZE] = channels.length > 1 ? (channels[0][i] + channels[1][i]) / 2 : channels[0][i]
      if (at + i / rate < span.from + (column + 0.5) * each || column >= columns) continue
      for (let k = 0; k < SIZE; k++) (re[k] = ring[(filled + k) % SIZE] * window[k]), (im[k] = 0)
      fft.forward(re, im)
      for (let r = 0; r < rows; r++) {
        // as an ear has them: as much room for each octave
        const hz = (f: number) => 40 * (Math.min(20000, rate / 2) / 40) ** f
        const [a, b] = [hz(r / rows), hz((r + 1) / rows)].map((f) => (f / rate) * SIZE)
        let most = 0
        for (let k = Math.floor(a); k <= Math.max(Math.floor(a), Math.ceil(b) - 1); k++) most = Math.max(most, re[k] ** 2 + im[k] ** 2)
        const dB = 10 * Math.log10(most / (SIZE / 4) ** 2 + 1e-12)
        out[column * rows + r] = Math.max(0, Math.min(255, ((dB + 96) / 96) * 255))
      }
      column++
    }
    await breathe()
  }
  return out
}
