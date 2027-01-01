import { DEFAULT_FLAGS, firstOrder, type CreativeObjectFlags, type CreativeObjectMetadata } from '../../../object/node.js'
import { treeFromObjects, walk } from '../../../object/tree.js'
import { IDENTITY } from '../../../object/transform.js'
import { W3C_BLEND_MODES } from '../../../services/blendModes.js'
import { MAX_FRAMES, MAX_SPEED, NO_PLACEMENT } from './document.js'
import { reduced } from './edits.js'
import type { KeyTracks } from './animate.js'
import { readEffects, readGraphic, readKeys, readMask, readTransition } from './readLook.js'
import { ALL_CHANNEL_MAPS } from './channels.js'
import { settleOverlaps } from './settle.js'
import { canDrop, rate, type Rate } from './time.js'
import {
  FLUX_PAYLOAD_SCHEMA,
  MARKER_COLORS,
  type AudioTrackInfo,
  type ClipSource,
  type FluxDomain,
  type FluxObject,
  type FluxPayload,
  type MediaFile,
  type SequenceMarker,
  type VideoTrackInfo,
} from './types.js'

/**
 * Flux's stored form (30.1): plain JSON, in the tree's own order so that the same
 * project is the same bytes, and read back with every field checked.
 *
 * What does not hold a project together is not read, and said (`FluxLoadError`);
 * a field that is not what it should be is its default. A clip whose source is
 * gone is kept: it is offline, which is an ordinary thing to be.
 */

export class FluxLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FluxLoadError'
  }
}

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Raw => (isObj(v) ? v : {})
const num = (v: unknown, or: number, min = -Infinity, max = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or)
const whole = (v: unknown, or: number, min = 0, max = MAX_FRAMES) => Math.round(num(v, or, min, max))
const wholeOrNull = (v: unknown, max = MAX_FRAMES) => (typeof v === 'number' && Number.isFinite(v) ? whole(v, 0, 0, max) : null)
const str = (v: unknown, or = '') => (typeof v === 'string' ? v : or)
const oneOf = <T,>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or)
const word = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** The furthest a point in a source can be, in microseconds: ten days. */
const MAX_MICROS = 10 * 24 * 3600 * 1e6

export function readRate(v: unknown, or: Rate | null = null): Rate | null {
  const { num: n, den: d } = obj(v)
  return Number.isInteger(n) && Number.isInteger(d) && (n as number) > 0 && (d as number) > 0 && (n as number) / (d as number) <= 1000 ? rate(n as number, d as number) : or
}

function readVideo(v: unknown): VideoTrackInfo | null {
  if (!isObj(v)) return null
  return {
    codec: word(v.codec),
    width: whole(v.width, 0, 0, 65536),
    height: whole(v.height, 0, 0, 65536),
    pixelAspect: num(v.pixelAspect, 1, 0.1, 10),
    rate: readRate(v.rate),
    rotation: oneOf(v.rotation, [0, 90, 180, 270] as const, 0),
    primaries: word(v.primaries),
    hdr: v.hdr === true,
  }
}

function readAudio(v: unknown): AudioTrackInfo | null {
  return isObj(v) ? { codec: word(v.codec), channels: whole(v.channels, 2, 1, 256), sampleRate: whole(v.sampleRate, 48000, 1, 1e6) } : null
}

function readFile(v: unknown): MediaFile {
  const r = obj(v)
  return {
    hash: str(r.hash),
    mimeType: str(r.mimeType, 'application/octet-stream'),
    bytes: whole(r.bytes, 0, 0, Number.MAX_SAFE_INTEGER),
    format: str(r.format),
    durationUs: whole(r.durationUs, 0, 0, MAX_MICROS),
    video: readVideo(r.video),
    audio: readAudio(r.audio),
    ...(r.converted === true ? { converted: true as const } : {}),
  }
}

const readWords = (v: unknown): readonly string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : null)
/** Only the fields that say something: an old project is the same bytes when it is saved again. */
const said = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false && v !== 0)) as Partial<T>

function readSource(v: unknown): ClipSource | null {
  const r = obj(v)
  if (r.kind === 'sequence' && word(r.sequenceId)) return { kind: 'sequence', sequenceId: r.sequenceId as string }
  if (r.kind === 'twin' && word(r.twinId)) return { kind: 'twin', twinId: r.twinId as string, layers: readWords(r.layers) }
  if (r.kind === 'graphic') {
    const graphic = readGraphic(r.graphic)
    return graphic && { kind: 'graphic', graphic }
  }
  if (r.kind === 'media' && word(r.mediaId)) return { kind: 'media', mediaId: r.mediaId as string }
  return null
}

function readMarkers(v: unknown): SequenceMarker[] {
  return Array.isArray(v) ? v.flatMap((m) => (isObj(m) && word(m.id) ? [{ id: m.id as string, at: whole(m.at, 0), name: str(m.name), color: oneOf(m.color, MARKER_COLORS, 'blue') }] : [])).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)) : []
}

/** Only of what a track has that moves. */
function trackKeys(v: unknown): KeyTracks | undefined {
  const kept = Object.entries(readKeys(v) ?? {}).filter(([name]) => name === 'gain' || name === 'pan')
  return kept.length ? Object.fromEntries(kept) : undefined
}

export function readDomain(v: unknown): FluxDomain | null {
  if (!isObj(v)) return null
  switch (v.type) {
    case 'bin':
      return { type: 'bin' }
    case 'media': {
      const marks = obj(v.marks)
      return { type: 'media', kind: oneOf(v.kind, ['video', 'audio', 'image'] as const, 'video'), file: readFile(v.file), assetId: str(v.assetId), marks: { inUs: wholeOrNull(marks.inUs, MAX_MICROS), outUs: wholeOrNull(marks.outUs, MAX_MICROS) } }
    }
    case 'twin':
      return {
        type: 'twin',
        documentId: str(v.documentId),
        documentKind: str(v.documentKind),
        view: word(v.view),
        viewName: str(v.viewName),
        copyId: str(v.copyId),
        seenAt: num(v.seenAt, 0, 0),
        follows: v.follows === true,
        vector: v.vector === true,
        x: num(v.x, 0),
        y: num(v.y, 0),
        width: num(v.width, 100, 0.01, 1e6),
        height: num(v.height, 100, 0.01, 1e6),
        layers: Array.isArray(v.layers) ? v.layers.flatMap((l) => (word(obj(l).id) ? [{ id: obj(l).id as string, name: str(obj(l).name) }] : [])) : [],
      }
    case 'sequence': {
      const r = readRate(v.rate, rate(25))!
      const range = obj(v.range)
      return {
        type: 'sequence',
        width: whole(v.width, 1920, 16, 16384),
        height: whole(v.height, 1080, 16, 16384),
        pixelAspect: num(v.pixelAspect, 1, 0.1, 10),
        rate: r,
        dropFrame: v.dropFrame === true && canDrop(r),
        sampleRate: whole(v.sampleRate, 48000, 8000, 384000),
        colorSpace: 'rec709',
        startAt: whole(v.startAt, 0),
        range: { in: wholeOrNull(range.in), out: wholeOrNull(range.out) },
        markers: readMarkers(v.markers),
        ...said({ gain: num(v.gain, 0, -96, 24), limiter: v.limiter === true }),
      }
    }
    case 'track':
      return { type: 'track', kind: oneOf(v.kind, ['video', 'audio'] as const, 'video'), muted: v.muted === true, solo: v.solo === true, ...said({ gain: num(v.gain, 0, -96, 24), pan: num(v.pan, 0, -1, 1), effects: readEffects(v.effects, 'audio'), keys: trackKeys(v.keys), captions: v.captions === true || undefined }) }
    case 'clip': {
      const source = readSource(v.source)
      if (!source) return null
      const s = obj(v.speed)
      const speed = Number.isInteger(s.num) && Number.isInteger(s.den) && (s.num as number) > 0 && (s.den as number) > 0 && (s.num as number) <= MAX_SPEED * (s.den as number) && (s.den as number) <= MAX_SPEED * (s.num as number) ? reduced({ num: s.num as number, den: s.den as number }) : { num: 1, den: 1 }
      const p = obj(v.placement)
      const place = (k: keyof typeof NO_PLACEMENT, min = -1e6, max = 1e6) => num(p[k], NO_PLACEMENT[k], min, max)
      return {
        type: 'clip',
        source,
        start: whole(v.start, 0),
        duration: whole(v.duration, 1, 1),
        in: whole(v.in, 0, 0, Number.MAX_SAFE_INTEGER),
        speed,
        reversed: v.reversed === true,
        enabled: v.enabled !== false,
        link: word(v.link),
        placement: { x: place('x'), y: place('y'), scale: place('scale', 0, 1000), stretch: place('stretch', -100, 100), rotation: place('rotation'), anchorX: place('anchorX'), anchorY: place('anchorY') },
        opacity: num(v.opacity, 1, 0, 1),
        blend: oneOf(v.blend, W3C_BLEND_MODES, 'normal'),
        gain: num(v.gain, 0, -96, 24),
        ...said({ pan: num(v.pan, 0, -1, 1), keys: readKeys(v.keys), effects: readEffects(v.effects), enter: readTransition(v.enter), leave: readTransition(v.leave), mask: readMask(v.mask), matte: oneOf(v.matte, ['alpha', 'inverted'] as const, null as never), parent: word(v.parent), motionBlur: v.motionBlur === true, shutter: num(v.shutter, 0, 0, 720), between: v.between === 'blend' ? ('blend' as const) : undefined, channels: ALL_CHANNEL_MAPS.find((c) => c === v.channels) }),
      }
    }
    default:
      return null
  }
}

export function readObject(v: unknown): FluxObject | null {
  if (!isObj(v) || !word(v.id)) return null
  const domain = readDomain(v.domain)
  if (!domain) return null
  const f = obj(v.flags)
  const flags: CreativeObjectFlags = { hidden: f.hidden === true, excludeFromExport: f.excludeFromExport === true, locked: f.locked === true, hitTestable: f.hitTestable !== false }
  return {
    id: v.id as string,
    parentId: word(v.parentId),
    order: str(v.order) || firstOrder(),
    name: str(v.name),
    transform: IDENTITY,
    flags,
    metadata: obj(v.metadata) as CreativeObjectMetadata,
    references: [],
    schema: whole(v.schema, 1, 1),
    domain,
  }
}

/** What each kind of thing can be in. */
const HOLDS: Readonly<Record<FluxDomain['type'], FluxDomain['type'] | null>> = { bin: 'bin', media: 'bin', twin: 'bin', sequence: 'bin', track: 'sequence', clip: 'track' }

/** The objects that make a project, whatever order they come in: what is in nothing it can be in is moved to the project, or left out. */
export function treeOf(objects: Iterable<FluxObject>): FluxPayload['tree'] {
  const all = new Map([...objects].map((o) => [o.id, o]))
  for (const o of [...all.values()]) {
    const holder = o.parentId ? all.get(o.parentId) : undefined
    const wanted = HOLDS[o.domain.type]
    if (o.parentId ? holder?.domain.type === wanted : wanted === 'bin') continue
    if (wanted === 'bin') all.set(o.id, { ...o, parentId: null })
    else all.delete(o.id)
  }
  // a track that went takes its clips with it
  for (const o of [...all.values()]) if (o.domain.type === 'clip' && !all.has(o.parentId!)) all.delete(o.id)
  // two people put two bins in each other: both come out
  for (const o of [...all.values()]) {
    if (o.domain.type !== 'bin') continue
    const seen = new Set<string>()
    let up: string | null = o.id
    while (up && !seen.has(up)) seen.add(up), (up = all.get(up)?.parentId ?? null)
    if (up) for (const id of seen) all.set(id, { ...all.get(id)!, parentId: null })
  }
  return settleOverlaps(treeFromObjects([...all.values()]))
}

export interface StoredFlux {
  flux: number
  objects: unknown[]
  [extra: string]: unknown
}

export function storedObject(o: FluxObject): Raw {
  const flags = Object.fromEntries(Object.entries(o.flags).filter(([k, v]) => v !== DEFAULT_FLAGS[k as keyof CreativeObjectFlags]))
  return {
    id: o.id,
    ...(o.parentId ? { parentId: o.parentId } : {}),
    order: o.order,
    name: o.name,
    ...(Object.keys(flags).length ? { flags } : {}),
    ...(Object.keys(o.metadata).length ? { metadata: o.metadata } : {}),
    ...(o.schema !== 1 ? { schema: o.schema } : {}),
    domain: o.domain,
  }
}

export function saveFlux(payload: FluxPayload): StoredFlux {
  const objects: unknown[] = []
  walk(payload.tree, (o) => objects.push(storedObject(o)))
  return { ...payload.extra, flux: FLUX_PAYLOAD_SCHEMA, objects }
}

export function loadFlux(raw: unknown, storedSchema: number): FluxPayload {
  if (storedSchema > FLUX_PAYLOAD_SCHEMA) throw new FluxLoadError(`schema ${storedSchema} is newer than ${FLUX_PAYLOAD_SCHEMA}`)
  if (!isObj(raw) || !Array.isArray(raw.objects)) throw new FluxLoadError('no objects')
  const { flux: _flux, objects, ...extra } = raw
  const tree = treeOf((objects as unknown[]).map(readObject).filter((o): o is FluxObject => !!o))
  return { tree, extra }
}
