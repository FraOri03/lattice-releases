import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { fluxCommand, runFluxCommand } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { sourceMarks } from '@/lib/creative/modes/flux/editor/ops'
import { QUALITIES, type Quality } from '@/lib/creative/modes/flux/editor/preferences'
import { sourceOf } from '@/lib/creative/modes/flux/model/document'
import { SAFE_NAMES } from '@/lib/creative/modes/flux/model/safe'
import { rateLabel } from '@/lib/creative/modes/flux/model/time'
import { isMedia } from '@/lib/creative/modes/flux/model/types'
import type { MonitorName, Monitors } from '@/lib/creative/modes/flux/playback/monitors'
import { canPlayFilms } from '@/lib/creative/modes/flux/playback/player'
import type { FluxIcon } from '@/lib/creative/modes/flux/icons'
import { PictureCursors } from './FluxAgent'
import { FluxFrameBox } from './FluxFrameBox'
import { FOCUS, Glyph, Select, Time } from './fluxFields'
import { ownKeys, useFlux, useFluxLive, useFluxText, useTimes } from './useFlux'

/** A monitor (30.2): the source one is choosing from, or the sequence as it is. */

const SIZES = ['fit', '50', '100', '200'] as const
type Size = (typeof SIZES)[number]

export function useMonitors(monitors: Monitors): void {
  useSyncExternalStore(
    (fn) => monitors.subscribe(fn),
    () => monitors.getVersion(),
  )
}

export function FluxMonitor({ editor, monitors, name, readOnly }: { editor: FluxEditor; monitors: Monitors; name: MonitorName; readOnly: boolean }) {
  useFlux(editor)
  useMonitors(monitors)
  const text = useFluxText()
  const w = text.monitor
  const [size, setSize] = useState<Size>('fit')
  const canvas = useRef<HTMLCanvasElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const player = monitors[name]
  useEffect(() => {
    player.attach(canvas.current)
    return () => player.attach(null)
  }, [player])

  const tree = editor.shown?.tree
  const s = editor.sequence
  const source = editor.source && tree ? sourceOf(tree, editor.source.of) : null
  const title = name === 'program' ? (s?.name ?? '') : (source?.name ?? '')
  const size2 = name === 'program' ? s?.domain : isMedia(source) ? (source.domain.file.video ?? { width: 1920, height: 1080 }) : source?.domain.type === 'sequence' || source?.domain.type === 'twin' ? source.domain : null
  const looked = editor.focus === name
  const missing = monitors.missing(name)
  const films = canPlayFilms()
  const empty = name === 'program' ? editor.length === 0 : !source
  const silent = name === 'source' && isMedia(source) && source.domain.kind === 'audio'
  return (
    <section
      aria-label={w.titled(w[name], title)}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel text-[12px] text-ink"
      onKeyDown={ownKeys}
      onPointerDownCapture={() => {
        if (editor.focus === name || (name === 'source' && !editor.source)) return
        editor.focus = name
        editor.touch()
      }}
    >
      <header className={`flex h-9 flex-none items-center gap-2 border-b px-3 ${looked && editor.source ? 'border-accent' : 'border-bord'}`}>
        <h3 className="min-w-0 truncate font-medium">{title ? w.titled(w[name], title) : w[name]}</h3>
        <span className="flex-1" />
        {name === 'program' && <span className="rounded bg-panel2 px-1.5 py-0.5 text-[10px] text-muted">{text.sequence.colorSpace}</span>}
        {name === 'program' && <Select bare label={w.safe} value={editor.preferences.safe} options={(['off', 'auto', ...SAFE_NAMES] as const).map((v) => ({ value: v, label: w.safes[v] }))} onChange={(safe) => editor.prefer({ safe })} />}
        <Select bare label={w.zoom} value={size} options={SIZES.map((v) => ({ value: v, label: v === 'fit' ? w.fit : `${v}%` }))} onChange={setSize} />
      </header>
      <div className="relative flex min-h-0 flex-1">
      <div ref={scroller} className={`relative flex min-h-0 min-w-0 flex-1 bg-bg ${size === 'fit' ? 'overflow-hidden' : 'overflow-auto'}`}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={title ? w.titled(w[name], title) : w[name]}
          className={`m-auto block bg-black ${size === 'fit' ? 'max-h-full max-w-full object-contain' : 'flex-none'} ${empty || silent ? 'invisible' : ''}`}
          style={size2 ? (size === 'fit' ? { aspectRatio: `${size2.width} / ${size2.height}`, width: size2.width >= size2.height * 1.2 ? '100%' : 'auto', height: size2.width >= size2.height * 1.2 ? 'auto' : '100%' } : { width: (size2.width * Number(size)) / 100, height: (size2.height * Number(size)) / 100 }) : undefined}
        />
        {empty ? (
          <Over title={name === 'program' ? w.empty : w.noSource} body={name === 'program' ? w.emptyBody : w.noSourceBody} />
        ) : silent ? (
          <SourceWave editor={editor} />
        ) : null}
        {!empty && (missing.length > 0 || !films) && (
          <p role="status" className="absolute inset-x-3 bottom-3 rounded-md border border-bord bg-panel px-3 py-2 text-center text-[11px]">
            {!films ? w.noDecoder : w.offline(missing.map((id) => tree?.objects[id]?.name ?? '').join(', '))}
          </p>
        )}
      </div>
      {name === 'program' && !empty && <FluxFrameBox editor={editor} player={player} canvas={canvas} scroller={scroller} readOnly={readOnly} />}
      {name === 'program' && <PictureCursors editor={editor} canvas={canvas} />}
      </div>
      {name === 'source' && source && <Seek editor={editor} />}
      <Transport editor={editor} monitors={monitors} name={name} readOnly={readOnly} />
    </section>
  )
}

const Over = ({ title, body }: { title: string; body: string }) => (
  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 text-center">
    <p className="font-medium">{title}</p>
    <p className="max-w-72 text-[11px] leading-relaxed text-muted">{body}</p>
  </div>
)

/** A sound has no picture: how loud it is, from one end to the other. */
function SourceWave({ editor }: { editor: FluxEditor }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const media = editor.source?.of.kind === 'media' ? editor.payload?.tree.objects[editor.source.of.mediaId] : null
  const peaks = isMedia(media) ? editor.media.loudness(media.domain.file) : null
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    c.width = c.clientWidth
    c.height = c.clientHeight
    if (!peaks) return
    ctx.fillStyle = getComputedStyle(c).color
    for (let x = 0; x < c.width; x++) {
      let most = 0
      for (let i = Math.floor((x / c.width) * peaks.length); i < ((x + 1) / c.width) * peaks.length; i++) if (peaks[i] > most) most = peaks[i]
      const h = Math.max(1, (most / 255) * c.height * 0.8)
      ctx.fillRect(x, (c.height - h) / 2, 1, h)
    }
  }, [peaks])
  return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full text-accent" />
}

/** Where one is in the source, and the part of it that is marked. */
function Seek({ editor }: { editor: FluxEditor }) {
  useFluxLive(editor)
  const text = useFluxText()
  const times = useTimes(editor)
  const span = editor.sourceSpan
  if (!editor.source || !Number.isFinite(span) || span <= 1) return null
  const { in: from, out: to } = sourceMarks(editor)
  const percent = (f: number) => `${(f / span) * 100}%`
  return (
    <div className="relative mx-3 flex h-5 flex-none items-center">
      {(from !== null || to !== null) && <span aria-hidden className="pointer-events-none absolute h-1.5 rounded-full bg-accent opacity-40" style={{ left: percent(from ?? 0), right: `calc(100% - ${percent(to ?? span)})` }} />}
      <input type="range" min={0} max={span - 1} step={1} value={editor.source.frame} aria-label={text.monitor.seek} aria-valuetext={times.lasts(editor.source.frame)} onChange={(e) => editor.goTo(Number(e.currentTarget.value), 'source', true)} className="-my-1 h-6 w-full cursor-pointer accent-[var(--accent)]" />
    </div>
  )
}

function Transport({ editor, monitors, name, readOnly }: { editor: FluxEditor; monitors: Monitors; name: MonitorName; readOnly: boolean }) {
  const text = useFluxText()
  const w = text.monitor
  const times = useTimes(editor)
  const s = editor.sequence
  const player = monitors[name]
  const span = name === 'program' ? editor.length : editor.sourceSpan
  const nothing = !(span > 0)
  const button = (command: string, icon: FluxIcon, more: { pressed?: boolean; label?: string } = {}): ReactNode => {
    const c = fluxCommand(`flux.${command}`)!
    return (
      <Glyph
        key={command}
        icon={icon}
        label={more.label ?? text.commands[command as keyof typeof text.commands]}
        shortcut={c.key ? prettyCombo(c.key.replace(/^ $/, 'Space')) : undefined}
        pressed={more.pressed}
        disabled={nothing || (c.mutates && readOnly)}
        onClick={() => {
          editor.focus = name
          runFluxCommand(editor, c.id, !readOnly)
        }}
      />
    )
  }
  const { state } = player
  return (
    <div className="flex h-[46px] flex-none flex-wrap items-center gap-x-2 overflow-hidden border-t border-bord px-3">
      <span className="flex h-[46px] items-center gap-1">
        <Now editor={editor} name={name} />
        <span className="text-[12px] whitespace-nowrap text-muted tabular-nums">/ {Number.isFinite(span) ? times.lasts(span) : '—'}</span>
      </span>
      <span className="flex h-[46px] items-center">
        {name === 'program' ? button('previousCut', 'flux.previous') : button('markIn', 'flux.trimStart')}
        {button('play', 'flux.play', { pressed: state.playing })}
        {name === 'program' ? button('nextCut', 'flux.next') : button('markOut', 'flux.trimEnd')}
        {name === 'program' && button('loop', 'flux.loop', { pressed: editor.preferences.loop })}
        {name === 'source' && button('insert', 'flux.insert')}
        {name === 'source' && button('overwrite', 'flux.overwrite')}
      </span>
      {name === 'program' && (
        <span className="ml-auto flex h-[46px] items-center gap-1 text-[11px] text-muted">
          {state.reduced && <span title={w.reduced}>↓</span>}
          {state.playing && state.dropped > 0 && <span className="truncate">{w.dropped(state.dropped)}</span>}
          <Select<Quality> bare label={w.quality} value={editor.preferences.quality} options={QUALITIES.map((q) => ({ value: q, label: w.qualities[q] }))} onChange={(quality) => editor.prefer({ quality })} />
          {s && (
            <span className={FOCUS}>
              {rateLabel(s.domain.rate)} {text.time.fps}
            </span>
          )}
        </span>
      )}
    </div>
  )
}

function Now({ editor, name }: { editor: FluxEditor; name: MonitorName }) {
  useFluxLive(editor)
  const text = useFluxText()
  return (
    <span className="w-[82px] text-[13px]">
      <Time
        editor={editor}
        label={`${text.monitor[name]}: ${text.time.label}`}
        hideLabel
        accent
        moment={name === 'program'}
        value={name === 'program' ? editor.frame : (editor.source?.frame ?? 0)}
        onCommit={(f) => {
          editor.goTo(f, name)
          if (name === 'program') editor.reveal(f)
        }}
      />
    </span>
  )
}
