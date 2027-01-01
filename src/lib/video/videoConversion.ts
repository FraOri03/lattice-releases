import type { ImportWords } from '@/lib/i18n/importMessages'
import type { VideoConversionState } from '@/types/model'

/**
 * Pure decision logic + ffmpeg command shape for video upload conversion.
 * The worker (src/workers/video.worker.ts) and its client
 * (VideoConversionClient.ts) own the actual IO/WASM execution; everything
 * here is synchronous and testable without a browser.
 */

/**
 * Above this, a video is NOT auto-converted — it stays exactly as
 * uploaded. Client-side WASM transcoding of very large files risks tab
 * memory exhaustion and multi-minute stalls; 150 MB (well under the 200 MB
 * general import cap) is a conservative line for what a single-threaded
 * in-browser encode can reliably finish in a background tab. Tune here if
 * that turns out too tight or too generous in practice.
 */
export const AUTO_CONVERT_MAX_BYTES = 150 * 1024 * 1024

/** Circuit breaker for a stuck/pathological job — not a normal-case limit. */
export const CONVERT_TIMEOUT_MS = 10 * 60 * 1000

/** Extensions known to often carry codecs browsers cannot decode natively. */
export const CODEC_RISK_EXTS = ['mov', 'ogv', 'avi', 'wmv', 'mkv', 'flv']

/** Why a video was not converted, as it is stored: the words are the reader's (`video.why`). */
export type VideoReason = keyof ImportWords['video']['why']

/** The conversion engine did not load or stopped, whatever the video was. */
export class VideoEngineError extends Error {}

export type ConversionEligibility =
  | { eligible: true }
  | { eligible: false; reason: VideoReason }

/** Whether a just-uploaded video should be queued for auto-conversion. */
export function eligibleForAutoConvert(file: { size: number }): ConversionEligibility {
  if (file.size > AUTO_CONVERT_MAX_BYTES) {
    return { eligible: false, reason: 'too-large' }
  }
  return { eligible: true }
}

/**
 * ffmpeg args for the web-friendly transcode: H.264 video + AAC audio in
 * an MP4 container, the combination with the widest browser support
 * (notably including Safari, which WebM cannot rely on). yuv420p forces a
 * pixel format every hardware decoder accepts — some source files use
 * formats (10-bit, 4:4:4) that decode inconsistently across browsers.
 * faststart moves the moov atom to the front so playback can start before
 * the whole file has downloaded.
 */
export function transcodeArgs(inputName: string, outputName: string): string[] {
  return [
    '-i',
    inputName,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    outputName,
  ]
}

/**
 * ffmpeg args for a single-frame JPEG thumbnail, seeked slightly into the
 * clip (a cold first frame is often a black/blank slate) and scaled down.
 * `-ss` before `-i` seeks by input demuxing, which is fast even in wasm.
 */
export function thumbnailArgs(
  inputName: string,
  outputName: string,
  seekSeconds: number,
): string[] {
  return [
    '-ss',
    String(seekSeconds),
    '-i',
    inputName,
    '-frames:v',
    '1',
    '-vf',
    'scale=320:-1',
    outputName,
  ]
}

/** A stored reason in words; one this build does not know, or the sentence older builds stored, has none. */
const why = (reason: string | undefined, words: ImportWords['video']): string | undefined =>
  reason && Object.hasOwn(words.why, reason) ? words.why[reason as VideoReason] : undefined

/** The status line for the card and the preview. */
export function describeVideoConversion(state: VideoConversionState | undefined, words: ImportWords['video']): string {
  if (!state) return ''
  switch (state.status) {
    case 'queued':
      return words.queued
    case 'converting':
      return words.converting(state.progress ? Math.round(state.progress * 100) : undefined)
    case 'done':
      return words.done
    case 'skipped':
      return why(state.skippedReason, words) ?? words.skipped
    case 'error': {
      const said = why(state.error, words)
      return said ? words.failedWhy(said) : words.failed
    }
  }
}
