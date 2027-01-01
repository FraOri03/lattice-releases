import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { setValues, toggleKey, toggleKeys } from '@/lib/creative/modes/flux/editor/motion'
import { hexOf, isSwitch, numberOf } from '@/lib/creative/modes/flux/model/look'
import { keysOf, propertyAt, propertyOf } from '@/lib/creative/modes/flux/model/properties'
import { isClip, type ClipObject } from '@/lib/creative/modes/flux/model/types'
import { hexOfColour } from '@/lib/creative/modes/flux/editor/swatches'
import { fromHex, type CreativeColor } from '@/lib/creative/services/color'
import type { FluxStep } from '@/lib/creative/modes/flux/editor/words'
import { FOCUS, Glyph, Num, Toggle } from './fluxFields'
import { useFluxText } from './useFlux'

/** A property that can move, in a panel (30.6): its value where the playhead is, whether it has keys, and a key here. */

interface State {
  /** `null`: the clips differ. */
  value: number | null
  moves: boolean
  here: boolean
}

/** Read again only when what it says changes: while a film plays, a field that does not move is left alone. */
export function useProperty(editor: FluxEditor, ids: readonly string[], name: string): State {
  const said = useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => {
      const tree = editor.shown?.tree
      const clips = ids.map((id) => tree?.objects[id]).filter(isClip) as ClipObject[]
      if (!clips.length) return 'null|0|0'
      const at = (c: ClipObject) => propertyAt(c.domain, name, editor.frame - c.domain.start)
      const first = at(clips[0])
      const keys = clips.map((c) => keysOf(c.domain, name))
      return `${clips.every((c) => Math.abs(at(c) - first) < 1e-9) ? first : null}|${keys.some((k) => k.length) ? 1 : 0}|${clips.some((c, i) => keys[i].some((k) => k.at === editor.frame - c.domain.start)) ? 1 : 0}`
    },
  )
  const [value, moves, here] = said.split('|')
  return { value: value === 'null' ? null : Number(value), moves: moves === '1', here: here === '1' }
}

export function KeyButtons({ editor, ids, name, label, disabled, state }: { editor: FluxEditor; ids: readonly string[]; name: string | readonly string[]; label: string; disabled?: boolean; state: State }) {
  const w = useFluxText().motion
  return (
    <>
      {state.moves && <Glyph small icon={state.here ? 'flux.keyRemove' : 'flux.keyAdd'} label={(state.here ? w.removeKey : w.addKey)(label)} pressed={state.here} disabled={disabled} onClick={() => void toggleKey(editor, name, ids)} />}
      <Glyph small icon="flux.keyframes" label={(state.moves ? w.still : w.animate)(label)} pressed={state.moves} disabled={disabled} onClick={() => void toggleKeys(editor, name, ids)} />
    </>
  )
}

interface KeyedProps {
  editor: FluxEditor
  ids: readonly string[]
  name: string
  label: string
  suffix?: string
  /** What the field shows for one: 100 for a part said as a percentage. */
  by?: number
  min?: number
  max?: number
  step?: number
  stepName?: FluxStep
  disabled?: boolean
}

export function Keyed({ editor, ids, name, label, suffix, by = 1, min, max, step, stepName = 'placement', disabled }: KeyedProps) {
  const state = useProperty(editor, ids, name)
  return (
    <div className="flex min-w-0 items-end gap-0.5">
      <span className="min-w-0 flex-1">
        <Num label={label} suffix={suffix} min={min} max={max} step={step} value={state.value === null ? null : state.value * by} disabled={disabled} onCommit={(v) => void setValues(editor, stepName, { [name]: v / by }, ids)} />
      </span>
      <span className="flex h-8 flex-none items-center">
        <KeyButtons editor={editor} ids={ids} name={name} label={label} disabled={disabled} state={state} />
      </span>
    </div>
  )
}

/** The same with a slider under the hand: what an effect's numbers are changed by. */
export function KeyedSlider({ editor, ids, name, label, disabled }: { editor: FluxEditor; ids: readonly string[]; name: string; label: string; disabled?: boolean }) {
  const state = useProperty(editor, ids, name)
  const c = editor.shown?.tree.objects[ids[0]]
  const p = isClip(c) ? propertyOf(c.domain, name) : null
  if (!p) return null
  const set = (v: number) => void setValues(editor, 'effect', { [name]: v }, ids)
  if (isSwitch(p))
    return (
      <span className="flex h-8 items-center gap-0.5">
        <span className="min-w-0 flex-1">
          <Toggle label={label} on={(state.value ?? p.default) > 0.5} disabled={disabled} onChange={(on) => set(on ? 1 : 0)} />
        </span>
        <KeyButtons editor={editor} ids={ids} name={name} label={label} disabled={disabled} state={state} />
      </span>
    )
  if (p.color)
    return (
      <div className="flex h-8 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{label}</span>
        <Colour editor={editor} label={label} value={hexOf(state.value ?? p.default)} disabled={disabled} onChange={(hex) => set(numberOf(hex))} />
        <KeyButtons editor={editor} ids={ids} name={name} label={label} disabled={disabled} state={state} />
      </div>
    )
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-end gap-2">
      <Keyed editor={editor} ids={ids} name={name} label={label} suffix={p.unit} min={p.min} max={p.max} step={p.step} stepName="effect" disabled={disabled} />
      <span className="flex h-8 items-center">
        <input type="range" min={p.min} max={p.max} step={p.step} value={state.value ?? p.default} disabled={disabled} aria-label={label} onChange={(e) => set(Number(e.currentTarget.value))} className={`-my-1 h-6 w-full cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
      </span>
    </div>
  )
}

const ColorPickerDialog = lazy(() => import('../paint/ColorPickerDialog').then((m) => ({ default: m.ColorPickerDialog })))

/** A colour, chosen in the suite's own picker: the monitor shows it while one looks, and it is written once. */
export function Colour({ editor, label, value, disabled, onChange }: { editor: FluxEditor; label: string; value: string; disabled?: boolean; onChange: (hex: string) => void }) {
  const [open, setOpen] = useState(false)
  const give = (c: CreativeColor) => {
    const hex = hexOfColour(c)
    if (hex && hex !== value.toLowerCase()) onChange(hex)
  }
  const close = () => {
    editor.setPreview(null)
    setOpen(false)
  }
  return (
    <>
      <button type="button" aria-label={label} aria-haspopup="dialog" title={`${label}: ${value}`} disabled={disabled} onClick={() => setOpen(true)} className={`h-7 w-10 flex-none cursor-pointer rounded border border-bord bg-panel2 p-0.5 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
        <span className="block h-full w-full rounded-[2px]" style={{ background: value }} />
      </button>
      {open && (
        <Suspense fallback={null}>
          <ColorPickerDialog
            color={fromHex(value)}
            label={label}
            swatches={editor.palettes.get(editor.projectId).global}
            onPreview={(c) => editor.rehearse(() => give(c))}
            onCommit={(c) => {
              close()
              give(c)
            }}
            onCancel={close}
            onClose={close}
          />
        </Suspense>
      )}
    </>
  )
}
