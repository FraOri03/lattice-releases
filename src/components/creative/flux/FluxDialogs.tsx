import { useRef, useState, type ReactNode } from 'react'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { changeSequence, newSequence, renameObject, retime } from '@/lib/creative/modes/flux/editor/ops'
import { allClips, DEFAULT_SETTINGS, MAX_SPEED, sequenceAt } from '@/lib/creative/modes/flux/model/document'
import { reduced } from '@/lib/creative/modes/flux/model/edits'
import { canDrop, parseTime, rateLabel, RATES, sameRate, timecode, type Rate } from '@/lib/creative/modes/flux/model/time'
import { isMedia, type Speed } from '@/lib/creative/modes/flux/model/types'
import { Entry, Note, Num, Pair, Primary, Section, Select, Time, Toggle, Words } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

export function FluxDialogs({ editor }: { editor: FluxEditor }) {
  useFlux(editor)
  const { dialog } = editor
  if (dialog?.kind === 'sequence') return <SequenceDialog key={dialog.id ?? 'new'} editor={editor} id={dialog.id} />
  if (dialog?.kind === 'speed' && editor.selected.size) return <SpeedDialog editor={editor} />
  return null
}

function Dialog({ editor, title, children, action }: { editor: FluxEditor; title: string; children: ReactNode; action: { label: string; run: () => void } }) {
  const text = useFluxText()
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const close = () => {
    editor.dialog = null
    editor.touch()
  }
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="flux-dialog-title"
        className="flex max-h-[92vh] w-[26rem] max-w-full flex-col rounded-lg border border-bord bg-panel text-[12px] text-ink shadow-xl"
        onKeyDown={(e) => {
          // what is typed here is not a command of the timeline behind
          e.stopPropagation()
          if (e.key === 'Escape') close()
        }}
      >
        <h2 id="flux-dialog-title" className="truncate border-b border-bord px-4 py-2.5 text-[13px] font-semibold">
          {title}
        </h2>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">{children}</div>
        <footer className="flex justify-end gap-2 border-t border-bord px-4 py-2.5">
          <button type="button" onClick={close} className="h-8 cursor-pointer rounded-md px-3 hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
            {text.common.cancel}
          </button>
          <Primary
            label={action.label}
            onClick={() => {
              // closed first: what the edit has to say is said over the timeline
              editor.dialog = null
              action.run()
              editor.touch()
            }}
          />
        </footer>
      </div>
    </div>
  )
}

const PRESETS = { hd: [1920, 1080], uhd: [3840, 2160], square: [1080, 1080], portrait: [1080, 1920], feed: [1080, 1350] } as const
type Preset = keyof typeof PRESETS | 'custom'
const SAMPLE_RATES = ['44100', '48000', '96000'] as const

const keyOf = (r: Rate) => `${r.num}/${r.den}`

function SequenceDialog({ editor, id }: { editor: FluxEditor; id: string | null }) {
  const text = useFluxText()
  const w = text.sequence
  const tree = editor.payload!.tree
  const own = id ? sequenceAt(tree, id) : null
  const like = own ?? editor.sequence
  const from = like?.domain ?? { ...DEFAULT_SETTINGS, dropFrame: false, sampleRate: 48000, startAt: 0 }
  const [name, setName] = useState(own?.name ?? '')
  const [width, setWidth] = useState(from.width)
  const [height, setHeight] = useState(from.height)
  const [rate, setRate] = useState<Rate>(from.rate)
  const [dropFrame, setDrop] = useState(from.dropFrame ?? false)
  const [sampleRate, setSampleRate] = useState(from.sampleRate ?? 48000)
  const [startAt, setStart] = useState(own?.domain.startAt ?? 0)
  const preset = ((Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) => PRESETS[k][0] === width && PRESETS[k][1] === height) ?? 'custom') as Preset
  const rates = RATES.some((r) => sameRate(r, rate)) ? RATES : [...RATES, rate]
  const [picked] = [...editor.chosen].map((x) => tree.objects[x]).filter(isMedia)
  const film = picked?.domain.file.video
  const drop = dropFrame && canDrop(rate)

  const clips = own ? allClips(tree, own.id).length : 0
  const changes = own
    ? [...(!sameRate(rate, own.domain.rate) && clips ? [w.clips(clips, rateLabel(own.domain.rate), rateLabel(rate))] : []), ...(width !== own.domain.width || height !== own.domain.height ? [w.size(`${own.domain.width} × ${own.domain.height}`, `${width} × ${height}`)] : [])]
    : []

  return (
    <Dialog
      editor={editor}
      title={own ? w.edit(own.name) : w.create}
      action={{
        label: own ? text.common.apply : w.make,
        run: () => {
          const settings = { width, height, rate, dropFrame: drop, sampleRate }
          if (!own) return void newSequence(editor, settings, name.trim() || undefined)
          if (name.trim()) renameObject(editor, own.id, name)
          changeSequence(editor, own.id, { ...settings, startAt })
        },
      }}
    >
      <Words label={w.name} value={name} placeholder={own ? undefined : editor.names.sequence} onCommit={setName} />
      <Select<Preset>
        label={w.preset}
        value={preset}
        options={(Object.keys(w.presets) as Preset[]).map((k) => ({ value: k, label: w.presets[k] }))}
        onChange={(k) => {
          if (k === 'custom') return
          setWidth(PRESETS[k][0])
          setHeight(PRESETS[k][1])
        }}
      />
      <Pair>
        <Num label={w.width} suffix="px" whole min={2} max={16384} value={width} onCommit={setWidth} />
        <Num label={w.height} suffix="px" whole min={2} max={16384} value={height} onCommit={setHeight} />
      </Pair>
      {film && (
        <button
          type="button"
          className="self-start text-[11px] text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          onClick={() => {
            setWidth(film.width)
            setHeight(film.height)
            if (film.rate) setRate(film.rate)
          }}
        >
          {w.likeClip}
        </button>
      )}
      <Pair>
        <Select label={w.rate} value={keyOf(rate)} options={rates.map((r) => ({ value: keyOf(r), label: rateLabel(r) }))} onChange={(k) => setRate(rates.find((r) => keyOf(r) === k)!)} />
        <Select label={w.sampleRate} value={String(sampleRate)} options={[...new Set([...SAMPLE_RATES, String(sampleRate)])].map((v) => ({ value: v, label: `${Number(v) / 1000} kHz` }))} onChange={(v) => setSampleRate(Number(v))} />
      </Pair>
      <Toggle label={w.drop} on={drop} disabled={!canDrop(rate)} onChange={setDrop} />
      <Note>{canDrop(rate) ? w.dropNote : w.dropNever}</Note>
      {own && (
        <>
          <Entry
            label={w.startAt}
            shown={timecode(startAt, rate, drop)}
            onText={(s) => {
              const t = parseTime(s, rate, drop)
              if (t && !t.relative) setStart(t.frames)
            }}
          />
          <Section title={w.consequences}>
            <div role="status">
              <Note>{changes.length ? changes.join('\n') : w.none}</Note>
            </div>
          </Section>
        </>
      )}
    </Dialog>
  )
}

function SpeedDialog({ editor }: { editor: FluxEditor }) {
  const text = useFluxText()
  const w = text.speed
  const chosen = editor.selection()
  const one = chosen.length === 1 ? chosen[0].domain : null
  const same = chosen.every((c) => c.domain.speed.num * chosen[0].domain.speed.den === chosen[0].domain.speed.num * c.domain.speed.den)
  const [speed, setSpeed] = useState<Speed | null>(same ? chosen[0].domain.speed : null)
  const [reversed, setReversed] = useState(chosen.every((c) => c.domain.reversed))
  const [ripple, setRipple] = useState(false)
  // as long as the same stretch of source lasts at that speed
  const lasts = one && speed ? Math.max(1, Math.round((one.duration * one.speed.num * speed.den) / (one.speed.den * speed.num))) : null
  return (
    <Dialog editor={editor} title={w.title} action={{ label: text.common.apply, run: () => speed && void retime(editor, speed, { reversed, ripple }) }}>
      <Pair>
        <Num label={w.percent} suffix="%" min={1} max={MAX_SPEED * 100} value={speed && (speed.num / speed.den) * 100} onCommit={(v) => setSpeed(reduced({ num: Math.round(v * 100), den: 10000 }))} />
        <Time editor={editor} label={w.duration} min={1} disabled={!one} value={lasts} onCommit={(frames) => one && setSpeed(reduced({ num: one.duration * one.speed.num, den: one.speed.den * frames }))} />
      </Pair>
      <Toggle label={w.reversed} on={reversed} onChange={setReversed} />
      <Toggle label={w.ripple} on={ripple} onChange={setRipple} />
      <Note>{text.clip.speedNote}</Note>
    </Dialog>
  )
}
