import { useEffect, useRef, useState } from 'react'
import { nid } from '@/lib/id'
import { useLocale } from '@/lib/i18n'
import { mapCopy } from '@/lib/i18n/pitchMapMessages'
import { projectGPS, readGPS, validBounds } from '@/lib/pitch/geo'
import { importArea, mapCredits } from '@/lib/pitch/mapImport'
import { importCorno } from '@/lib/pitch/cornoImport'
import { checkpoints, tourSteps } from '@/lib/pitch/mapTour'
import { looks, mapInk, type Look } from '@/lib/pitch/runtime/mapStyle'
import type { GeoBounds, MapComponent, MapPoint, MapStop, PitchBody, PitchStep } from '@/lib/pitch/model'
import { MapViewport, type Gesture } from './MapViewport'
import { PlaceSearch } from './PlaceSearch'
import './MapStudio.css'
import { IcChevronUp, IcPlay, IcX, IcZoomIn, IcZoomOut } from '@/components/Icons'
import { studioCopy } from '@/lib/i18n/pitchStudioMessages'

export type StudioFile = { id: string; file: File }

const coords = (value: string) => {
  const values = value.trim().split(/[,;\s]+/).map(Number)
  return values.length === 2 && values.every(Number.isFinite) ? { x: values[1], y: values[0] } : null
}
const format = (p: MapPoint) => p.y.toFixed(6) + ', ' + p.x.toFixed(6)
const axes = ['north', 'west', 'south', 'east'] as const

export default function MapStudio({ body, original, onClose, onSave, onWorld }: {
  onWorld?: (terrain?:MapComponent,index?:number) => void
  body: PitchBody; original: MapComponent; onClose: () => void
  onSave: (patch: Partial<MapComponent>, files: StudioFile[], steps?: PitchStep[]) => Promise<boolean>
}) {
  const lang = useLocale()
  const sx = studioCopy[lang]
  const tx = mapCopy[lang]
  const [m, setMap] = useState(original)
  const [tab, select] = useState(0)
  const [gesture, tool] = useState<Gesture>('pan')
  const [index, setIndex] = useState(m.stop)
  const [camera, setCamera] = useState(m.stops[index])
  const [transition, animate] = useState(0)
  const [gps, setGps] = useState('')
  const [centre, setCentre] = useState('44.119540, 10.830190')
  const [zoom, setZoom] = useState(12)
  const [geo, setGeo] = useState<GeoBounds>(m.bounds ?? { north: 0, south: 0, west: 0, east: 0, projection: 'linear' })
  const [seconds, duration] = useState(3)
  const [auto, automatic] = useState(true)
  const [schedule, setSchedule] = useState(false)
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const urls = useRef(new Map<string, string>())
  const pending = useRef<StudioFile[]>([])
  const abort = useRef<AbortController | null>(null)
  const clip = useRef<number | undefined>(undefined)
  const [playing, play] = useState(false)
  const layers = m.layers ?? []
  const patch = (change: Partial<MapComponent>) => setMap((prev) => ({ ...prev, ...change }))
  const hasMap = !!(m.imageAssetId || m.heightAssetId)
  const ink = mapInk(m, body.theme.accent)
  const sections = [sx.layers, sx.style, tx.markers, sx.camera]
  const stop = () => { window.clearTimeout(clip.current); play(false) }
  useEffect(() => {
    const node = dialog.current!
    const previews = urls.current
    node.showModal()
    return () => {
      node.close()
      abort.current?.abort()
      window.clearTimeout(clip.current)
      previews.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const view = (s: MapStop) => { stop(); animate(0); setCamera(s) }
  const go = (i: number, ms = 750) => {
    setIndex(i)
    animate(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms)
    setCamera(m.stops[i])
  }
  const preview = () => {
    stop()
    play(true)
    go(0, 0)
    const cycle = (i: number) => {
      if (i >= m.stops.length) { play(false); return }
      const ms = seconds * (m.stops[i].orbit ? 2000 : 1000)
      go(i, ms)
      clip.current = window.setTimeout(() => cycle(i + 1), ms)
    }
    clip.current = window.setTimeout(() => cycle(1), 400)
  }
  const register = (file: File) => {
    const id = nid('asset')
    pending.current.push({ file, id })
    urls.current.set(id, URL.createObjectURL(file))
    return id
  }
  const name = (id?: string) => id ? body.assets[id]?.name ?? pending.current.find((p) => p.id === id)?.file.name : ''
  const source = async (corno?: File) => {
    warn('')
    stop()
    const point = coords(centre)
    if (!corno && !point) { warn(sx.checkLatitudeLongitude); return }
    const controller = new AbortController()
    abort.current = controller
    setBusy(true)
    const timer = window.setTimeout(() => controller.abort(), 45000)
    try {
      let files: File[], change: Partial<MapComponent>
      if (corno) {
        const data = await importCorno(corno)
        files = data.files
        change = data.patch
      } else {
        const data = await importArea(point!, zoom, controller.signal)
        files = data.files
        change = { bounds: data.bounds, elevation: data.elevation, credits: mapCredits, contours: true,
          relief: Math.min(1, 5.4 * (data.elevation.max - data.elevation.min) / (40075017 * Math.cos(point!.y * Math.PI / 180) * 4 / 2 ** zoom)),
          markers: [], route: [], routeFromMarkers: true,
          stops: [{ label: tx.overview, x: 0.5, y: 0.5, zoom: 1.6, tilt: 52, heading: 0 }] }
      }
      if (controller.signal.aborted) throw Error()
      const [imageAssetId, heightAssetId, ...extra] = files.map(register)
      setGeo(change.bounds!)
      patch({ ...change, kind: 'terrain', interactive: true, imageAssetId, heightAssetId, stop: 0, revealed: undefined,
        layers: extra.map((assetId) => ({ assetId, opacity: 1 })) })
      setSchedule(true)
      setIndex(0)
      view(change.stops![0])
      if (corno) select(3)
    } catch {
      warn(corno ? sx.noCorno360GridsFound :
        sx.importFailedCheckGps)
    } finally { controller.abort(); clearTimeout(timer); setBusy(false) }
  }
  const save = async () => {
    stop()
    setBusy(true)
    const used = new Set([m.imageAssetId, m.heightAssetId, ...layers.map((l) => l.assetId)])
    const changes: Partial<MapComponent> = {}
    for (const key of Object.keys(m) as (keyof MapComponent)[]) {
      if (m[key] !== original[key]) Object.assign(changes, { [key]: m[key] })
    }
    if (JSON.stringify(camera) !== JSON.stringify(m.stops[index])) {
      changes.stops = m.stops.map((s, i) => i === index ? camera : s)
    }
    if (schedule) Object.assign(changes, { stop: 0, revealed: m.routeFromMarkers ? 0 : undefined })
    try {
      const ok = await onSave(changes, pending.current.filter((p) => used.has(p.id)), schedule ? tourSteps({ ...m, ...changes }, auto, seconds) : undefined)
      if (ok) { onClose(); return }
    } catch { /* keep draft open */ }
    warn(sx.saveFailed)
    setBusy(false)
  }
  const input = (label: string, accept: string, fn: (f: File) => void) =>
    <label className="ms-file">{label}<input type="file" accept={accept} onChange={(e) => {
      const f = e.target.files?.[0]
      if (f) fn(f)
      e.target.value = ''
    }} /></label>
  const slider = (label: string, val: number, min: number, max: number, set: (n: number) => void, unit = '', step = 1) =>
    <label className="ms-slider">{label}<input type="range" min={min} max={max} value={val} step={step} onChange={(e) => set(Number(e.target.value))} /><b>{+val.toFixed(2)}{unit}</b></label>
  const add = (p: MapPoint, label = tx.marker(m.markers.length + 1)) => {
    warn('')
    patch({ markers: [...m.markers, { ...p, label }], revealed: undefined })
    select(2)
  }
  const locate = (p: MapPoint | null, label?: string) => {
    const q = p && m.bounds && projectGPS(m.bounds, p)
    if (!q) return warn(sx.invalidOutBoundsCoordinates)
    add(q, label)
    setGps('')
  }
  const capture = (orbit = false) => {
    const s = { ...camera, label: orbit ? sx.orbit360 : tx.stop(m.stops.length + 1), orbit }
    patch({ stops: [...m.stops, s] })
    setIndex(m.stops.length)
    view(s)
    select(3)
    setSchedule(true)
  }
  return <dialog ref={dialog} className="ms-dialog" aria-label={sx.mapStudio} onCancel={(e) => { e.preventDefault(); if (!busy) onClose() }}>
    <header><strong>{sx.mapStudio}</strong><span>{tx.pitch}</span>{onWorld && !hasMap && <button onClick={()=>onWorld()}>{sx.world}</button>}
      {onWorld && hasMap && validBounds(m.bounds) && m.bounds.north<=85.051129 && m.bounds.south>=-85.051129 &&
        m.stops.length>0 && m.stops.length<=60 && m.markers.length<=250 &&
        <button disabled={busy} onClick={()=>{
          stop()
          onWorld({...m,stops:m.stops.map((s,i)=>i===index?camera:s)},index)
        }}>{sx.openWorldSatellite}</button>}
      <div className="ms-spacer" />
      <button disabled={busy} onClick={onClose}>{sx.cancel}</button>
      <button className="ms-primary" disabled={busy || !hasMap} onClick={save}>{sx.apply}</button>
    </header>
    <div className="ms-layout">
      <div className="ms-main">
        <div className="ms-tools">
          {(['pan', 'orbit', 'pin'] as const).map((g, i) => <button key={g} aria-pressed={gesture === g} onClick={() => tool(g)}>{[sx.pan, sx.orbit, '+ GPS'][i]}</button>)}
          <div className="ms-spacer" />
          <button aria-label={sx.zoomOut} title={sx.zoomOut} onClick={() => view({ ...camera, zoom: Math.max(1, camera.zoom / 1.25) })}><IcZoomOut size={14} /></button>
          <button title={sx.resetView} onClick={() => go(index)}>{camera.zoom.toFixed(1)}×</button>
          <button aria-label={sx.zoomIn} title={sx.zoomIn} onClick={() => view({ ...camera, zoom: Math.min(20, camera.zoom * 1.25) })}><IcZoomIn size={14} /></button>
          <button disabled={!hasMap} onClick={() => capture()}>+ {sx.checkpoint}</button>
        </div>
        <div className="ms-frame">
          {hasMap ? <MapViewport body={body} map={m} gesture={gesture} urls={urls.current} camera={camera} index={index} transition={transition}
            onPoint={add} onView={view} fallback={sx.webglUnavailable2dView} /> :
            <div className="ms-empty"><h2>{sx.whereStart}</h2>
              <p>{sx.findPlaceRightImport}</p>
              {input(sx.openCorno360, '.html', source)}
              {input(sx.loadMap, 'image/*', (f) => patch({ imageAssetId: register(f) }))}
            </div>}
          {busy && <div className="ms-progress" role="status">{sx.working}</div>}
        </div>
        <div className="ms-tip">{gesture === 'pin' ? sx.clickSurfacePlacePoint :
          sx.dragMoveShiftDrag}</div>
        <div className="ms-strip">
          <button onClick={playing ? stop : preview} disabled={m.stops.length < 2}>{!playing && <IcPlay size={11} aria-hidden />}{playing && 'Ⅱ'} {sx.tour}</button>
          {m.stops.map((s, i) => <button key={i} aria-pressed={i === index} onClick={() => { stop(); go(i); select(3) }}>{String(i + 1).padStart(2, '0')}　{s.label}</button>)}
        </div>
      </div>
      <aside><nav>{sections.map((s, i) => <button key={i} onClick={() => { warn(''); select(i) }} aria-pressed={tab === i}>{s}</button>)}</nav>
        <fieldset disabled={busy}>
          {error && <p role="alert">{error}</p>}
          {tab === 0 && <>
            <h3>{sx.mapArea}</h3>
            <PlaceSearch label={tx.findPlaceLabel} placeholder={tx.centreOn} empty={tx.noPlace} onPick={(p) => setCentre(format(p))} />
            <label>{sx.latitudeLongitude}<input className="field" value={centre} onChange={(e) => setCentre(e.target.value)} /></label>
            {slider(sx.detail, zoom, 5, 14, setZoom)}
            <button className="ms-primary" onClick={() => source()}>{hasMap ? sx.replaceAreaPoints : sx.importSatelliteTerrain}</button>
            <p>{sx.onlyTileCoordinatesGo}</p>
            {input(sx.importCorno360SceneHtml, '.html', source)}
            <h3>{sx.surface}</h3>
            <div className="ms-row">{input(sx.base, 'image/*', (f) => patch({ imageAssetId: register(f) }))}<span>{name(m.imageAssetId)}</span></div>
            <div className="ms-row">{input('Heightmap', 'image/*', (f) => patch({ heightAssetId: register(f), elevation: undefined, interactive: true }))}<span>{name(m.heightAssetId)}</span></div>
            {m.elevation && <p>{m.elevation.min} – {m.elevation.max} m</p>}
            {slider(tx.relief, m.relief * 100, 0, 100, (v) => patch({ relief: v / 100 }), '%', 0.1)}
            <label><input type="checkbox" checked={m.kind === 'terrain'} onChange={(e) => patch({ kind: e.target.checked ? 'terrain' : 'markers' })} /> {sx.terrain3dLocal}</label>
            <label><input type="checkbox" checked={!!m.interactive} onChange={(e) => patch({ interactive: e.target.checked })} /> {sx.exploreWhilePresenting}</label>
            <details><summary>{sx.gpsExtent}</summary>
              {axes.map((a, i) => <label key={a}>{sx.axes[i]}<input className="field" type="number" step="any" value={geo[a]} onChange={(e) => setGeo({ ...geo, [a]: +e.target.value })} /></label>)}
              <select className="field" value={geo.projection} onChange={(e) => setGeo({ ...geo, projection: e.target.value as GeoBounds['projection'] })}><option value="linear">{tx.linear}</option><option value="mercator">{tx.mercator}</option></select>
              <button disabled={!validBounds(geo)} onClick={() => patch({ bounds: geo })}>{sx.setExtent}</button>
            </details>
            <h3>{sx.overlays}</h3>
            {layers.map((l, i) => <div className="ms-item" key={i}>
              <div className="ms-row"><input type="checkbox" checked={!l.hidden} onChange={() => patch({ layers: layers.map((x, j) => i === j ? { ...x, hidden: !x.hidden } : x) })} />
                <span>{name(l.assetId)}</span>
                <button disabled={!i} title={tx.up} aria-label={tx.up} onClick={() => { const a = [...layers]; a.splice(i - 1, 0, ...a.splice(i, 1)); patch({ layers: a }) }}><IcChevronUp size={14} /></button>
                <button title={tx.remove} aria-label={tx.remove} onClick={() => patch({ layers: layers.filter((_, j) => i !== j) })}><IcX size={14} /></button></div>
              {slider(sx.opacity, 100 * l.opacity, 0, 100, (v) => patch({ layers: layers.map((x, j) => i === j ? { ...x, opacity: v / 100 } : x) }), '%')}
            </div>)}
            {layers.length < 12 && input(sx.imageLayer, 'image/*', (f) => patch({ layers: [...layers, { assetId: register(f), opacity: 1 }] }))}
          </>}
          {tab === 1 && <>
            <h3>{sx.surfaceStyles}</h3>
            <div className="ms-looks">{(Object.keys(looks) as Look[]).map((k) => {
              const l = looks[k]
              return <button key={k} aria-pressed={(m.look ?? 'natural') === k} onClick={() => patch({ look: k, ink: undefined })}>
                <svg viewBox="0 0 120 64" aria-hidden="true">
                  <rect width="120" height="64" fill={l.low} />
                  <path d="M0 12L37 29L76 15L88 30L120 12V64H0Z" fill={l.high} opacity=".42" />
                  <path d="M0 58L34 21L66 48L103 27L120 36V64H0Z" fill={l.high} opacity=".65" />
                  <path d="M-1 48Q26 10 39 34T87 29T121 6" fill="none" stroke={l.accent} strokeWidth="3" /><circle cx="87" cy="29" r="5" fill={l.accent} />
                </svg>{sx.looks[k]}
              </button>
            })}</div>
            <label className="ms-row"><input type="color" value={ink} onChange={(e) => patch({ ink: e.target.value })} />{sx.routePins}</label>
            <label><input type="checkbox" checked={!m.hideLabels} onChange={() => patch({ hideLabels: !m.hideLabels })} /> {sx.labels}</label>
            <label><input type="checkbox" disabled={!m.heightAssetId} checked={!!m.contours} onChange={() => patch({ contours: !m.contours })} /> {m.elevation ? sx.contours20M : sx.relativeContours}</label>
            {slider(tx.labelSize, m.labelSize ?? 22, 8, 80, (labelSize) => patch({ labelSize }), 'px')}
          </>}
          {tab === 2 && <>
            <button aria-pressed={gesture === 'pin'} onClick={() => tool(gesture === 'pin' ? 'pan' : 'pin')}>{sx.placeSurface}</button>
            {m.bounds ? <>
              <PlaceSearch label={tx.findPlaceLabel} placeholder={tx.findPlace} empty={tx.noPlace} onPick={(p) => locate(p, p.name)} />
              <div className="ms-row"><input className="field" placeholder="44.11954, 10.83019" aria-label={tx.gps} value={gps} onChange={(e) => setGps(e.target.value)} />
                <button onClick={() => locate(coords(gps))}>+ {tx.gps}</button></div>
            </> : <p>{sx.setGpsExtentUnder}</p>}
            <label><input type="checkbox" checked={!!m.routeFromMarkers} onChange={() => patch({ routeFromMarkers: !m.routeFromMarkers })} /> {tx.routeFromMarkers}</label>
            {m.markers.map((point, i) => <div key={i} className="ms-item">
              <div className="ms-row"><input className="field" value={point.label} onChange={(e) => patch({ markers: m.markers.map((p, j) => i === j ? { ...p, label: e.target.value } : p) })} />
                <button disabled={!i} title={tx.up} aria-label={tx.up} onClick={() => { const a = [...m.markers]; a.splice(i - 1, 0, ...a.splice(i, 1)); patch({ markers: a }) }}><IcChevronUp size={14} /></button>
                <button title={tx.deleteMarker} aria-label={tx.deleteMarker} onClick={() => patch({ markers: m.markers.filter((_, j) => i !== j), revealed: undefined })}><IcX size={14} /></button></div>
              <div className="ms-row"><span>{m.bounds && format(readGPS(m.bounds, point))}</span>
                <button onClick={() => view({ ...camera, x: point.x, y: point.y, zoom: Math.max(camera.zoom, 3) })}>{tx.frame}</button></div>
            </div>)}
            <button disabled={!m.markers.length} className="ms-primary" onClick={() => {
              const stops = checkpoints(m, tx.overview, sx.orbit360)
              patch({ stops, stop: 0 }); view(stops[0]); setIndex(0); select(3); setSchedule(true)
            }}>{sx.buildStopsFromPins}</button>
          </>}
          {tab === 3 && <>
            <h3>{tx.stop(index + 1)}</h3>
            <input className="field" value={camera.label} aria-label={tx.label} onChange={(e) => view({ ...camera, label: e.target.value })} />
            {slider(tx.zoom, camera.zoom, 1, 20, (zoom) => view({ ...camera, zoom }), '×', 0.1)}
            {slider(tx.tilt, camera.tilt ?? 50, 8, 85, (tilt) => view({ ...camera, tilt }), '°')}
            {slider(tx.heading, camera.heading ?? 0, 0, 360, (heading) => view({ ...camera, heading }), '°')}
            <button className="ms-primary" onClick={() => patch({ stops: m.stops.map((s, i) => i === index ? camera : s) })}>{sx.updateStop}</button>
            <button onClick={() => capture(true)}>+ {sx.fullOrbit}</button>
            <button disabled={m.stops.length <= 1} onClick={() => {
              const stops = m.stops.filter((_, i) => i !== index)
              setIndex(0); view(stops[0]); patch({ stops, stop: 0 }); setSchedule(true)
            }}>{sx.deleteStop}</button>
            <h3>{sx.playback}</h3>
            {slider(sx.duration, seconds, 1, 12, (value) => { duration(value); setSchedule(true) }, 's', 0.5)}
            <label><input type="checkbox" checked={auto} onChange={() => { automatic(!auto); setSchedule(true) }} /> {sx.continueAfterFirstClick}</label>
            <label><input type="checkbox" checked={schedule} onChange={() => setSchedule(!schedule)} /> {sx.updateTimelineTour}</label>
            <p>{sx.firstStopOpensScene}</p>
          </>}
        </fieldset>
      </aside>
    </div>
  </dialog>
}
