import type { FileBytes } from '@/lib/storage/fileBytes'
import { AudioSampleSink } from 'mediabunny'
import { PEAKS_PER_SECOND, type Peaks } from './heights'
import { openMedia } from './reading'

/** The shape of a sound (30.9), read out of its file wherever this runs: the timeline's own thread, or better another. */
export async function readPeaks(blob: FileBytes, durationUs: number, onProgress: (part: number) => void = () => undefined): Promise<Peaks> {
  const out = new Uint8Array(Math.ceil((durationUs / 1e6) * PEAKS_PER_SECOND) + 1)
  const input = openMedia(blob)
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) return out
    let samples = new Float32Array(0)
    for await (const sample of new AudioSampleSink(track).samples()) {
      const step = sample.sampleRate / PEAKS_PER_SECOND
      const first = sample.timestamp * PEAKS_PER_SECOND
      const { numberOfFrames, numberOfChannels, timestamp } = sample
      if (samples.length < numberOfFrames) samples = new Float32Array(numberOfFrames)
      for (let c = 0; c < numberOfChannels; c++) {
        sample.copyTo(samples.subarray(0, numberOfFrames), { planeIndex: c, format: 'f32-planar' })
        for (let i = 0; i < numberOfFrames; i++) {
          const at = Math.floor(first + i / step)
          const loud = Math.min(255, Math.abs(samples[i]) * 255)
          if (at >= 0 && at < out.length && loud > out[at]) out[at] = loud
        }
      }
      sample.close()
      onProgress(Math.min(1, (timestamp * 1e6) / Math.max(1, durationUs)))
    }
  } finally {
    input.dispose()
  }
  return out
}
