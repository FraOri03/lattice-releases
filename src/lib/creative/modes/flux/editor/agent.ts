import type { AgentWork } from '../../../services/agentRecords'
import { afterBeat, planShow, type AgentRole, type Beat, type Show } from '../agent/show'
import { sequencesOf } from '../model/document'
import type { ClipObject, FluxPayload, FluxTree } from '../model/types'
import type { FluxEditor } from './editor'

/**
 * An agent at work on the project open (30.15): what it did, watching it come in,
 * and taking it back.
 *
 * What is played is over the project and not in it — a preview, like a gesture's —
 * so nothing is waited for: the film is whole from the start, a save writes all of
 * it, and the first key or click ends the show with everything in its place. What
 * the agent writes meanwhile waits for the end, and is then played in its turn.
 */

export interface AgentCursor {
  role: AgentRole
  clip: ClipObject
  /** How long it takes to get there. */
  ms: number
  /** Whether it has got there. */
  there: boolean
}

export interface Playing {
  by: string
  cursors: readonly AgentCursor[]
}

/** After the last clip, before the cursors go. */
const REST_MS = 900
/** The picture does not jump from one clip to another faster than this. */
const LOOK_MS = 450

export class AgentStage {
  playing: Playing | null = null
  /** Whether a change is shown coming in; the window says no when the reader wants less movement, or is not looking. */
  mayShow: () => boolean = () => false
  /** Whether the playhead goes where the agent works; not while somebody is watching something. */
  mayFollow: () => boolean = () => true
  private timers: ReturnType<typeof setTimeout>[] = []
  private back: { frame: number; view: FluxEditor['view'] } | null = null
  private veil: FluxPayload | null = null

  constructor(private readonly e: FluxEditor) {}

  /** What the agent did, last. */
  get work(): AgentWork | null {
    return this.e.company?.work ?? null
  }

  /** It has just written. */
  wrote(work: AgentWork, before: FluxPayload): void {
    if (this.mayShow()) this.play(before.tree, work.by)
  }

  /** All of its last session again, from what there was before. */
  watch(): boolean {
    const { work } = this
    const before = work && !work.undone ? this.e.company?.beforeAgent() : null
    return !!before && this.play(before.tree, work!.by, true)
  }

  /** Take back what it did, or bring it back. How many records moved. */
  swap(): number {
    this.skip()
    return this.e.company?.swapAgent() ?? 0
  }

  private play(before: FluxTree, by: string, asked = false): boolean {
    const { e } = this
    this.skip()
    const p = e.payload
    if (!p || !e.sequenceId || e.busy) return false
    let show: Show | null = planShow(before, p.tree, e.sequenceId)
    if (!show && asked) {
      // it worked in another sequence: that one is opened, since somebody asked to see it
      const other = sequencesOf(p.tree).find((s) => planShow(before, p.tree, s.id))
      if (!other) return false
      e.openSequence(other.id)
      show = planShow(before, p.tree, other.id)
    }
    if (!show) return false
    const follow = asked || this.mayFollow()
    if (follow) {
      this.back = { frame: e.frame, view: e.view }
      e.fit()
    }
    const next = new Map<AgentRole, Beat[]>()
    for (const b of show.beats) next.set(b.role, [...(next.get(b.role) ?? []), b])
    const cursors = (at: number): AgentCursor[] =>
      [...next].flatMap(([role, mine]) => {
        // the one it is on its way to; before it sets out, the one it has done; before the first, it is not there
        const going = mine.findIndex((b) => b.at > at)
        const b = going >= 0 && mine[going].at - mine[going].ms <= at + 2 ? mine[going] : mine[(going < 0 ? mine.length : going) - 1]
        return b ? [{ role, clip: b.where, ms: b.ms, there: b.at <= at }] : []
      })
    let tree = show.start
    let looked = -Infinity
    this.playing = { by, cursors: cursors(0) }
    this.show({ ...p, tree })
    for (const [i, b] of show.beats.entries()) {
      this.timers.push(
        setTimeout(() => {
          // an edit, or somebody else's preview: what is on screen is theirs
          if (e.shown !== this.veil) return this.end(false)
          tree = afterBeat(tree, b)
          this.playing = { by, cursors: cursors(b.at) }
          if (show.beats[i + 1]?.at === b.at) return
          this.show({ ...p, tree })
          if (b.at - looked < LOOK_MS) return
          looked = b.at
          if (follow && b.frame !== null) e.goTo(b.frame)
          e.touch()
        }, b.at),
      )
    }
    this.timers.push(setTimeout(() => this.end(true), show.lasts + REST_MS))
    return true
  }

  private show(p: FluxPayload): void {
    this.veil = p
    this.e.setPreview(p)
  }

  /** Everything in its place, now. */
  skip(): void {
    if (this.playing) this.end(this.e.shown === this.veil)
  }

  private end(mine: boolean): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
    this.playing = null
    this.veil = null
    const { back } = this
    this.back = null
    if (mine) this.e.setPreview(null)
    if (back) {
      this.e.view = back.view
      this.e.goTo(back.frame)
    }
    this.e.touch()
  }
}
