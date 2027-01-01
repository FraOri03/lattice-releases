import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { fluxCommand, hostOf, runFluxCommand } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { addMarker, addTrack, canPaste, changeTrack, deleteTrack, moveTrack, placeTrack, putSource, renameObject, trackBeside } from '@/lib/creative/modes/flux/editor/ops'
import { LEAST_ROW, MOST_ROW } from '@/lib/creative/modes/flux/editor/preferences'
import { cursorAt, press, scrub, snapFrames, snapped, type Drag, type Press } from '@/lib/creative/modes/flux/editor/timeline'
import { TOOL_KEY, type FluxTool } from '@/lib/creative/modes/flux/editor/tools'
import { endOf, givesKinds, sourceLength, sourceOf, STILL_SECONDS } from '@/lib/creative/modes/flux/model/document'
import { formatTime, fpsOf, rateLabel, secondsToFrame, TIME_FORMATS, type TimeFormat } from '@/lib/creative/modes/flux/model/time'
import { isClip, isMedia, type ClipSource, type MarkerColor } from '@/lib/creative/modes/flux/model/types'
import { frameAt, hitAt, rowAt, rowsHeight, rowsOf, RULER, xOf, type Row } from '@/lib/creative/modes/flux/render/layout'
import { paintMap, paintReady, paintRemarks } from '@/lib/creative/modes/flux/render/clipPictures'
import { MARKER_INK, paintLanes, paintRuler, paletteOf, type Over } from '@/lib/creative/modes/flux/render/timeline'
import { propertyName } from '@/lib/creative/modes/flux/i18n/tools'
import { commentsOf, remarksOf } from '@/lib/creative/modes/flux/editor/remarks'
import { addEffect, addTransition, toKey } from '@/lib/creative/modes/flux/editor/motion'
import { carried, carriedLook, fluxDrag } from './fluxDrag'
import { TimelineCursors } from './FluxAgent'
import { KeyButtons, useProperty } from './fluxKeys'
import { FOCUS, Glyph, Select, Time } from './fluxFields'
import { ownKeys, useFlux, useFluxLive, useFluxText, useTimes } from './useFlux'

/** The timeline (30.3): the tracks at the left, what is on them beside, and the time over it. */

const HEADER = 250
/** How tall the whole sequence is, in little. */
const MAP = 16
const ROW = { essentials: 38, edit: 48 }

export function FluxTimeline({ editor, readOnly, tall, keys }: { editor: FluxEditor; readOnly: boolean; tall?: boolean; /** Show the keys of what is selected, a row for each property. */ keys?: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const s = editor.sequence
  const tree = editor.shown?.tree
  const height = tall ? ROW.edit : ROW.essentials
  const heights = useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.heights,
  )
  const open = keys ? editor.selected : null
  const rows = useMemo(() => (tree ? rowsOf(tree, editor.sequenceId, height, open ?? [], heights) : []), [tree, editor.sequenceId, height, open, heights])
  if (!s) return null
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel text-[12px] text-ink" role="region" aria-label={text.timeline.label} onKeyDown={ownKeys}>
      <Controls editor={editor} readOnly={readOnly} />
      <Lanes editor={editor} rows={rows} readOnly={readOnly} />
      <Footer />
    </div>
  )
}

const keyOf = (id: string) => {
  const key = fluxCommand(id)?.key
  return key ? prettyCombo(key) : undefined
}

function Controls({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  const text = useFluxText()
  const w = text.timeline
  const run = (name: string) => () => void runFluxCommand(editor, `flux.${name}`, !readOnly)
  const add = useMenu()
  return (
    <div className="flex h-[38px] flex-none items-center gap-1 border-b border-bord px-2">
      <h3 className="min-w-0 truncate pr-1 font-medium" title={w.title(editor.sequence!.name)}>
        {w.title(editor.sequence!.name)}
      </h3>
      <Glyph icon="flux.trackNew" label={w.addAbove} haspopup disabled={readOnly} onClick={(e) => add.onContextMenu(e)} />
      <ContextMenu
        menu={add}
        label={w.addAbove}
        entries={(['video', 'audio'] as const).map((kind) => ({ id: kind, label: text.commands[kind === 'video' ? 'addVideoTrack' : 'addAudioTrack'], onSelect: () => void addTrack(editor, kind) }))}
      />
      <Glyph icon="flux.snap" label={text.commands.snapping} shortcut={keyOf('flux.snapping')} pressed={editor.preferences.snapping} onClick={run('snapping')} />
      <Glyph icon="flux.range" label={text.commands.markClip} shortcut={keyOf('flux.markClip')} disabled={readOnly} onClick={run('markClip')} />
      <Glyph icon="flux.fit" label={w.fit} onClick={() => editor.fit()} />
      <span className="flex-1" />
      <Playhead editor={editor} />
      <button type="button" disabled={readOnly} onMouseDown={(e) => e.preventDefault()} onClick={run('openMarkers')} className={`h-7 cursor-pointer rounded-md px-2 text-[11px] hover:bg-panel2 disabled:opacity-40 ${FOCUS}`}>
        {w.markers}
      </button>
      <Zoom editor={editor} />
    </div>
  )
}

/** Where one is, typed in to go somewhere else. */
export function Playhead({ editor }: { editor: FluxEditor }) {
  useFluxLive(editor)
  const text = useFluxText()
  return (
    <span className="w-[86px] flex-none text-right text-[13px]">
      <Time
        editor={editor}
        label={text.time.label}
        hideLabel
        accent
        moment
        value={editor.frame}
        onCommit={(f) => {
          editor.goTo(f)
          editor.reveal(f)
        }}
      />
    </span>
  )
}

function Zoom({ editor }: { editor: FluxEditor }) {
  useFluxLive(editor)
  const text = useFluxText()
  // 100% is a second as long as the frames draw it: 92 px
  const second = editor.view.scale * fpsOf(editor.sequence!.domain.rate)
  const percent = Math.round((second / 92) * 100)
  return (
    <span className="flex flex-none items-center gap-1">
      <input
        type="range"
        min={-9}
        max={7}
        step={0.05}
        value={Math.log2(second / 92)}
        aria-label={text.timeline.zoom}
        aria-valuetext={`${percent}%`}
        onChange={(e) => editor.zoomBy((2 ** Number(e.currentTarget.value) * 92) / second)}
        className="h-1 w-20 cursor-pointer accent-[var(--accent)]"
      />
      <output className="w-11 text-right text-[11px] text-muted tabular-nums">{percent}%</output>
    </span>
  )
}

/* -------------------------------- the tracks -------------------------------- */

/** The tracks' names, one under another. One is dragged by its name to where another of its kind is. */
function Tracks({ editor, rows, readOnly }: { editor: FluxEditor; rows: readonly Row[]; readOnly: boolean }) {
  const list = useRef<HTMLUListElement>(null)
  const [moving, setMoving] = useState<{ id: string; over: Row | null } | null>(null)
  const carry = (row: Row) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (readOnly || e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      setMoving({ id: row.track.id, over: null })
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (!moving || !list.current) return
      const at = rowAt(rows, e.clientY - list.current.getBoundingClientRect().top)
      const over = at && !at.property && at.track.domain.kind === row.track.domain.kind && at.track.id !== moving.id ? at : null
      if (over !== moving.over) setMoving({ ...moving, over })
    },
    onPointerUp: () => {
      if (moving?.over) placeTrack(editor, moving.id, moving.over.track.id)
      setMoving(null)
    },
    onPointerCancel: () => setMoving(null),
  })
  const from = rows.find((r) => r.track.id === moving?.id)
  return (
    <ul ref={list} className="relative flex-none border-r border-bord" style={{ width: HEADER }}>
      {rows.map((r) => (r.property ? <PropertyHeader key={`${r.property.clipId}.${r.property.name}`} editor={editor} row={r} readOnly={readOnly} /> : <TrackHeader key={r.track.id} editor={editor} row={r} readOnly={readOnly} carry={carry(r)} />))}
      {moving?.over && from && <li aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-accent" style={{ top: moving.over.y < from.y ? moving.over.y : moving.over.y + moving.over.height - 2 }} />}
    </ul>
  )
}

type Carry = Pick<React.HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>

function TrackHeader({ editor, row, readOnly, carry }: { editor: FluxEditor; row: Row; readOnly: boolean; carry: Carry }) {
  const text = useFluxText()
  const w = text.timeline
  const menu = useMenu()
  const [naming, setNaming] = useState(false)
  const { track, label } = row
  const { kind, muted, solo } = track.domain
  const { hidden, locked } = track.flags
  const targeted = editor.targets[kind] === track.id
  const entries: MenuEntry[] = [
    { id: 'rename', label: text.common.rename, disabled: readOnly, onSelect: () => setNaming(true) },
    ...(kind === 'audio' ? [{ id: 'solo', label: w.solo(label), checked: solo, toggle: true, disabled: readOnly, onSelect: () => void changeTrack(editor, track.id, 'solo') }] : []),
    ...(['up', 'down'] as const).map((way) => ({ id: way, label: text.working[way], disabled: readOnly || !trackBeside(editor, track.id, way), onSelect: () => void moveTrack(editor, track.id, way) })),
    { id: 'rule', separator: true as const },
    { id: 'taller', label: text.working.taller, disabled: row.height >= MOST_ROW, onSelect: () => editor.setHeight([track.id], row.height + STEP) },
    { id: 'shorter', label: text.working.shorter, disabled: row.height <= LEAST_ROW, onSelect: () => editor.setHeight([track.id], row.height - STEP) },
    { id: 'alike', label: text.working.alike, onSelect: () => editor.setHeight(editor.tracks().map((t) => t.id), row.height) },
    { id: 'usual', label: text.working.usual, disabled: !Object.keys(editor.heights).length, onSelect: () => editor.setHeight(editor.tracks().map((t) => t.id), null) },
    { id: 'rule2', separator: true as const },
    { id: 'delete', label: w.deleteTrack, disabled: readOnly, onSelect: () => void deleteTrack(editor, track.id) },
  ]
  const off = kind === 'video' ? hidden : muted
  return (
    <li className={`relative flex items-center gap-1 border-b border-bord px-2 ${targeted ? 'bg-panel2' : 'bg-panel'}`} style={{ height: row.height }} onContextMenu={menu.onContextMenu}>
      <button type="button" aria-pressed={targeted} aria-label={w.target(label)} title={w.target(label)} onMouseDown={(e) => e.preventDefault()} onClick={() => editor.target(kind, track.id)} className={`h-6 w-7 flex-none cursor-pointer rounded text-[10px] ${targeted ? 'font-semibold text-accent' : 'text-muted'} hover:bg-bg ${FOCUS}`}>
        {label}
      </button>
      <Glyph small icon={kind === 'video' ? (off ? 'flux.hidden' : 'flux.visible') : off ? 'flux.muted' : 'flux.heard'} label={(kind === 'video' ? (off ? w.show : w.hide) : off ? w.unmute : w.mute)(label)} disabled={readOnly} onClick={() => void changeTrack(editor, track.id, kind === 'video' ? 'hidden' : 'muted')} />
      <Glyph small icon={locked ? 'flux.locked' : 'flux.unlocked'} label={(locked ? w.unlock : w.lock)(label)} disabled={readOnly} onClick={() => void changeTrack(editor, track.id, 'locked')} />
      {naming ? (
        <input
          autoFocus
          defaultValue={track.name}
          aria-label={text.common.rename}
          className="h-6 w-full min-w-0 rounded border border-accent bg-bg px-1 text-[11px] outline-none"
          onBlur={(e) => {
            setNaming(false)
            renameObject(editor, track.id, e.currentTarget.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setNaming(false)
          }}
        />
      ) : (
        <span {...carry} className={`min-w-0 flex-1 truncate text-[11px] leading-6 font-medium ${readOnly ? '' : 'cursor-grab touch-none active:cursor-grabbing'} ${off || locked ? 'text-muted' : ''}`} onDoubleClick={() => !readOnly && setNaming(true)}>
          {track.name || (kind === 'video' ? text.media.filters.video : text.media.filters.audio)}
          {solo && <span className="ml-1 text-accent">S</span>}
        </span>
      )}
      <ContextMenu menu={menu} entries={entries} label={w.trackMenu} />
      <HeightGrip editor={editor} id={track.id} height={row.height} label={text.working.height(label)} />
    </li>
  )
}

/** How much the arrows, and the menu, make a row taller or shorter. */
const STEP = 16

/** The lower edge of a track, taken by a hand or by the arrows. Pressed twice, it is as tall as they come again. */
function HeightGrip({ editor, id, height, label }: { editor: FluxEditor; id: string; height: number; label: string }) {
  const from = useRef<{ y: number; height: number } | null>(null)
  const drop = () => {
    if (from.current) editor.setHeight([id], editor.heights[id] ?? null)
    from.current = null
  }
  return (
    <span
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuenow={height}
      aria-valuemin={LEAST_ROW}
      aria-valuemax={MOST_ROW}
      tabIndex={0}
      title={label}
      className={`absolute inset-x-0 bottom-0 z-[1] h-1.5 cursor-row-resize touch-none hover:bg-accent/40 ${FOCUS}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = { y: e.clientY, height }
      }}
      onPointerMove={(e) => from.current && e.clientY !== from.current.y && editor.setHeight([id], from.current.height + e.clientY - from.current.y, false)}
      onPointerUp={drop}
      onPointerCancel={drop}
      onDoubleClick={() => editor.setHeight([id], null)}
      onKeyDown={(e) => {
        const to = { ArrowDown: height + STEP / 2, ArrowUp: height - STEP / 2, Home: LEAST_ROW, End: MOST_ROW, Enter: null }[e.key]
        if (to === undefined) return
        e.preventDefault()
        e.stopPropagation()
        editor.setHeight([id], to)
      }}
    />
  )
}

/** One property of the clip over it, with its keys in the lane beside. */
function PropertyHeader({ editor, row, readOnly }: { editor: FluxEditor; row: Row; readOnly: boolean }) {
  const text = useFluxText()
  const { clipId, name } = row.property!
  const ids = useMemo(() => [clipId], [clipId])
  const state = useProperty(editor, ids, name)
  const c = editor.shown?.tree.objects[clipId]
  const label = propertyName(text, name, (id) => (isClip(c) ? c.domain.effects?.find((x) => x.id === id)?.kind : undefined))
  return (
    <li className="flex items-center gap-1 border-b border-bord bg-panel pr-2 pl-9 text-[11px]" style={{ height: row.height }}>
      <span className="min-w-0 flex-1 truncate" title={label}>
        {label}
      </span>
      <Glyph small icon="flux.previous" label={text.commands.previousKey} onClick={() => toKey(editor, -1, name)} />
      <KeyButtons editor={editor} ids={ids} name={name} label={label} disabled={readOnly || row.track.flags.locked} state={state} />
      <Glyph small icon="flux.next" label={text.commands.nextKey} onClick={() => toKey(editor, 1, name)} />
    </li>
  )
}

/* --------------------------------- the lanes --------------------------------- */

function Lanes({ editor, rows, readOnly }: { editor: FluxEditor; rows: readonly Row[]; readOnly: boolean }) {
  const text = useFluxText()
  const w = text.timeline
  const ruler = useRef<HTMLCanvasElement>(null)
  const lanes = useRef<HTMLCanvasElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)
  const map = useRef<HTMLCanvasElement>(null)
  const over = useRef<Over>({})
  const drag = useRef<{ drag: Drag; last: Press; id: number } | null>(null)
  const menu = useMenu()
  const live = useRef({ rows, readOnly, words: w })
  live.current = { rows, readOnly, words: w }
  const paint = useRef(() => {})

  useEffect(() => {
    let frame = 0
    let stale = true
    const canvases = [ruler.current!, lanes.current!] as const
    let colours = paletteOf(canvases[1])
    // what the lanes were last drawn from: the playhead moving is not in it
    let drawn: readonly unknown[] = []
    const draw = () => {
      frame = 0
      const [r, l] = canvases
      const box = scroller.current
      if (!box) return
      playhead(r)
      const now = [editor.shown, editor.view, editor.selected, editor.gap, editor.editPoint, editor.keys, editor.keyDrag, editor.snappedAt, editor.sequenceId, box.clientHeight, box.scrollTop, editor.preferences, hostOf(editor)?.transport?.stretches]
      if (!stale && now.length === drawn.length && now.every((v, i) => v === drawn[i])) return
      drawn = now
      stale = false
      const { width } = editor.view
      const height = box.clientHeight
      const dpr = window.devicePixelRatio || 1
      const size = (c: HTMLCanvasElement, h: number) => {
        const [cw, ch] = [Math.round(width * dpr), Math.round(h * dpr)]
        if (c.width !== cw) c.width = cw
        if (c.height !== ch) c.height = ch
        c.style.width = `${width}px`
        c.style.height = `${h}px`
        const ctx = c.getContext('2d')
        ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
        return ctx
      }
      const top = size(r, RULER)
      if (top) {
        paintRuler(top, editor, width, colours, inksFrom(l))
        paintReady(top, editor, hostOf(editor)?.transport?.stretches ?? [], width, RULER - 3)
        paintRemarks(top, editor, remarksOf(editor), width, colours)
      }
      const ctx = size(l, height)
      const offline = new Set(editor.offline().map((m) => m.id))
      if (ctx) paintLanes(ctx, editor, { rows: live.current.rows, width, height, top: box.scrollTop, over: { ...over.current, marquee: drag.current?.drag.marquee?.() }, offline, words: { offline: live.current.words.isOffline } }, colours)
      if (thumb.current) {
        const { left, scale } = editor.view
        const whole = Math.max(editor.length + width / scale / 2, left + width / scale)
        thumb.current.style.left = `${(left / whole) * 100}%`
        thumb.current.style.width = `${Math.max(2, (width / scale / whole) * 100)}%`
        const m = map.current && size(map.current, MAP)
        if (m) paintMap(m, editor, live.current.rows, width, MAP, whole, colours)
      }
    }
    const playhead = (r: HTMLCanvasElement) => {
      const x = xOf(editor, editor.frame)
      if (head.current) {
        head.current.style.transform = `translateX(${Math.round(x)}px)`
        head.current.style.visibility = x < -1 || x > editor.view.width ? 'hidden' : 'visible'
      }
      r.setAttribute('aria-valuenow', String(editor.frame))
      const at = editor.sequence?.domain
      if (at) r.setAttribute('aria-valuetext', formatTime(editor.frame, at.rate, at.dropFrame, editor.preferences.timeFormat))
    }
    const later = () => void (frame ||= requestAnimationFrame(draw))
    paint.current = () => {
      stale = true
      later()
    }
    const fit = new ResizeObserver(() => {
      editor.resizeView(Math.max(0, (scroller.current?.clientWidth ?? 0) - HEADER))
      paint.current()
    })
    fit.observe(scroller.current!)
    const offs = [editor.subscribe(later), editor.media.subscribe(() => paint.current()), commentsOf(editor)?.subscribe(() => paint.current()) ?? (() => undefined)]
    // the theme is on the root element: what is drawn is drawn again in its colours
    const theme = new MutationObserver(() => {
      colours = paletteOf(canvases[1])
      paint.current()
    })
    theme.observe(document.documentElement, { attributes: true })
    paint.current()
    return () => {
      cancelAnimationFrame(frame)
      fit.disconnect()
      theme.disconnect()
      for (const off of offs) off()
    }
  }, [editor])
  useEffect(() => paint.current(), [rows])

  const point = (e: { clientX: number; clientY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): Press => {
    const b = lanes.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top + scroller.current!.scrollTop, shift: e.shiftKey, mod: e.ctrlKey || e.metaKey, alt: e.altKey }
  }

  // a drag at the edge of the window takes the timeline along
  const edge = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const along = () => {
    const d = drag.current
    if (!d || editor.tool === 'hand') return
    const { width, scale, left } = editor.view
    const past = d.last.x < 0 ? d.last.x : d.last.x > width ? d.last.x - width : 0
    if (!past) return
    editor.scrollTo(left + Math.max(-40, Math.min(40, past)) / scale)
    if (editor.view.left !== left) d.drag.move(d.last)
  }
  // taken off the screen in the middle of one, it is let go of
  useEffect(
    () => () => {
      clearInterval(edge.current)
      drag.current?.drag.cancel()
      drag.current = null
    },
    [editor],
  )

  const begin = (e: ReactPointerEvent<HTMLCanvasElement>, make: (p: Press) => Drag) => {
    if (e.button !== 0 || drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = point(e)
    if (editor.focus !== 'program') editor.focus = 'program'
    drag.current = { drag: make(p), last: p, id: e.pointerId }
    edge.current = setInterval(along, 40)
    if (drag.current.drag.cursor) e.currentTarget.style.cursor = drag.current.drag.cursor
  }
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const p = point(e)
    if (drag.current) {
      drag.current.last = p
      drag.current.drag.move(p)
      paint.current()
      return
    }
    if (e.currentTarget !== lanes.current) return
    e.currentTarget.style.cursor = cursorAt(editor, rows, p.x, p.y)
    const hit = hitAt(editor, rows, p.x, p.y)
    const clipId = hit?.kind === 'clip' ? hit.clipId : null
    if (clipId !== (over.current.clipId ?? null)) {
      over.current = { ...over.current, clipId }
      const clip = clipId ? editor.shown?.tree.objects[clipId] : null
      e.currentTarget.title = clip?.name ?? ''
      paint.current()
    }
  }
  const finish = (how: 'end' | 'cancel') => () => {
    const d = drag.current
    drag.current = null
    clearInterval(edge.current)
    d?.drag[how]()
    if (lanes.current) lanes.current.style.cursor = ''
    paint.current()
  }
  // Escape lets go of what is being dragged, as in the whole suite
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current) return
      e.stopPropagation()
      finish('cancel')()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // not passive: the wheel with Ctrl is the page's zoom unless it is stopped
  useEffect(() => {
    const el = scroller.current!
    const wheel = (e: WheelEvent) => {
      const x = e.clientX - lanes.current!.getBoundingClientRect().left
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        editor.zoomBy(Math.exp(-e.deltaY * 0.0022), frameAt(editor, Math.max(0, x)))
        return
      }
      const still = el.scrollHeight <= el.clientHeight
      const by = e.shiftKey || still ? e.deltaY + e.deltaX : e.deltaX
      if (!by) return
      e.preventDefault()
      editor.scrollTo(editor.view.left + by / editor.view.scale)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [editor])

  /* what is carried in from the project's panel, or from the computer */
  const landing = (e: React.DragEvent): { row: Row; at: number; duration: number } | null => {
    const s = editor.sequence
    const tree = editor.payload?.tree
    const p = point(e)
    const row = rowAt(rows, p.y) ?? rows[rows.length - 1]
    const source = carried()
    if (!s || !tree || !row) return null
    const long = source ? sourceLength(tree, source, s.domain.rate) : secondsToFrame(STILL_SECONDS, s.domain.rate)
    const duration = Number.isFinite(long) ? long : secondsToFrame(STILL_SECONDS, s.domain.rate)
    const at = Math.max(0, snapped(editor, [0, duration], Math.max(0, frameAt(editor, p.x)), snapFrames(editor), p.alt || p.mod).by)
    const gives = source ? givesKinds(tree, source) : null
    // dropped on the pictures, a sound goes on the sounds: shown where it will be
    const kind = gives && !gives[row.track.domain.kind] ? (gives.video ? 'video' : 'audio') : row.track.domain.kind
    const lane = kind === row.track.domain.kind ? row : (rows.find((r) => r.track.id === editor.targets[kind]) ?? rows.find((r) => r.track.domain.kind === kind) ?? row)
    return { row: lane, at, duration }
  }
  const put = (source: ClipSource, at: number, row: Row, insert: boolean) => {
    const first = (kind: 'video' | 'audio') => (row.track.domain.kind === kind ? row.track.id : (editor.targets[kind] ?? rows.find((r) => r.track.domain.kind === kind && (kind === 'audio' || r.label === 'V1'))?.track.id ?? null))
    return putSource(editor, source, insert ? 'insert' : 'overwrite', { at, tracks: { video: first('video'), audio: first('audio') } })
  }

  const s = editor.sequence!
  return (
    <>
      <div className="flex flex-none" style={{ height: RULER }}>
        <div className="flex flex-none items-center border-r border-b border-bord px-3 text-[10px] text-muted" style={{ width: HEADER }}>
          <span className="truncate">
            {rateLabel(s.domain.rate)} {text.time.fps} · {s.domain.dropFrame ? text.time.drop : text.time.nonDrop}
          </span>
          <span className="ml-auto flex-none">
            <Select<TimeFormat> bare label={text.time.format} value={editor.preferences.timeFormat} options={TIME_FORMATS.map((f) => ({ value: f, label: text.time.formats[f] }))} onChange={(f) => editor.setTimeFormat(f)} />
          </span>
        </div>
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={ruler}
            role="slider"
            tabIndex={0}
            aria-label={w.ruler}
            aria-valuemin={0}
            aria-valuemax={editor.length}
            aria-valuenow={editor.frame}
            className={`block cursor-ew-resize touch-none ${FOCUS}`}
            onPointerDown={(e) => {
              hostOf(editor)?.transport?.stop()
              begin(e, (p) => scrub(editor, p))
            }}
            onPointerMove={move}
            onPointerUp={finish('end')}
            onPointerCancel={finish('cancel')}
            onDoubleClick={() => !readOnly && addMarker(editor)}
          />
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div ref={scroller} className="min-h-0 w-full flex-1 overflow-x-hidden overflow-y-auto" onScroll={() => paint.current()}>
          <div className="relative flex min-h-full" style={{ height: rowsHeight(rows) }}>
            <Tracks editor={editor} rows={rows} readOnly={readOnly} />
            <div className="relative min-w-0 flex-1">
              <canvas
                ref={lanes}
                tabIndex={0}
                role="application"
                aria-label={w.clips}
                aria-describedby="flux-chosen"
                className={`sticky top-0 block touch-none ${FOCUS} focus-visible:ring-inset`}
                onPointerDown={(e) => begin(e, (p) => press(editor, rows, p, !readOnly))}
                onPointerMove={move}
                onPointerUp={finish('end')}
                onPointerCancel={finish('cancel')}
                onPointerLeave={() => {
                  if (drag.current || !over.current.clipId) return
                  over.current = {}
                  paint.current()
                }}
                onDoubleClick={(e) => {
                  const p = point(e)
                  const hit = hitAt(editor, rows, p.x, p.y)
                  if (hit?.kind !== 'clip' || editor.tool !== 'select') return
                  const clip = editor.payload!.tree.objects[hit.clipId]
                  if (clip.domain.type !== 'clip') return
                  if (clip.domain.source.kind === 'sequence') editor.openSequence(clip.domain.source.sequenceId)
                  else runFluxCommand(editor, 'flux.openClip', !readOnly)
                }}
                onContextMenu={(e) => {
                  const p = point(e)
                  const hit = hitAt(editor, rows, p.x, p.y)
                  if (hit?.kind === 'clip' && !editor.selected.has(hit.clipId)) editor.select([hit.clipId])
                  else if (hit?.kind === 'lane') editor.selectGap(hit.row.track.id, Math.floor(frameAt(editor, p.x)))
                  menu.onContextMenu(e)
                }}
                onDragOver={(e) => {
                  if (readOnly || !(e.dataTransfer.types.includes(fluxDrag) || e.dataTransfer.types.includes('Files'))) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  if (carriedLook()) {
                    // something done to a clip: the clip it would be done to
                    const p = point(e)
                    const hit = hitAt(editor, rows, p.x, p.y)
                    over.current = { clipId: hit?.kind === 'clip' ? hit.clipId : null }
                    return paint.current()
                  }
                  over.current = { drop: landing(e) }
                  paint.current()
                }}
                onDragLeave={() => {
                  over.current = {}
                  paint.current()
                }}
                onDrop={(e) => {
                  const look = carriedLook()
                  if (look) {
                    over.current = {}
                    e.preventDefault()
                    const p = point(e)
                    const hit = hitAt(editor, rows, p.x, p.y)
                    const clip = hit?.kind === 'clip' ? editor.payload!.tree.objects[hit.clipId] : null
                    if (readOnly || !isClip(clip)) return paint.current()
                    editor.select([clip.id])
                    if (look.kind === 'preset') look.apply(clip.id)
                    else if (look.kind === 'effect') addEffect(editor, look.effect, { kind: 'clip', ids: [clip.id] })
                    else addTransition(editor, look.transition, { clip, side: frameAt(editor, p.x) < clip.domain.start + clip.domain.duration / 2 ? 'enter' : 'leave' })
                    return
                  }
                  const drop = landing(e)
                  const source = carried()
                  const files = [...e.dataTransfer.files]
                  over.current = {}
                  if (readOnly || !drop || (!source && !files.length)) return
                  e.preventDefault()
                  const insert = e.shiftKey
                  if (source) return void put(source, drop.at, drop.row, insert)
                  void hostOf(editor)?.takeFiles(files).then((ids) => {
                    let { at } = drop
                    for (const id of ids) {
                      if (!put({ kind: 'media', mediaId: id }, at, drop.row, insert)) return
                      at = Math.max(at, ...editor.selection().map(endOf))
                    }
                  })
                }}
              />
            </div>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 overflow-hidden" style={{ left: HEADER }} aria-hidden>
          <div ref={head} className="absolute inset-y-0 -left-px w-0.5 bg-accent" />
        </div>
        <TimelineCursors editor={editor} rows={rows} scroller={scroller} left={HEADER} />
      </div>
      <Bar editor={editor} thumb={thumb} map={map} />
      <Chosen editor={editor} />
      <ContextMenu menu={menu} entries={clipMenu(editor, text, readOnly)} label={w.clips} />
    </>
  )
}

const probe: Partial<Record<MarkerColor, string>> = {}
/** The labels' colours as the canvas takes them: a variable is the page's to read. */
function inksFrom(el: Element): Record<MarkerColor, string> {
  const s = getComputedStyle(el)
  for (const [k, v] of Object.entries(MARKER_INK) as [MarkerColor, string][]) probe[k] = /^var\((.+)\)$/.test(v) ? s.getPropertyValue(v.slice(4, -1)).trim() : v
  return probe as Record<MarkerColor, string>
}

/** Where the window is on the whole: dragged. The keys and the wheel do as much, so nobody needs it. */
function Bar({ editor, thumb, map }: { editor: FluxEditor; thumb: React.RefObject<HTMLDivElement | null>; map: React.RefObject<HTMLCanvasElement | null> }) {
  const from = useRef<{ x: number; left: number; perPixel: number } | null>(null)
  return (
    <div className="flex flex-none border-t border-bord bg-bg" style={{ height: MAP + 1 }} aria-hidden title={useFluxText().working.map}>
      <div className="flex-none border-r border-bord bg-panel" style={{ width: HEADER }} />
      <div
        className="relative min-w-0 flex-1 overflow-hidden"
        onPointerDown={(e) => {
          // pressed beside the window, it comes there: its middle where the hand is
          if (e.target === thumb.current || !thumb.current) return
          const b = e.currentTarget.getBoundingClientRect()
          const { width, scale } = editor.view
          const long = (b.width / Math.max(1, thumb.current.offsetWidth)) * (width / scale)
          editor.scrollTo(((e.clientX - b.left) / b.width) * long - width / scale / 2)
        }}
      >
        <canvas ref={map} className="absolute inset-0 block" />
        <div
          ref={thumb}
          className="absolute inset-y-0 cursor-pointer touch-none rounded-sm border border-muted bg-ink/10 hover:bg-ink/20"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            const part = e.currentTarget.offsetWidth / (editor.view.width / editor.view.scale)
            from.current = { x: e.clientX, left: editor.view.left, perPixel: 1 / part }
          }}
          onPointerMove={(e) => from.current && editor.scrollTo(from.current.left + (e.clientX - from.current.x) * from.current.perPixel)}
          onPointerUp={() => (from.current = null)}
          onPointerCancel={() => (from.current = null)}
        />
      </div>
    </div>
  )
}

/** What is selected, said: the lanes are a picture. */
function Chosen({ editor }: { editor: FluxEditor }) {
  useFlux(editor)
  const text = useFluxText()
  const times = useTimes(editor)
  const chosen = editor.selection()
  const tree = editor.shown?.tree
  const offline = new Set(editor.offline().map((m) => m.id))
  const say = chosen.slice(0, 3).map((c) => {
    const source = tree && sourceOf(tree, c.domain.source)
    return [text.timeline.clip(c.name, times.at(c.domain.start), times.lasts(c.domain.duration)), ...(isMedia(source) && offline.has(source.id) ? [text.timeline.isOffline] : []), ...(c.domain.enabled ? [] : [text.timeline.isDisabled])].join(', ')
  })
  return (
    <p id="flux-chosen" className="sr-only" aria-live="polite">
      {chosen.length > 3 ? text.clip.many(chosen.length) : say.join('; ')}
    </p>
  )
}

function clipMenu(editor: FluxEditor, text: ReturnType<typeof useFluxText>, readOnly: boolean): MenuEntry[] {
  const some = editor.selected.size > 0
  const item = (name: keyof typeof text.commands, enabled = true): MenuEntry => ({ id: name, label: text.commands[name], shortcut: keyOf(`flux.${name}`), disabled: !enabled || (readOnly && !!fluxCommand(`flux.${name}`)?.mutates), onSelect: () => void runFluxCommand(editor, `flux.${name}`, !readOnly) })
  const rule = (id: string): MenuEntry => ({ id, separator: true })
  if (!some) return [item('closeGap', !!editor.gap), item('paste', canPaste(editor)), item('pasteInsert', canPaste(editor)), rule('a'), item('addVideoTrack'), item('addAudioTrack'), item('sequenceSettings')]
  return [item('cut'), item('copy'), item('paste', canPaste(editor)), item('duplicate'), rule('a'), item('split'), item('trimStart'), item('trimEnd'), rule('b'), item('link'), item('enable'), item('speed'), item('reverse'), item('matchFrame'), rule('c'), item('delete'), item('rippleDelete')]
}

/** The keys of the work at hand, said from what they are: a key that changes changes here. */
function Footer() {
  const text = useFluxText()
  const tools: [FluxTool, string][] = [['select', text.toolbar.select], ['blade', text.tool.blade], ['ripple', text.tool.ripple], ['roll', text.tool.roll], ['slip', text.tool.slip], ['slide', text.tool.slide]]
  return (
    <div className="flex h-7 flex-none items-center gap-4 overflow-hidden border-t border-bord px-3 text-[10px] whitespace-nowrap text-muted">
      {tools.map(([tool, name]) => (
        <span key={tool}>
          {TOOL_KEY[tool].toUpperCase()} · {name}
        </span>
      ))}
      <span>
        {keyOf('flux.snapping')} · {text.commands.snapping}
      </span>
      <span className="ml-auto truncate">{text.timeline.snapOff(prettyCombo('mod'))}</span>
    </div>
  )
}
