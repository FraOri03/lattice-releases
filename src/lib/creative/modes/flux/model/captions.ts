import { clipsOf, endOf, lastIn, makeClip, makeTrack, tracksOfKind } from './document.js'
import { graphicFor } from './presets.js'
import { batch, insertPatch, patchBetween, type FluxPatch } from './patch.js'
import { removeMany } from '../../../object/tree.js'
import { framesToSeconds, secondsToFrame } from './time.js'
import type { ClipObject, FluxTree, SequenceObject, TrackObject } from './types.js'

/**
 * Captions (30.10): words on a track of their own, each a title from when it is
 * said to when it goes. Being titles they are looked at, moved and styled as any
 * other; being on that track they are read from an SRT file and written to one.
 */

export interface Cue {
  /** Seconds. */
  from: number
  to: number
  text: string
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/
const seconds = (s: string): number | null => {
  const m = TIME.exec(s)
  return m && Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000
}

/** SRT, and WebVTT, which differ by a header and a comma. What is not a cue is passed over. */
export function parseCues(text: string): Cue[] {
  const out: Cue[] = []
  for (const block of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n')
    const at = lines.findIndex((l) => l.includes('-->'))
    if (at < 0) continue
    const [a, b] = lines[at].split('-->')
    const [from, to] = [seconds(a), seconds(b)]
    const said = lines
      .slice(at + 1)
      .join('\n')
      .replace(/<\/?[a-z][^>]*>|\{\\[^}]*\}/gi, '')
      .trim()
    if (from !== null && to !== null && to > from && said) out.push({ from, to, text: said })
  }
  return out.sort((x, y) => x.from - y.from)
}

const stamp = (s: number): string => {
  const ms = Math.round(s * 1000)
  const two = (v: number) => String(v).padStart(2, '0')
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`
}

export const cuesToSrt = (cues: readonly Cue[]): string => cues.map((c, i) => `${i + 1}\n${stamp(c.from)} --> ${stamp(c.to)}\n${c.text}\n`).join('\n')

export const captionTrack = (tree: FluxTree, sequenceId: string): TrackObject | null => tracksOfKind(tree, sequenceId, 'video').find((t) => t.domain.captions) ?? null

export const captionsOf = (tree: FluxTree, sequenceId: string): readonly ClipObject[] => {
  const t = captionTrack(tree, sequenceId)
  return t ? clipsOf(tree, t.id) : []
}

export const captionText = (c: ClipObject): string => (c.domain.source.kind === 'graphic' && c.domain.source.graphic.type === 'text' ? c.domain.source.graphic.text : '')

/** The captions of a sequence, from a frame of it on, as cues of a file that begins there. */
export function cuesOf(tree: FluxTree, s: SequenceObject, from = 0, to = Infinity): Cue[] {
  return captionsOf(tree, s.id)
    .filter((c) => c.domain.enabled && endOf(c) > from && c.domain.start < to)
    .map((c) => ({ from: framesToSeconds(Math.max(c.domain.start, from) - from, s.domain.rate), to: framesToSeconds(Math.min(endOf(c), to) - from, s.domain.rate), text: captionText(c) }))
    .filter((c) => c.text)
}

const nameOf = (text: string) => text.split('\n')[0].slice(0, 60)

/** Put cues on the captions' track, made over the others if there is none. `replace`: in the place of the ones there are. */
export function putCues(tree: FluxTree, s: SequenceObject, cues: readonly Cue[], trackName: string, replace: boolean): { patch: FluxPatch; clips: ClipObject[] } | null {
  const have = captionTrack(tree, s.id)
  const { graphic, x, y } = graphicFor('caption', s.domain)
  const track = have ?? { ...makeTrack(s.id, 'video', lastIn(tree, s.id), trackName), domain: { type: 'track' as const, kind: 'video' as const, muted: false, solo: false, captions: true as const } }
  const there = have && !replace ? clipsOf(tree, have.id) : []
  // styled as the ones there are: one that was changed says how the others are wanted
  const like = have ? clipsOf(tree, have.id)[0] : undefined
  const model = like?.domain.source.kind === 'graphic' && like.domain.source.graphic.type === 'text' ? like : null
  const clips: ClipObject[] = []
  let free = 0
  for (const cue of cues) {
    const start = Math.max(free, secondsToFrame(cue.from, s.domain.rate))
    const end = Math.max(start + 1, secondsToFrame(cue.to, s.domain.rate))
    if (there.some((c) => c.domain.start < end && endOf(c) > start)) continue
    free = end
    const base = model?.domain.source.kind === 'graphic' ? model.domain.source.graphic : graphic
    const made = makeClip(track.id, nameOf(cue.text), { kind: 'graphic', graphic: { ...base, text: cue.text } as typeof graphic }, { start, duration: end - start })
    clips.push({ ...made, domain: { ...made.domain, placement: model?.domain.placement ?? { ...made.domain.placement, x, y } } })
  }
  if (!clips.length) return null
  const without = have && replace ? patchBetween(tree, removeMany(tree, clipsOf(tree, have.id).map((c) => c.id)).tree as FluxTree) : null
  return { patch: batch([without, insertPatch([...(have ? [] : [track]), ...clips])])!, clips }
}
