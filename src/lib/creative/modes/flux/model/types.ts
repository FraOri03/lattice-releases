import type { ChannelMap } from './channels.js'
import type { CreativeObject, DomainPayload } from '../../../object/node.js'
import type { CreativeTree } from '../../../object/tree.js'
import type { RasterBlendMode } from '../../../services/blendModes.js'
import type { KeyTracks } from './animate.js'
import type { Effect, Graphic, Mask, Matte, Transition } from './look.js'
import type { Rate } from './time.js'

/**
 * What a Flux project is made of (30.1), on the Core's object model: every
 * thing below is a Core object with an id, a parent, an order, a name, flags
 * and references, and a domain of Flux's own.
 *
 * ```
 * project
 *  ├─ bin ─ media, sequence, bin …      what there is to edit with
 *  ├─ media                             a source: a file, and what is in it
 *  ├─ twin                              a source: a copy of a drawing or a picture of the project
 *  └─ sequence ─ track ─ clip           what is made of it
 * ```
 *
 * A **source** (media) and a **clip** are two things. A source is a file, said
 * by what is in it — it never changes, and its bytes are never in here, only
 * their hash. A clip is a stretch of one source, or of another sequence, put on
 * a track. Ten clips of a source are ten objects that name one.
 */

export const FLUX_MODE_ID = 'flux'
/** Said a second time in `modes/drawingIndex.ts`, which is in the first load and this is not. */
export const FLUX_DOCUMENT_KIND = 'flux.document'
export const FLUX_PAYLOAD_SCHEMA = 1

/* --------------------------------- sources --------------------------------- */

export interface VideoTrackInfo {
  /** As the container names it: `avc`, `hevc`, `vp9`… null when it does not say. */
  codec: string | null
  width: number
  height: number
  /** The pixel's own shape: 1 but for old broadcast files. */
  pixelAspect: number
  /** Null when the file has no rate of its own (a screen recording). */
  rate: Rate | null
  /** How many turns of 90° the picture is shown at, already in `width` and `height`. */
  rotation: 0 | 90 | 180 | 270
  /** `bt709`, `bt2020`…, or null: never guessed. */
  primaries: string | null
  hdr: boolean
}

export interface AudioTrackInfo {
  codec: string | null
  channels: number
  sampleRate: number
}

export type MediaKind = 'video' | 'audio' | 'image'

/** A file, as its bytes say it is. All of it follows from the hash. */
export interface MediaFile {
  hash: string
  mimeType: string
  bytes: number
  /** The container: `MP4`, `QuickTime`, `WebM`… */
  format: string
  /** Its length. An image has none: it lasts as long as one likes. */
  durationUs: number
  video: VideoTrackInfo | null
  audio: AudioTrackInfo | null
  /** Whether it was made by converting a file no browser reads. */
  converted?: true
}

export interface MediaDomain extends DomainPayload {
  type: 'media'
  kind: MediaKind
  file: MediaFile
  /** Its record in the project's library, where another environment finds it. */
  assetId: string
  /** Marked in the source monitor, in microseconds: a source has no rate that is sure to be there. */
  marks: { inUs: number | null; outUs: number | null }
}

/** A layer of a drawing, as its copy has it. */
export interface TwinLayer {
  id: string
  name: string
}

/**
 * A drawing of Trace, a picture of Forge or a page of Folio, as something to
 * animate (30.11, 30.12). The one it was made from — its **mother** — is never
 * written to: this is a **twin**, a copy of it as it was, kept as a document of
 * its own that is in nobody's list. The twin is drawn by the environment the
 * mother was made in, at the size it is seen at; nothing is exported.
 */
export interface TwinDomain extends DomainPayload {
  type: 'twin'
  documentId: string
  documentKind: string
  /** An artboard, a symbol, a saved state; null for all of it. */
  view: string | null
  viewName: string
  /** The copy. */
  copyId: string
  /** What the mother was when it was copied: its last change. */
  seenAt: number
  /** Copied again by itself when the mother changes. */
  follows: boolean
  vector: boolean
  /** The part of the mother it is, in her own units. */
  x: number
  y: number
  width: number
  height: number
  layers: readonly TwinLayer[]
}

export interface BinDomain extends DomainPayload {
  type: 'bin'
}

/* -------------------------------- sequences -------------------------------- */

export const MARKER_COLORS = ['blue', 'green', 'amber', 'red', 'violet'] as const
export type MarkerColor = (typeof MARKER_COLORS)[number]

export interface SequenceMarker {
  id: string
  at: number
  name: string
  color: MarkerColor
}

export interface SequenceDomain extends DomainPayload {
  type: 'sequence'
  width: number
  height: number
  pixelAspect: number
  rate: Rate
  /** Timecode skips labels to keep with the clock. Only at 29.97 and 59.94. */
  dropFrame: boolean
  sampleRate: number
  colorSpace: 'rec709'
  /** The frame the first one is counted as. */
  startAt: number
  /** The part marked, `out` being the first frame after it. */
  range: { in: number | null; out: number | null }
  markers: readonly SequenceMarker[]
  /** The whole sound, in decibels, and whether it is held under the loudest a file can say. */
  gain?: number
  limiter?: boolean
}

export type TrackKind = 'video' | 'audio'

export interface TrackDomain extends DomainPayload {
  type: 'track'
  kind: TrackKind
  /** Audio only: not heard. A picture track that is not seen is `flags.hidden`, as everywhere. */
  muted: boolean
  /** Audio only: heard alone, with the others that are. */
  solo: boolean
  /** Audio only: decibels, −1 left to 1 right, and what is done to all of its clips together. */
  gain?: number
  pan?: number
  effects?: readonly Effect[]
  /** Audio only: its `gain` and its `pan` as they change, by the frame of the sequence. */
  keys?: KeyTracks
  /** Pictures only: the track the captions are on (30.10). */
  captions?: true
}

/** What a clip is of. */
export type ClipSource =
  | { kind: 'media'; mediaId: string }
  | { kind: 'sequence'; sequenceId: string }
  /** `layers`: only those of its layers. */
  | { kind: 'twin'; twinId: string; layers: readonly string[] | null }
  /** Nothing else's: what it shows is said here. */
  | { kind: 'graphic'; graphic: Graphic }

/** How fast a source goes by: 2/1 is twice as fast. A fraction, so that fit-to-fill is exact. */
export interface Speed {
  readonly num: number
  readonly den: number
}

/**
 * Where a clip's picture is, as the values that move over time — not as a
 * matrix, which could not be animated by its parts (30.6). In pixels of the
 * sequence, from its middle; the anchor is in pixels of the source's.
 */
export interface Placement {
  x: number
  y: number
  /** 1 is as many sequence pixels as source pixels. */
  scale: number
  /** How much wider than tall it is made: 1 is its own shape, −1 the same seen in a mirror. */
  stretch: number
  /** Degrees, clockwise. */
  rotation: number
  anchorX: number
  anchorY: number
}

export interface ClipDomain extends DomainPayload {
  type: 'clip'
  source: ClipSource
  /** Its first frame in the sequence. */
  start: number
  /** Frames of the sequence. */
  duration: number
  /**
   * Where in the source it starts, in frames of the **sequence** over
   * `speed.den`: a source position is `(in + k · speed.num) / speed.den` for the
   * clip's k-th frame, whole numbers all the way to that one division. At
   * normal speed it is a count of frames. Keys of the property `time` say it
   * instead, when it has any (`properties.ts`).
   */
  in: number
  speed: Speed
  reversed: boolean
  enabled: boolean
  /** Clips that go together, a shot's picture and its sound: the same word on each. */
  link: string | null
  placement: Placement
  opacity: number
  /** One of the shared modes a browser blends by itself (`W3C_BLEND_MODES`). */
  blend: RasterBlendMode
  /** Decibels. */
  gain: number
  /** −1 left to 1 right. */
  pan?: number
  /** What changes over time, by property (`properties.ts`). */
  keys?: KeyTracks
  /** In the order they are done. */
  effects?: readonly Effect[]
  enter?: Transition | null
  leave?: Transition | null
  mask?: Mask | null
  matte?: Matte | null
  /** The clip it is fixed to, and moves with. */
  parent?: string | null
  /** What moves is drawn as an open shutter sees it. */
  motionBlur?: boolean
  /** For how much of a frame it is open, in degrees: 360 is all of it, and 180, when nothing is said, half. */
  shutter?: number
  /**
   * What is shown of a film that has no picture for a moment, slowed down or shot at
   * another rate: the one before (`undefined`), or the two beside it, one through the other.
   */
  between?: 'blend'
  /** Which of its two sides a sound is heard from. */
  channels?: ChannelMap
}

export type FluxDomain = MediaDomain | TwinDomain | BinDomain | SequenceDomain | TrackDomain | ClipDomain
export type FluxObject = CreativeObject<FluxDomain>
export type MediaObject = CreativeObject<MediaDomain>
export type TwinObject = CreativeObject<TwinDomain>
export type BinObject = CreativeObject<BinDomain>
export type SequenceObject = CreativeObject<SequenceDomain>
export type TrackObject = CreativeObject<TrackDomain>
export type ClipObject = CreativeObject<ClipDomain>
export type FluxTree = CreativeTree<FluxDomain>

export interface FluxPayload {
  tree: FluxTree
  /** What a newer build wrote beside the tree, kept as it came. */
  extra: Readonly<Record<string, unknown>>
}

const isType =
  <T extends FluxDomain>(type: T['type']) =>
  (o: FluxObject | undefined | null): o is CreativeObject<T> =>
    o?.domain.type === type

export const isMedia = isType<MediaDomain>('media')
export const isTwin = isType<TwinDomain>('twin')
export const isBin = isType<BinDomain>('bin')
export const isSequence = isType<SequenceDomain>('sequence')
export const isTrack = isType<TrackDomain>('track')
export const isClip = isType<ClipDomain>('clip')
