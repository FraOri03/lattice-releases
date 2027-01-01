import { BudgetedCache } from '../../../perf/memory'
import type { MonitorFiles } from '../media/library'
import type { BackgroundWork } from '../media/work'
import type { FrameGraph, Layer, ReadLayer } from '../model/evaluate'
import type { Playable } from '../model/sounds'
import type { MediaObject, TwinObject } from '../model/types'
import { paintFrame, picturesOf, type Picture } from '../render/compose'
import { framesBudget, FrameStore } from './frames'
import { FileReaders } from './readers'

/**
 * Frames drawn before they are due (30.2, 30.14): with nobody at the keys, what is
 * hard to draw is drawn once and kept, and then plays as a picture does.
 *
 * A frame is kept under what is in it: the films, where each goes and what is
 * done to it. So nothing has to be told that it is out of date: a change to a clip
 * gives its frames another name and leaves the others theirs, and undoing it finds
 * the first ones again.
 */

/** Frames one after another that are alike: worth drawing ahead, and whether they are. */
export interface Stretch {
  from: number
  to: number
  ready: boolean
}

interface Known {
  /** Null: as quick to draw as to look up. */
  name: string | null
}

const twinName = ({ domain: d }: TwinObject) => `${d.copyId}/${d.seenAt}/${d.view ?? ''}/${d.x},${d.y},${d.width},${d.height}`
/** What is in a frame, in full: two that say the same look the same. */
export const contentOf = (graph: FrameGraph): string =>
  JSON.stringify(graph, (key, value: unknown) => (key === 'media' ? (value as MediaObject).domain.file.hash : key === 'twin' ? twinName(value as TwinObject) : key === 'clipId' || key === 'path' ? undefined : value))

const hard = (l: Layer): boolean => l.kind === 'group' || l.kind === 'adjust' || !!l.effects?.length || !!l.mask || !!l.matte || !!l.trail
/** More pictures than this on one another are hard as well. */
const MANY = 2
export const isHard = ({ layers }: FrameGraph): boolean => layers.length > MANY || layers.some(hard)

export class RenderedFrames {
  private readonly cache: BudgetedCache<Picture>
  private readonly known = new WeakMap<Playable, Known[]>()

  constructor(readonly budget = framesBudget() / 2) {
    this.cache = new BudgetedCache<Picture>(budget)
  }

  /** What a frame is kept under; null for one that is not worth keeping. */
  nameOf(playable: Playable, frame: number): string | null {
    let all = this.known.get(playable)
    if (!all) this.known.set(playable, (all = []))
    const have = (all[frame] ??= ((graph) => ({ name: isHard(graph) ? contentOf(graph) : null }))(playable.frame(frame)))
    return have.name
  }
  get(playable: Playable, frame: number, part: number): Picture | null {
    if (!this.cache.size) return null
    const name = this.nameOf(playable, frame)
    return name === null ? null : (this.cache.get(`${part}|${name}`) ?? null)
  }
  has(name: string, part: number): boolean {
    return this.cache.has(`${part}|${name}`)
  }
  put(name: string, part: number, picture: Picture, bytes: number): void {
    this.cache.set(`${part}|${name}`, picture, bytes)
  }
  get bytes(): number {
    return this.cache.usedBytes
  }
  clear(): void {
    this.cache.clear()
  }
}

/** How long nobody does anything before it begins. */
const REST = 900
/** Looked at for this long at a time, and no more, so that a hand is felt at once. */
const SLICE = 8
/** Frames told apart in one go: more than an hour's cut. */
const MOST = 100_000

export interface Wanted {
  playable: Playable
  part: number
  /** Where the playhead is: from there on first. */
  at: number
  range: { from: number; to: number } | null
}

const pause = () => new Promise<void>((r) => setTimeout(r, 0))

/** Draws them, while it is wanted. */
export class AheadOfTime {
  /** What is worth drawing ahead of what is looked at, and how much of it is. */
  stretches: readonly Stretch[] = []
  private wanted: Wanted | null = null
  private turn = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private readers: FileReaders | null = null

  constructor(
    media: MonitorFiles,
    private readonly frames: RenderedFrames,
    private readonly work: BackgroundWork,
    private readonly onChange: () => void,
    private readonly open: () => FileReaders = () => new FileReaders(media, new FrameStore(48 * 1024 * 1024)),
    private readonly rest = REST,
  ) {}

  /** What to draw ahead now; null for nothing. Said at every change: only another answer begins it again. */
  want(next: Wanted | null): void {
    const was = this.wanted
    if (was === next || (was && next && was.playable === next.playable && was.part === next.part && was.at === next.at && was.range?.from === next.range?.from && was.range?.to === next.range?.to)) return
    this.wanted = next
    this.stop()
    if (!next || next.playable !== was?.playable || next.part !== was.part) this.tell([])
    if (next) this.timer = setTimeout(() => void this.go(next, this.turn).catch(() => this.stop()), this.rest)
  }

  private stop(): void {
    this.turn++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.work.hold(this, false)
  }
  private tell(stretches: readonly Stretch[]): void {
    if (!stretches.length && !this.stretches.length) return
    this.stretches = stretches
    this.onChange()
  }

  private async go(w: Wanted, turn: number): Promise<void> {
    const on = () => turn === this.turn
    const { playable, part, at } = w
    const from = w.range?.from ?? 0
    const to = Math.min(w.range?.to ?? playable.length, playable.length, from + MOST)
    const names: (string | null)[] = []
    let since = performance.now()
    for (let f = from; f < to; f++) {
      names.push(this.frames.nameOf(playable, f))
      if (performance.now() - since < SLICE) continue
      await pause()
      if (!on()) return
      since = performance.now()
    }
    const tell = () => {
      const out: Stretch[] = []
      names.forEach((name, i) => {
        if (name === null) return
        const ready = this.frames.has(name, part)
        const last = out[out.length - 1]
        if (last && last.to === from + i && last.ready === ready) last.to++
        else out.push({ from: from + i, to: from + i + 1, ready })
      })
      this.tell(out)
    }
    tell()
    const size = Math.max(1, Math.round(playable.width * part)) * Math.max(1, Math.round(playable.height * part)) * 4
    // from the playhead on, then what is before it; no more than there is room for, or the first would go for the last
    const begin = Math.min(Math.max(at, from), to)
    const order = [...Array.from({ length: to - begin }, (_, i) => begin + i), ...Array.from({ length: begin - from }, (_, i) => from + i)].filter((f) => names[f - from] !== null).slice(0, Math.floor(this.frames.budget / size) - 1)
    const todo = order.filter((f) => !this.frames.has(names[f - from]!, part))
    if (!todo.length) return
    this.work.hold(this, true)
    let said = performance.now()
    try {
      this.readers ??= this.open()
      for (const f of todo) {
        await this.draw(playable, f, names[f - from]!, part, size)
        await pause()
        if (!on()) return
        if (performance.now() - said < 250) continue
        said = performance.now()
        tell()
      }
      tell()
    } finally {
      if (on()) this.work.hold(this, false)
    }
  }

  private async draw(playable: Playable, frame: number, name: string, part: number, bytes: number): Promise<void> {
    if (typeof OffscreenCanvas === 'undefined') return
    const graph = playable.frame(frame)
    const pictures = new Map<ReadLayer, Picture>()
    for (const l of picturesOf(graph)) {
      const picture = await this.readers?.read(l, part).catch(() => null)
      // one that is not here may come: a frame without it is not the frame
      if (!picture) return
      pictures.set(l, picture)
    }
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(graph.width * part)), Math.max(1, Math.round(graph.height * part)))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    paintFrame(ctx, graph, pictures, part)
    this.frames.put(name, part, canvas, bytes)
  }

  /** What was drawn is not to be trusted any more: a face has come, a twin is another. */
  again(): void {
    this.frames.clear()
    const { wanted } = this
    this.wanted = null
    this.want(wanted)
  }

  dispose(): void {
    this.stop()
    this.wanted = null
    this.readers?.dispose()
    this.readers = null
  }
}

/** The page's: both monitors play from it. */
export const fluxRendered = new RenderedFrames()
