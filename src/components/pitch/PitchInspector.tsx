import { Check, ColorField, NumberField, Row, Section, Select, TextField } from './InspectorFields'
import { BindingFields, InteractiveFields } from './InteractiveFields'
import { MapFields } from './MapFields'
import { DataGrid } from './DataGrid'
import { ArrangeFields, type ArrangeProps } from './ArrangeFields'
import { MotionFields } from './MotionFields'
import { motionCopy, type MotionCopy } from '@/lib/i18n/pitchMotionMessages'
import { CHART_KINDS, DEVICE_FRAMES, EASINGS, ENTRANCES, METER_KINDS, SCENE_TRANSITIONS } from '@/lib/pitch/kinds'
import type { DeviceFrame, EmphasisEffect, MeterKind, PatchMotion, StepTiming } from '@/lib/pitch/model'
import { fieldSource } from '@/lib/pitch/steps'
import type { MotionKind } from '@/lib/pitch/motionEdit'
import { interactiveCopy } from '@/lib/i18n/pitchInteractiveMessages'
import { editCopy, type EditCopy } from '@/lib/i18n/pitchEditMessages'
import { docToMarkdown, markdownToDoc, textFields } from '@/lib/pitch/markdown'
import { useLocale } from '@/lib/i18n'
import type {
  ComponentPatch,
  EntranceEffect,
  MapComponent,
  PitchBody,
  PitchComponent,
  PitchScene,
  PitchStep,
  PitchTheme,
  StepTrigger,
} from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import type { ReactNode } from 'react'

/**
 * The inspector (43.6): Component, Scene and Deck.
 *
 * Geometry and visibility are edited as they are *at the step on screen*: at
 * the scene's first step that is the component itself, at a later one it is
 * that step's patch — the workspace decides which, the inspector only says
 * what changed. Everything else (text, colours, data) belongs to the
 * component, whatever the step.
 */

export type InspectorTab = 'component' | 'scene' | 'deck'

export interface InspectorProps {
  tx: PitchCopy
  tab: InspectorTab
  onTab: (tab: InspectorTab) => void
  body: PitchBody
  scene: PitchScene
  step: number
  /** the component as it stands at this step, when exactly one is selected */
  selected: ResolvedComponent | null
  selectedCount: number
  readOnly: boolean
  onComponent: (id: string, patch: Partial<PitchComponent>) => void
  /**
   * choose a file for a component's field: a video's poster (43.8), a map's
   * pictures (43.10); after 43 also an image's, video's or audio's own file
   * and a gallery's items (`items` adds pictures, `items.N` replaces one)
   */
  onPickPicture?: (componentId: string, field: string, kind?: 'image' | 'video' | 'audio') => void
  /** enter the stage's own editing of a component: a text's words, a map's points, a picture's hotspots */
  onEditOnStage?: (componentId: string) => void
  /** a map's tour: its new stops and the steps that visit them, as one edit */
  onMapTour?: (componentId: string, patch: Partial<MapComponent>, steps: PitchStep[]) => void
  /** open the map studio on a map (#965) */
  onOpenStudio?: (componentId: string) => void
  /** add steps after the scene's last (a map's camera stops, 43.10) */
  onAppendSteps?: (steps: PitchStep[]) => void
  onAtStep: (id: string, patch: ComponentPatch) => void
  onScene: (patch: Partial<PitchScene>) => void
  onStep: (index: number, patch: Partial<PitchStep>) => void
  onTheme: (patch: Partial<PitchTheme>) => void
  onSettings: (patch: Partial<PitchBody['settings']>) => void
  /** the deck's own AI actions (summarise, translate), under the deck tab (43.17) */
  deckAi?: ReactNode
  /** align, distribute, fit to the slide and crop the selection (after 43) */
  arrange?: Omit<ArrangeProps, 'count' | 'readOnly'>
  /** how the selected component's change plays at this step (after 43) */
  onMotion?: (id: string, motion: Partial<PatchMotion> | null) => void
  /** a movement for the selection at this step; a new step after the entry */
  onAddMotion?: (kind: MotionKind, effect: EntranceEffect | EmphasisEffect) => void
  onKenBurns?: (id: string) => void
  onTimingAt?: (id: string, timing: StepTiming) => void
  /** take a component out of this step */
  onRemoveFromStep?: (id: string) => void
  /** a patch at a given step: the one a field's value at this step comes from */
  onPatchAt?: (step: number, id: string, patch: ComponentPatch) => void
}

export function PitchInspector(p: InspectorProps) {
  const { tx, tab } = p
  const tabs: [InspectorTab, string][] = [
    ['component', tx.component],
    ['scene', tx.scene],
    ['deck', tx.deck],
  ]
  return (
    <aside className="flex w-[300px] flex-none flex-col border-l border-bord bg-panel" aria-label={tx.inspector}>
      <div role="tablist" aria-label={tx.inspector} className="flex gap-1 border-b border-bord px-3 pt-3">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`-mb-px border-b-2 px-2 pb-2 text-[12px] ${tab === id ? 'border-[#ff9a3c] text-pitch' : 'border-transparent text-muted hover:text-ink'}`}
            onClick={() => p.onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <fieldset disabled={p.readOnly} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[12px]">
        {tab === 'component' && <ComponentTab {...p} />}
        {tab === 'scene' && <SceneTab {...p} />}
        {tab === 'deck' && <DeckTab {...p} />}
      </fieldset>
    </aside>
  )
}

/* ---------------- fields ---------------- */


function ComponentTab(p: InspectorProps) {
  const { tx, scene, selected: c, selectedCount, step, readOnly, onComponent, onAtStep, onPickPicture, onAppendSteps, onEditOnStage, onMapTour, onOpenStudio, arrange } = p
  const locale = useLocale()
  const itx = interactiveCopy[locale]
  const etx = editCopy[locale]
  const mx = motionCopy[locale]
  if (!c)
    return selectedCount > 1 ? (
      <>
        <p className="mb-3 text-muted">{tx.objects(selectedCount)}</p>
        {arrange && <ArrangeFields {...arrange} count={selectedCount} readOnly={readOnly} />}
      </>
    ) : (
      <p className="text-muted">{tx.noSelection}</p>
    )
  const set = (patch: Partial<PitchComponent>) => onComponent(c.id, patch)
  // a field a step sets is edited on that step, so what the inspector shows is what it changes (after 43)
  const setField = (key: string, value: unknown) => {
    const from = fieldSource(scene, step, c.id, key)
    if (from < 0 || !p.onPatchAt) return set({ [key]: value } as Partial<PitchComponent>)
    p.onPatchAt(from, c.id, { props: { ...scene.steps[from].patches[c.id]?.props, [key]: value } })
  }
  const native = c.type !== 'custom'
  const pick = readOnly ? undefined : onPickPicture
  const onStage = readOnly || !onEditOnStage ? undefined : () => onEditOnStage(c.id)
  return (
    <>
      <div className="mb-3">
        <TextField label={tx.name} value={c.name ?? ''} onCommit={(name) => set({ name: name || undefined })} />
        <span className={`mt-2 inline-block rounded px-1.5 py-0.5 text-[10.5px] ${native ? 'bg-[#14ae5c]/15 text-ok' : 'bg-[#9747ff]/15 text-[#9747ff]'}`}>
          {native ? tx.native : tx.custom} · {c.type}
        </span>
      </div>
      {arrange && <ArrangeFields {...arrange} count={1} readOnly={readOnly || !!c.locked} />}
      <Section title={tx.transform}>
        <Row>
          <NumberField label="X" value={c.x} onCommit={(x) => onAtStep(c.id, { x })} />
          <NumberField label="Y" value={c.y} onCommit={(y) => onAtStep(c.id, { y })} />
          <NumberField label="W" value={c.w} min={1} onCommit={(w) => onAtStep(c.id, { w })} />
          <NumberField label="H" value={c.h} min={1} onCommit={(h) => onAtStep(c.id, { h })} />
          <NumberField label={tx.rotation} value={c.rotation ?? 0} onCommit={(rotation) => onAtStep(c.id, { rotation })} />
          <NumberField label={tx.opacity} value={Math.round((c.opacity ?? 1) * 100)} min={0} max={100} onCommit={(o) => onAtStep(c.id, { opacity: o / 100 })} />
        </Row>
        <Check label={step === 0 ? tx.hiddenAtStep : `${tx.hiddenAtStep} (${step + 1})`} checked={!!c.hidden} onChange={(hidden) => onAtStep(c.id, { hidden })} />
        <Check label={tx.locked} checked={!!c.locked} onChange={(locked) => set({ locked: locked || undefined })} />
      </Section>
      {p.onMotion && (
        <MotionFields
          mx={mx}
          scene={scene}
          step={step}
          c={c}
          readOnly={readOnly}
          onMotion={(m) => p.onMotion?.(c.id, m)}
          onAdd={(kind, effect) => p.onAddMotion?.(kind, effect)}
          onKenBurns={p.onKenBurns ? () => p.onKenBurns?.(c.id) : undefined}
          onTiming={(t) => p.onTimingAt?.(c.id, t)}
          onRemove={() => p.onRemoveFromStep?.(c.id)}
          onStepProps={(props) => onAtStep(c.id, { props })}
        />
      )}
      <TypeFields tx={tx} etx={etx} mx={mx} c={c} set={set} setField={setField} onPick={pick} onEditOnStage={onStage} />
      {(c.type === 'image' || c.type === 'video' || c.type === 'gallery' || c.type === 'custom') && <DeviceFields mx={mx} c={c} set={set} />}
      {c.type === 'map' && (
        <MapFields
          c={c}
          set={set}
          onPickPicture={pick}
          onAppendSteps={readOnly ? undefined : onAppendSteps}
          onEditOnStage={onStage}
          onTour={readOnly || !onMapTour ? undefined : (patch, steps) => onMapTour(c.id, patch, steps)}
          onOpenStudio={readOnly || !onOpenStudio ? undefined : () => onOpenStudio(c.id)}
        />
      )}
      <InteractiveFields tx={itx} etx={etx} c={c} set={set} onPick={pick} onEditOnStage={onStage} />
      <BindingFields tx={itx} c={c} controls={scene.components.filter((k) => k.type === 'control')} set={set} />
      {(c.type === 'image' || c.type === 'video' || c.type === 'audio' || c.type === 'custom') && (
        <Section title={tx.fallback}>
          <Select
            label={tx.fallback}
            value={c.fallback?.kind === 'text' ? 'text' : 'self'}
            options={[
              ['self', tx.fallbackSelf],
              ['text', tx.fallbackText],
            ]}
            onChange={(k) => set({ fallback: k === 'text' ? { kind: 'text', text: c.name ?? '' } : undefined })}
          />
          {c.fallback?.kind === 'text' && (
            <TextField label={tx.fallbackTextValue} value={c.fallback.text} onCommit={(text) => set({ fallback: { kind: 'text', text } })} />
          )}
        </Section>
      )}
    </>
  )
}

/** A button that asks for a new file for one of the component's fields. */
function FileButton({ label, onClick }: { label: string; onClick?: () => void }) {
  if (!onClick) return null
  return (
    <button className="btn !py-0.5" onClick={onClick}>
      {label}
    </button>
  )
}

function TypeFields({
  tx,
  etx,
  mx,
  c,
  set,
  setField,
  onPick,
  onEditOnStage,
}: {
  tx: PitchCopy
  etx: EditCopy
  mx: MotionCopy
  c: ResolvedComponent
  set: (patch: Partial<PitchComponent>) => void
  /** a field a step may set: written where the value on screen comes from */
  setField: (key: string, value: unknown) => void
  onPick?: (id: string, field: string, kind?: 'image' | 'video' | 'audio') => void
  onEditOnStage?: () => void
}) {
  const onPickPoster = onPick ? (id: string) => onPick(id, 'posterAssetId') : undefined
  const replace = (kind: 'image' | 'video' | 'audio') => (onPick ? () => onPick(c.id, 'assetId', kind) : undefined)
  switch (c.type) {
    case 'text': {
      const s = c.style
      const style = (patch: Partial<typeof s>) => set({ style: { ...s, ...patch } } as Partial<PitchComponent>)
      return (
        <>
          <Section title={tx.content}>
            <div data-pitch-content>
              {/* Markdown, so a fix to one word keeps the bold, the lists and the links (after 43) */}
              <TextField label={tx.content} multiline rows={5} value={docToMarkdown(c.doc)} onCommit={(md) => set(textFields(markdownToDoc(md)) as Partial<PitchComponent>)} />
            </div>
            <p className="text-[11px] text-muted">{etx.textHint}</p>
            {onEditOnStage && (
              <button className="btn !py-0.5" onClick={onEditOnStage}>
                {etx.editText}
              </button>
            )}
            {c.variant === 'callout' && c.box && (
              <>
                <ColorField label={tx.fill} value={c.box.fill} nullable={tx.themeColor} onChange={(fill) => set({ box: { ...c.box!, fill } } as Partial<PitchComponent>)} />
                <Row>
                  <NumberField label={tx.radius} value={c.box.radius} min={0} onCommit={(radius) => set({ box: { ...c.box!, radius } } as Partial<PitchComponent>)} />
                  <Select
                    label={tx.tail}
                    value={c.box.tail}
                    options={[
                      ['none', tx.none],
                      ['bottom-left', tx.tailBottomLeft],
                      ['bottom', tx.bottom],
                      ['left', tx.alignLeft],
                    ]}
                    onChange={(tail) => set({ box: { ...c.box!, tail } } as Partial<PitchComponent>)}
                  />
                </Row>
              </>
            )}
            {c.variant === 'quote' && <TextField label={tx.citation} value={c.citation ?? ''} onCommit={(citation) => set({ citation: citation || undefined } as Partial<PitchComponent>)} />}
          </Section>
          <Section title={tx.textStyle}>
            <Row>
              <NumberField label={tx.size} value={s.size} min={6} onCommit={(size) => style({ size })} />
              <Select
                label={tx.weight}
                value={String(s.weight)}
                options={['300', '400', '500', '600', '700', '800'].map((w) => [w, w] as [string, string])}
                onChange={(w) => style({ weight: Number(w) })}
              />
              <NumberField label={tx.lineHeight} value={s.lineHeight} step={0.05} min={0.6} onCommit={(lineHeight) => style({ lineHeight })} />
              <Select
                label={tx.align}
                value={s.align}
                options={[
                  ['left', tx.alignLeft],
                  ['center', tx.alignCenter],
                  ['right', tx.alignRight],
                ]}
                onChange={(align) => style({ align })}
              />
              <Select
                label={tx.valign}
                value={s.valign}
                options={[
                  ['top', tx.top],
                  ['middle', tx.middle],
                  ['bottom', tx.bottom],
                ]}
                onChange={(valign) => style({ valign })}
              />
              <NumberField label={tx.padding} value={s.padding} min={0} onCommit={(padding) => style({ padding })} />
            </Row>
            <ColorField label={tx.color} value={s.color} nullable={tx.themeColor} onChange={(color) => style({ color })} />
            <Check label={tx.italic} checked={!!s.italic} onChange={(italic) => style({ italic })} />
          </Section>
        </>
      )
    }
    case 'shape':
      return (
        <Section title={tx.fill}>
          {c.shape !== 'line' && c.shape !== 'connector' && (
            <Select
              label={tx.shapeKind}
              value={c.shape}
              options={[
                ['rect', tx.rectangle],
                ['ellipse', tx.ellipse],
                ['triangle', tx.triangle],
              ]}
              onChange={(shape) => set({ shape } as Partial<PitchComponent>)}
            />
          )}
          {c.shape === 'connector' && (
            <>
              <Select
                label={tx.direction}
                value={c.direction ?? 'flat'}
                options={[
                  ['flat', tx.dirFlat],
                  ['down', tx.dirDown],
                  ['up', tx.dirUp],
                ]}
                onChange={(direction) => set({ direction } as Partial<PitchComponent>)}
              />
              <Check label={tx.arrowStart} checked={!!c.arrowStart} onChange={(arrowStart) => set({ arrowStart } as Partial<PitchComponent>)} />
              <Check label={tx.arrowEnd} checked={!!c.arrowEnd} onChange={(arrowEnd) => set({ arrowEnd } as Partial<PitchComponent>)} />
            </>
          )}
          {c.shape !== 'line' && c.shape !== 'connector' && <ColorField label={tx.fill} value={c.fill} nullable={tx.none} onChange={(fill) => set({ fill } as Partial<PitchComponent>)} />}
          <ColorField label={tx.stroke} value={c.stroke} nullable={tx.none} onChange={(stroke) => set({ stroke } as Partial<PitchComponent>)} />
          <Row>
            <NumberField label={tx.strokeWidth} value={c.strokeWidth} min={0} onCommit={(strokeWidth) => set({ strokeWidth } as Partial<PitchComponent>)} />
            {c.shape === 'rect' && <NumberField label={tx.radius} value={c.radius ?? 0} min={0} onCommit={(radius) => set({ radius } as Partial<PitchComponent>)} />}
          </Row>
        </Section>
      )
    case 'image':
      return (
        <Section title={tx.content}>
          <FileButton label={etx.replaceImage} onClick={replace('image')} />
          <TextField label={tx.altText} value={c.alt} multiline rows={2} placeholder={tx.altMissing} onCommit={(alt) => set({ alt } as Partial<PitchComponent>)} />
          <Row>
            <Select
              label={tx.fitLabel}
              value={c.fit}
              options={[
                ['cover', tx.fitCover],
                ['contain', tx.fitContain],
                ['fill', tx.fitFill],
              ]}
              onChange={(fit) => set({ fit } as Partial<PitchComponent>)}
            />
            <NumberField label={tx.radius} value={c.radius ?? 0} min={0} onCommit={(radius) => set({ radius } as Partial<PitchComponent>)} />
          </Row>
          {c.fit === 'cover' && (
            <Row>
              <NumberField label={tx.focalX} value={Math.round((c.focal?.x ?? 0.5) * 100)} min={0} max={100} onCommit={(x) => set({ focal: { x: x / 100, y: c.focal?.y ?? 0.5 } } as Partial<PitchComponent>)} />
              <NumberField label={tx.focalY} value={Math.round((c.focal?.y ?? 0.5) * 100)} min={0} max={100} onCommit={(y) => set({ focal: { x: c.focal?.x ?? 0.5, y: y / 100 } } as Partial<PitchComponent>)} />
            </Row>
          )}
        </Section>
      )
    case 'video':
      return (
        <Section title={tx.content}>
          <FileButton label={etx.replaceVideo} onClick={replace('video')} />
          {onPickPoster && (
            <div className="flex items-center gap-2">
              <button className="btn !py-0.5" onClick={() => onPickPoster(c.id)}>
                {c.posterAssetId ? tx.changePoster : tx.choosePoster}
              </button>
              {c.posterAssetId && (
                <button className="btn !py-0.5" onClick={() => set({ posterAssetId: undefined } as Partial<PitchComponent>)}>
                  {tx.removePoster}
                </button>
              )}
            </div>
          )}
          <p className="text-[11px] text-muted">{tx.posterHint}</p>
          <Check label={tx.autoplay} checked={c.autoplay} onChange={(autoplay) => set({ autoplay } as Partial<PitchComponent>)} />
          <Check label={tx.loop} checked={c.loop} onChange={(loop) => set({ loop } as Partial<PitchComponent>)} />
          <Check label={tx.muted} checked={c.muted} onChange={(muted) => set({ muted } as Partial<PitchComponent>)} />
          <Check label={tx.controls} checked={c.controls} onChange={(controls) => set({ controls } as Partial<PitchComponent>)} />
          <Select
            label={tx.fitLabel}
            value={c.fit}
            options={[
              ['contain', tx.fitContain],
              ['cover', tx.fitCover],
            ]}
            onChange={(fit) => set({ fit } as Partial<PitchComponent>)}
          />
        </Section>
      )
    case 'audio':
      return (
        <Section title={tx.content}>
          <FileButton label={etx.replaceAudio} onClick={replace('audio')} />
          <TextField label={tx.title} value={c.title ?? ''} onCommit={(title) => set({ title } as Partial<PitchComponent>)} />
          <TextField label={tx.transcript} value={c.transcript ?? ''} multiline onCommit={(transcript) => set({ transcript: transcript || undefined } as Partial<PitchComponent>)} />
        </Section>
      )
    case 'table':
      return (
        <Section title={tx.content}>
          <DataGrid label={tx.cells} cells={c.cells} headerRow={c.headerRow} onCommit={(cells) => set({ cells } as Partial<PitchComponent>)} />
          <Check label={tx.headerRow} checked={c.headerRow} onChange={(headerRow) => set({ headerRow } as Partial<PitchComponent>)} />
          <NumberField label={tx.fontSize} value={c.fontSize} min={6} onCommit={(fontSize) => set({ fontSize } as Partial<PitchComponent>)} />
        </Section>
      )
    case 'chart': {
      // the grid's first row is the categories, after an empty corner; each row after it a series
      const grid = [['', ...c.data.categories], ...c.data.series.map((s) => [s.name, ...s.values.map(String)])]
      return (
        <Section title={tx.content}>
          <Select label={tx.chartType} value={c.chart} options={CHART_KINDS.map((k) => [k, mx.chartKind[k]] as [typeof k, string])} onChange={(chart) => set({ chart } as Partial<PitchComponent>)} />
          <TextField label={tx.title} value={c.title ?? ''} onCommit={(title) => setField('title', title)} />
          <DataGrid
            label={tx.chartData}
            cells={grid}
            headerRow
            headerColumn
            numeric
            onCommit={(cells) => {
              const [head = [], ...rows] = cells
              const categories = head.slice(1)
              const series = rows
                .filter((r) => r.some((x) => x.trim()))
                .map(([name, ...vals]) => ({ name, values: categories.map((_, k) => Number((vals[k] ?? '').replace(',', '.')) || 0) }))
              setField('data', { categories, series })
            }}
          />
          <p className="text-[11px] text-muted">{etx.chartGridHint}</p>
          <Check label={mx.grow} checked={!!c.grow} onChange={(grow) => set({ grow: grow || undefined } as Partial<PitchComponent>)} />
          <Check label={tx.legend} checked={c.showLegend !== false} onChange={(showLegend) => set({ showLegend } as Partial<PitchComponent>)} />
          <Check label={tx.values} checked={!!c.showValues} onChange={(showValues) => set({ showValues } as Partial<PitchComponent>)} />
        </Section>
      )
    }
    case 'metric':
      return (
        <Section title={tx.content}>
          <TextField label={tx.label} value={c.label} onCommit={(label) => set({ label } as Partial<PitchComponent>)} />
          <TextField label={tx.value} value={c.value} onCommit={(value) => setField('value', value)} />
          <TextField label={tx.context} value={c.context ?? ''} onCommit={(context) => set({ context: context || undefined } as Partial<PitchComponent>)} />
          <TextField label={tx.source} value={c.source ?? ''} onCommit={(source) => set({ source: source || undefined } as Partial<PitchComponent>)} />
          <Check label={mx.count} checked={!!c.count} onChange={(count) => set({ count: count || undefined } as Partial<PitchComponent>)} />
          <p className="text-[11px] text-muted">{mx.countHint}</p>
          <Row>
            <Select
              label={mx.meter}
              value={(c.meter ?? 'none') as MeterKind | 'none'}
              options={(['none', ...METER_KINDS] as const).map((k) => [k, mx.meterKind[k]] as [MeterKind | 'none', string])}
              onChange={(m) => set({ meter: m === 'none' ? undefined : m } as Partial<PitchComponent>)}
            />
            {c.meter ? <NumberField label={mx.meterMax} value={c.max ?? 100} min={0} onCommit={(max) => set({ max } as Partial<PitchComponent>)} /> : <span />}
          </Row>
        </Section>
      )
    case 'custom':
      return <p className="mb-4 text-muted">{tx.customNote}</p>
    default:
      // maps, galleries, controls, panels and hotspots have their own sections below
      return null
  }
}

/** A phone, tablet, laptop, browser or monitor around a picture, a video, a gallery or an embed (after 43). */
function DeviceFields({ mx, c, set }: { mx: MotionCopy; c: ResolvedComponent; set: (patch: Partial<PitchComponent>) => void }) {
  return (
    <Section title={mx.deviceTitle}>
      <Row>
        <Select
          label={mx.deviceTitle}
          value={(c.device ?? 'none') as DeviceFrame | 'none'}
          options={(['none', ...DEVICE_FRAMES] as const).map((d) => [d, mx.device[d]] as [DeviceFrame | 'none', string])}
          onChange={(d) => set({ device: d === 'none' ? undefined : d })}
        />
        {c.device ? (
          <Select
            label={mx.tone}
            value={c.deviceTone ?? 'dark'}
            options={[
              ['dark', mx.dark],
              ['light', mx.light],
            ]}
            onChange={(t) => set({ deviceTone: t === 'dark' ? undefined : t })}
          />
        ) : (
          <span />
        )}
      </Row>
    </Section>
  )
}

/* ---------------- scene ---------------- */

function SceneTab({ tx, scene, step, onScene, onStep }: InspectorProps) {
  const s = scene.steps[step]
  const mx = motionCopy[useLocale()]
  const entrance = ENTRANCES.map((e) => [e, mx.entrance[e]] as [EntranceEffect, string])
  return (
    <>
      <Section title={tx.scene}>
        <TextField label={tx.sceneTitle} value={scene.title} onCommit={(title) => onScene({ title })} />
        <ColorField label={tx.background} value={scene.background} nullable={tx.themeColor} onChange={(background) => onScene({ background })} />
        <Row>
          <Select
            label={tx.transition}
            value={scene.transition ?? 'none'}
            options={SCENE_TRANSITIONS.map((k) => [k, mx.transition[k]] as [typeof k, string])}
            onChange={(t) => onScene({ transition: t === 'none' ? undefined : t })}
          />
          <NumberField label={tx.transitionMs} value={scene.transitionMs ?? 450} min={0} max={3000} step={50} onCommit={(transitionMs) => onScene({ transitionMs })} />
          <NumberField label={tx.plannedSeconds} value={scene.durationSec ?? 0} min={0} onCommit={(d) => onScene({ durationSec: d || undefined })} />
          <Select
            label={tx.review}
            value={scene.reviewStatus ?? 'draft'}
            options={[
              ['draft', tx.reviewDraft],
              ['review', tx.reviewReview],
              ['approved', tx.reviewApproved],
            ]}
            onChange={(reviewStatus) => onScene({ reviewStatus })}
          />
        </Row>
        <Select
          label={tx.printStep}
          value={scene.printStep === undefined ? 'final' : String(scene.printStep)}
          options={[['final', tx.printFinal], ...scene.steps.map((_, i) => [String(i), tx.printAt(i + 1)] as [string, string])]}
          onChange={(v) => onScene({ printStep: v === 'final' ? undefined : Number(v) })}
        />
        <TextField label={tx.cue} value={scene.cue ?? ''} onCommit={(cue) => onScene({ cue: cue || undefined })} />
      </Section>
      {s && (
        <Section title={`${tx.steps} · ${String(step + 1).padStart(2, '0')}`}>
          <TextField label={tx.stepLabel} value={s.label} onCommit={(label) => onStep(step, { label })} />
          {step > 0 && (
            <>
              <Select
                label={tx.trigger}
                value={s.trigger}
                options={[
                  ['click', tx.triggerClick],
                  ['after-previous', tx.triggerAfter],
                  ['with-previous', tx.triggerWith],
                ] as [StepTrigger, string][]}
                onChange={(trigger) => onStep(step, { trigger })}
              />
              <Row>
                <NumberField label={tx.duration} value={s.durationMs} min={0} step={50} onCommit={(durationMs) => onStep(step, { durationMs })} />
                <NumberField label={tx.delay} value={s.delayMs ?? 0} min={0} step={50} onCommit={(d) => onStep(step, { delayMs: d || undefined })} />
              </Row>
              <Row>
                <Select
                  label={tx.easing}
                  value={(EASINGS as readonly string[]).includes(s.easing) ? s.easing : 'ease-out'}
                  options={EASINGS.map((e) => [e, mx.easing[e] ?? e] as [string, string])}
                  onChange={(easing) => onStep(step, { easing: easing as PitchStep['easing'] })}
                />
                <Select label={tx.entrance} value={s.entrance ?? 'fade'} options={entrance} onChange={(e) => onStep(step, { entrance: e })} />
              </Row>
            </>
          )}
          <TextField label={tx.cue} value={s.cue ?? ''} onCommit={(cue) => onStep(step, { cue: cue || undefined })} />
          <Check label={tx.onLeavePause} checked={!!s.pauseMediaOnLeave} onChange={(v) => onStep(step, { pauseMediaOnLeave: v || undefined })} />
          {step > 0 && (
            <div className="rounded-lg bg-panel2 p-2.5 text-[11.5px]">
              <p className="font-semibold text-pitch">{tx.backRestores}</p>
              <p className="mt-1 text-muted">{tx.backRestoresBody}</p>
              <p className="mt-1.5 text-muted">{tx.reducedMotionFinal}</p>
            </div>
          )}
        </Section>
      )}
    </>
  )
}

/* ---------------- deck ---------------- */

function DeckTab({ tx, body, onTheme, onSettings, deckAi }: InspectorProps) {
  const t = body.theme
  return (
    <>
      <Section title={tx.themeTitle}>
        <ColorField label={tx.themeBg} value={t.bg} onChange={(bg) => bg && onTheme({ bg })} />
        <ColorField label={tx.themeSurface} value={t.surface} onChange={(surface) => surface && onTheme({ surface })} />
        <ColorField label={tx.themeText} value={t.text} onChange={(text) => text && onTheme({ text })} />
        <ColorField label={tx.themeMuted} value={t.textMuted} onChange={(textMuted) => textMuted && onTheme({ textMuted })} />
        <ColorField label={tx.themeAccent} value={t.accent} onChange={(accent) => accent && onTheme({ accent })} />
        <TextField label={tx.font} value={t.fontFamily} onCommit={(fontFamily) => fontFamily && onTheme({ fontFamily })} />
        <TextField label={tx.headingFont} value={t.headingFamily ?? ''} onCommit={(h) => onTheme({ headingFamily: h || undefined })} />
        <NumberField label={tx.radius} value={t.radius} min={0} onCommit={(radius) => onTheme({ radius })} />
      </Section>
      <Section title={tx.motion}>
        <Select
          label={tx.motion}
          value={body.settings.motion}
          options={[
            ['full', tx.motionFull],
            ['reduced', tx.motionReduced],
          ]}
          onChange={(motion) => onSettings({ motion })}
        />
        <Select
          label={tx.network}
          value={body.settings.network}
          options={[
            ['off', tx.networkOff],
            ['allowed', tx.networkAllowed],
          ]}
          onChange={(network) => onSettings({ network })}
        />
      </Section>
      {deckAi && <div className="mt-4">{deckAi}</div>}
    </>
  )
}
