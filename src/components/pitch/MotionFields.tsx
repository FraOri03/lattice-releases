import { useMemo } from 'react'
import { EASINGS, EMPHASES, ENTRANCES } from '@/lib/pitch/kinds'
import { timingOf, type EmphasisEffect, type EntranceEffect, type PatchMotion, type PitchScene, type StepTiming } from '@/lib/pitch/model'
import { sceneStateAt, type ResolvedComponent } from '@/lib/pitch/steps'
import type { MotionKind } from '@/lib/pitch/motionEdit'
import type { MotionCopy } from '@/lib/i18n/pitchMotionMessages'
import { NumberField, Row, Section, Select, TextField } from './InspectorFields'

/**
 * The inspector's Motion section (after 43): how the selected component
 * moves at the step on screen — what the timeline draws as its bar there.
 *
 * At the scene's entry nothing plays, so a movement added there goes on a
 * step of its own after it. On a later step: the entrance or exit of a
 * reveal or a hide, an emphasis repeated inside the bar, the curve, an arc
 * for a move, the bar's start and length, and what the step sets on the
 * component's own fields (a chart's highlight or numbers, a metric's value,
 * the picture a gallery shows, the open tab or note, a picture's zoom).
 */

export interface MotionFieldsProps {
  mx: MotionCopy
  scene: PitchScene
  step: number
  c: ResolvedComponent
  readOnly: boolean
  onMotion: (motion: Partial<PatchMotion> | null) => void
  onAdd: (kind: MotionKind, effect: EntranceEffect | EmphasisEffect) => void
  onKenBurns?: () => void
  onTiming: (timing: StepTiming) => void
  onRemove: () => void
  /** the step's `props` for the component, whole: a key left out is no longer set here */
  onStepProps: (props: Record<string, unknown> | undefined) => void
}

/** A select that acts and returns to its prompt: "+ Entrance…" then the effect. */
function AddPicker<T extends string>({ label, options, onPick, disabled }: { label: string; options: [T, string][]; onPick: (v: T) => void; disabled?: boolean }) {
  return (
    <select
      className="field min-w-0 flex-1"
      aria-label={label}
      value=""
      disabled={disabled}
      onChange={(e) => {
        if (e.target.value) onPick(e.target.value as T)
      }}
    >
      <option value="">+ {label}</option>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
}

export function MotionFields({ mx, scene, step, c, readOnly, onMotion, onAdd, onKenBurns, onTiming, onRemove, onStepProps }: MotionFieldsProps) {
  const s = scene.steps[step]
  const patch = step > 0 ? s?.patches[c.id] : undefined
  const was = useMemo(() => (step > 0 ? sceneStateAt(scene, step - 1).find((x) => x.id === c.id) : undefined), [scene, step, c.id])
  const entrances = ENTRANCES.map((e) => [e, mx.entrance[e]] as [EntranceEffect, string])
  const emphases = EMPHASES.map((e) => [e, mx.emphasis[e]] as [EmphasisEffect, string])
  const adders = (
    <div className="flex gap-1.5">
      <AddPicker label={mx.addEntrance} options={entrances.filter(([e]) => e !== 'none')} disabled={readOnly} onPick={(e) => onAdd('enter', e)} />
      <AddPicker label={mx.addEmphasis} options={emphases} disabled={readOnly} onPick={(e) => onAdd('emphasis', e)} />
      <AddPicker label={mx.addExit} options={entrances.filter(([e]) => e !== 'none')} disabled={readOnly} onPick={(e) => onAdd('exit', e)} />
    </div>
  )
  const ken = c.type === 'image' && !c.crop && onKenBurns && !readOnly && (
    <>
      <button className="btn !py-0.5" onClick={onKenBurns}>
        {mx.kenBurns}
      </button>
      <p className="text-[11px] text-muted">{mx.kenBurnsHint}</p>
    </>
  )
  if (!s) return null
  if (step === 0 || !patch)
    return (
      <Section title={mx.motionAt(step + 1)}>
        <p className="text-[11px] text-muted">{step === 0 ? mx.motionEntry : mx.motionNone}</p>
        {adders}
        {ken}
      </Section>
    )
  const motion = patch.motion ?? {}
  const timing = timingOf(s, c.id)
  const reveals = !!was?.hidden && !c.hidden
  const hides = !!was && !was.hidden && !!c.hidden
  const moves = !!was && (was.x !== c.x || was.y !== c.y)
  const curveName = mx.easing[s.easing] ?? s.easing
  const props = patch.props ?? {}
  const setProp = (key: string, value: unknown) => {
    const next: Record<string, unknown> = { ...props, [key]: value }
    if (value === undefined) delete next[key]
    onStepProps(Object.keys(next).length ? next : undefined)
  }
  return (
    <Section title={mx.motionAt(step + 1)}>
      {(reveals || hides) && (
        <Select
          label={reveals ? mx.enter : mx.exit}
          value={(reveals ? (motion.enter ?? s.entrance ?? 'fade') : (motion.exit ?? 'fade')) as EntranceEffect}
          options={entrances}
          onChange={(e) => onMotion(reveals ? { enter: e } : { exit: e })}
        />
      )}
      <Row>
        <Select
          label={mx.emphasisLabel}
          value={(motion.emphasis ?? '') as EmphasisEffect | ''}
          options={[['', mx.noEmphasis], ...emphases]}
          onChange={(e) => onMotion({ emphasis: e || undefined, repeat: e ? (motion.repeat ?? 1) : undefined })}
        />
        {motion.emphasis ? (
          <NumberField label={mx.repeat} value={motion.repeat ?? 1} min={1} max={12} onCommit={(repeat) => onMotion({ repeat })} />
        ) : (
          <span />
        )}
      </Row>
      <Row>
        <Select
          label={mx.curve}
          value={motion.easing ?? ''}
          options={[['', mx.stepCurve(curveName)], ...EASINGS.map((e) => [e, mx.easing[e] ?? e] as [string, string])]}
          onChange={(e) => onMotion({ easing: (e || undefined) as PatchMotion['easing'] })}
        />
        {moves ? (
          <Select
            label={mx.path}
            value={motion.path ?? ''}
            options={[
              ['', mx.straight],
              ['arc-up', mx.arcUp],
              ['arc-down', mx.arcDown],
            ]}
            onChange={(p) => onMotion({ path: (p || undefined) as PatchMotion['path'] })}
          />
        ) : (
          <span />
        )}
      </Row>
      <Row>
        <NumberField label={mx.start} value={timing.delayMs} min={0} step={50} onCommit={(delayMs) => onTiming({ delayMs, durationMs: timing.durationMs })} />
        <NumberField label={mx.length} value={timing.durationMs} min={0} step={50} onCommit={(durationMs) => onTiming({ delayMs: timing.delayMs, durationMs })} />
      </Row>
      <StepProps mx={mx} c={c} props={props} setProp={setProp} />
      {adders}
      {ken}
      {!readOnly && (
        <button className="btn !py-0.5 text-[11px]" onClick={onRemove}>
          {mx.removeHere}
        </button>
      )}
    </Section>
  )
}

/** What the step sets on the component's own fields, by type. */
function StepProps({ mx, c, props, setProp }: { mx: MotionCopy; c: ResolvedComponent; props: Record<string, unknown>; setProp: (key: string, value: unknown) => void }) {
  const head = <p className="pt-1 text-[10.5px] font-semibold tracking-[0.06em] text-muted uppercase">{mx.atStep}</p>
  switch (c.type) {
    case 'chart':
      return (
        <>
          {head}
          <Select
            label={mx.highlight}
            value={c.highlight === undefined || c.highlight < 0 ? '' : String(c.highlight)}
            options={[['', mx.noHighlight], ...c.data.categories.map((cat, k) => [String(k), cat || String(k + 1)] as [string, string])]}
            onChange={(v) => setProp('highlight', v === '' ? -1 : Number(v))}
          />
          {props.data === undefined ? (
            <>
              <button className="btn !py-0.5" onClick={() => setProp('data', c.data)}>
                {mx.numbersHere}
              </button>
              <p className="text-[11px] text-muted">{mx.numbersHereHint}</p>
            </>
          ) : (
            <button className="btn !py-0.5" onClick={() => setProp('data', undefined)}>
              {mx.numbersBefore}
            </button>
          )}
        </>
      )
    case 'metric':
      return (
        <>
          {head}
          <TextField label={mx.valueHere} value={c.value} onCommit={(v) => setProp('value', v)} />
        </>
      )
    case 'gallery':
      if (c.layout !== 'carousel' && c.layout !== 'stack') return null
      return (
        <>
          {head}
          <Select label={mx.pictureHere} value={String(c.index)} options={c.items.map((it, k) => [String(k), it.caption || String(k + 1)] as [string, string])} onChange={(v) => setProp('index', Number(v))} />
        </>
      )
    case 'panels':
      return (
        <>
          {head}
          <Select
            label={mx.openHere}
            value={String(c.open)}
            options={
              c.layout === 'flip'
                ? [
                    ['0', mx.front],
                    ['1', mx.back],
                  ]
                : c.panels.map((p, k) => [String(k), p.title || String(k + 1)] as [string, string])
            }
            onChange={(v) => setProp('open', Number(v))}
          />
        </>
      )
    case 'hotspot':
      return (
        <>
          {head}
          <Select
            label={mx.noteHere}
            value={String(c.shown ?? -1)}
            options={[['-1', mx.noNote], ...c.spots.map((p, k) => [String(k), p.label || String(k + 1)] as [string, string])]}
            onChange={(v) => setProp('shown', Number(v))}
          />
        </>
      )
    case 'image':
      if (c.crop) return null
      return (
        <>
          {head}
          <Row>
            <NumberField label={mx.zoom} value={Math.round((c.zoom ?? 1) * 100)} min={100} max={400} step={5} onCommit={(z) => setProp('zoom', z / 100)} />
            <span />
            <NumberField label={mx.focusX} value={Math.round((c.focal?.x ?? 0.5) * 100)} min={0} max={100} onCommit={(x) => setProp('focal', { x: x / 100, y: c.focal?.y ?? 0.5 })} />
            <NumberField label={mx.focusY} value={Math.round((c.focal?.y ?? 0.5) * 100)} min={0} max={100} onCommit={(y) => setProp('focal', { x: c.focal?.x ?? 0.5, y: y / 100 })} />
          </Row>
        </>
      )
    default:
      return null
  }
}
