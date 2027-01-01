import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { spectrogramOf } from '@/lib/creative/modes/flux/audio/listen'
import { TARGET_NAMES, TARGETS, type Loudness, type TargetName } from '@/lib/creative/modes/flux/audio/loudness'
import { record, type Recording } from '@/lib/creative/modes/flux/audio/record'
import { denoiseClip, freeAudioTrack, markBeats, measureSequence, normalizeClip, reach, removeSilences, soundChosen, spanOf } from '@/lib/creative/modes/flux/editor/audio'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { addEffect, setMaster, setTrackLevel, setTransition, toggleTrackKey, toggleTrackMoves, toTrackKey } from '@/lib/creative/modes/flux/editor/motion'
import { changeTrack, putSource } from '@/lib/creative/modes/flux/editor/ops'
import { trackLabel } from '@/lib/creative/modes/flux/model/document'
import { effectsFor, type EffectKind } from '@/lib/creative/modes/flux/model/look'
import { trackAt, trackKeys, trackLimits, type TrackMove } from '@/lib/creative/modes/flux/model/properties'
import { isTrack, type FluxTree, type TrackObject } from '@/lib/creative/modes/flux/model/types'
import type { FluxPlayer } from '@/lib/creative/modes/flux/playback/player'
import { MASTER } from '@/lib/creative/modes/flux/playback/sound'
import { Stack } from './FluxEffectsPanel'
import { Facts } from './FluxMotionPanels'
import { Action, FOCUS, Glyph, Note, Num, Pair, Panel, Primary, Section, Select, Time, Toggle } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

/** The mixing desk, and what is done to sound by listening to it (30.9). */

const FLOOR = -60
/** Where a level is on a fader: 0 dB three quarters up, and finer round it than at the bottom. */
const toFader = (dB: number) => (dB <= FLOOR ? 0 : dB >= 0 ? 0.75 + (dB / 12) * 0.25 : 0.75 * ((dB - FLOOR) / -FLOOR) ** 1.6)
const fromFader = (p: number) => (p <= 0 ? -96 : p >= 0.75 ? ((p - 0.75) / 0.25) * 12 : FLOOR - FLOOR * (p / 0.75) ** (1 / 1.6))
const MARKS = [12, 6, 0, -6, -12, -24, -40]

export function FluxMixerPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.mixer
  const [open, setOpen] = useState<string | null>(null)
  const tree = editor.payload?.tree
  const s = editor.sequence
  const player = hostOf(editor)?.program
  const meters = useMeters(player)
  if (!tree || !s) return null
  const tracks = editor.tracks().filter((t) => t.domain.kind === 'audio')
  const shown = tracks.find((t) => t.id === open)
  const { gain = 0, limiter = false } = s.domain
  return (
    <div className="flex h-full min-w-0 gap-2 overflow-x-auto p-2 text-[12px] text-ink">
      {tracks.map((t) => (
        <TrackStrip key={t.id} editor={editor} track={t} name={trackLabel(tree, t)} meters={meters} off={readOnly}>
          <Side editor={editor} track={t} label={w.pan(trackLabel(tree, t))} disabled={readOnly} />
          <TrackButtons editor={editor} track={t} tree={tree} readOnly={readOnly} />
          <button type="button" aria-pressed={open === t.id} title={w.open(trackLabel(tree, t))} className={`h-6 w-full cursor-pointer truncate rounded text-[10px] ${open === t.id ? 'bg-[var(--active-fill)] text-[var(--on-active-fill)]' : 'bg-panel2 text-muted hover:text-ink'} ${FOCUS}`} onClick={() => setOpen(open === t.id ? null : t.id)}>
            {w.effects(t.domain.effects?.length ?? 0)}
            {t.domain.keys && ` · ${w.moving}`}
          </button>
        </TrackStrip>
      ))}
      <span aria-hidden className="w-px flex-none bg-bord" />
      <Strip id={MASTER} name={w.master} gain={gain} meters={meters} off={readOnly} onGain={(v) => void setMaster(editor, { gain: v })}>
        <button type="button" aria-pressed={limiter} title={w.limiterNote} disabled={readOnly} className={`h-6 w-full cursor-pointer truncate rounded text-[10px] ${limiter ? 'bg-[var(--active-fill)] text-[var(--on-active-fill)]' : 'bg-panel2 text-muted hover:text-ink'} ${FOCUS}`} onClick={() => void setMaster(editor, { limiter: !limiter })}>
          {w.limiter}
        </button>
        <button type="button" aria-pressed={editor.preferences.scrubSound} title={w.scrubNote} className={`h-6 w-full cursor-pointer truncate rounded text-[10px] ${editor.preferences.scrubSound ? 'bg-[var(--active-fill)] text-[var(--on-active-fill)]' : 'bg-panel2 text-muted hover:text-ink'} ${FOCUS}`} onClick={() => editor.prefer({ scrubSound: !editor.preferences.scrubSound })}>
          {w.scrub}
        </button>
      </Strip>
      {shown && (
        <div className="min-w-72 flex-1 overflow-y-auto border-l border-bord pl-3">
          <TrackMoves editor={editor} track={shown} name={trackLabel(tree, shown)} off={readOnly} />
          <Stack editor={editor} on={{ kind: 'track', id: shown.id }} effects={shown.domain.effects ?? []} title={w.trackEffects(trackLabel(tree, shown))} off={readOnly} />
          <div className="mt-2">
            <Select<EffectKind | '-'> label={w.addEffect} value="-" options={[{ value: '-', label: '—' }, ...effectsFor('audio').map((k) => ({ value: k, label: text.effects.kinds[k] }))]} disabled={readOnly} onChange={(k) => k !== '-' && void addEffect(editor, k, { kind: 'track', id: shown.id })} />
          </div>
        </div>
      )}
    </div>
  )
}

/** Where a track's fader is, or its side, now: it is read again as the playhead goes, and only what it says is drawn. */
function useTrackMove(editor: FluxEditor, id: string, name: TrackMove): { value: number; moves: boolean; here: boolean } {
  const said = useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => {
      const t = editor.payload?.tree.objects[id]
      if (!isTrack(t)) return '0|0|0'
      const keys = trackKeys(t.domain, name)
      return `${trackAt(t.domain, name, editor.frame)}|${keys.length ? 1 : 0}|${keys.some((k) => k.at === editor.frame) ? 1 : 0}`
    },
  )
  const [value, moves, here] = said.split('|').map(Number)
  return { value, moves: !!moves, here: !!here }
}

function TrackStrip({ editor, track, ...rest }: { editor: FluxEditor; track: TrackObject; name: string; meters: Draw; off: boolean; children: React.ReactNode }) {
  const { value } = useTrackMove(editor, track.id, 'gain')
  return <Strip {...rest} id={track.id} gain={value} onGain={(gain) => void setTrackLevel(editor, track.id, { gain })} />
}

function Side({ editor, track, label, disabled }: { editor: FluxEditor; track: TrackObject; label: string; disabled: boolean }) {
  const { value } = useTrackMove(editor, track.id, 'pan')
  const set = (pan: number) => void setTrackLevel(editor, track.id, { pan })
  return <input type="range" min={-1} max={1} step={0.02} value={value} disabled={disabled} aria-label={label} onChange={(e) => set(Number(e.currentTarget.value))} onDoubleClick={() => set(0)} className={`-my-1 h-6 w-full cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
}

/** The fader and the side of a track as they change along the sequence. */
function TrackMoves({ editor, track, name, off }: { editor: FluxEditor; track: TrackObject; name: string; off: boolean }) {
  const text = useFluxText()
  return (
    <Section title={text.mixer.moves(name)}>
      <TrackMoveRow editor={editor} track={track} move="gain" label={text.mixer.volume} by={1} suffix="dB" off={off} />
      <TrackMoveRow editor={editor} track={track} move="pan" label={text.mixer.side} by={100} off={off} />
      <Note>{text.mixer.movesNote}</Note>
    </Section>
  )
}

function TrackMoveRow({ editor, track, move, label, by, suffix, off }: { editor: FluxEditor; track: TrackObject; move: TrackMove; label: string; by: number; suffix?: string; off: boolean }) {
  const text = useFluxText()
  const m = text.motion
  const { value, moves, here } = useTrackMove(editor, track.id, move)
  const { min, max } = trackLimits(move)
  return (
    <div className="flex min-w-0 items-end gap-0.5">
      <span className="min-w-0 flex-1">
        <Num label={label} suffix={suffix} min={min * by} max={max * by} value={value * by} disabled={off} onCommit={(v) => void setTrackLevel(editor, track.id, { [move]: v / by })} />
      </span>
      <span className="flex h-8 flex-none items-center">
        {moves && (
          <>
            <Glyph small icon="flux.previous" label={text.commands.previousKey} onClick={() => toTrackKey(editor, track.id, move, -1)} />
            <Glyph small icon={here ? 'flux.keyRemove' : 'flux.keyAdd'} label={(here ? m.removeKey : m.addKey)(label)} pressed={here} disabled={off} onClick={() => void toggleTrackKey(editor, track.id, move)} />
            <Glyph small icon="flux.next" label={text.commands.nextKey} onClick={() => toTrackKey(editor, track.id, move, 1)} />
          </>
        )}
        <Glyph small icon="flux.keyframes" label={(moves ? m.still : m.animate)(label)} pressed={moves} disabled={off} onClick={() => void toggleTrackMoves(editor, track.id, move)} />
      </span>
    </div>
  )
}

function TrackButtons({ editor, track, tree, readOnly }: { editor: FluxEditor; track: TrackObject; tree: FluxTree; readOnly: boolean }) {
  const text = useFluxText()
  const name = trackLabel(tree, track)
  const button = (what: 'muted' | 'solo', letter: string, on: boolean, colour: string) => (
    <button key={what} type="button" aria-pressed={on} aria-label={`${name}: ${what === 'muted' ? text.mixer.mute : text.mixer.solo}`} disabled={readOnly} onClick={() => void changeTrack(editor, track.id, what)} className={`h-6 flex-1 cursor-pointer rounded text-[10px] font-semibold ${on ? `${colour} text-white` : 'bg-panel2 text-muted hover:text-ink'} ${FOCUS}`}>
      {letter}
    </button>
  )
  return (
    <span className="flex w-full gap-1">
      {button('muted', text.mixer.mute, track.domain.muted, 'bg-red-600')}
      {button('solo', text.mixer.solo, track.domain.solo, 'bg-amber-600')}
    </span>
  )
}

type Draw = (id: string, canvas: HTMLCanvasElement | null) => void

/** Over how long the steady loudness is taken, in seconds: what a needle of a VU meter takes. */
const STEADY = 0.3
const decibels = (level: number) => (level > 0 ? 20 * Math.log10(level) : -96)

/** The meters follow the sound without the panel being drawn again: each is a small canvas. */
function useMeters(player: FluxPlayer | undefined): Draw {
  const canvases = useRef(new Map<string, HTMLCanvasElement>())
  useEffect(() => {
    if (!player) return
    const held = new Map<string, { peak: [number, number]; power: [number, number] }>()
    let told = 0
    let raf = 0
    let was = performance.now()
    const step = () => {
      raf = requestAnimationFrame(step)
      const now = performance.now()
      const seconds = (now - was) / 1000
      was = now
      const tell = now - told > 200
      if (tell) told = now
      const levels = player.meters()
      for (const [id, c] of canvases.current) {
        const last = held.get(id) ?? { peak: [-96, -96], power: [0, 0] }
        const loud = levels.get(id)
        const both = (fn: (side: 0 | 1) => number): [number, number] => [fn(0), fn(1)]
        // up at once and down slowly, as a needle is read
        const peak = both((side) => Math.max(decibels(loud?.peak[side] ?? 0), last.peak[side] - seconds * 24))
        const power = both((side) => last.power[side] + ((loud?.rms[side] ?? 0) ** 2 - last.power[side]) * (1 - Math.exp(-seconds / STEADY)))
        const quiet = (l: typeof last) => l.peak.every((dB) => dB <= FLOOR)
        const out = c.parentElement?.parentElement?.querySelector('[data-rms]')
        const steady = 10 * Math.log10((power[0] + power[1]) / 2 || 1e-12)
        if (tell && out) out.textContent = steady <= FLOOR ? '−∞' : steady.toFixed(1).replace('-', '−')
        if (held.has(id) && quiet(last) && quiet({ peak, power })) continue
        held.set(id, { peak, power })
        paintMeter(c, peak, both((side) => decibels(Math.sqrt(power[side]))))
      }
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [player])
  return (id, canvas) => void (canvas ? canvases.current.set(id, canvas) : canvases.current.delete(id))
}

/** The steady loudness as a full bar, and the loudest moments paler over it. */
function paintMeter(c: HTMLCanvasElement, peak: readonly [number, number], rms: readonly [number, number]): void {
  const ctx = c.getContext('2d')
  if (!ctx) return
  const { width, height } = c
  ctx.clearRect(0, 0, width, height)
  for (const [levels, alpha] of [[peak, 0.45], [rms, 1]] as const) {
    ctx.globalAlpha = alpha
    levels.forEach((dB, side) => {
      const top = height * (1 - toFader(dB))
      for (const [from, to, colour] of [[FLOOR, -12, '#3fa66a'], [-12, -3, '#d9a93a'], [-3, 12, '#d9483a']] as const) {
        const [a, b] = [height * (1 - toFader(from)), Math.max(top, height * (1 - toFader(to)))]
        if (b >= a) continue
        ctx.fillStyle = colour
        ctx.fillRect(side * (width / 2 + 1), b, width / 2 - 1, a - b)
      }
    })
  }
  ctx.globalAlpha = 1
}

function Strip({ id, name, gain, meters, off, onGain, children }: { id: string; name: string; gain: number; meters: Draw; off: boolean; onGain: (dB: number) => void; children: React.ReactNode }) {
  const w = useFluxText().mixer
  return (
    <section aria-label={name} className="flex w-20 flex-none flex-col items-center gap-1.5 rounded-md border border-bord p-1.5">
      <h3 className="w-full truncate text-center text-[11px] font-medium">{name}</h3>
      {children}
      <div className="flex min-h-24 w-full flex-1 justify-center gap-1.5">
        <canvas ref={(c) => meters(id, c)} width={14} height={160} aria-hidden className="h-full w-3 rounded-sm bg-black/60" />
        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={toFader(gain)}
          disabled={off}
          aria-label={w.level(name)}
          aria-valuetext={`${gain.toFixed(1)} dB`}
          onChange={(e) => onGain(Math.round(fromFader(Number(e.currentTarget.value)) * 10) / 10)}
          onDoubleClick={() => onGain(0)}
          className={`h-full w-4 cursor-pointer accent-[var(--accent)] [direction:rtl] [writing-mode:vertical-lr] ${FOCUS}`}
        />
        <span aria-hidden className="relative w-4 text-[8px] text-muted tabular-nums">
          {MARKS.map((m) => (
            <span key={m} className="absolute right-0 translate-y-1/2" style={{ bottom: `${toFader(m) * 100}%` }}>
              {m}
            </span>
          ))}
        </span>
      </div>
      <span className="text-[10px] tabular-nums">{gain <= -96 ? '−∞' : `${gain > 0 ? '+' : ''}${gain.toFixed(1)}`} dB</span>
      <span className="text-[9px] text-muted tabular-nums" title={w.rmsNote}>
        {w.rms} <span data-rms>−∞</span>
      </span>
    </section>
  )
}

/* --------------------------------- loudness --------------------------------- */

/** What was measured last, by sequence: a panel closed and opened again still says it. */
const measured = new WeakMap<FluxEditor, Map<string, { of: FluxTree; loudness: Loudness }>>()
const number = (v: number, unit: string) => (Number.isFinite(v) ? `${v.toFixed(1).replace('-', '−')} ${unit}` : '−∞')

type Work = { what: string; part: number; abort: AbortController }

export function FluxLoudnessPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.mixer
  const [target, setTarget] = useState<TargetName>('web')
  const [work, setWork] = useState<Work | null>(null)
  const [amount, setAmount] = useState(50)
  const [below, setBelow] = useState(-42)
  const [least, setLeast] = useState(0.5)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  const tree = editor.payload?.tree
  const s = editor.sequence
  if (!tree || !s) return null
  const kept = measured.get(editor)?.get(s.id)
  const { loudness, peak } = TARGETS[target]
  const there = !!kept && Math.abs(kept.loudness.integrated - loudness) <= 0.5 && kept.loudness.peak <= peak + 0.1
  const chosen = soundChosen(editor)
  const off = readOnly || !!work
  const locked = !!chosen && editor.isLocked(chosen.clip.parentId!)

  const run = async (what: string, job: (say: (part: number) => void, signal: AbortSignal) => Promise<unknown>) => {
    const abort = new AbortController()
    running.current = abort
    setWork({ what, part: 0, abort })
    let said = 0
    try {
      await job((part) => {
        if (part - said < 0.01 && part < 1) return
        said = part
        setWork({ what, part, abort })
      }, abort.signal)
    } catch (e) {
      if (!abort.signal.aborted) editor.say('said', `${what}: ${(e as Error).message}`)
    } finally {
      if (running.current === abort) running.current = null
      setWork(null)
    }
  }
  const measureNow = () =>
    run(w.measure, async (say, signal) => {
      const of = editor.payload!.tree
      const found = await measureSequence(editor, say, signal)
      const map = measured.get(editor) ?? new Map<string, { of: FluxTree; loudness: Loudness }>()
      measured.set(editor, map.set(s.id, { of, loudness: found }))
    })

  return (
    <Panel>
      <Section title={w.loudness}>
        <div className="flex items-baseline justify-between">
          <span className="text-2xl font-semibold tabular-nums">{kept ? number(kept.loudness.integrated, 'LUFS') : '—'}</span>
          {kept && there && kept.of === tree && <span className="rounded bg-panel2 px-1.5 py-0.5 text-[10px]">{w.onTarget}</span>}
        </div>
        {kept ? (
          <Facts
            rows={[
              [w.shortTerm, number(kept.loudness.shortTerm, 'LUFS')],
              [w.peak, number(kept.loudness.peak, 'dBTP')],
              [w.rms, number(kept.loudness.rms, 'dBFS')],
              [w.range, number(kept.loudness.range, 'LU')],
            ]}
          />
        ) : (
          <Note>{w.never}</Note>
        )}
        {kept && kept.of !== tree && <Note>{w.stale}</Note>}
        <Primary wide icon="flux.sound" label={w.measure} disabled={!!work || !editor.length} onClick={() => void measureNow()} />
        <Select label={w.target} value={target} options={TARGET_NAMES.map((n) => ({ value: n, label: w.targets[n] }))} onChange={setTarget} />
        {kept && !there && <Action icon="flux.curve" label={w.reach(w.targets[target])} disabled={off || kept.of !== tree} onClick={() => reach(editor, kept.loudness, TARGETS[target]) && void measureNow()} />}
        <Toggle label={w.limiter} on={s.domain.limiter ?? false} disabled={readOnly} onChange={(limiter) => void setMaster(editor, { limiter })} />
        <Note>{w.limiterNote}</Note>
      </Section>
      {work && (
        <div role="status" className="flex items-center gap-2 rounded-md border border-bord p-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate">{w.working(work.what, Math.round(work.part * 100))}</span>
            <progress className="h-1 w-full accent-[var(--accent)]" max={1} value={work.part} aria-label={work.what} />
          </span>
          <Glyph small icon="flux.delete" label={w.stop} onClick={() => work.abort.abort()} />
        </div>
      )}
      <Voice editor={editor} readOnly={readOnly} />
      <Section title={w.repair}>
        {!chosen ? (
          <Note>{w.choose}</Note>
        ) : (
          <>
            <Spectrogram editor={editor} clipId={chosen.clip.id} />
            <Pair>
              {(['enter', 'leave'] as const).map((side) => {
                const t = chosen.clip.domain[side]
                return <Time key={side} editor={editor} label={side === 'enter' ? w.fadeIn : w.fadeOut} min={0} value={t?.duration ?? 0} disabled={off || locked} onCommit={(duration) => void setTransition(editor, chosen.clip.id, side, duration ? { kind: 'dissolve', side: 'left', ...t, duration } : null, `fade.${side}`)} />
              })}
            </Pair>
            <Action
              icon="flux.sound"
              label={w.normalize}
              disabled={off || locked}
              onClick={() => void run(w.normalize, (say, signal) => normalizeClip(editor, chosen.clip, loudness, say, signal))}
            />
            <Num label={w.amount} suffix="%" min={0} max={100} value={amount} disabled={off} onCommit={setAmount} />
            <Action
              icon="flux.effect"
              label={w.denoise}
              disabled={off || locked}
              onClick={() => {
                const register = hostOf(editor)?.register
                if (register) void run(w.denoise, (say, signal) => denoiseClip(editor, chosen.clip, chosen.media, amount / 100, `${chosen.media.name.replace(/\.[a-z0-9]{2,5}$/i, '')} · ${w.denoise}`, register, say, signal))
              }}
            />
            <Note>{w.denoiseNote}</Note>
            <Pair>
              <Num label={w.silenceBelow} suffix="dB" min={-90} max={-6} value={below} disabled={off} onCommit={setBelow} />
              <Num label={w.silenceFor} suffix="s" min={0.1} max={30} step={0.1} value={least} disabled={off} onCommit={setLeast} />
            </Pair>
            <Action
              icon="flux.rippleDelete"
              label={w.silences}
              disabled={off || locked}
              onClick={() => {
                const count = removeSilences(editor, chosen.clip, chosen.media, below, least)
                editor.say('said', count ? w.foundSilences(count) : w.noSilences)
              }}
            />
            <Note>{w.silencesNote}</Note>
            <Action
              icon="flux.markers"
              label={w.beats}
              disabled={off}
              onClick={() => {
                const found = markBeats(editor, chosen.clip, chosen.media)
                editor.say('said', found ? w.foundBeats(found.count, found.bpm) : w.noBeats)
              }}
            />
          </>
        )}
      </Section>
    </Panel>
  )
}

/** Speak over the picture: it plays from the playhead while one is recorded, and what was said is put where it was. */
function Voice({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  const w = useFluxText().mixer
  const [on, setOn] = useState<{ recording: Recording; at: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const live = useRef<{ recording: Recording; at: number } | null>(null)
  const open = useRef(true)
  // closed while it records, what was said is kept, and the microphone let go of
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      if (live.current) void finish(live.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const start = async () => {
    setBusy(true)
    try {
      const recording = await record(w.recorded)
      // the browser asked, and the panel was closed meanwhile
      if (!open.current) return void recording.stop()
      const host = hostOf(editor)
      host?.transport?.stop()
      const now = { recording, at: editor.frame }
      live.current = now
      setOn(now)
      if (editor.length > now.at + 1) host?.transport?.toggle('program')
    } catch {
      editor.say('said', w.noMicrophone)
    } finally {
      setBusy(false)
    }
  }
  const finish = async (on: { recording: Recording; at: number }) => {
    live.current = null
    try {
      hostOf(editor)?.transport?.stop()
      const file = await on.recording.stop()
      const [mediaId] = file ? ((await hostOf(editor)?.takeFiles([file])) ?? []) : []
      const media = mediaId && editor.payload?.tree.objects[mediaId]
      if (media && media.domain.type === 'media' && editor.sequence) {
        const { num, den } = editor.sequence.domain.rate
        const audio = freeAudioTrack(editor, on.at, on.at + Math.ceil(((media.domain.file.durationUs / 1e6) * num) / den)) ?? editor.targets.audio
        putSource(editor, { kind: 'media', mediaId: media.id }, 'overwrite', { at: on.at, tracks: { video: null, audio } })
      }
    } catch {
      // what takes the file in says what was wrong with it
    }
  }
  const stop = async () => {
    if (!on) return
    setBusy(true)
    await finish(on)
    setOn(null)
    setBusy(false)
  }
  return on ? <Primary wide icon="flux.markers" label={w.stopRecording} disabled={busy} onClick={() => void stop()} /> : <Action icon="flux.sound" label={w.record} disabled={readOnly || busy} onClick={() => void start()} />
}

const COLUMNS = 256
const ROWS = 96

function Spectrogram({ editor, clipId }: { editor: FluxEditor; clipId: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const label = useFluxText().mixer.spectrogram
  const chosen = soundChosen(editor)
  const s = editor.sequence
  const span = chosen?.clip.id === clipId && s ? spanOf(chosen.clip, s.domain) : null
  const blob = chosen && editor.media.file(chosen.media.domain.file.hash)
  const [from, to] = [span?.from ?? 0, span?.to ?? 0]
  useEffect(() => {
    if (!blob || to <= from) return
    const abort = new AbortController()
    // a moment first: a clip being trimmed asks for many
    const timer = setTimeout(() => {
      void spectrogramOf(blob, { from, to }, COLUMNS, ROWS, abort.signal)
        .then((levels) => {
          const ctx = ref.current?.getContext('2d')
          if (!ctx || abort.signal.aborted) return
          const image = ctx.createImageData(COLUMNS, ROWS)
          for (let x = 0; x < COLUMNS; x++)
            for (let y = 0; y < ROWS; y++) {
              const v = levels[x * ROWS + y] / 255
              const i = ((ROWS - 1 - y) * COLUMNS + x) * 4
              // from black through violet to a warm white
              image.data[i] = 255 * Math.min(1, v * 1.6)
              image.data[i + 1] = 255 * Math.max(0, v * 1.8 - 0.8)
              image.data[i + 2] = 255 * Math.min(1, v < 0.5 ? v * 1.5 : 0.75 - (v - 0.5) * 0.6)
              image.data[i + 3] = 255
            }
          ctx.putImageData(image, 0, 0)
        })
        .catch(() => undefined)
    }, 250)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [blob, from, to])
  return <canvas ref={ref} width={COLUMNS} height={ROWS} role="img" aria-label={label} className="h-24 w-full rounded-md bg-black" />
}
