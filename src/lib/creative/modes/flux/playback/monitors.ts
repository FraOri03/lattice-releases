import type { FluxEditor } from '../editor/editor'
import type { Transport } from '../editor/commands'
import { sourceMarks } from '../editor/ops'
import { PART } from '../editor/preferences'
import { sourceId } from '../model/document'
import { mediaIn } from '../model/evaluate'
import { playSequence, playSource, type Playable } from '../model/sounds'
import { secondsToFrame } from '../model/time'
import { fontsIn } from '../model/fontsIn'
import type { ClipSource, FluxTree } from '../model/types'
import { dropSurfaces } from '../render/compose'
import { onFont, wantFont } from '../render/fonts'
import { FluxPlayer } from './player'
import { FileReaders } from './readers'
import { AheadOfTime, fluxRendered, type Stretch } from './rendered'
import { WebSpeaker } from './sound'

export type MonitorName = 'source' | 'program'

const AROUND_SECONDS = 2

/**
 * The two monitors (30.2): what each shows, kept to where the editor is, and the
 * keys that play whichever is looked at. One loudspeaker, so one plays at a time.
 */
export class Monitors implements Transport {
  readonly source: FluxPlayer
  readonly program: FluxPlayer
  private readonly listeners = new Set<() => void>()
  private readonly offs: (() => void)[]
  private version = 0
  private read: FluxTree | null = null
  private made: { program: readonly unknown[]; source: readonly unknown[] } = { program: [], source: [] }
  private shown: { program: number; source: number } = { program: -1, source: -1 }
  private playable: Playable | null = null
  private readonly ahead: AheadOfTime

  constructor(private readonly editor: FluxEditor, make: (name: MonitorName, onFrame: (frame: number) => void, onChange: () => void) => FluxPlayer = players(editor)) {
    const player = (name: MonitorName) =>
      make(
        name,
        (frame) => {
          this.shown[name] = frame
          editor.goTo(frame, name)
          if (name === 'program' && this.program.state.playing) editor.reveal(frame)
        },
        () => this.changed(),
      )
    this.ahead = new AheadOfTime(editor.media, fluxRendered, editor.media.work, () => editor.touch(true))
    this.source = player('source')
    this.program = player('program')
    this.offs = [
      editor.subscribe(() => this.follow()),
      // a file that arrives is seen where the playhead is
      editor.media.subscribe(() => {
        for (const p of [this.source, this.program]) if (!p.state.playing && p.shown >= 0) p.show(p.shown)
      }),
    ]
    this.offs.push(
      // and a face, when what is written was set in another till then
      onFont(() => {
        this.ahead.again()
        for (const p of [this.source, this.program]) if (!p.state.playing && p.shown >= 0) p.show(p.shown)
      }),
    )
    this.follow()
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  getVersion(): number {
    return this.version
  }
  private changed(): void {
    this.lookAhead()
    this.version++
    for (const fn of [...this.listeners]) fn()
  }

  private follow(): void {
    const e = this.editor
    const tree = e.shown?.tree ?? null
    const s = e.sequence
    if (tree && tree !== this.read) {
      this.read = tree
      for (const font of fontsIn(tree)) void wantFont(font)
    }
    this.give('program', [tree, e.sequenceId, e.length], () => (this.playable = tree && s ? playSequence(tree, s.id, e.length) : null))
    this.give('source', [tree, e.source && keyOf(e.source.of), s?.domain.rate.num, s?.domain.rate.den], () => (tree && s && e.source ? sourcePlayable(tree, e.source.of, s.domain.rate, e.sourceSpan) : null))
    const part = PART[e.preferences.quality]
    e.media.useProxies(e.preferences.proxies)
    for (const name of ['source', 'program'] as const) {
      this[name].setPart(part)
      const at = name === 'source' ? (e.source?.frame ?? -1) : e.frame
      if (at === this.shown[name]) continue
      this.shown[name] = at
      // the player says where it is itself; anywhere else, somebody moved the playhead
      if (at < 0 || this[name].state.playing) continue
      this[name].show(at)
      if (e.scrubbed && e.preferences.scrubSound) this[name].listen(at)
    }
    this.lookAhead()
  }

  /** While nothing plays and nothing is moved, what is hard to draw is drawn. */
  private lookAhead(): void {
    const e = this.editor
    const playing = this.source.going || this.program.going
    e.media.work.hold(this, playing)
    const { playable } = this
    const range = e.sequence?.domain.range
    const wanted = e.preferences.renderAhead && !playing && !e.busy && playable && e.length > 0
    this.ahead.want(wanted ? { playable, part: PART[e.preferences.quality], at: e.frame, range: range && range.in !== null && range.out !== null ? { from: range.in, to: range.out } : null } : null)
  }
  /** What is worth drawing ahead of the sequence, and what of it is ready. */
  get stretches(): readonly Stretch[] {
    return this.ahead.stretches
  }

  private give(name: MonitorName, key: readonly unknown[], make: () => Playable | null): void {
    if (key.length === this.made[name].length && key.every((k, i) => k === this.made[name][i])) return
    this.made[name] = key
    this[name].setPlayable(make())
    if (!this[name].state.playing) this.shown[name] = -1
  }

  /* ------------------------------- the keys ------------------------------- */

  private get looked(): MonitorName {
    return this.editor.focus === 'source' && this.editor.source ? 'source' : 'program'
  }
  private at(name: MonitorName): number {
    return name === 'source' ? (this.editor.source?.frame ?? 0) : this.editor.frame
  }

  private marked(name: MonitorName): { from: number; to: number } | undefined {
    const e = this.editor
    const { in: from, out: to } = name === 'source' ? sourceMarks(e) : (e.sequence?.domain.range ?? { in: null, out: null })
    if (from === null && to === null) return undefined
    const whole = name === 'source' ? e.sourceSpan : e.length
    const range = { from: from ?? 0, to: Math.min(whole, to ?? whole) }
    return range.to > range.from ? range : undefined
  }

  play(name: MonitorName, options: { range?: boolean } = {}): void {
    this.stop(name === 'source' ? 'program' : 'source')
    const range = options.range ? this.marked(name) : undefined
    void this[name].play(range ? range.from : this.at(name), { range, loop: this.editor.preferences.loop })
  }

  toggle(name: MonitorName = this.looked): void {
    if (this[name].going) this[name].stop()
    else this.play(name)
  }

  stop(name?: MonitorName): void {
    if (name) return this[name].stop()
    this.source.stop()
    this.program.stop()
  }

  shuttle(direction: 1 | -1): void {
    const name = this.looked
    this.stop(name === 'source' ? 'program' : 'source')
    this[name].shuttle(direction, this.at(name), { loop: this.editor.preferences.loop })
  }

  playRange(): void {
    this.play(this.looked, { range: true })
  }

  /** From a little before the playhead to a little after it, and back: how one looks at a cut. */
  playAround(): void {
    const name = this.looked
    const e = this.editor
    const rate = e.sequence?.domain.rate
    if (!rate) return
    const at = this.at(name)
    const by = secondsToFrame(AROUND_SECONDS, rate)
    const span = name === 'source' ? e.sourceSpan : e.length
    this.stop()
    void this[name].play(Math.max(0, at - by), { range: { from: Math.max(0, at - by), to: Math.min(span, at + by) }, loop: e.preferences.loop, back: at })
  }

  /** Files the picture at the playhead needs and that are not here. */
  missing(name: MonitorName): string[] {
    const e = this.editor
    const p = e.shown
    if (!p) return []
    const ids = name === 'program' ? (e.sequenceId ? mediaIn(p.tree, e.sequenceId) : []) : !e.source ? [] : e.source.of.kind === 'sequence' ? mediaIn(p.tree, e.source.of.sequenceId) : [sourceId(e.source.of) ?? '']
    const offline = new Set(e.offline().map((m) => m.id))
    return [...ids].filter((id) => offline.has(id))
  }

  dispose(): void {
    for (const off of this.offs) off()
    this.ahead.dispose()
    this.source.dispose()
    this.program.dispose()
    this.editor.media.work.hold(this, false)
    dropSurfaces()
    this.listeners.clear()
  }
}

const keyOf = (s: ClipSource) => sourceId(s) ?? ''

/** A still in the source monitor is one frame; anything else, its whole length. */
const sourcePlayable = (tree: FluxTree, of: ClipSource, rate: Parameters<typeof playSource>[2], span: number) => playSource(tree, of, rate, Number.isFinite(span) ? Math.max(1, span) : 1)

const players = (editor: FluxEditor) => (_: MonitorName, onFrame: (frame: number) => void, onChange: () => void) => new FluxPlayer(new FileReaders(editor.media), new WebSpeaker(editor.media), { onFrame, onChange, rendered: fluxRendered })
