import { useState } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { addEffect, addTransition, changeEffect, effectTargets, moveEffect, removeEffect, resetEffect, setTransition, type Holder } from '@/lib/creative/modes/flux/editor/motion'
import { DIRECTED, effectsFor, effectSpec, paramOf, paramsOf, SIDES, STRENGTH, TRANSITIONS, valueOf, hexOf, numberOf, type Effect, type EffectKind, type Transition, type TransitionKind } from '@/lib/creative/modes/flux/model/look'
import { isClip } from '@/lib/creative/modes/flux/model/types'
import { effectsWork } from '@/lib/creative/modes/flux/render/effects'
import { carriesLook } from './fluxDrag'
import { CurveEditor } from './gradeCurve'
import { FOCUS, Glyph, Num, Note, Nothing, Panel, Section, Select, Time } from './fluxFields'
import { Colour, KeyedSlider } from './fluxKeys'
import { useFlux, useFluxText } from './useFlux'

/** What is done to a picture or a sound, in order, and what else could be (30.7, 30.9). */

const byGroup = (kinds: readonly EffectKind[]) => [...new Set(kinds.map((k) => effectSpec(k).group))].map((group) => ({ group, kinds: kinds.filter((k) => effectSpec(k).group === group) }))

export function FluxEffectsPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.effects
  const [search, setSearch] = useState('')
  const wanted = search.trim().toLocaleLowerCase()
  const chosen = editor.selection()
  const locked = chosen.some((c) => editor.isLocked(c.parentId!))
  const fits = (name: string) => !wanted || name.toLocaleLowerCase().includes(wanted)
  const can = { video: effectTargets(editor, 'video').length > 0, audio: effectTargets(editor, 'audio').length > 0 }
  const chip = `flex h-7 min-w-0 cursor-pointer items-center rounded-md px-2 text-left text-[11px] hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`
  return (
    <Panel>
      {chosen.length === 0 ? <Nothing title={w.none} body={w.noneBody} /> : (['video', 'audio'] as const).filter((what) => can[what]).map((what) => <EffectStack key={what} title={`${w.stack} · ${w[what]}`} editor={editor} ids={effectTargets(editor, what)} off={readOnly || locked} />)}
      {can.video && !effectsWork() && <Note>{w.noWebgl}</Note>}
      <input type="search" value={search} placeholder={w.search} aria-label={w.search} onChange={(e) => setSearch(e.currentTarget.value)} className={`h-8 w-full rounded-md border border-bord bg-panel2 px-2 text-[12px] outline-none placeholder:text-muted ${FOCUS}`} />
      {(['video', 'audio'] as const).map((what) => {
        const groups = byGroup(effectsFor(what).filter((k) => fits(w.kinds[k])))
        return groups.length ? (
          <Section key={what} title={w[what]}>
            {groups.map(({ group, kinds }) => (
              <div key={group} role="group" aria-label={w.groups[group]}>
                <p className="mb-0.5 text-[10px] text-muted">{w.groups[group]}</p>
                <div className="grid grid-cols-2 gap-x-1">
                  {kinds.map((k) => (
                    <button key={k} type="button" className={chip} disabled={readOnly} {...carriesLook({ kind: 'effect', effect: k }, !readOnly)} onClick={() => void addEffect(editor, k)}>
                      <span className="truncate">{w.kinds[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </Section>
        ) : null
      })}
      {TRANSITIONS.some((k) => fits(w.transition[k])) && (
        <Section title={w.transitions}>
          <div className="grid grid-cols-2 gap-x-1">
            {TRANSITIONS.filter((k) => fits(w.transition[k])).map((k) => (
              <button key={k} type="button" className={chip} disabled={readOnly} {...carriesLook({ kind: 'transition', transition: k }, !readOnly)} onClick={() => void addTransition(editor, k)}>
                <span className="truncate">{w.transition[k]}</span>
              </button>
            ))}
          </div>
        </Section>
      )}
    </Panel>
  )
}

/** The effects of the clips selected, in the order they are done. */
export function EffectStack({ editor, ids, title, off }: { editor: FluxEditor; ids: readonly string[]; title: string; off: boolean }) {
  const tree = editor.payload?.tree
  const c = tree?.objects[ids[0]]
  if (!isClip(c)) return null
  const only = [c.id]
  return <Stack editor={editor} on={{ kind: 'clip', ids: only }} effects={c.domain.effects ?? []} title={title} off={off} keyed={only} />
}

/** The effects of a clip, whose numbers can move, or of a track, whose stay as they are put. */
export function Stack({ editor, on, effects, title, off, keyed }: { editor: FluxEditor; on: Holder; effects: readonly Effect[]; title: string; off: boolean; keyed?: readonly string[] }) {
  const w = useFluxText().effects
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  return (
    <Section title={title}>
      {!effects.length && <Note>{w.none}</Note>}
      <ol className="flex flex-col gap-1">
        {effects.map((fx, i) => {
          const open = !shut.has(fx.id)
          const name = w.kinds[fx.kind]
          return (
            <li key={fx.id} className="rounded-md border border-bord">
              <div className="flex h-8 items-center gap-0.5 px-1">
                <Glyph small icon={fx.on ? 'flux.visible' : 'flux.hidden'} label={w.onOff(name)} pressed={fx.on} disabled={off} onClick={() => void changeEffect(editor, on, fx.id, { on: !fx.on })} />
                <button
                  type="button"
                  aria-expanded={open}
                  className={`min-w-0 flex-1 cursor-pointer truncate rounded text-left ${fx.on ? '' : 'text-muted'} ${FOCUS}`}
                  onClick={() => {
                    const next = new Set(shut)
                    if (!next.delete(fx.id)) next.add(fx.id)
                    setShut(next)
                  }}
                >
                  {name}
                </button>
                <Glyph small icon="flux.previous" label={w.up} disabled={off || i === 0} onClick={() => void moveEffect(editor, on, fx.id, -1)} />
                <Glyph small icon="flux.next" label={w.down} disabled={off || i === effects.length - 1} onClick={() => void moveEffect(editor, on, fx.id, 1)} />
                <Glyph small icon="flux.loop" label={`${w.reset}: ${name}`} disabled={off || !Object.keys(fx.values).length} onClick={() => void resetEffect(editor, on, fx.id)} />
                <Glyph small icon="flux.delete" label={w.remove(name)} disabled={off} onClick={() => void removeEffect(editor, on, fx.id)} />
              </div>
              {open && <div className="flex flex-col gap-1.5 border-t border-bord p-2">{keyed && fx.kind === 'curves' && <CurveEditor editor={editor} id={keyed[0]} effect={fx} off={off} />}
                {(keyed && fx.kind === 'curves' ? [STRENGTH] : paramsOf(fx.kind)).map((p) => (keyed ? <KeyedSlider key={p.id} editor={editor} ids={keyed} name={`fx.${fx.id}.${p.id}`} label={w.params[p.id] ?? p.id} disabled={off} /> : <Still key={p.id} editor={editor} on={on} fx={fx} param={p.id} off={off} />))}</div>}
            </li>
          )
        })}
      </ol>
    </Section>
  )
}

function Still({ editor, on, fx, param, off }: { editor: FluxEditor; on: Holder; fx: Effect; param: string; off: boolean }) {
  const w = useFluxText().effects
  const p = paramOf(fx.kind, param)!
  const label = w.params[p.id] ?? p.id
  const value = valueOf(fx, p.id)
  const set = (v: number) => void changeEffect(editor, on, fx.id, { values: { [p.id]: v } }, `fx.${fx.id}.${p.id}`)
  if (p.color) return <Colour editor={editor} label={label} value={hexOf(value)} disabled={off} onChange={(hex) => set(numberOf(hex))} />
  return (
    <div className="grid grid-cols-2 items-end gap-2">
      <Num label={label} suffix={p.unit} min={p.min} max={p.max} step={p.step} value={value} disabled={off} onCommit={set} />
      <span className="flex h-8 items-center">
        <input type="range" min={p.min} max={p.max} step={p.step} value={value} disabled={off} aria-label={label} onChange={(e) => set(Number(e.currentTarget.value))} className={`-my-1 h-6 w-full cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
      </span>
    </div>
  )
}

/** How the clip selected comes in, and how it goes. */
export function ClipPassages({ editor, off }: { editor: FluxEditor; off: boolean }) {
  const w = useFluxText().effects
  const chosen = editor.selection()
  const pictures = effectTargets(editor, 'video')
  const c = chosen.find((x) => pictures.includes(x.id)) ?? chosen[0]
  if (!c || (chosen.length > 1 && !(chosen.length === 2 && chosen[0].domain.link === chosen[1].domain.link))) return null
  const sound = !pictures.includes(c.id)
  const kinds = sound ? (['dissolve'] as const) : TRANSITIONS
  const half = Math.max(1, Math.round((editor.sequence?.domain.rate.num ?? 25) / (editor.sequence?.domain.rate.den ?? 1)))
  return (
    <Section title={w.transitions}>
      {(['enter', 'leave'] as const).map((side) => {
        const t = c.domain[side]
        const put = (to: Partial<Transition> | null) => void setTransition(editor, c.id, side, to && { kind: 'dissolve', duration: half, side: 'left', ...t, ...to }, `passage.${side}`)
        return (
          <div key={side} className="grid grid-cols-2 items-end gap-2">
            <Select<TransitionKind | '-'> label={w[side]} value={t?.kind ?? '-'} options={[{ value: '-', label: w.cut }, ...kinds.map((k) => ({ value: k, label: w.transition[k] }))]} disabled={off} onChange={(kind) => put(kind === '-' ? null : { kind })} />
            {t ? <Time editor={editor} label={w.lasts} min={1} value={t.duration} disabled={off} onCommit={(duration) => put({ duration })} /> : <span />}
            {t && DIRECTED.includes(t.kind) && <Select label={w.side} value={t.side} options={SIDES.map((v) => ({ value: v, label: w.sides[v] }))} disabled={off} onChange={(v) => put({ side: v })} />}
          </div>
        )
      })}
    </Section>
  )
}
