import type { PictureOrigin } from '../../../interop/pictureOrigin'
import type { FluxEditor } from '../editor/editor'
import { sourceOf } from '../model/document'
import type { FrameGraph, Layer, ReadLayer } from '../model/evaluate'
import { fontsIn } from '../model/fontsIn'
import type { EffectKind } from '../model/look'
import { playSequence, playSource } from '../model/sounds'
import { timecode } from '../model/time'
import { FLUX_DOCUMENT_KIND, isClip } from '../model/types'
import { FileReaders } from '../playback/readers'
import { paintFrame, picturesOf, type Picture } from './compose'
import { wantFont } from './fonts'

/**
 * The frame looked at, whole and as a file. It goes through the very path the
 * monitors draw by (`evaluate`, then `paintFrame`), which is the one an export
 * of the film goes through (30.13).
 */
export interface Still {
  blob: Blob
  /** Of its file. */
  name: string
  graph: FrameGraph
  /** The moment, as the timeline writes it. */
  moment: string
  from: 'source' | 'program'
}

export async function stillOf(e: FluxEditor): Promise<Still | null> {
  const s = e.sequence
  const tree = e.payload?.tree
  if (!s || !tree) return null
  const source = e.focus === 'source' ? e.source : null
  const playable = source ? playSource(tree, source.of, s.domain.rate, Math.max(1, Math.min(e.sourceSpan, 1e9))) : playSequence(tree, s.id, Math.max(1, e.length))
  if (!playable) return null
  const at = source?.frame ?? e.frame
  const graph = playable.frame(at)
  const readers = new FileReaders(e.media)
  try {
    await Promise.all([...fontsIn(tree)].map((f) => wantFont(f)))
    const pictures = new Map<ReadLayer, Picture>()
    for (const l of picturesOf(graph)) {
      const picture = await readers.read(l, 1)
      if (picture) pictures.set(l, picture)
    }
    const canvas = document.createElement('canvas')
    canvas.width = graph.width
    canvas.height = graph.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    paintFrame(ctx, graph, pictures, 1)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    const moment = timecode(source ? at : at + s.domain.startAt, s.domain.rate, s.domain.dropFrame)
    return blob && { blob, graph, moment, from: source ? 'source' : 'program', name: `${(source ? 'source' : s.name).replace(/[\\/:*?"<>|]+/g, ' ').trim()} ${moment.replace(/[:;]/g, '-')}.png` }
  } finally {
    readers.dispose()
  }
}

/** The layers of a frame, those of the sequences placed in it as well, from the top down. */
const every = (layers: readonly Layer[]): Layer[] => [...layers].reverse().flatMap((l) => [l, ...(l.kind === 'group' ? every(l.frame.layers) : [])])

/**
 * Where a frame came from, for whatever is made of it (30.12): the film, the
 * sequence and the moment, the clips it shows and what was done to them, which is
 * in its pixels and cannot be taken out again.
 */
export function originOf(e: FluxEditor, still: Pick<Still, 'graph' | 'moment' | 'from'>, words: { effect: (kind: EffectKind) => string }): PictureOrigin | null {
  const tree = e.payload?.tree
  if (!tree || !e.documentId) return null
  const layers = every(still.graph.layers)
  const clips = still.from === 'source' ? [] : layers.map((l) => tree.objects[l.clipId]).filter(isClip)
  const source = still.from === 'source' && e.source ? sourceOf(tree, e.source.of) : null
  const shows = source ? [source.name] : clips.filter((c) => c.domain.source.kind !== 'graphic' || c.domain.source.graphic.type !== 'adjustment').map((c) => c.name)
  const look = layers.flatMap((l) => (l.effects ?? []).filter((x) => x.on).map((x) => words.effect(x.kind)))
  return {
    documentId: e.documentId,
    kind: FLUX_DOCUMENT_KIND,
    title: e.title,
    ...(source ? {} : { part: e.sequence?.name }),
    moment: still.moment,
    shows: [...new Set(shows)],
    look: [...new Set(look)],
    width: still.graph.width,
    height: still.graph.height,
  }
}
