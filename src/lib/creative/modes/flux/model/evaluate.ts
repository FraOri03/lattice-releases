import type { RasterBlendMode } from '../../../services/blendModes.js'
import { compose, IDENTITY, invert, matrixEquals, translation, type Matrix } from '../../../object/transform.js'
import { EASES, eased } from './animate.js'
import { clipAt, clipsOf, endOf, sequenceAt, sourceFrame, sourceLength, sourceOf, tracksOf } from './document.js'
import { effectSpec, isTimeEffect, valueOf, type Effect, type EffectKind, type Graphic, type Mask, type Side, type Transition } from './look.js'
import { movesPicture, settled } from './properties.js'
import { convertFrames, framesToSeconds, type Rate } from './time.js'
import { isClip, isMedia, isSequence, isTwin, type ClipDomain, type ClipObject, type ClipSource, type FluxTree, type MediaObject, type SequenceDomain, type TrackObject, type TwinObject } from './types.js'

/**
 * What a sequence is at a frame (30.2): the pictures to lay on one another, as
 * data. What it sounds like is `sounds.ts`.
 *
 * The program monitor, an export and a sequence placed in another all ask here
 * and nowhere else, and draw the answer with the one compositor
 * (`render/compose.ts`): a frame exported is the frame that was seen because it is
 * the same frame.
 */

/** A part of the frame, in its pixels: what is outside is not drawn. */
export type Reveal = { shape: 'rect'; x: number; y: number; width: number; height: number } | { shape: 'circle'; x: number; y: number; r: number }

/** What every layer says, whatever it is a picture of. */
export interface Look {
  /** The clips of the sequences it is in, when it is in others. */
  path?: string
  clipId: string
  matrix: Matrix
  opacity: number
  blend: RasterBlendMode
  effects?: readonly Effect[]
  mask?: Mask | null
  /** Where it is over the time the shutter is open. */
  trail?: readonly Matrix[]
  reveal?: Reveal
  /** Shown where these are, or where they are not. */
  matte?: { layers: readonly Layer[]; inverted: boolean }
  /** Seconds since the clip began: what moves in an effect by itself. */
  time?: number
}

export interface PictureLayer extends Look {
  kind: 'picture'
  media: MediaObject
  /** The moment of the source to show, in seconds. */
  at: number
}

export interface TwinLayer extends Look {
  kind: 'twin'
  twin: TwinObject
  layers: readonly string[] | null
}

export interface GraphicLayer extends Look {
  kind: 'graphic'
  graphic: Graphic
  width: number
  height: number
  /** Where in the clip it is, of how many frames. */
  frame: number
  length: number
}

export interface GroupLayer extends Look {
  kind: 'group'
  frame: FrameGraph
}

/** Its effects are done to everything under it. */
export interface AdjustLayer extends Look {
  kind: 'adjust'
}

/** A colour over the whole frame. */
export interface FillLayer extends Look {
  kind: 'fill'
  color: string
}

export type Layer = PictureLayer | TwinLayer | GraphicLayer | GroupLayer | AdjustLayer | FillLayer
/** The ones whose picture has to be read or drawn by somebody else first. */
export type ReadLayer = PictureLayer | TwinLayer
/** Who reads a layer: a sequence placed twice is read in two places at once, by one of its clips. */
export const readerKey = (l: ReadLayer): string => (l.path ?? '') + l.clipId

export interface FrameGraph {
  width: number
  height: number
  /** From the bottom up. */
  layers: readonly Layer[]
}

type Size = { width: number; height: number; pixelAspect: number }

const rotation = (degrees: number): Matrix => {
  // whole turns by quarters are exact: a picture on its side stays on its pixels
  const q = ((degrees % 360) + 360) % 360
  const [cos, sin] = q % 90 === 0 ? ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[q / 90] : [Math.cos((q * Math.PI) / 180), Math.sin((q * Math.PI) / 180)]
  return [cos, sin, -sin, cos, 0, 0]
}

/** From a source's own pixels, its corner at 0, to the sequence's. The middle of the one is on the middle of the other until it is moved. */
export function placementMatrix(clip: Pick<ClipObject, 'domain'>, source: Size, sequence: SequenceDomain): Matrix {
  const { x, y, scale, stretch, rotation: turn, anchorX, anchorY } = clip.domain.placement
  // pixels that are not square are made as wide as they are seen, and then as the sequence's own are
  const wide = (source.pixelAspect / sequence.pixelAspect) * stretch
  const centred: Matrix = [scale * wide, 0, 0, scale, -(source.width / 2 + anchorX) * scale * wide, -(source.height / 2 + anchorY) * scale]
  // `x` and `y` are where the anchor is: the picture is turned and made larger about it
  const placed: Matrix = [1, 0, 0, 1, sequence.width / 2 + x, sequence.height / 2 + y]
  // the first is done last
  return compose(compose(placed, turn ? rotation(turn) : IDENTITY), centred)
}

/** How large a source is, in its own pixels. What Flux draws itself is drawn on the whole frame. */
export function sizeOf(tree: FluxTree, source: ClipSource, sequence?: SequenceDomain): Size | null {
  if (source.kind === 'graphic') return sequence ? { width: sequence.width, height: sequence.height, pixelAspect: sequence.pixelAspect } : null
  const o = sourceOf(tree, source)
  if (isSequence(o)) return { width: o.domain.width, height: o.domain.height, pixelAspect: o.domain.pixelAspect }
  if (isTwin(o)) return { width: o.domain.width, height: o.domain.height, pixelAspect: 1 }
  const v = o?.domain.file.video
  return v && v.width && v.height ? { width: v.width, height: v.height, pixelAspect: v.pixelAspect } : null
}

/** The scale at which a source just fits in the frame, or just covers it. */
export function scaleTo(fit: 'contain' | 'cover', source: Size, sequence: SequenceDomain): number {
  const across = sequence.width / ((source.width * source.pixelAspect) / sequence.pixelAspect)
  const down = sequence.height / source.height
  return fit === 'contain' ? Math.min(across, down) : Math.max(across, down)
}

/**
 * The moment to ask a source for. When it says its rate, the middle of one of its
 * own frames: a container rounds when a frame begins to its own clock, WebM's to a
 * thousandth, and asked for the beginning it would sometimes give the one before.
 */
function sourceSeconds(frames: number, sequence: Rate, media: MediaObject): number {
  const own = media.domain.file.video?.rate
  return own ? framesToSeconds(begun(convertFrames(frames, sequence, own, begun)) + 0.5, own) : framesToSeconds(frames, sequence)
}

/** The two pictures of a film a moment is between, and how far it is from the first to the second; null when it has one of its own. */
function besideOf(frames: number, sequence: Rate, media: MediaObject): { at: number; next: number; part: number } | null {
  const own = media.domain.file.video?.rate
  if (!own) return null
  const exact = (frames * own.num * sequence.den) / (own.den * sequence.num)
  const first = begun(exact)
  const part = exact - first
  const last = Math.max(0, Math.floor((media.domain.file.durationUs * own.num) / (own.den * 1e6) + 1e-6) - 1)
  return part < 0.02 || part > 0.98 || first >= last ? null : { at: framesToSeconds(first + 0.5, own), next: framesToSeconds(first + 1.5, own), part }
}

/** The last frame begun, give or take what a division leaves. */
const begun = (n: number): number => Math.floor(n + 1e-6)

const DEEPEST = 16

/* --------------------------------- moving --------------------------------- */

/** How a clip moves what is fixed to it: the way it is itself moved, about the middle of the frame. */
function worldOf(tree: FluxTree, clip: ClipObject, frame: number, sequence: SequenceDomain, depth = 0): Matrix {
  const size = sizeOf(tree, clip.domain.source, sequence)
  if (!size || depth > DEEPEST) return IDENTITY
  const own = compose(placementMatrix({ domain: settled(clip.domain, frame - clip.domain.start) }, size, sequence), translation((size.width - sequence.width) / 2, (size.height - sequence.height) / 2))
  return compose(parentWorld(tree, clip.domain, frame, sequence, depth + 1), own)
}

/** What a clip's parent does to it: nothing when it has none, or it is gone. */
export function parentWorld(tree: FluxTree, d: ClipDomain, frame: number, sequence: SequenceDomain, depth = 0): Matrix {
  const parent = d.parent ? tree.objects[d.parent] : null
  return isClip(parent) ? worldOf(tree, parent, frame, sequence, depth) : IDENTITY
}

/** Where a clip's picture is in the frame, whoever it is fixed to. */
export function clipMatrix(tree: FluxTree, clip: ClipObject, frame: number, sequence: SequenceDomain): Matrix | null {
  const size = sizeOf(tree, clip.domain.source, sequence)
  return size && compose(parentWorld(tree, clip.domain, frame, sequence), placementMatrix({ domain: settled(clip.domain, frame - clip.domain.start) }, size, sequence))
}

/** Pictures the shutter sees while it is open for half a frame. */
const SHUTTER = 8
/** For how much of a frame it is open when a clip does not say, in degrees. */
export const SHUTTER_ANGLE = 180

function trailOf(tree: FluxTree, clip: ClipObject, frame: number, sequence: SequenceDomain): Matrix[] | undefined {
  if (!clip.domain.motionBlur || !(movesPicture(clip.domain) || clip.domain.parent)) return undefined
  const open = (clip.domain.shutter ?? SHUTTER_ANGLE) / 360
  const seen = open > 0.5 ? SHUTTER * 2 : SHUTTER
  const at = Array.from({ length: seen }, (_, i) => clipMatrix(tree, clip, frame + (i / seen) * open, sequence)!)
  return matrixEquals(at[0], at[seen - 1], 1e-3) ? undefined : at
}

/* ------------------------------- transitions ------------------------------- */

const VECTOR: Readonly<Record<Side, readonly [number, number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }

/** Turned and made larger about the middle of the frame. */
const about = (s: SequenceDomain, scale: number, turn = 0): Matrix => compose(translation(s.width / 2, s.height / 2), compose(compose(rotation(turn), [scale, 0, 0, scale, 0, 0]), translation(-s.width / 2, -s.height / 2)))

/** A layer coming in, `p` of the way there, or going out, `p` of the way gone; `over` another when it takes its place. */
function passing<L extends Layer>(l: L, t: Transition, p: number, way: 'in' | 'out', over: boolean, s: SequenceDomain): L {
  const q = eased(EASES.swiftInOut, p)
  const there = way === 'in' ? 1 - q : q
  const [vx, vy] = VECTOR[t.side]
  const faded = (by: number): L => ({ ...l, opacity: l.opacity * by })
  const moved = (m: Matrix): L => ({ ...l, matrix: compose(m, l.matrix), ...(l.trail ? { trail: l.trail.map((x) => compose(m, x)) } : {}) })
  const done = (kind: EffectKind, values: Readonly<Record<string, number>>, of: L = l): L => ({ ...of, time: of.time ?? p, effects: [...(of.effects ?? []), { id: '@passing', kind, on: true, values }] })
  const short = Math.min(s.width, s.height)
  /** Let in by an effect that lets clips in; what it takes the place of stays whole under it. */
  const shown = (kind: EffectKind, values: Readonly<Record<string, number>>): L => (way === 'out' && over ? l : done(kind, { ...values, shown: (1 - there) * 100 }))
  switch (t.kind) {
    case 'dissolve':
      return way === 'in' ? faded(p) : over ? l : faded(1 - p)
    case 'black':
    case 'white':
      return over ? faded(way === 'in' ? Math.max(0, 2 * p - 1) : Math.max(0, 1 - 2 * p)) : faded(way === 'in' ? p : 1 - p)
    case 'wipe': {
      if (way === 'out' && over) return l
      // the edge goes to the side named: what comes in is behind it, what goes out is before it
      const [a, b] = way === 'in' ? [0, q] : [q, 1]
      const [from, to] = vx + vy > 0 ? [a, b] : [1 - b, 1 - a]
      return { ...l, reveal: vx ? { shape: 'rect', x: from * s.width, y: 0, width: (to - from) * s.width, height: s.height } : { shape: 'rect', x: 0, y: from * s.height, width: s.width, height: (to - from) * s.height } }
    }
    case 'iris':
      return way === 'out' && over ? l : { ...l, reveal: { shape: 'circle', x: s.width / 2, y: s.height / 2, r: ((1 - there) * Math.hypot(s.width, s.height)) / 2 } }
    case 'push':
      return moved(translation((way === 'in' ? -there : there) * vx * s.width, (way === 'in' ? -there : there) * vy * s.height))
    case 'slide':
      return way === 'out' && over ? l : moved(translation((way === 'in' ? -there : there) * vx * s.width, (way === 'in' ? -there : there) * vy * s.height))
    case 'zoom': {
      const m = moved(about(s, way === 'in' ? 1 - there * 0.4 : 1 + there * 0.6))
      return { ...m, opacity: m.opacity * (1 - there) }
    }
    case 'spin': {
      const m = moved(about(s, Math.max(0.001, 1 - there), (way === 'in' ? -1 : 1) * there * 120))
      return { ...m, opacity: m.opacity * Math.min(1, 2 * (1 - there)) }
    }
    case 'blur':
      return done('blur', { radius: there * short * 0.033 }, way === 'out' && over ? l : faded(1 - (way === 'in' ? 1 - p : p)))
    case 'whip': {
      // thrown past: as long a streak as it goes in the time of a frame or so
      const along = moved(translation((way === 'in' ? -there : there) * vx * s.width, (way === 'in' ? -there : there) * vy * s.height))
      return done('directionalBlur', { length: Math.sin(Math.PI * p) * short * 0.35, angle: vx ? 0 : 90 }, along)
    }
    case 'clock':
      return shown('radialWipe', { softness: 1 })
    case 'blinds':
      return shown('blinds', { size: short / 9, angle: { left: 180, right: 0, up: 270, down: 90 }[t.side], softness: 3 })
    case 'burn':
      return shown('burn', { size: short * 0.2 })
    case 'glitch':
    case 'flash': {
      // one gives its place to the other at the worst of it
      const strong = over ? 1 - Math.abs(2 * p - 1) : there
      const here = over ? (way === 'in' ? p >= 0.5 : p < 0.5) : true
      const on = here ? l : faded(0)
      if (t.kind === 'flash') return done('colour', { exposure: strong * 8 }, over ? on : faded(1 - there))
      return done('glitch', { amount: strong * short * 0.35, size: short * 0.06, split: strong * short * 0.02, chance: strong * 80, speed: 18 }, over ? on : faded(there > 0.85 ? 0 : 1))
    }
  }
}

/** The clip a passage starts from: the one that ends where this one begins. */
export function passesFrom(tree: FluxTree, clip: ClipObject): ClipObject | null {
  if (!clip.domain.enter || !clip.domain.start) return null
  const before = clipAt(tree, clip.parentId!, clip.domain.start - 1)
  return before?.domain.enabled ? before : null
}
/** Whether the clip after this one comes in over it. */
export function passesTo(tree: FluxTree, clip: ClipObject): ClipObject | null {
  const after = clipAt(tree, clip.parentId!, endOf(clip))
  return after && after.domain.start === endOf(clip) && after.domain.enabled && after.domain.enter ? after : null
}

/* -------------------------------- the frame -------------------------------- */

/** The sequences a frame is in, from the one that is seen, and the clips they are placed by. */
interface Inside {
  sequences: readonly string[]
  path: string
}
const NOWHERE: Inside = { sequences: [], path: '' }

/**
 * One clip's layer, `k` frames in: more than it has while another comes in over
 * it, on what is left of its source. The effects that choose among its pictures
 * are done here, since a picture by itself knows nothing of the ones before it.
 */
function layerOf(tree: FluxTree, sequence: SequenceDomain, clip: ClipObject, k: number, inside: Inside): Layer | null {
  const timed = clip.domain.effects?.filter((e) => e.on && isTimeEffect(e.kind))
  if (!timed?.length) return momentOf(tree, sequence, clip, k, inside)
  const d = settled(clip.domain, k)
  const now = (kind: EffectKind) => d.effects!.find((e) => e.on && e.kind === kind)
  const [echo, held] = [now('echo'), now('holdFrames')]
  const step = held ? Math.max(1, Math.round(valueOf(held, 'hold'))) : 1
  const at = (frame: number) => momentOf(tree, sequence, clip, Math.floor(frame / step) * step, inside)
  const own = at(k)
  if (!echo || own?.kind === 'adjust') return own
  const [count, delay, keeps] = [Math.round(valueOf(echo, 'echoes')), Math.max(1, Math.round(valueOf(echo, 'echoDelay'))), valueOf(echo, 'echoDecay') / 100]
  const layers: Layer[] = []
  // the oldest under the others, and read first; before its first frame a clip has nothing to echo
  for (let i = count; i > 0; i--) {
    const was = k - i * delay >= 0 && keeps ** i > 0.004 ? at(k - i * delay) : null
    if (was) layers.push({ ...was, opacity: was.opacity * keeps ** i, blend: valueOf(echo, 'added') > 0.5 ? 'screen' : 'normal' })
  }
  if (!layers.length) return own
  if (own) layers.push({ ...own, blend: valueOf(echo, 'added') > 0.5 ? 'screen' : 'normal' })
  return { kind: 'group', clipId: clip.id, ...(inside.path ? { path: inside.path } : {}), matrix: IDENTITY, opacity: 1, blend: d.blend, frame: { width: sequence.width, height: sequence.height, layers } }
}

/** A clip as it is at one of its frames. */
function momentOf(tree: FluxTree, sequence: SequenceDomain, clip: ClipObject, k: number, inside: Inside): Layer | null {
  const d = settled(clip.domain, k)
  const frame = clip.domain.start + k
  const size = sizeOf(tree, d.source, sequence)
  if (!size || d.opacity <= 0) return null
  const effects = d.effects?.filter((e) => e.on && effectSpec(e.kind).for === 'video' && !isTimeEffect(e.kind))
  const trail = trailOf(tree, clip, frame, sequence)
  const look: Look = {
    clipId: clip.id,
    ...(inside.path ? { path: inside.path } : {}),
    matrix: compose(parentWorld(tree, d, frame, sequence), placementMatrix({ domain: d }, size, sequence)),
    opacity: d.opacity,
    blend: d.blend,
    ...(effects?.length ? { effects, time: framesToSeconds(k, sequence.rate) } : {}),
    ...(d.mask ? { mask: d.mask } : {}),
    ...(trail ? { trail } : {}),
  }
  if (d.source.kind === 'graphic') {
    const { graphic } = d.source
    if (graphic.type === 'null') return null
    if (graphic.type === 'adjustment') return effects?.length ? { kind: 'adjust', ...look } : null
    return { kind: 'graphic', graphic, width: size.width, height: size.height, frame: k, length: d.duration, ...look }
  }
  const source = sourceOf(tree, d.source)
  if (!source) return null
  if (isTwin(source)) return { kind: 'twin', twin: source, layers: d.source.kind === 'twin' ? d.source.layers : null, ...look }
  const last = sourceLength(tree, d.source, sequence.rate) - 1
  const inSource = Math.max(0, Math.min(last, sourceFrame(d, k)))
  const pair = d.between && isMedia(source) && source.domain.kind === 'video' ? besideOf(inSource, sequence.rate, source) : null
  if (pair) {
    const picture = (at: number, opacity: number): PictureLayer => ({ kind: 'picture', clipId: clip.id, ...(inside.path ? { path: inside.path } : {}), media: source as MediaObject, at, matrix: IDENTITY, opacity, blend: 'normal' })
    return { kind: 'group', frame: { width: size.width, height: size.height, layers: [picture(pair.at, 1), picture(pair.next, pair.part)] }, ...look }
  }
  if (isMedia(source)) return { kind: 'picture', media: source, at: source.domain.kind === 'image' ? 0 : sourceSeconds(inSource, sequence.rate, source), ...look }
  // a project written by somebody else may hold a sequence inside itself: there it shows nothing, rather than itself again and again
  return inside.sequences.length < DEEPEST && !inside.sequences.includes(source.id) ? { kind: 'group', frame: evaluate(tree, source.id, begun(convertFrames(inSource, sequence.rate, source.domain.rate, begun)), { ...inside, path: `${inside.path}${clip.id}/` }), ...look } : null
}

/** What a track shows at a frame, from the bottom up: one layer, or two and a colour while one takes the other's place. */
function trackLayers(tree: FluxTree, sequence: SequenceDomain, clip: ClipObject, frame: number, inside: Inside): Layer[] {
  const k = frame - clip.domain.start
  const { enter, leave, duration } = clip.domain
  const own = layerOf(tree, sequence, clip, k, inside)
  const out: Layer[] = []
  const under = (t: Transition) => {
    if (t.kind === 'black' || t.kind === 'white') out.push({ kind: 'fill', clipId: clip.id, color: t.kind === 'black' ? '#000000' : '#ffffff', matrix: IDENTITY, opacity: 1, blend: 'normal' })
  }
  let now = own
  if (enter && k < Math.min(enter.duration, duration)) {
    const p = (k + 0.5) / Math.min(enter.duration, duration)
    const from = passesFrom(tree, clip)
    under(enter)
    const was = from && layerOf(tree, sequence, from, from.domain.duration + k, inside)
    if (was) out.push(passing(was, enter, p, 'out', true, sequence))
    now = now && passing(now, enter, p, 'in', !!from, sequence)
  } else if (leave && duration - k <= leave.duration && !passesTo(tree, clip)) {
    under(leave)
    now = now && passing(now, leave, 1 - (duration - k - 0.5) / Math.min(leave.duration, duration), 'out', false, sequence)
  }
  if (now) out.push(now)
  return out
}

/** What there is to draw of a sequence at a frame. `within` is where it is placed. */
export function evaluate(tree: FluxTree, sequenceId: string, frame: number, within: Inside = NOWHERE): FrameGraph {
  const sequence = sequenceAt(tree, sequenceId)
  if (!sequence) return { width: 16, height: 16, layers: [] }
  const { domain } = sequence
  const inside = { ...within, sequences: [...within.sequences, sequenceId] }
  const layers: Layer[] = []
  // a clip waiting for the one over it, to be shown where that one is
  let waiting: { layers: Layer[]; inverted: boolean } | null = null
  for (const track of tracksOf(tree, sequenceId)) {
    if (track.domain.kind !== 'video' || track.flags.hidden) continue
    const clip = clipAt(tree, track.id, frame)
    const here = clip?.domain.enabled ? trackLayers(tree, domain, clip, frame, inside) : []
    if (waiting) {
      const { layers: shown, inverted } = waiting
      waiting = null
      layers.push(...shown.map((l) => ({ ...l, matte: { layers: here, inverted } })))
    } else if (here.length && clip?.domain.matte) waiting = { layers: here, inverted: clip.domain.matte === 'inverted' }
    else layers.push(...here)
  }
  // with nothing over it, there is nothing to be shown where
  if (waiting) layers.push(...waiting.layers)
  return { width: domain.width, height: domain.height, layers }
}

/** What fixing a clip to another, or letting it go, has to do to its place for it to stay where it is. */
export function keepPlace(tree: FluxTree, clip: ClipObject, parent: string | null, frame: number, sequence: SequenceDomain): Matrix {
  const before = parentWorld(tree, clip.domain, frame, sequence)
  const after = invert(parentWorld(tree, { ...clip.domain, parent }, frame, sequence)) ?? IDENTITY
  return compose(after, before)
}

/** Every source a sequence shows or plays, the ones in the sequences placed in it as well. */
export function mediaIn(tree: FluxTree, sequenceId: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>()
  if (seen.has(sequenceId)) return out
  seen.add(sequenceId)
  for (const t of tracksOf(tree, sequenceId)) {
    for (const c of clipsOf(tree, t.id)) {
      const s = c.domain.source
      if (s.kind === 'media') out.add(s.mediaId)
      else if (s.kind === 'twin') out.add(s.twinId)
      else if (s.kind === 'sequence') for (const id of mediaIn(tree, s.sequenceId, seen)) out.add(id)
    }
  }
  return out
}

export type { TrackObject }
/** The frame of a source by itself. */
export const sourceFrameAt = (frames: number, at: Rate, own: Rate): number => begun(convertFrames(frames, at, own, begun))
export { sourceSeconds }
