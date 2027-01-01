import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/lib/theme/animateTheme'
import { isBook, lastStop, leftAt, pagesAround, pairsOf, restIn, roundFrom, type Leafing } from '@/lib/product3d/leafing'
import type { ProductDoc, SourceDocument, SurfaceLink, ViewId } from '@/lib/product3d/model'
import { bringPages, passing } from '@/lib/product3d/pages'
import type { Hold } from '@/lib/product3d/stage/stage'

/**
 * Leafing through a book (28.18): by its arrows, one page after another however
 * fast they are pressed, and by hand, where the page follows the pointer and
 * falls to the side it was let go on.
 */

/** Milliseconds a page takes to go over; a board is heavier and settles. */
const PAGE = 640
const BOARD = 940
/** How long it is left at a pair before the product keeps it. */
const LEFT = 700
/** Pages turned one by one towards one far away: the rest is not shown. */
const RUN = 4

const slow = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const settling = (t: number) => 1 - Math.pow(1 - t, 3)

export interface LeafingHandle {
  /** Where it is open now. Null: as the product says. */
  leaf: Leafing | null
  pages: ReadonlyMap<string, SurfaceLink>
  /** Where it is going, or is. */
  stop: number
  last: number
  go(by: number): void
  to(stop: number): void
  /** Take hold of what is under the hand. False where there is nothing to turn. */
  grab(hold: Hold): boolean
  /** Fractions of the frame since it was taken. */
  drag(dx: number, dy: number): void
  release(): void
}

interface Grip {
  from: number
  way: 1 | -1
  hold: Hold
  part: number
  /** Of late, a page a second. */
  speed: number
  when: number
}

export function useLeafing({ doc, view, source, epoch, onLeave }: { doc: ProductDoc; view: ViewId; source: SourceDocument | null; epoch: number; onLeave?: (openAt: number, opening: number) => void }): LeafingHandle | null {
  const book = isBook(doc)
  const [leaf, setLeaf] = useState<Leafing | null>(null)
  const [stop, setStop] = useState<number | null>(null)
  const last = book ? lastStop(doc) : 0
  const kept = `${doc.inside?.openAt ?? 0}|${doc.build.opening}`
  const mine = useRef(kept)
  const run = useRef({ frame: 0, target: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined, grip: null as Grip | null })
  const latest = useRef({ doc, view, leaf, last, onLeave })
  latest.current = { doc, view, leaf, last, onLeave }

  const halt = () => {
    cancelAnimationFrame(run.current.frame)
    clearTimeout(run.current.timer)
    run.current.frame = 0
  }
  useEffect(() => halt, [])
  // opened somewhere else, or another view: this is no longer where it is
  useEffect(() => {
    if (mine.current === kept) return
    mine.current = kept
    halt()
    run.current.grip = null
    setLeaf(null)
    setStop(null)
  }, [kept])

  const now = leaf ?? restIn(doc, view)
  const here = Math.min(now.at, last)
  const around = useMemo(() => (book ? pagesAround(doc, here) : []), [book, doc, here])
  const wanted = around.join('|')
  useEffect(() => {
    if (source && wanted) bringPages(source, wanted.split('|'))
  }, [source, wanted])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a page that was drawn is told by the epoch
  const pages = useMemo(() => passing(source, wanted ? wanted.split('|') : []), [source, wanted, epoch])

  const show = useCallback((next: Leafing) => {
    latest.current.leaf = next
    setLeaf(next)
  }, [])

  const left = useCallback(() => {
    clearTimeout(run.current.timer)
    run.current.timer = setTimeout(() => {
      const { doc: d, leaf: l, onLeave: keep } = latest.current
      const at = l && leftAt(d, l)
      if (!at || !keep) return
      mine.current = `${at.openAt}|${at.opening}`
      keep(at.openAt, at.opening)
    }, LEFT)
  }, [])

  /** From where it is to where it is wanted, a page at a time. */
  const play = useCallback(
    (from: number, finish = false) => {
      cancelAnimationFrame(run.current.frame)
      const { doc: d, view: v } = latest.current
      const start = latest.current.leaf ?? restIn(d, v)
      const { target } = run.current
      const way = Math.sign(target - from)
      if (!way) {
        run.current.frame = 0
        show({ ...start, at: target, ajar: target === 0 ? 180 : start.ajar, lean: 0, corner: 0 })
        left()
        return
      }
      const next = way > 0 ? Math.floor(from + 1e-6) + 1 : Math.ceil(from - 1e-6) - 1
      const pairs = pairsOf(d)
      const board = Math.min(from, next) < 1 || Math.max(from, next) > pairs
      const heavy = board && d.binding === 'bind-case'
      const queued = Math.abs(target - next)
      const time = ((heavy ? BOARD : PAGE) * (finish ? 0.35 + 0.65 * Math.abs(next - from) : 1)) / (1 + queued * 0.9)
      const began = performance.now()
      const corner = finish ? start.corner : board ? 0 : 0.45
      // opening it, nothing is seen of how far it was open before
      const ajar = Math.floor(from) === 0 && from === 0 ? 180 : start.ajar
      const step = () => {
        const t = Math.min(1, (performance.now() - began) / time)
        const at = from + (next - from) * (finish ? settling(t) : slow(t))
        const p = at - Math.floor(at)
        const lean = finish ? start.lean * (1 - t) - way * 0.5 * t : Math.cos(Math.PI * p) * 0.8
        if (t < 1) {
          show({ at, ajar: ajar + (180 - ajar) * t, lean, corner })
          run.current.frame = requestAnimationFrame(step)
          return
        }
        show({ at: next, ajar: 180, lean: 0, corner: 0 })
        play(next)
      }
      run.current.frame = requestAnimationFrame(step)
    },
    [show, left],
  )

  const to = useCallback(
    (wantedStop: number) => {
      if (run.current.grip) return
      const { doc: d, view: v, last: end } = latest.current
      const l = latest.current.leaf ?? restIn(d, v)
      const target = Math.max(0, Math.min(end, Math.round(wantedStop)))
      clearTimeout(run.current.timer)
      run.current.target = target
      setStop(target)
      if (prefersReducedMotion()) {
        halt()
        show({ at: target, ajar: 180, lean: 0, corner: 0 })
        left()
        return
      }
      const far = Math.abs(target - l.at) > RUN
      if (run.current.frame && !far) return
      const from = far ? target - Math.sign(target - l.at) * RUN : l.at
      if (far) show({ at: from, ajar: 180, lean: 0, corner: 0 })
      play(from)
    },
    [play, show, left],
  )

  const go = useCallback(
    (by: number) => {
      const { doc: d, view: v } = latest.current
      const l = latest.current.leaf ?? restIn(d, v)
      to((run.current.frame ? run.current.target : Math.round(l.at)) + by)
    },
    [to],
  )

  const grab = useCallback(
    (hold: Hold): boolean => {
      const { doc: d, view: v, last: end } = latest.current
      const l = latest.current.leaf ?? restIn(d, v)
      const from = Math.round(run.current.frame ? run.current.target : l.at)
      const way = hold.across > 0 !== d.rtl ? 1 : -1
      if (from + way < 0 || from + way > end) return false
      halt()
      run.current.grip = { from, way, hold, part: 0, speed: 0, when: performance.now() }
      show({ at: from, ajar: from === 0 ? 180 : l.ajar, lean: 0, corner: 0 })
      return true
    },
    [show],
  )

  const drag = useCallback(
    (dx: number, dy: number) => {
      const { grip } = run.current
      if (!grip) return
      const { hold, way, from } = grip
      const long = hold.way.x ** 2 + hold.way.y ** 2
      if (!long) return
      // how much of its way across the hand has gone, for a point this far from the spine
      const along = ((dx * hold.way.x + dy * hold.way.y) / long) * Math.sign(hold.across || 1)
      const over = Math.min(from, from + way) < 1 || Math.max(from, from + way) >= latest.current.last
      const part = roundFrom(along * 2, Math.max(0.45, Math.abs(hold.across)), over)
      const when = performance.now()
      const since = Math.max(8, when - grip.when)
      grip.speed = grip.speed * 0.6 + (((part - grip.part) * 1000) / since) * 0.4
      Object.assign(grip, { part, when })
      const l = latest.current.leaf!
      show({ at: from + way * Math.min(0.9995, part), ajar: from === 0 ? 180 : l.ajar + (180 - l.ajar) * Math.min(1, part * 1.5), lean: way * 0.85, corner: Math.max(-1, Math.min(1, (hold.up - 0.5) * 2)) })
    },
    [show],
  )

  const release = useCallback(() => {
    const { grip } = run.current
    run.current.grip = null
    if (!grip) return
    const over = grip.part > 0.5 ? grip.speed > -1.2 : grip.speed > 1.2
    const target = grip.from + (over ? grip.way : 0)
    run.current.target = target
    setStop(target)
    const { at } = latest.current.leaf!
    if (at === target) return play(at)
    play(at, true)
  }, [play])

  if (!book) return null
  return { leaf, pages, stop: stop ?? Math.round(now.at), last, go, to, grab, drag, release }
}
