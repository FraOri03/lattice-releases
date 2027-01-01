import { useRef, useState, type ReactNode } from 'react'
import { downloadBlob } from '@/lib/download'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { addGraphic, effectTargets, setGraphic } from '@/lib/creative/modes/flux/editor/motion'
import { captionsOf, captionText, cuesOf, cuesToSrt, parseCues, putCues } from '@/lib/creative/modes/flux/model/captions'
import { endOf } from '@/lib/creative/modes/flux/model/document'
import { SHAPES, TEXT_CASES, TEXT_MOVES, TEXT_ROLLS, TEXT_UNITS, type ShapeGraphic, type SolidGraphic, type TextGraphic } from '@/lib/creative/modes/flux/model/look'
import { GRAPHICS, GRAPHIC_NAMES, type GraphicName } from '@/lib/creative/modes/flux/model/presets'
import { families, familyOf, stackOf } from '@/lib/creative/modes/flux/render/fonts'
import { framesToSeconds } from '@/lib/creative/modes/flux/model/time'
import type { ClipObject } from '@/lib/creative/modes/flux/model/types'
import { Action, FOCUS, Heading, Note, Nothing, Num, Pair, Panel, Section, Select, Toggle } from './fluxFields'
import { Colour, Keyed } from './fluxKeys'
import { FluxTitleStyles } from './FluxTitleStyles'
import { useFlux, useFluxText, useTimes } from './useFlux'

/** Titles, shapes and captions (30.8, 30.10): what there is to add, and what the one selected is like. */

const TEXTS = GRAPHIC_NAMES.filter((n) => GRAPHICS[n].graphic.type === 'text' && n !== 'caption')
const OTHERS = GRAPHIC_NAMES.filter((n) => GRAPHICS[n].graphic.type !== 'text')

export function FluxTitlesPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.titles
  const times = useTimes(editor)
  const file = useRef<HTMLInputElement>(null)
  const tree = editor.payload?.tree
  const s = editor.sequence
  if (!tree || !s) return null
  const captions = captionsOf(tree, s.id)
  const button = (name: GraphicName) => (
    <button key={name} type="button" disabled={readOnly} onClick={() => void addGraphic(editor, name, w.graphics[name], GRAPHICS[name].graphic.type === 'text' ? { text: w.graphics[name] } : {})} className={`flex h-9 min-w-0 cursor-pointer items-center justify-center rounded-md border border-bord px-2 text-[11px] hover:border-accent disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}>
      <span className="truncate">{w.graphics[name]}</span>
    </button>
  )
  const put = (cues: ReturnType<typeof parseCues>, replace: boolean) => {
    const made = putCues(tree, s, cues, w.captionTrack, replace)
    if (made && editor.apply(made.patch, 'captions') && made.clips.length === 1) editor.select([made.clips[0].id])
  }
  const here = framesToSeconds(editor.frame, s.domain.rate)
  return (
    <Panel>
      <Section title={w.texts}>
        <div className="grid grid-cols-2 gap-1.5">{TEXTS.map(button)}</div>
      </Section>
      <Section title={w.shapes}>
        <div className="grid grid-cols-2 gap-1.5">{OTHERS.map(button)}</div>
      </Section>
      <Section title={w.captions}>
        {!captions.length && <Note>{w.noCaptions}</Note>}
        <ol className="flex flex-col gap-0.5">
          {captions.map((c, i) => (
            <Caption key={c.id} editor={editor} clip={c} index={i + 1} when={`${times.at(c.domain.start)} → ${times.at(endOf(c))}`} readOnly={readOnly} />
          ))}
        </ol>
        <div className="flex flex-wrap gap-1">
          <Action icon="flux.add" label={w.addCaption} disabled={readOnly} onClick={() => put([{ from: here, to: here + 2.5, text: w.graphics.caption }], false)} />
          <Action icon="flux.import" label={w.importSrt} disabled={readOnly} onClick={() => file.current?.click()} />
          <Action icon="flux.captions" label={w.exportSrt} disabled={!captions.length} onClick={() => downloadBlob(`${s.name}.srt`, new Blob([cuesToSrt(cuesOf(tree, s))], { type: 'application/x-subrip' }))} />
        </div>
        <input
          ref={file}
          type="file"
          accept=".srt,.vtt"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!f) return
            void f.text().then((said) => {
              const cues = parseCues(said)
              if (cues.length) put(cues, true)
              else editor.say('said', w.badSrt)
            })
          }}
        />
      </Section>
    </Panel>
  )
}

function Caption({ editor, clip, index, when, readOnly }: { editor: FluxEditor; clip: ClipObject; index: number; when: string; readOnly: boolean }) {
  const w = useFluxText().titles
  const chosen = editor.selected.has(clip.id)
  return (
    <li className={`flex gap-2 rounded-md border px-2 py-1.5 [contain-intrinsic-size:56px] [content-visibility:auto] ${chosen ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'}`}>
      <span className="w-5 flex-none text-right text-[10px] text-muted tabular-nums">{index}</span>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className={`cursor-pointer rounded text-[10px] text-accent tabular-nums ${FOCUS}`}
          onClick={() => {
            editor.select([clip.id])
            editor.goTo(clip.domain.start)
            editor.reveal(clip.domain.start)
          }}
        >
          {when}
        </button>
        <TextArea label={`${w.text} ${index}`} value={captionText(clip)} rows={Math.min(3, captionText(clip).split('\n').length)} disabled={readOnly || editor.isLocked(clip.parentId!)} onCommit={(text) => void setGraphic(editor, { text }, [clip.id])} />
      </div>
    </li>
  )
}

/** Words of more than a line. Written when one goes elsewhere, and as one types after a moment. */
function TextArea({ label, value, rows, disabled, onCommit }: { label: string; value: string; rows: number; disabled?: boolean; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <textarea
      aria-label={label}
      rows={rows}
      value={draft ?? value}
      disabled={disabled}
      onChange={(e) => {
        setDraft(e.currentTarget.value)
        onCommit(e.currentTarget.value)
      }}
      onBlur={() => setDraft(null)}
      className={`w-full resize-y rounded-md border border-bord bg-panel2 px-2 py-1 text-[12px] leading-snug text-ink outline-none focus:border-accent disabled:opacity-50`}
    />
  )
}

/** What is asked of the text engine, but for the capitals. */
const without = (set: TextGraphic['set']): TextGraphic['set'] => {
  const { case: _case, ...rest } = set ?? {}
  return Object.keys(rest).length ? rest : undefined
}
const shared = <G, T>(all: readonly G[], read: (g: G) => T): T | null => (all.length && all.every((g) => read(g) === read(all[0])) ? read(all[0]) : null)
const Inline = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex h-8 items-center justify-between gap-2">
    <span className="truncate text-[11px] text-muted">{label}</span>
    <span className="flex items-center gap-1">{children}</span>
  </div>
)

export function FluxTextPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.titles
  const clips = editor.selection().filter((c) => c.domain.source.kind === 'graphic')
  const [first] = clips
  if (first?.domain.source.kind !== 'graphic') return <Nothing title={w.none} body={w.noneBody} />
  const { type } = first.domain.source.graphic
  const alike = clips.filter((c) => c.domain.source.kind === 'graphic' && c.domain.source.graphic.type === type)
  const ids = effectTargets(editor, 'video').filter((id) => alike.some((c) => c.id === id))
  const graphics = alike.map((c) => (c.domain.source.kind === 'graphic' ? c.domain.source.graphic : null)!)
  const off = readOnly || alike.some((c) => editor.isLocked(c.parentId!))
  const props = { editor, ids, off }
  return (
    <Panel>
      {type === 'text' && <TextFields {...props} all={graphics as TextGraphic[]} />}
      {type === 'shape' && <ShapeFields {...props} all={graphics as ShapeGraphic[]} />}
      {type === 'solid' && <SolidFields {...props} all={graphics as SolidGraphic[]} />}
      {type === 'adjustment' && <Note>{w.adjustmentNote}</Note>}
      {type === 'null' && <Note>{w.nullNote}</Note>}
    </Panel>
  )
}

interface FieldsProps<G> {
  editor: FluxEditor
  ids: readonly string[]
  all: readonly G[]
  off: boolean
}

function TextFields({ editor, ids, all, off }: FieldsProps<TextGraphic>) {
  const text = useFluxText()
  const w = text.titles
  const p = text.motion.properties
  const [g] = all
  const set = (to: Partial<TextGraphic>) => void setGraphic(editor, to, ids)
  const move = (to: Partial<TextGraphic['move']>) => set({ move: { ...g.move, ...to } })
  const named = [...new Set([...families(), ...all.map((x) => familyOf(x.font))])]
  const pick = <K extends keyof TextGraphic['move'] & ('in' | 'out')>(k: K, label: string) => <Select label={label} value={g.move[k]} options={TEXT_MOVES.map((v) => ({ value: v, label: w.moves[v] }))} disabled={off} onChange={(v) => move({ [k]: v })} />
  return (
    <>
      {all.length === 1 && <TextArea label={w.text} rows={3} value={g.text} disabled={off} onCommit={(t) => set({ text: t })} />}
      <FluxTitleStyles editor={editor} ids={ids} all={all} off={off} />
      <Heading>{w.character}</Heading>
      <Select label={w.font} value={shared(all, (x) => familyOf(x.font))} options={named.map((f) => ({ value: f, label: f === 'ui-monospace' ? 'Monospace' : f }))} disabled={off} onChange={(f) => set({ font: stackOf(f) })} />
      <Pair>
        <Select label={w.weight} value={String(shared(all, (x) => x.weight) ?? g.weight)} options={[300, 400, 500, 600, 700, 800, 900].map((v) => ({ value: String(v), label: String(v) }))} disabled={off} onChange={(v) => set({ weight: Number(v) })} />
        <Select label={w.align} value={shared(all, (x) => x.align)} options={(['left', 'center', 'right'] as const).map((v) => ({ value: v, label: w.aligns[v] }))} disabled={off} onChange={(align) => set({ align })} />
      </Pair>
      <Keyed editor={editor} ids={ids} name="g.size" label={p['g.size']} suffix="px" min={1} stepName="graphic" disabled={off} />
      <Keyed editor={editor} ids={ids} name="g.tracking" label={p['g.tracking']} stepName="graphic" disabled={off} />
      <Pair>
        <Num label={w.leading} step={0.05} min={0.5} max={5} value={shared(all, (x) => x.leading)} disabled={off} onCommit={(leading) => set({ leading })} />
        <Num label={w.wrap} suffix="px" min={0} whole step={10} value={shared(all, (x) => x.wrap)} disabled={off} onCommit={(wrap) => set({ wrap })} />
      </Pair>
      <Pair>
        <Select label={w.case} value={shared(all, (x) => x.set?.case ?? 'none')} options={TEXT_CASES.map((v) => ({ value: v, label: w.cases[v] }))} disabled={off} onChange={(v) => set({ set: v === 'none' ? without(g.set) : { ...g.set, case: v } })} />
        <Select label={w.roll} value={shared(all, (x) => x.roll ?? 'none')} options={(['none', ...TEXT_ROLLS] as const).map((v) => ({ value: v, label: w.rolls[v] }))} disabled={off} onChange={(v) => set({ roll: v === 'none' ? undefined : v })} />
      </Pair>
      {g.roll && <Note>{w.rollNote}</Note>}
      <Toggle label={w.italic} on={all.every((x) => x.italic)} disabled={off} onChange={(italic) => set({ italic })} />
      <Inline label={w.color}>
        <Colour editor={editor} label={w.color} value={g.color} disabled={off} onChange={(color) => set({ color })} />
      </Inline>
      <Stroke editor={editor} all={all} off={off} set={set} />
      <Toggle label={w.box} on={all.every((x) => !!x.box)} disabled={off} onChange={(on) => set({ box: on ? { color: '#000000', opacity: 0.6, padding: Math.round(g.size * 0.25), radius: Math.round(g.size * 0.12) } : null })} />
      {g.box && (
        <>
          <Inline label={w.color}>
            <Colour editor={editor} label={`${w.box}: ${w.color}`} value={g.box.color} disabled={off} onChange={(color) => set({ box: { ...g.box!, color } })} />
          </Inline>
          <Pair>
            <Num label={w.boxOpacity} suffix="%" min={0} max={100} value={g.box.opacity * 100} disabled={off} onCommit={(v) => set({ box: { ...g.box!, opacity: v / 100 } })} />
            <Num label={w.padding} suffix="px" min={0} value={g.box.padding} disabled={off} onCommit={(padding) => set({ box: { ...g.box!, padding } })} />
          </Pair>
        </>
      )}
      <Section title={w.animation}>
        <Pair>
          {pick('in', w.comesIn)}
          {pick('out', w.goesOut)}
        </Pair>
        {(g.move.in !== 'none' || g.move.out !== 'none') && (
          <>
            <Select label={w.unit} value={g.move.unit} options={TEXT_UNITS.map((v) => ({ value: v, label: w.units[v] }))} disabled={off} onChange={(unit) => move({ unit })} />
            <Pair>
              <Num label={w.frames} suffix={text.trim.frames} whole min={1} max={600} value={g.move.frames} disabled={off} onCommit={(frames) => move({ frames })} />
              <Num label={w.stagger} suffix={text.trim.frames} step={0.5} min={0} max={120} value={g.move.stagger} disabled={off} onCommit={(stagger) => move({ stagger })} />
            </Pair>
          </>
        )}
      </Section>
    </>
  )
}

function Stroke<G extends { stroke: { color: string; width: number } | null }>({ editor, all, off, set }: { editor: FluxEditor; all: readonly G[]; off: boolean; set: (to: { stroke: G['stroke'] }) => void }) {
  const w = useFluxText().titles
  const { stroke } = all[0]
  return (
    <>
      <Toggle label={w.stroke} on={all.every((x) => !!x.stroke)} disabled={off} onChange={(on) => set({ stroke: on ? { color: '#000000', width: 4 } : null })} />
      {stroke && (
        <div className="flex items-end gap-2">
          <span className="min-w-0 flex-1">
            <Num label={w.strokeWidth} suffix="px" min={0} max={1000} value={stroke.width} disabled={off} onCommit={(width) => set({ stroke: { ...stroke, width } })} />
          </span>
          <Colour editor={editor} label={`${w.stroke}: ${w.color}`} value={stroke.color} disabled={off} onChange={(color) => set({ stroke: { ...stroke, color } })} />
        </div>
      )}
    </>
  )
}

function ShapeFields({ editor, ids, all, off }: FieldsProps<ShapeGraphic>) {
  const text = useFluxText()
  const w = text.titles
  const p = text.motion.properties
  const [g] = all
  const set = (to: Partial<ShapeGraphic>) => void setGraphic(editor, to, ids)
  const number = (name: string, suffix?: string) => <Keyed editor={editor} ids={ids} name={`g.${name}`} label={p[`g.${name}`]} suffix={suffix} min={0} stepName="graphic" disabled={off} />
  return (
    <>
      <Select label={w.shape} value={shared(all, (x) => x.shape)} options={SHAPES.map((v) => ({ value: v, label: w.shapeNames[v] }))} disabled={off} onChange={(shape) => set({ shape })} />
      <Pair>
        {number('width', 'px')}
        {number('height', 'px')}
      </Pair>
      {g.shape === 'rect' && number('radius', 'px')}
      {(g.shape === 'polygon' || g.shape === 'star') && <Num label={w.sides} whole min={3} max={64} value={shared(all, (x) => x.sides)} disabled={off} onCommit={(sides) => set({ sides })} />}
      <Toggle label={w.fill} on={all.every((x) => !!x.fill)} disabled={off} onChange={(on) => set({ fill: on ? '#ffffff' : null })} />
      {g.fill && (
        <Inline label={w.color}>
          <Colour editor={editor} label={`${w.fill}: ${w.color}`} value={g.fill} disabled={off} onChange={(fill) => set({ fill })} />
        </Inline>
      )}
      <Stroke editor={editor} all={all} off={off} set={set} />
      <Pair>
        {number('trimStart', '%')}
        {number('trimEnd', '%')}
      </Pair>
    </>
  )
}

function SolidFields({ editor, ids, all, off }: FieldsProps<SolidGraphic>) {
  const text = useFluxText()
  const w = text.titles
  const [g] = all
  const set = (to: Partial<SolidGraphic>) => void setGraphic(editor, to, ids)
  return (
    <>
      <Inline label={w.color}>
        <Colour editor={editor} label={w.color} value={g.color} disabled={off} onChange={(color) => set({ color })} />
      </Inline>
      <Toggle label={w.second} on={all.every((x) => !!x.to)} disabled={off} onChange={(on) => set({ to: on ? '#ffffff' : null })} />
      {g.to && (
        <>
          <Inline label={w.second}>
            <Colour editor={editor} label={w.second} value={g.to} disabled={off} onChange={(to) => set({ to })} />
          </Inline>
          <Keyed editor={editor} ids={ids} name="g.angle" label={text.motion.properties['g.angle']} suffix="°" stepName="graphic" disabled={off} />
        </>
      )}
    </>
  )
}
