/** Message protocol between VideoConversionClient and video.worker.ts. */
import type { FileTicket } from '@/lib/storage/fileBytes'
import type { MediaFile } from '@/lib/creative/modes/flux/model/types'

export interface VideoWorkerConvertRequest {
  type: 'convert'
  requestId: number
  /** raw file bytes, transferred (not copied) */
  input: ArrayBuffer
  /** original filename — only used to pick ffmpeg's input demuxer by extension */
  fileName: string
}

/**
 * A lighter copy of a film for Flux's monitors (30.14), written by the browser's
 * own encoder: no ffmpeg is fetched for it. It goes beside the conversions, not
 * in their queue.
 */
export interface VideoWorkerProxyRequest {
  type: 'proxy'
  requestId: number
  /** Read where it is, a piece at a time: a film may be larger than memory. */
  /** An encrypted film is opened here, a part at a time (`fromPage`). */
  blob: Blob | FileTicket
  file: MediaFile
}

/** To a proxy being made: it may do some more frames, or it is called off. */
export interface VideoWorkerTurnRequest {
  type: 'go' | 'cancel'
  requestId: number
}

export type VideoWorkerRequest = VideoWorkerConvertRequest | VideoWorkerProxyRequest | VideoWorkerTurnRequest

export interface VideoWorkerProgressMessage {
  type: 'progress'
  requestId: number
  /** 0-1, best-effort (accurate mainly when output duration ≈ input duration,
   *  which holds for a straight transcode) */
  fraction: number
}

export interface VideoWorkerDoneMessage {
  type: 'done'
  requestId: number
  /** converted MP4 bytes, transferred */
  output: ArrayBuffer
  /** JPEG thumbnail bytes, transferred; null if extraction failed (non-fatal) */
  thumbnail: ArrayBuffer | null
}

export interface VideoWorkerErrorMessage {
  type: 'error'
  requestId: number
  message: string
  /** True when it is this video that could not be converted, not the engine that did not run. */
  source: boolean
}

/** Whether a proxy may do some more frames: answered with `go`, when nothing else needs the machine. */
export interface VideoWorkerTurnMessage {
  type: 'turn'
  requestId: number
}

export interface VideoWorkerProxyMessage {
  type: 'proxied'
  requestId: number
  output: Blob
}

export type VideoWorkerResponse =
  | VideoWorkerTurnMessage
  | VideoWorkerProxyMessage
  | VideoWorkerProgressMessage
  | VideoWorkerDoneMessage
  | VideoWorkerErrorMessage
