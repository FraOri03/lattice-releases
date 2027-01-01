import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { applyPreset, forgetPreset, keepPreset, lookOf, ownPresets, presetTargets, removeLook, setLookOn, setLookStrength, watchOwn } from '@/lib/creative/modes/flux/editor/library'
import { effectTargets } from '@/lib/creative/modes/flux/editor/motion'
import { libraryWords } from '@/lib/creative/modes/flux/i18n/library'
import { aimOf, PRESET_GROUPS, presetNamed, presetsOf, type Preset, type PresetGroup } from '@/lib/creative/modes/flux/model/library'
import { fpsOf, rate } from '@/lib/creative/modes/flux/model/time'
import type { ClipObject } from '@/lib/creative/modes/flux/model/types'
import { baseOf, shotOf, shownOn, type Shot } from '@/lib/creative/modes/flux/render/thumbs'
import { useLocale } from '@/lib/i18n'
import { carriesLook } from './fluxDrag'
import { FOCUS, Glyph, Note, Panel, Section, Select } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

/** The library of presets (30.8): what each would make of the clip selected, and a press to have it. */

interface Entry {
  id: string
  name: string
  preset: Preset
  group: PresetGroup | 'own'
}

const same = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

export default function FluxLibraryPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const w = libraryWords[useLocale()]
  const text = useFluxText()
  const own = useSyncExternalStore(watchOwn, ownPresets)
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<PresetGroup | 'own' | 'all'>('all')
  const [stage] = useState(() => new Stage(editor))
  useEffect(() => stage.open(text.titles.graphics.title), [stage, text])
  const wanted = same(search.trim())
  const [pictureId] = effectTargets(editor, 'video')
  const picture = editor.selection().find((c) => c.id === pictureId)
  const worn = lookOf(picture)
  const all = useMemo<Entry[]>(
    () => [
      ...own.map((o): Entry => ({ ...o, group: 'own' })),
      ...PRESET_GROUPS.flatMap((g) => presetsOf(g).map((id): Entry => ({ id, name: w.names[id], preset: presetNamed(id)!.preset, group: g }))),
    ],
    [own, w],
  )
  const shown = all.filter((x) => (group === 'all' || x.group === group) && (!wanted || same(x.name).includes(wanted) || same(w.groups[x.group]).includes(wanted)))
  const groups = [...new Set(shown.map((x) => x.group))]
  return (
    <Panel>
      {picture && <Worn editor={editor} clip={picture} off={readOnly || editor.isLocked(picture.parentId!)} name={worn ? (all.find((x) => x.id === worn.name)?.name ?? w.current) : null} />}
      <input type="search" value={search} placeholder={w.search} aria-label={w.search} onChange={(e) => setSearch(e.currentTarget.value)} className={`h-8 w-full rounded-md border border-bord bg-panel2 px-2 text-[12px] outline-none placeholder:text-muted ${FOCUS}`} />
      <Select label={text.panel.library} bare value={group} options={[{ value: 'all' as const, label: w.all }, ...(own.length ? (['own'] as const) : []).map((g) => ({ value: g, label: w.groups[g] })), ...PRESET_GROUPS.map((g) => ({ value: g, label: w.groups[g] }))]} onChange={setGroup} />
      <Sampled stage={stage} note={w.sample} />
      {groups.map((g) => (
        <Section key={g} title={w.groups[g]}>
          <ul className={g === 'sound' ? 'grid grid-cols-2 gap-1' : 'grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1.5'}>
            {shown
              .filter((x) => x.group === g)
              .map((x) => (
                <Card key={x.id} stage={stage} entry={x} editor={editor} worn={worn?.name === x.id} disabled={readOnly} forget={x.group === 'own' ? w.forget(x.name) : null} />
              ))}
          </ul>
        </Section>
      ))}
      {!shown.length && <Note>{w.nothing}</Note>}
      <Note>{w.note}</Note>
      {picture && !readOnly && <Keep key={picture.id} editor={editor} clip={picture} />}
    </Panel>
  )
}

/** The look the clip has, how much of it, and without. */
function Worn({ editor, clip, name, off }: { editor: FluxEditor; clip: ClipObject; name: string | null; off: boolean }) {
  const w = libraryWords[useLocale()]
  const look = lookOf(clip)
  const strength = look?.strength ?? 100
  return (
    <Section title={w.current}>
      <div className="flex min-h-7 items-center gap-1">
        <span className={`min-w-0 flex-1 truncate ${look ? 'font-medium' : 'text-muted'}`}>{name ?? w.noLook}</span>
        {look && (
          <>
            <Glyph small icon={look.on ? 'flux.visible' : 'flux.hidden'} label={w.compare} pressed={look.on} disabled={off} onClick={() => void setLookOn(editor, [clip.id], !look.on)} />
            <Glyph small icon="flux.delete" label={w.remove} disabled={off} onClick={() => void removeLook(editor, [clip.id])} />
          </>
        )}
      </div>
      {look && (
        <label className="flex items-center gap-2">
          <input type="range" min={0} max={100} step={1} value={strength} disabled={off} aria-label={w.amount} onChange={(e) => void setLookStrength(editor, clip, Number(e.currentTarget.value))} className={`h-1 min-w-0 flex-1 cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
          <span className="w-9 flex-none text-right text-[11px] text-muted tabular-nums">{Math.round(strength)}%</span>
        </label>
      )}
    </Section>
  )
}

function Keep({ editor, clip }: { editor: FluxEditor; clip: ClipObject }) {
  const w = libraryWords[useLocale()]
  const [name, setName] = useState('')
  if (!clip.domain.effects?.some((x) => x.on)) return null
  return (
    <Section title={w.save}>
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          if (keepPreset(editor, clip, name)) setName('')
        }}
      >
        <input value={name} maxLength={80} placeholder={w.saveName} aria-label={w.saveName} onChange={(e) => setName(e.currentTarget.value)} className={`h-8 min-w-0 flex-1 rounded-md border border-bord bg-panel2 px-2 text-[12px] outline-none placeholder:text-muted ${FOCUS}`} />
        <Glyph icon="flux.add" label={w.save} disabled={!name.trim()} onClick={() => keepPreset(editor, clip, name) && setName('')} />
      </form>
      <Note>{w.saveNote}</Note>
    </Section>
  )
}

function Card({ stage, entry, editor, worn, disabled, forget }: { stage: Stage; entry: Entry; editor: FluxEditor; worn: boolean; disabled: boolean; forget: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { id, name, preset } = entry
  const seen = shownOn(preset)
  useEffect(() => (canvas.current && seen ? stage.show(canvas.current, id, preset, seen) : undefined), [stage, id, preset, seen])
  const able = !disabled && presetTargets(editor, aimOf(preset)).length > 0
  const w = libraryWords[useLocale()]
  return (
    <li className="group/card relative min-w-0">
      <button
        type="button"
        aria-pressed={preset.grade ? worn : undefined}
        aria-label={w.apply(name)}
        aria-disabled={!able}
        title={name}
        className={`flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-md border p-1 text-left text-[11px] hover:bg-panel2 aria-disabled:cursor-default ${worn ? 'border-accent' : 'border-transparent'} ${FOCUS}`}
        {...carriesLook({ kind: 'preset', apply: (clipId) => void applyPreset(editor, preset, id, [clipId]) }, !disabled)}
        onClick={() => !disabled && void applyPreset(editor, preset, id)}
        onPointerEnter={() => canvas.current && stage.play(canvas.current)}
        onPointerLeave={() => stage.rest()}
        onFocus={() => canvas.current && stage.play(canvas.current)}
        onBlur={() => stage.rest()}
      >
        {seen && <canvas ref={canvas} aria-hidden className="aspect-video w-full rounded bg-black object-contain" />}
        <span className="w-full truncate">{name}</span>
      </button>
      {forget && (
        <span className="absolute top-1.5 right-1.5 rounded bg-panel opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100">
          <Glyph small icon="flux.delete" label={forget} onClick={() => void forgetPreset(id)} />
        </span>
      )}
    </li>
  )
}

function Sampled({ stage, note }: { stage: Stage; note: string }) {
  const sample = useSyncExternalStore(stage.listen, () => stage.sample)
  return sample ? <Note>{note}</Note> : null
}

/* --------------------------------- thumbnails --------------------------------- */

const ACROSS = 208
/** Time a refresh of the screen may give to thumbnails, in milliseconds. */
const SLICE = 6
/** How long the film rests before they are drawn again. */
const REST = 160

interface Seat {
  canvas: HTMLCanvasElement
  id: string
  preset: Preset
  aim: 'video' | 'text'
  visible: boolean
  stale: boolean
  shot: Shot | null
}

/** Draws the thumbnails that are in sight, a few to a refresh, and never while the film plays; the one pointed at moves. */
class Stage {
  sample = false
  private seats = new Map<Element, Seat>()
  private bases: { key: string; video: ReturnType<typeof baseOf>; text: ReturnType<typeof baseOf> | null } | null = null
  private readonly sight = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((all) => all.forEach((x) => this.sighted(x.target, x.isIntersecting)), { rootMargin: '80px' })
  private raf = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private word = ''
  private playing: { seat: Seat; from: number } | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly editor: FluxEditor) {}

  readonly listen = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  open(word: string): () => void {
    this.word = word
    this.changed()
    const later = () => {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.changed(), REST)
    }
    const off = [this.editor.subscribe(later), hostOf(this.editor)?.program?.onDrawn(later)]
    return () => {
      for (const fn of off) fn?.()
      clearTimeout(this.timer)
      cancelAnimationFrame(this.raf)
      this.raf = 0
      this.rest()
    }
  }

  show(canvas: HTMLCanvasElement, id: string, preset: Preset, aim: 'video' | 'text'): () => void {
    this.seats.set(canvas, { canvas, id, preset, aim, visible: !this.sight, stale: true, shot: null })
    this.sight?.observe(canvas)
    this.wake()
    return () => {
      this.sight?.unobserve(canvas)
      if (this.playing?.seat.canvas === canvas) this.playing = null
      this.seats.delete(canvas)
    }
  }

  play(canvas: HTMLCanvasElement): void {
    const seat = this.seats.get(canvas)
    if (!seat || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    this.playing = { seat, from: performance.now() }
    this.wake()
  }
  rest(): void {
    if (!this.playing) return
    this.playing.seat.stale = true
    this.playing = null
    this.wake()
  }

  private sighted(target: Element, visible: boolean): void {
    const seat = this.seats.get(target)
    if (!seat) return
    seat.visible = visible
    if (visible && seat.stale) this.wake()
  }

  /** Whether what they are drawn on is another: a panel opened or a track named is not a reason to draw them again. */
  private changed(): void {
    const e = this.editor
    if (hostOf(e)?.program?.state.playing) return
    const [c] = e.selection().filter((x) => x.id === effectTargets(e, 'video')[0])
    const here = c && e.frame >= c.domain.start && e.frame < c.domain.start + c.domain.duration
    const key = `${this.word}|${c?.id}|${here ? e.frame : ''}|${hostOf(e)?.program?.shown === e.frame}`
    if (this.bases?.key === key && this.of === e.payload) return
    this.of = e.payload
    const program = hostOf(e)?.program
    this.bases = { key, video: baseOf(e, program, 'video', this.word), text: null }
    if (this.sample !== this.bases.video.sample) {
      this.sample = this.bases.video.sample
      for (const fn of this.listeners) fn()
    }
    for (const seat of this.seats.values()) (seat.stale = true), (seat.shot = null)
    this.wake()
  }
  private of: unknown = null

  private wake(): void {
    this.raf ||= requestAnimationFrame(this.tick)
  }

  private readonly tick = (): void => {
    this.raf = 0
    if (!this.bases || hostOf(this.editor)?.program?.state.playing) return
    const start = performance.now()
    const { playing } = this
    if (playing) {
      const shot = this.shotFor(playing.seat)
      const span = Math.max(1, shot.to - shot.from)
      const fps = fpsOf(this.editor.sequence?.domain.rate ?? rate(25))
      // a movement as long as the clip is seen whole in a few seconds
      const speed = Math.max(1, span / fps / 4)
      this.paint(playing.seat, shot.from + (Math.floor(((start - playing.from) / 1000) * fps * speed) % (span + 1)))
    }
    let left = false
    for (const seat of this.seats.values()) {
      if (!seat.visible || !seat.stale || seat === playing?.seat) continue
      if (performance.now() - start > SLICE) {
        left = true
        break
      }
      seat.stale = false
      this.paint(seat, this.shotFor(seat).still)
    }
    if (left || playing) this.wake()
  }

  private shotFor(seat: Seat): Shot {
    const { bases } = this
    const base = seat.aim === 'text' ? (bases!.text ??= baseOf(this.editor, hostOf(this.editor)?.program, 'text', this.word)) : bases!.video
    return (seat.shot ??= shotOf(base, seat.preset, seat.id))
  }

  private paint(seat: Seat, at: number): void {
    const { canvas } = seat
    const shot = this.shotFor(seat)
    const k = Math.min(ACROSS / shot.width, (ACROSS * 9) / 16 / shot.height)
    const [width, height] = [Math.max(1, Math.round(shot.width * k)), Math.max(1, Math.round(shot.height * k))]
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const ctx = canvas.getContext('2d')
    if (ctx) shot.draw(ctx, at)
  }
}
