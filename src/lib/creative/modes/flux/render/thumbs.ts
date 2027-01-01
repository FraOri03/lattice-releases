import { treeFromObjects, updateObjects } from '../../../object/tree'
import type { FluxEditor } from '../editor/editor'
import { makeClip, makeMedia, makeSequence, makeTrack, NO_PLACEMENT } from '../model/document'
import { EASES, eased } from '../model/animate'
import { evaluate, readerKey, type FrameGraph, type Layer, type ReadLayer } from '../model/evaluate'
import { aimOf, withPreset, type Preset } from '../model/library'
import { graphicFor } from '../model/presets'
import { fpsOf, rate, type Rate } from '../model/time'
import { isClip, type ClipDomain, type ClipObject, type FluxDomain, type FluxTree, type MediaFile, type SequenceDomain } from '../model/types'
import type { FluxPlayer } from '../playback/player'
import { boundsOf } from './graphic'
import { paintFrame, picturesOf, type Context, type Picture } from './compose'

/**
 * What a preset would make of the clip under the playhead (30.8), small. The
 * preset is put on a copy of the clip, and the copy is drawn by what draws the
 * film: a thumbnail is the film with the preset on it, and nothing else.
 */

interface Base {
  tree: FluxTree
  sequenceId: string
  sequence: SequenceDomain
  clip: ClipObject
  /** The frame of the clip the playhead is on. */
  at: number
  picture(l: ReadLayer): Picture | null
  /** Drawn on a picture of ours, there being none to draw on. */
  sample: boolean
  title: boolean
}

/** Where in a clip a preset shows itself. */
type Phase = 'in' | 'out' | 'whole' | null
const TURNS: readonly string[] = ['slowZoom', 'slowZoomOut', 'pan', 'float', 'pulse', 'shake']
export function phaseOf(p: Preset): Phase {
  const when = p.moves?.map((m) => m.when) ?? []
  const motion: readonly string[] = p.motion ?? []
  if (when.includes('out') || motion.some((m) => m === 'fadeOut' || m.startsWith('to'))) return 'out'
  if (when.includes('in') || p.letters || motion.some((m) => !TURNS.includes(m))) return 'in'
  return when.length || motion.length ? 'whole' : null
}

let sampled: HTMLCanvasElement | null = null
/** A valley at the end of the day and somebody in it: sky, greens, skin, lights and darks for a look to be told by. */
function samplePicture(): HTMLCanvasElement {
  if (sampled) return sampled
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 })
  const c = canvas.getContext('2d')
  if (!c) return canvas
  const fill = (colours: readonly string[], y0: number, y1: number) => {
    const g = c.createLinearGradient(0, y0, 0, y1)
    colours.forEach((x, i) => g.addColorStop(i / (colours.length - 1), x))
    c.fillStyle = g
  }
  const shape = (points: readonly (readonly [number, number])[]) => {
    c.beginPath()
    c.moveTo(points[0][0], points[0][1])
    for (let i = 1; i < points.length; i++) c.lineTo(points[i][0], points[i][1])
    c.closePath()
    c.fill()
  }
  const round = (x: number, y: number, rx: number, ry = rx) => {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
    c.fill()
  }
  fill(['#3f7fc4', '#8fbbe0', '#f3dcb4'], 0, 220)
  c.fillRect(0, 0, 640, 360)
  c.fillStyle = '#fff6da'
  round(470, 92, 30)
  c.fillStyle = 'rgba(255,255,255,0.75)'
  for (const [x, y, r] of [[120, 70, 34], [160, 62, 26], [92, 78, 22], [330, 48, 20], [356, 52, 26]]) round(x, y, r, r * 0.45)
  fill(['#6c7f96', '#8a94a0'], 110, 220)
  shape([[0, 210], [90, 128], [170, 186], [260, 108], [370, 200], [460, 140], [560, 196], [640, 150], [640, 240], [0, 240]])
  fill(['#5d8a3a', '#2e5422'], 200, 360)
  shape([[0, 214], [180, 196], [400, 216], [640, 200], [640, 360], [0, 360]])
  fill(['#a8d2ea', '#3c78a4'], 236, 330)
  shape([[330, 238], [640, 226], [640, 312], [440, 326]])
  c.fillStyle = '#1e3a1a'
  for (const [x, h] of [[36, 84], [74, 112], [112, 74], [560, 60], [600, 92]]) shape([[x - h * 0.22, 260], [x, 260 - h], [x + h * 0.22, 260]])
  // somebody
  c.fillStyle = '#b8322a'
  shape([[196, 360], [204, 262], [232, 240], [284, 240], [312, 262], [322, 360]])
  c.fillStyle = '#d99a78'
  c.fillRect(246, 214, 24, 34)
  round(258, 190, 30, 36)
  c.fillStyle = '#2a1a14'
  c.beginPath()
  c.ellipse(258, 176, 33, 30, 0, Math.PI, Math.PI * 2)
  c.fill()
  c.fillStyle = '#e8c23a'
  round(404, 338, 16)
  c.fillStyle = '#7a3a9a'
  round(446, 344, 11)
  return (sampled = canvas)
}

const FILE: MediaFile = { hash: 'sample', mimeType: 'image/png', bytes: 0, format: 'PNG', durationUs: 0, video: { codec: 'png', width: 1920, height: 1080, pixelAspect: 1, rate: rate(25), rotation: 0, primaries: 'bt709', hdr: false }, audio: null }

function sampleBase(at: Rate, text: string | null): Base {
  const sequence = makeSequence('', { width: 1920, height: 1080, rate: at }, 'V')
  const track = makeTrack(sequence.id, 'video', 'V')
  const media = makeMedia('', 'image', FILE, '', 'W')
  const { graphic } = graphicFor('title', sequence.domain)
  const clip = makeClip(track.id, '', text === null || graphic.type !== 'text' ? { kind: 'media', mediaId: media.id } : { kind: 'graphic', graphic: { ...graphic, size: 380, text } }, { start: 0, duration: Math.round(4 * fpsOf(at)) })
  return { tree: treeFromObjects<FluxDomain>([sequence, track, media, clip]), sequenceId: sequence.id, sequence: sequence.domain, clip, at: Math.round(2 * fpsOf(at)), picture: () => samplePicture(), sample: true, title: text !== null }
}

let measuring: Context | null | undefined
/** A title is a small part of its frame: shown alone, in the middle and as large as it goes. */
function large(d: ClipDomain, s: SequenceDomain): ClipDomain {
  const { source } = d
  if (source.kind !== 'graphic' || source.graphic.type !== 'text') return d
  measuring ??= document.createElement('canvas').getContext('2d')
  const g = source.graphic
  const box = measuring && boundsOf(measuring, g, s.width, s.height)
  const k = box && box.width > 0 && box.height > 0 ? Math.min((s.width * 0.72) / box.width, (s.height * 0.56) / box.height) : 1
  return {
    ...d,
    source: { kind: 'graphic', graphic: { ...g, size: g.size * k, wrap: g.wrap && g.wrap * k, stroke: g.stroke && { ...g.stroke, width: g.stroke.width * k }, box: g.box && { ...g.box, padding: g.box.padding * k, radius: g.box.radius * k } } },
    placement: NO_PLACEMENT,
    keys: Object.fromEntries(Object.entries(d.keys ?? {}).filter(([name]) => name.startsWith('fx.'))),
    parent: null,
    mask: null,
  }
}

/** The clip a preset is shown on: the picture selected where the playhead is on it, and a sample otherwise. */
export function baseOf(e: FluxEditor, player: FluxPlayer | undefined, aim: 'video' | 'text', word: string): Base {
  const tree = e.payload?.tree
  const s = e.sequence
  const own = rate(25)
  if (!tree || !s) return sampleBase(own, aim === 'text' ? word : null)
  const fits = (c: ClipObject) => {
    const { source } = c.domain
    return aim === 'text' ? source.kind === 'graphic' && source.graphic.type === 'text' : !(source.kind === 'graphic' && source.graphic.type === 'null')
  }
  const clip = e.selection().find((c) => (tree.objects[c.parentId!]?.domain as { kind?: string }).kind === 'video' && c.domain.enabled && fits(c) && e.frame >= c.domain.start && e.frame < c.domain.start + c.domain.duration)
  const sample = () => sampleBase(s.domain.rate, aim === 'text' ? word : null)
  if (!clip) return sample()
  const { enter: _in, leave: _out, matte: _m, ...rest } = clip.domain
  const bare: ClipObject = { ...clip, domain: large(rest, s.domain) }
  const read = new Map<string, Picture>()
  for (const l of picturesOf({ layers: layersOf(evaluate(tree, s.id, e.frame), bare) })) {
    const picture = player?.pictureOf(l)
    // what it shows is still being read
    if (!picture) return sample()
    read.set(readerKey(l), picture)
  }
  return { tree, sequenceId: s.id, sequence: s.domain, clip: bare, at: e.frame - clip.domain.start, picture: (l) => read.get(readerKey(l)) ?? null, sample: false, title: clip.domain.source.kind === 'graphic' && clip.domain.source.graphic.type === 'text' }
}

/** Of a frame, what a clip draws; an adjustment, what it is done to as well. */
function layersOf(graph: Pick<FrameGraph, 'layers'>, clip: ClipObject): readonly Layer[] {
  const { source } = clip.domain
  if (source.kind === 'graphic' && source.graphic.type === 'adjustment') return graph.layers.slice(0, graph.layers.findIndex((l) => l.clipId === clip.id) + 1)
  return graph.layers.filter((l) => l.clipId === clip.id)
}

/** Seconds of a clip a movement in or out is shown over. */
const SHOWN = 1.6
/** Behind a title, for the shadow of one to be seen. */
const GROUND = '#46597a'

export interface Shot {
  /** Frames of the clip its movement goes over, for one that moves. */
  from: number
  to: number
  still: number
  width: number
  height: number
  draw(ctx: Context, at: number): void
}

/** Where its first movement is half done, as a part of the time it is shown in: what it looks like is seen best there. */
function halfway(p: Preset, at: Rate): number | null {
  const m = p.moves?.[0]
  if (!m) return null
  const ease = EASES[m.points[0][2] ?? 'easeInOut']
  let t = 0.02
  while (t < 1 && eased(ease, t) < 0.5) t += 0.02
  return Math.min(0.9, ((m.when === 'out' ? 1 - t : t) * (m.seconds ?? 0.8) * fpsOf(at)) / Math.round(SHOWN * fpsOf(at)))
}

/** A preset on the base, ready to be drawn at any frame of the clip. */
export function shotOf(base: Base, preset: Preset | null, name: string): Shot {
  let n = 0
  const domain: ClipDomain = preset ? withPreset(base.clip.domain, preset, name, base.sequence, () => `@${name}${n++}`) : base.clip.domain
  const clip = { ...base.clip, domain }
  const tree = isClip(base.tree.objects[clip.id]) ? updateObjects(base.tree, [clip]) : base.tree
  const phase = preset && phaseOf(preset)
  const last = domain.duration - 1
  const near = Math.min(last, Math.round(SHOWN * fpsOf(base.sequence.rate)))
  const [from, to] = phase === 'in' ? [0, near] : phase === 'out' ? [last - near, last] : phase === 'whole' ? [0, last] : [base.at, Math.min(last, base.at + Math.round(3 * fpsOf(base.sequence.rate)))]
  const still = phase === 'in' ? Math.round(near * (preset?.letters ? 0.35 : halfway(preset!, base.sequence.rate) ?? 0.12)) : phase === 'out' ? Math.round(last - near * (halfway(preset!, base.sequence.rate) ?? 0.2)) : phase === 'whole' ? Math.round(last * 0.2) : base.at
  return {
    from,
    to,
    still,
    width: base.sequence.width,
    height: base.sequence.height,
    draw(ctx, at) {
      const graph = evaluate(tree, base.sequenceId, clip.domain.start + at)
      const layers = layersOf(graph, clip)
      const pictures = new Map<ReadLayer, Picture>()
      for (const l of picturesOf({ layers })) {
        const picture = base.picture(l)
        if (picture) pictures.set(l, picture)
      }
      paintFrame(ctx, { ...graph, layers }, pictures, ctx.canvas.width / graph.width, base.title ? GROUND : '#000')
    },
  }
}

/** What a preset is shown on: one for things cut out is not told on a picture that fills the frame. */
export const shownOn = (preset: Preset): 'video' | 'text' | null => {
  const aim = preset.effects?.some(([kind]) => kind === 'stroke' || kind === 'longShadow') ? 'text' : aimOf(preset)
  return aim === 'audio' ? null : aim
}
