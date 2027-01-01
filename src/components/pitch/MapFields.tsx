import { studioEdits } from '@/lib/pitch/mapNeeds'
import { createStep, MAP_LABEL_SIZE, type MapComponent, type MapPoint, type MapStop, type PitchComponent, type PitchStep } from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import { mapView } from '@/lib/pitch/runtime/maps'
import { frameStop } from '@/lib/pitch/mapEdit'
import { formatLonLat } from '@/lib/pitch/places'
import { mapCopy } from '@/lib/i18n/pitchMapMessages'
import { useLocale } from '@/lib/i18n'
import { Check, ColorField, NumberField, Row, Section, Select, TextField } from './InspectorFields'
import { PlaceSearch } from './PlaceSearch'

/**
 * The inspector for a globe, a terrain or a marker map (43.10). A globe's
 * points are degrees; a picture's are shown as percentages and kept as 0..1.
 *
 * After 43 the numbers are the last resort: a place is found by name, a
 * stop frames a marker or all of them, the route can follow the markers,
 * the map is edited on the stage, and one button builds a tour.
 *
 * Since the map studio (#965) a world map, a terrain and a marker map are
 * edited there, and the inspector keeps only what a slide needs from them:
 * what the map is, the view it opens on and its alt text. These fields stay
 * for the classic globe, which the studio converts only when asked.
 */

type SetPatch = (patch: Partial<PitchComponent>) => void

export function MapFields({
  c,
  set,
  onOpenStudio,
  onPickPicture,
  onAppendSteps,
  onEditOnStage,
  onTour,
}: {
  c: ResolvedComponent & MapComponent
  set: SetPatch
  onOpenStudio?: () => void
  onPickPicture?: (componentId: string, field: string) => void
  onAppendSteps?: (steps: PitchStep[]) => void
  /** enter the stage's map editing */
  onEditOnStage?: () => void
  /** the component's new stops and the steps that visit them, as one edit */
  onTour?: (patch: Partial<MapComponent>, steps: PitchStep[]) => void
}) {
  const locale = useLocale()
  const tx = mapCopy[locale]
  const globe = c.kind === 'globe'
  // degrees on a globe, percent of the picture otherwise
  const show = (n: number) => (globe ? Math.round(n * 100) / 100 : Math.round(n * 1000) / 10)
  const keep = (n: number) => (globe ? n : n / 100)
  const where = (p: MapPoint) => (globe ? formatLonLat(p) : `${show(p.x)}%, ${show(p.y)}%`)
  const patch = (p: Partial<MapComponent>) => set(p as Partial<PitchComponent>)
  // the stop the camera is on at this step: what "Frame" points
  const shownStop = mapView(c).stop
  const setStop = (k: number, s: Partial<MapStop>) => patch({ stops: c.stops.map((x, i) => (i === k ? { ...x, ...s } : x)) })
  const routeText = c.route.map((p) => `${show(p.x)}, ${show(p.y)}`).join('\n')
  const parseRoute = (text: string): MapPoint[] =>
    text
      .split('\n')
      .map((l) => l.split(/[,;\s]+/).filter(Boolean).map(Number))
      .filter((n) => n.length >= 2 && n.every(Number.isFinite))
      .map(([x, y]) => ({ x: keep(x), y: keep(y) }))
  const move = (k: number, by: -1 | 1) => {
    const j = k + by
    if (j < 0 || j >= c.markers.length) return
    const markers = c.markers.slice()
    ;[markers[k], markers[j]] = [markers[j], markers[k]]
    patch({ markers })
  }

  const picture = (label: string, field: 'imageAssetId' | 'heightAssetId', hint?: string) => (
    <div className="space-y-1">
      <p className="text-[11px] text-muted">{label}</p>
      <div className="flex gap-2">
        {onPickPicture && (
          <button className="btn !py-0.5" onClick={() => onPickPicture(c.id, field)}>
            {c[field] ? tx.change : tx.choose}
          </button>
        )}
        {c[field] && onPickPicture && (
          <button className="btn !py-0.5" onClick={() => patch({ [field]: undefined })}>
            {tx.remove}
          </button>
        )}
      </div>
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  )

  const tour = () => {
    const overview = frameStop(c.kind, c.markers, tx.overview)
    const stops = [overview, ...c.markers.map((m) => frameStop(c.kind, [m], m.label))]
    const steps = c.markers.map((m, k) =>
      createStep({ label: m.label || tx.marker(k + 1), durationMs: 1600, easing: 'ease-in-out', patches: { [c.id]: { props: { stop: k + 1, revealed: k + 1 } } } }),
    )
    steps.push(createStep({ label: tx.overview, durationMs: 1600, easing: 'ease-in-out', patches: { [c.id]: { props: { stop: 0, revealed: c.markers.length } } } }))
    onTour?.({ stops, stop: 0, revealed: 0 }, steps)
  }

  if (studioEdits(c)) {
    return (
      <Section title={c.world ? tx.worldMap : tx.kind[c.kind]}>
        {onOpenStudio && (
          <button className="btn w-full justify-center !border-transparent !bg-[#ff9a3c] !py-1.5 font-semibold !text-black" onClick={onOpenStudio}>
            {tx.editMap}
          </button>
        )}
        <p className="text-[11px] text-muted tabular-nums">{tx.studioSummary(c.markers.length, c.stops.length)}</p>
        {onOpenStudio && <p className="text-[11px] text-muted">{tx.studioHint}</p>}
        {c.stops.length > 1 && (
          <Select
            label={tx.openingStop}
            value={String(c.stop)}
            options={c.stops.map((s, k) => [String(k), s.label || tx.stop(k + 1)] as [string, string])}
            onChange={(v) => patch({ stop: Number(v) })}
          />
        )}
        <TextField label={tx.alt} value={c.alt} multiline rows={2} onCommit={(alt) => patch({ alt })} />
      </Section>
    )
  }

  return (
    <>
      <Section title={tx.kind[c.kind]}>
        {onOpenStudio && !c.imageAssetId && (
          <>
            <button className="btn w-full justify-center !py-1" onClick={onOpenStudio}>
              {tx.convertToWorld}
            </button>
            <p className="text-[11px] text-muted">{tx.convertHint}</p>
          </>
        )}
        {onEditOnStage && (
          <>
            <button className="btn w-full justify-center !py-1" onClick={onEditOnStage}>
              {tx.editOnStage}
            </button>
            <p className="text-[11px] text-muted">{tx.editOnStageHint}</p>
          </>
        )}
        {picture(globe ? tx.globePicture : tx.picture, 'imageAssetId')}
        {c.kind === 'terrain' && (
          <>
            {picture(tx.heightPicture, 'heightAssetId', c.interactive === undefined ? tx.heightHint : undefined)}
            <NumberField label={tx.relief} value={Math.round(c.relief * 100)} min={0} max={100} onCommit={(v) => patch({ relief: v / 100 })} />
          </>
        )}
        <TextField label={tx.alt} value={c.alt} multiline rows={2} onCommit={(alt) => patch({ alt })} />
      </Section>

      <Section title={tx.look}>
        {globe && !c.imageAssetId && (
          <>
            <Check label={tx.land} checked={c.land !== false} onChange={(v) => patch({ land: v ? undefined : false })} />
            <p className="text-[11px] text-muted">{tx.landHint}</p>
          </>
        )}
        {globe && (
          <Row>
            {!c.imageAssetId && c.land !== false && (
              <ColorField label={tx.landColor} value={c.landColor ?? null} nullable={tx.fromTheme} onChange={(v) => patch({ landColor: v ?? undefined })} />
            )}
            <ColorField label={tx.oceanColor} value={c.oceanColor ?? null} nullable={tx.fromTheme} onChange={(v) => patch({ oceanColor: v ?? undefined })} />
          </Row>
        )}
        {globe && <Check label={tx.grid} checked={c.grid !== false} onChange={(v) => patch({ grid: v ? undefined : false })} />}
        <NumberField label={tx.labelSize} value={c.labelSize ?? MAP_LABEL_SIZE} min={8} max={120} onCommit={(v) => patch({ labelSize: v === MAP_LABEL_SIZE ? undefined : v })} />
        <p className="text-[11px] text-muted">{tx.offline}</p>
      </Section>

      <Section title={`${tx.markers} · ${tx.markersAt(c.markers.length)}`}>
        {globe && (
          <PlaceSearch
            label={tx.findPlaceLabel}
            placeholder={tx.findPlace}
            empty={tx.noPlace}
            onPick={(p) => patch({ markers: [...c.markers, { label: p.name, x: p.x, y: p.y }] })}
          />
        )}
        {c.markers.map((m, k) => {
          const edit = (p: Partial<typeof m>) => patch({ markers: c.markers.map((x, i) => (i === k ? { ...x, ...p } : x)) })
          return (
            <div key={k} className="space-y-1.5 rounded-lg bg-panel2 p-2">
              <div className="flex items-center gap-1 text-[11px]">
                <span className="grid h-5 w-5 flex-none place-items-center rounded-full bg-[#ff9a3c] text-[10px] font-semibold text-black tabular-nums">{k + 1}</span>
                <span className="min-w-0 flex-1 truncate text-muted tabular-nums">{where(m)}</span>
                <button className="icon-btn !h-6 !w-6" aria-label={tx.up} title={tx.up} disabled={k === 0} onClick={() => move(k, -1)}>
                  ↑
                </button>
                <button className="icon-btn !h-6 !w-6" aria-label={tx.down} title={tx.down} disabled={k === c.markers.length - 1} onClick={() => move(k, 1)}>
                  ↓
                </button>
                <button className="btn !px-1.5 !py-0.5 text-[11px]" title={tx.frameHint} onClick={() => setStop(shownStop, { ...frameStop(c.kind, [m]), label: c.stops[shownStop]?.label ?? '' })}>
                  {tx.frame}
                </button>
                <button
                  className="icon-btn !h-6 !w-6"
                  aria-label={tx.deleteMarker}
                  title={tx.deleteMarker}
                  onClick={() => patch({ markers: c.markers.filter((_, i) => i !== k), revealed: c.revealed === undefined ? undefined : Math.min(c.revealed, c.markers.length - 1) })}
                >
                  ×
                </button>
              </div>
              <TextField label={tx.label} value={m.label} onCommit={(label) => edit({ label })} />
              <details>
                <summary className="cursor-pointer text-[11px] text-muted">{tx.coordinates}</summary>
                <p className="mt-1 text-[11px] text-muted">{tx.coords(globe)}</p>
                <Row>
                  <NumberField label="X" value={show(m.x)} step={globe ? 0.1 : 1} onCommit={(x) => edit({ x: keep(x) })} />
                  <NumberField label="Y" value={show(m.y)} step={globe ? 0.1 : 1} onCommit={(y) => edit({ y: keep(y) })} />
                </Row>
              </details>
            </div>
          )
        })}
        <button className="btn !py-0.5" onClick={() => patch({ markers: [...c.markers, { label: tx.marker(c.markers.length + 1), ...(globe ? { x: c.stops[shownStop]?.x ?? 0, y: c.stops[shownStop]?.y ?? 0 } : { x: 0.5, y: 0.5 }) }] })}>
          {tx.addMarker}
        </button>
        <Select
          label={tx.shownMarkers}
          value={c.revealed === undefined ? 'all' : String(c.revealed)}
          options={[['all', tx.allMarkers], ...Array.from({ length: c.markers.length }, (_, n) => [String(n), String(n)] as [string, string])]}
          onChange={(v) => patch({ revealed: v === 'all' ? undefined : Number(v) })}
        />
        {onTour && c.markers.length > 0 && (
          <>
            <button className="btn w-full justify-center !py-1" onClick={tour}>
              {tx.tour}
            </button>
            <p className="text-[11px] text-muted">{tx.tourHint}</p>
          </>
        )}
      </Section>

      <Section title={tx.route}>
        <Check label={tx.routeFromMarkers} checked={!!c.routeFromMarkers} onChange={(v) => patch({ routeFromMarkers: v || undefined })} />
        {c.routeFromMarkers ? (
          <p className="text-[11px] text-muted">{tx.routeFromMarkersHint}</p>
        ) : (
          <>
            <TextField label={tx.route} multiline rows={4} placeholder={tx.routeHint(globe)} value={routeText} onCommit={(t) => patch({ route: parseRoute(t) })} />
            {c.markers.length > 1 && (
              <button className="btn !py-0.5" onClick={() => patch({ route: c.markers.map(({ x, y }) => ({ x, y })) })}>
                {tx.copyMarkers}
              </button>
            )}
          </>
        )}
      </Section>

      <Section title={tx.stops}>
        {c.stops.map((s, k) => {
          const edit = (p: Partial<typeof s>) => setStop(k, p)
          return (
            <div key={k} className={`space-y-1.5 rounded-lg bg-panel2 p-2 ${k === shownStop ? 'ring-1 ring-[#ff9a3c]/60' : ''}`}>
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                <span className="truncate">{s.label || tx.stop(k + 1)}</span>
                {c.stops.length > 1 && (
                  <button className="btn !py-0.5 text-[11px]" onClick={() => patch({ stops: c.stops.filter((_, i) => i !== k), stop: Math.min(c.stop, c.stops.length - 2) })}>
                    {tx.remove}
                  </button>
                )}
              </div>
              <TextField label={tx.label} value={s.label} onCommit={(label) => edit({ label })} />
              {globe && <PlaceSearch label={tx.findPlaceLabel} placeholder={tx.centreOn} empty={tx.noPlace} onPick={(p) => edit({ x: p.x, y: p.y, zoom: Math.max(s.zoom, 3) })} />}
              {c.markers.length > 0 && (
                <button className="btn !py-0.5 text-[11px]" onClick={() => edit({ ...frameStop(c.kind, c.markers), label: s.label })}>
                  {tx.frameAll}
                </button>
              )}
              <details>
                <summary className="cursor-pointer text-[11px] text-muted">
                  {tx.coordinates} · {where(s)} · {tx.zoom} {s.zoom}
                </summary>
                <Row>
                  <NumberField label="X" value={show(s.x)} step={globe ? 0.1 : 1} onCommit={(x) => edit({ x: keep(x) })} />
                  <NumberField label="Y" value={show(s.y)} step={globe ? 0.1 : 1} onCommit={(y) => edit({ y: keep(y) })} />
                  <NumberField label={tx.zoom} value={s.zoom} step={0.1} min={1} max={20} onCommit={(zoom) => edit({ zoom })} />
                  {c.kind === 'terrain' && <NumberField label={tx.tilt} value={s.tilt ?? 50} min={0} max={85} onCommit={(tilt) => edit({ tilt })} />}
                  {c.kind === 'terrain' && <NumberField label={tx.heading} value={s.heading ?? 0} onCommit={(heading) => edit({ heading: ((heading % 360) + 360) % 360 })} />}
                </Row>
              </details>
            </div>
          )
        })}
        <button className="btn !py-0.5" onClick={() => patch({ stops: [...c.stops, { ...c.stops[c.stops.length - 1], label: tx.stop(c.stops.length + 1) }] })}>
          {tx.addStop}
        </button>
        <Select
          label={tx.openingStop}
          value={String(c.stop)}
          options={c.stops.map((s, k) => [String(k), s.label || tx.stop(k + 1)] as [string, string])}
          onChange={(v) => patch({ stop: Number(v) })}
        />
        {onAppendSteps && c.stops.length > 1 && (
          <>
            <button
              className="btn !py-0.5"
              onClick={() =>
                onAppendSteps(
                  c.stops.slice(1).map((s, k) =>
                    createStep({ label: s.label || tx.stop(k + 2), durationMs: 1400, easing: 'ease-in-out', patches: { [c.id]: { props: { stop: k + 1 } } } }),
                  ),
                )
              }
            >
              {tx.stepPerStop}
            </button>
            <p className="text-[11px] text-muted">{tx.stepPerStopHint}</p>
          </>
        )}
      </Section>
    </>
  )
}
