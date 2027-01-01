import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { nid } from '@/lib/id'
import { useLocale } from '@/lib/i18n'
import { mapCopy } from '@/lib/i18n/pitchMapMessages'
import { milanTour,milanTitle } from '@/lib/pitch/milanTour'
import { moveEye,rig } from '@/lib/pitch/worldFlight'
import type { FlightHead } from './WorldFlight'
import { cornoTour } from '@/lib/pitch/cornoTour'
import { tourSteps } from '@/lib/pitch/mapTour'
import { nearestPlace } from '@/lib/pitch/places'
import { loadEngine } from '@/lib/pitch/worldLoader'
import { planFromMap, planPatch } from '@/lib/pitch/worldMap'
import { MapTimeline, type TimelineClock } from './MapTimeline'
import { insertKey, keyTimes, legSeconds, sampleTrack, sampleShot } from '@/lib/pitch/worldMotion'
import { easings, type Ease, initialShot, layerKeys, readPlan, surfaces, surfaceStyle, themes, worldStyle, worldTour,
  type Location, type Shot, type Surface, type WorldPlan, type WorldStyle, type WorldTheme } from '@/lib/pitch/worldPlan'
import type { Volume } from '@/lib/pitch/runtime/worldBuildings'
import { worldCanvas, type WorldCanvas } from '@/lib/pitch/runtime/worldCanvas'
import { inEmilia, type DetailState } from '@/lib/pitch/runtime/worldDetail'
import { worldCredit } from '@/lib/pitch/runtime/worldStyle'
import type { StudioProps } from './StudioHost'
import WorldCityOptions from './WorldCityOptions'
import type { CityState } from '@/lib/pitch/runtime/worldCity'
import { mapKey, setMapKey } from '@/lib/pitch/mapKeys'
import WorldNetworks from './WorldNetworks'
import { PlaceSearch } from './PlaceSearch'
import './MapStudio.css'
import './WorldStudio.css'
import { IcChevronLeft, IcChevronRight, IcGlobe, IcPlaceCompass, IcX, IcZoomIn, IcZoomOut } from '@/components/Icons'
import { studioCopy } from '@/lib/i18n/pitchStudioMessages'

const point = (p: Location) => ({ longitude:p.longitude, latitude:p.latitude, label:p.label })
const gps = (p: Location) => p.latitude.toFixed(5) + ', ' + p.longitude.toFixed(5)
const WorldFlight=lazy(()=>import('./WorldFlight'))
const themeKeys = Object.keys(themes) as WorldTheme[]
const stage = (p: WorldPlan) => JSON.stringify([p.stops,p.automatic,p.seconds])
const ms = (s: Shot, seconds: number) => legSeconds(s,seconds)*1000
const localName = (p: Location) => nearestPlace({x:p.longitude,y:p.latitude}, 1.5)?.name
function Sample({ colors:c }: { colors: readonly string[] }) {
  return <svg viewBox="0 0 140 52" aria-hidden="true">
    <rect width="140" height="52" fill={c[0]} />
    <path d="M0 0H43L24 27 0 34ZM140 4L110 0 87 27 140 20Z" fill={c[2]} />
    <path d="M82 -8 C47 8 93 23 48 59" stroke={c[1]} strokeWidth="14" fill="none" />
    <path d="M-1 48L141 11M-1 15L37 39 61 54M27 0L45 14 111 53M22 52L46 -1M81 52L125 -1M98 -4L141 33" stroke={c[3]} strokeWidth="2.2" fill="none" />
    <path d="M-2 36L87 12 142 44" fill="none" stroke={c[4]} strokeDasharray="4 2" />
    <circle cx="87" cy="12" r="4.3" fill={c[8]} stroke={c[0]} strokeWidth="1.5" />
  </svg>
}

export default function WorldStudio({ original, onClose, onSave, onLocal, fresh, previous, start=0, back }: StudioProps &
  {onLocal?:(p:WorldPlan)=>void;previous?:WorldPlan;start?:number;back?:()=>void}) {
  const lang = useLocale()
  const sx = studioCopy[lang]
  const tx = mapCopy[lang]
  const [plan, setPlan] = useState(() => previous ?? planFromMap(original))
  const [index, select] = useState(start)
  const [view, setView] = useState(plan.stops[start])
  const [tab, show] = useState(plan.style.cameraPath?5:0)
  const [direct,setDirect]=useState(true)
  const head=useRef<FlightHead>(null)
  const [model,setModel]=useState<Volume[]>([])
  const [status, report] = useState('loading')
  const [city,setCity]=useState<CityState>('standard')
  // the account's keys (mapKeys): a new tab or a reload does not ask again
  const [mapsKey,setMapsKey]=useState(()=>mapKey('google'))
  const [detail, detailStatus] = useState<DetailState>('base')
  const [agea, consult] = useState(false)
  const [provider, setProviderKey] = useState(()=>mapKey('maptiler'))
  const token=useRef<HTMLInputElement>(null)
  const [busy, saving] = useState(false)
  const [playing, play] = useState(false)
  const [error, warn] = useState('')
  const [json, code] = useState('')
  const [retry, refresh] = useState(0)
  const [placing, place] = useState<number|null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<WorldCanvas|null>(null)
  const timer = useRef<number | undefined>(undefined)
  const pin = useRef<(p: Location) => void>(()=>{})
  const {stops,markers} = plan
  const clock=useRef<TimelineClock>(null)
  const progress=useRef(0)
  const [scrub,setScrub]=useState<number|null>(null)
  const times=useMemo(()=>keyTimes(stops,plan.seconds),[stops,plan.seconds])
  const at=scrub ?? times[index]
  const step = stops[index]
  const style = useMemo(()=>surfaceStyle(plan.style,step.surface),[plan.style,step.surface])
  const latest = useRef({plan,view,style,agea,provider,mapsKey,tab,direct,index,playing,scrub})
  const eye=rig(step,step).eye
  const surfaceNames = sx.surfaceNames
  const resolution = {base:sx.globalSatellite,loading:sx.checkingCoverage,
    open:'HD · OpenAerialMap',bologna:'HD · Bologna 2025',regional:'HD · Regione Emilia-Romagna',agea:'HD · AGEA 2023',maptiler:'HD · MapTiler'}[detail]
  const tabs = [sx.style, sx.pins, 'Camera', 'MCP', sx.networks,sx.flight]
  const moods = sx.moods
  const names = sx.layerNames
  const patch = (change:Partial<WorldPlan>) => setPlan(prev=>({...prev,...change}))
  const paint = (change:Partial<WorldStyle>) => patch({style:{...plan.style,...change}})
  const stop = () => { window.clearTimeout(timer.current); timer.current=undefined; play(false) }
  const go = (q:Shot, duration=0) => {
    stop()
    setView(q)
    canvas.current?.go(duration?{...q,orbit:false}:q,duration)
  }
  const visit = (i:number) => {
    setScrub(null)
    select(i)
    go(stops[i])
  }
  const update = (s:Partial<Shot>) => patch({stops:stops.map((p,i)=>i===index?{...p,...s}:p)})
  const choose=(surface:Surface)=>{
    if (surface===style.surface) return
    if (step.surface) update({surface})
    else {
      const next=surfaceStyle(plan.style,surface)
      patch({style:surface==='elevation' && !next.relief ? {...next,relief:1.25} : next})
    }
    if (tab===3) setTab(0)
  }
  const bind=(checked:boolean)=>{
    const next={...step}
    if (checked) next.surface=style.surface
    else delete next.surface
    patch({stops:stops.map((s,i)=>i===index?next:s)})
  }
  const framing=(v:Shot)=>{
    const copy={...v}
    delete copy.surface
    delete copy.duration
    delete copy.ease
    return copy
  }
  const add = (p:Location, at=-1) => {
    const label = p.label || localName(p) || tx.marker(markers.length+1)
    if (at<0 && markers.length<250) patch({markers:[...markers,{...point(p),label}]})
    else if (at>=0) patch({markers:markers.map((m,i)=>i===at ? {...point(p),label:m.label} : m)})
    place(null)
    show(1)
  }
  const pose=(next:Shot[],i:number)=>{
    setScrub(null)
    patch({stops:next})
    select(i)
    go(next[i])
    if(tab!==5) setTab(2)
  }
  const editShot=(q:Shot,i=index)=>{
    const {longitude,latitude,zoom,pitch,bearing}=q
    pose(stops.map((s,k)=>k===i?{...s,longitude,latitude,zoom,pitch,bearing}:s),i)
  }
  const adjust=(q:Shot)=>tab===5 && direct && !playing && scrub===null?editShot(q):go(q,350)
  const record = (orbit=false) => {
    const label = orbit ? sx.orbit : (view.label || localName(view) || sx.view+' '+(stops.length+1))
    const q = {...framing(view),label,orbit,...(step.surface?{surface:style.surface}:{})}
    pose([...stops,q],stops.length)
  }
  const seek=(time:number)=>{
    const part=sampleTrack(stops,times,time)
    select(part.index)
    setScrub(time)
    go(part.shot)
  }
  const insert=()=>{
    const exact=times.findIndex(time=>Math.abs(time-at)<.05)
    if(exact>=0){
      const next=stops.slice()
      next[exact]={...next[exact],...framing(view),label:next[exact].label,orbit:next[exact].orbit}
      pose(next,exact)
      return
    }
    const edit=insertKey(stops,plan.seconds,at,{...framing(view),label:localName(view) || sx.viewPrefix+(stops.length+1),
      orbit:false,...(step.surface?{surface:style.surface}:{})})
    if(edit) pose(edit.stops,edit.index)
    else warn(sx.keyframeGap)
  }
  const remove=()=>{
    if(stops.length===1) return
    const next=stops.filter((_,k)=>k!==index)
    if(index>0 && next[index]) next[index]={...next[index],duration:Math.min(120,+(times[index+1]-times[index-1]).toFixed(3))}
    pose(next,Math.min(index,next.length-1))
  }
  const preview = () => {
    if (playing) {
      stop()
      setScrub(progress.current)
      setView(canvas.current?.stop() ?? view)
      return
    }
    const end=times.at(-1)!
    if (!end) return
    const begin=at<end ? at : 0
    progress.current=begin
    canvas.current?.go(sampleTrack(stops,times,begin).shot)
    play(true)
    const run = (i:number,elapsed=0) => {
      if (i===stops.length) { visit(i-1); return }
      const q=stops[i], duration=ms(q,plan.seconds)
      setView(q)
      select(i)
      setScrub(times[i-1]+elapsed/1000)
      const live=latest.current.plan
      canvas.current?.style(surfaceStyle(live.style,live.stops[i].surface),live.markers,true)
      canvas.current?.go(q,duration,{from:stops[i-1],elapsed,progress:t=>{
        progress.current=times[i-1]+t*(times[i]-times[i-1])
        clock.current?.display(progress.current)
        head.current?.follow(sampleShot(stops[i-1],q,t))
      }})
      timer.current=window.setTimeout(()=>run(i+1),Math.max(0,duration-elapsed))
    }
    const next=times.findIndex(time=>time>begin)
    run(next,(begin-times[next-1])*1000)
  }
  useEffect(()=>{
    latest.current={plan,view,style,agea,provider,mapsKey,tab,direct,index,playing,scrub}
    pin.current=(p)=>{ if (placing!==null) add(p,placing) }
  })
  useEffect(()=>{
    const d=dialog.current!
    d.showModal()
    return ()=>{ d.close(); window.clearTimeout(timer.current) }
  },[])
  useEffect(()=>{
    let active=true
    const node=host.current!
    report('loading')
    loadEngine().then(()=>{
      if (!active) return
      const {plan:p,view:v,style:look,agea:regional,provider:key}=latest.current
      canvas.current=worldCanvas(node,look,p.markers,true,v,{
        detail:detailStatus, city:setCity, buildings:setModel,
        camera(q){
          if (timer.current!==undefined) { stop(); setScrub(progress.current) }
          const live=latest.current
          if(live.tab===5 && live.direct && !live.playing && live.scrub===null){
            const {longitude,latitude,zoom,bearing,pitch}=q
            setPlan(old=>({...old,stops:old.stops.map((s,i)=>i===live.index?{...s,longitude,latitude,zoom,bearing,pitch}:s)}))
          }
          setView({...q,label:localName(q) ?? '',orbit:false})
        },
        pin(p){ pin.current(p) },
        movePin(index,p){
          setPlan(old=>({...old,markers:old.markers.map((m,i)=>i===index?{...p,label:m.label}:m)}))
          place(null)
        },
        status:report,
      })
      canvas.current.inspectBuildings(latest.current.tab===5)
      canvas.current.cityKey(latest.current.mapsKey)
      canvas.current.configure({agea:regional,maptiler:key})
    }).catch(()=>{if(active) report('unavailable')})
    return ()=>{active=false;canvas.current?.dispose();canvas.current=null;node.replaceChildren()}
  },[retry])
  useEffect(()=>{
    // Coalesce slider and marker edits into the next paint without a trailing
    // delay. During saving, only the opening shot may paint into the poster.
    if(busy) return
    const id=window.requestAnimationFrame(()=>canvas.current?.style(style,markers,true))
    return ()=>window.cancelAnimationFrame(id)
  },[style,markers,busy])

  useEffect(()=>{
    canvas.current?.configure({agea,maptiler:provider})
  },[agea,provider])

  useEffect(()=>{canvas.current?.inspectBuildings(tab===5)},[tab])
  useEffect(()=>{canvas.current?.cityKey(mapsKey)},[mapsKey])

  function draft() {
    return stops.length===1 ? {...plan,stops:[{...stops[0],...framing(view),label:view.label || stops[0].label}]} : plan
  }
  const save = async () => {
    stop()
    saving(true)
    warn('')
    try {
      const current=readPlan(draft())
      const patch=planPatch(current)
      if (fresh) patch.name=sx.worldMap
      const opening=surfaceStyle(current.style,current.stops[0].surface)
      patch.credits=worldCredit(opening)
      const gl=canvas.current
      gl?.style(opening,markers,true)
      gl?.go(current.stops[0])
      const still=await gl?.snapshot()
      const files=[]
      patch.worldPoster=undefined
      if (still) {
        patch.worldPoster=nid('asset')
        files.push({id:patch.worldPoster,file:new File([still],'map.webp',{type:still.type})})
      } else if (JSON.stringify(planFromMap(original))===JSON.stringify(current)) patch.worldPoster=original.worldPoster
      const rebuild=!!back || fresh || stage(current)!==stage(planFromMap(original)) || markers.length!==original.markers.length
      if (await onSave(patch,files,rebuild ? tourSteps({...original,...patch},plan.automatic,plan.seconds) : undefined)) {
        onClose()
        return
      }
      warn(sx.couldNotSave)
    } catch (e) { warn(String(e)) }
    saving(false)
    canvas.current?.style(style,markers,true)
    canvas.current?.go(view)
  }

  const slider=(label:string,value:number,min:number,max:number,step:number,set:(n:number)=>void,suffix='')=>
    <label className="ms-slider">{label}<input type="range" min={min} max={max} step={step} value={value}
      onChange={e=>set(+e.target.value)}/><b>{+value.toFixed(2)}{suffix}</b></label>
  const toggle=(label:string,value:boolean,set:(b:boolean)=>void)=>
    <label className="ms-row"><input type="checkbox" checked={value} onChange={e=>set(e.target.checked)}/>{label}</label>
  const setTab=(i:number)=>{
    show(i)
    if (i===3) code(JSON.stringify(draft(),null,2))
    if (i!==1) place(null)
    warn('')
  }
  const reset = (p:WorldPlan) => {
    setPlan(p)
    setScrub(null)
    select(0)
    go(p.stops[0])
    setTab(p.style.cameraPath?5:2)
  }
  const fly = (p:Location) => go({...view,...p,zoom:Math.max(12,view.zoom),orbit:false},1600)
  return <dialog ref={dialog} className={'ms-dialog pw-dialog'+(tab===5?' pf-open':'')} aria-label={sx.mapStudio}
    onCancel={e=>{e.preventDefault();if(!busy) (back ?? onClose)()}}>
    <header>
      <strong>{sx.mapStudio}</strong>
      {tab===5 && <b className="pf-title">{step.label}</b>}
      <span>{tx.pitch}</span>
      {back && <button disabled={busy} onClick={back}>{sx.backTerrain}</button>}
      {onLocal && <button disabled={busy} onClick={()=>onLocal(draft())}>{sx.importTerrainCorno360}</button>}
      <div className="ms-spacer"/>
      {error && <span role="alert">{error}</span>}
      <button disabled={busy} onClick={back ?? onClose}>{sx.cancel}</button>
      <button className="ms-primary" disabled={busy} onClick={save}>{busy?'…':fresh?sx.insertMap:sx.save}</button>
    </header>
    <div className="ms-layout" inert={busy || undefined}>
      <div className="ms-main">
        <div className="ms-tools pw-search">
          <PlaceSearch label={tx.findPlaceLabel} placeholder={sx.placeLatLon} empty={tx.noPlace}
            onPick={p=>{const q={longitude:p.x,latitude:p.y,label:p.name};fly(q);if(placing!==null)add(q,placing)}}/>
          <button aria-pressed={placing!==null} disabled={markers.length>=250 && placing===null}
            onClick={()=>{place(placing===null?-1:null);show(1)}}>{placing===null?sx.addPin:sx.cancelPin}</button>
          <button onClick={()=>record()} disabled={playing || stops.length>=60}>{sx.addView}</button>
          <button onClick={()=>record(true)} disabled={playing || stops.length>=60}>{sx.addOrbit}</button>
        </div>
        <div className="ms-frame">
          <div className={'pw-viewport'+(placing!==null?' pw-placing':'')} ref={host} style={{
            aspectRatio:original.w/original.h,width:'min(100cqw, calc(100cqh * '+ original.w/original.h +'))',
          }}/>
          <div className="pw-modes" role="group" aria-label={sx.mapType}>
            {surfaces.map((s,i)=><button key={s} aria-pressed={style.surface===s} onClick={()=>choose(s)}>
              <span className={'pw-swatch pw-'+s} aria-hidden="true"/>{surfaceNames[i]}</button>)}
          </div>
          <div className="pw-controls">
            <button title={sx.world} aria-label={sx.world} onClick={()=>go(initialShot,1300)}><IcGlobe size={16}/></button>
            <button title={sx.zoomIn} aria-label={sx.zoomIn} onClick={()=>adjust({...view,zoom:Math.min(19,view.zoom+1)})}><IcZoomIn size={16}/></button>
            <button title={sx.zoomOut} aria-label={sx.zoomOut} onClick={()=>adjust({...view,zoom:Math.max(0,view.zoom-1)})}><IcZoomOut size={16}/></button>
            <button title={sx.north} aria-label={sx.north} onClick={()=>adjust({...view,bearing:0,pitch:0})}><IcPlaceCompass size={16}/></button>
          </div>
          <div className="pw-coords">{gps(view)}　Z {view.zoom.toFixed(1)}　{Math.round(view.pitch)}°</div>
          {style.surface==='satellite' && <div className="pw-resolution" role="status">
            {city==='survey'?'3D Tiles · Potsdam · LGB':city==='streaming'?sx.loading3dSurvey:
              city==='no-mesh'?sx.outsideArea3dDisabled:
              city==='survey-error'?sx.surveyUnavailableImageryOnly:
              city==='google'?'Google Maps 3D':city==='loading'?sx.loadingGoogle3d:
              city==='key'?resolution+sx.imageryOnlyConnectSuffix:
              city==='failed'?sx.imageryOnlyGoogleUnavailable:
              city==='image'||city==='outside'?resolution+sx.imageryOnlySuffix:
              resolution+sx.vectorBuildingsSuffix}
            {city!=='google' && city!=='loading' && city!=='survey' && city!=='streaming' && style.hd && !provider && inEmilia(view) && view.zoom>=12 &&
              <button aria-pressed={agea} title={sx.liveViewingOnlyExcluded}
                onClick={()=>consult(!agea)}>{agea?sx.closeAgea:sx.viewAgeaHd}</button>}
          </div>}
          {style.surface==='elevation' && <div className="pw-resolution"><span>0 m</span><i style={{background:'linear-gradient(90deg,'+style.low+','+style.high+')'}}/><span>2 400 m</span></div>}
          {status!=='ready' && <div className="pw-state" role="status">
            {status==='loading'?sx.loadingMap:status==='unavailable'?sx.webglUnavailable:
              status==='partial'?sx.someLayersUnavailable:sx.onlineMapUnavailable}
            {status!=='loading' && <button onClick={()=>refresh(retry+1)}>{sx.retry}</button>}
          </div>}
        </div>
        <div className="ms-tip">{back ? sx.worldPreviewSavingReplaces : !fresh && !original.world ? sx.savingConvertsClassicGlobe : placing!==null?sx.clickMapSearchPlace:
          sx.dragMoveScrollZoom}</div>
        <MapTimeline ref={clock} times={times} shots={stops} index={index} playing={playing} time={at}
          play={preview} seek={seek} pose={pose} select={i=>{visit(i);if(tab!==5)setTab(2)}} insert={insert} remove={remove} append={()=>record()}/>
      </div>
      <aside>
        <nav>{[0,4,1,2,5,3].map(i=><button key={i} aria-pressed={tab===i} onClick={()=>setTab(i)}>{tabs[i]}</button>)}</nav>
        {tab===5 && <div className="pf-body">
          <Suspense fallback={<div/>}><WorldFlight ref={head} aspect={original.w/original.h} showPath={style.cameraPath} model={model} opacity={style.pathBuildings} stops={stops} index={index} playing={playing} view={view} sx={sx} visit={visit} edit={editShot}/></Suspense>
          <div className="pf-edit">
            <div className="pf-bar">
              <button disabled={playing||!index} aria-label={sx.previousShot} onClick={()=>visit(index-1)}><IcChevronLeft size={14}/></button>
              <b>{sx.viewPrefix}{index+1} / {stops.length}</b>
              <button disabled={playing||index===stops.length-1} aria-label={sx.nextShot} onClick={()=>visit(index+1)}><IcChevronRight size={14}/></button>
            </div>
            {slider(sx.minimapBuildings,style.pathBuildings*100,0,100,1,v=>paint({pathBuildings:v/100}),'%')}
            {toggle(sx.showPath,style.cameraPath,cameraPath=>paint({cameraPath}))}
            {style.surface==='satellite' && toggle(sx.mapLabels,style.satelliteLabels,satelliteLabels=>paint({satelliteLabels}))}
            <fieldset disabled={playing} className="pf-tools">
              {toggle(sx.editFromMap,direct,setDirect)}
              {!playing && (!direct || scrub!==null) && <button onClick={()=>editShot(view)}>{sx.useCurrentCamera}</button>}
              {slider(sx.relativeHeight,Math.round(eye.y),1,Math.max(1000,Math.ceil(eye.y/500)*500),1,y=>editShot(moveEye(step,step,{...eye,y})),' m')}
              {slider(sx.tilt,Math.round(step.pitch),0,80,1,pitch=>editShot({...step,pitch}),'°')}
              {slider(sx.heading,Math.round(step.bearing),-180,180,1,bearing=>editShot({...step,bearing}),'°')}
            </fieldset>
            <p>{sx.dragNumberMoveCamera}</p>
          </div>
        </div>}
        {tab===4 && <WorldNetworks style={style} paint={paint}/>}
        {tab===0 && <fieldset>
          {fresh && !markers.length && stops.length===1 && <button className="pw-demo" onClick={()=>{consult(false);reset(milanTour())}}>
            {milanTitle}<small>{sx.satelliteFlight6Waypoints}</small></button>}
          {fresh && !markers.length && stops.length===1 && <button className="pw-demo" onClick={()=>{
            const p=cornoTour()
            consult(true)
            reset(p)
            select(2)
            go(p.stops[2],2000)
          }}>{sx.tryCornoAlleScale}
            <small>{sx.liveViewOnlyAgea}</small></button>}
          <div className="ms-looks">
            {themeKeys.map((key,i)=><button key={key} aria-pressed={style.theme===key} onClick={()=>paint({theme:key,paint:worldStyle(key).paint})}>
              <Sample colors={themes[key]}/>{moods[i]}</button>)}
          </div>
          {toggle(sx.globeWorldScale,style.globe,globe=>paint({globe}))}
          {style.surface==='satellite' && <>
            {toggle(sx.mapLabelsPlacesStreets,style.satelliteLabels,satelliteLabels=>paint({satelliteLabels}))}
            {toggle(sx.markerNames,style.paint.text.visible,visible=>paint({paint:{...style.paint,text:{...style.paint.text,visible}}}))}
            <WorldCityOptions style={style} shot={view} state={city} linked={!!mapsKey}
              setKey={value=>setMapsKey(setMapKey('google',value))} paint={paint} go={q=>go(q)}/>
            {city!=='google' && city!=='survey' && <>
            <h3>{sx.photography}</h3>
            {slider(sx.opacity,style.satellite*100,1,100,1,v=>paint({satellite:v/100}),'%')}
            {slider(sx.sharpFov,style.aperture*100,5,100,1,v=>paint({aperture:v/100}),'%')}
            {slider(sx.edgeBlur,style.focus*100,0,100,1,v=>paint({focus:v/100}),'%')}
            {toggle(sx.findHdImageryCenter,style.hd,hd=>paint({hd}))}
            {style.hd && <details>
              <summary>{sx.imageSources}</summary>
              <p>{sx.zoom12UpCenter}</p>
              <p>{sx.maptilerSatelliteOptionalPublic}</p>
              <div className="ms-row">
                <input ref={token} type="password" autoComplete="off" aria-label={sx.maptilerPublicKey} placeholder={sx.publicKey}/>
                <button onClick={()=>{setProviderKey(setMapKey('maptiler',provider?'':token.current!.value));token.current!.value='';consult(false)}}>
                  {provider?sx.disconnect:sx.connect}</button>
              </div>
            </details>}
            </>}
          </>}
          {style.surface==='elevation' && <>
            <h3>{sx.elevationCorno360}</h3>
            <div className="ms-row pw-ramp">
              <label>{sx.valley}<input type="color" value={style.low} onChange={e=>paint({low:e.target.value})}/></label>
              <label>{sx.peak}<input type="color" value={style.high} onChange={e=>paint({high:e.target.value})}/></label>
              <button onClick={()=>paint({low:'#14293b',high:'#648da4'})}>{sx.reset}</button>
            </div>
          </>}
          {slider(sx.terrain3d,style.relief,0,3,.1,relief=>paint({relief}),'×')}
          <h3>{sx.layersDetail}</h3>
          <div className="pw-layers">{layerKeys.map((key,i)=>{
            const layer=style.paint[key]
            const change=(x:Partial<typeof layer>)=>paint({paint:{...style.paint,[key]:{...layer,...x}}})
            return <div key={key} className="pw-layer">
              <input aria-label={names[i]} type="checkbox" checked={layer.visible} onChange={e=>change({visible:e.target.checked})}/>
              <input type="color" aria-label={sx.colorPrefix+names[i]} value={layer.color} onChange={e=>change({color:e.target.value})}/>
              <details>
                <summary>{names[i]}<small>z{layer.minZoom}　{Math.round(layer.opacity*100)}%</small></summary>
                {slider(sx.opacity,layer.opacity*100,0,100,1,v=>change({opacity:v/100}),'%')}
                {slider(sx.fromZoom,layer.minZoom,0,19,.5,minZoom=>change({minZoom}))}
                {key==='buildings' && <>
                  <select value={style.buildings} aria-label={sx.buildingRendering}
                    onChange={e=>paint({buildings:e.target.value as WorldStyle['buildings']})}>
                    <option value="detailed">{sx.buildings3dAndFootprints}</option>
                    <option value="height">{sx.onlyVolumesHeights}</option>
                    <option value="footprint">{sx.footprintsOnly}</option>
                  </select>
                  {toggle(sx.sourceColorsWhenAvailable,style.sourceColors,sourceColors=>paint({sourceColors}))}
                  <p>{sx.heightsMayDeriveFrom}</p>
                </>}
                {key==='pins' && slider(sx.height3d,style.pinHeight,0,500,5,pinHeight=>paint({pinHeight}),' m')}
                {key==='roads' && slider(sx.width,style.roadWidth,.2,4,.1,roadWidth=>paint({roadWidth}),'×')}
                {key==='route' && slider(sx.width,style.routeWidth,1,16,1,routeWidth=>paint({routeWidth}),'px')}
                {key==='text' && slider(sx.size,style.fontSize,9,28,1,fontSize=>paint({fontSize}),'px')}
              </details>
            </div>
          })}</div>
          <p>{sx.mapDetailsUseOnline}</p>
        </fieldset>}
        {tab===1 && <fieldset>
          <p>{sx.dragPinUseMove}</p>
          <button disabled={markers.length>=250} onClick={()=>add(view)}>{sx.pinCenter}</button>
          <button className="ms-primary" disabled={!markers.length} onClick={()=>reset({...plan,stops:worldTour(markers)})}>
            {sx.generateTourFromPins}</button>
          <p>{sx.tourReplacesViewsOverview}</p>
          {markers.map((p,i)=><div className="ms-item" key={i}>
            <div className="ms-row">
              <input aria-label={tx.marker(i+1)} className="field" maxLength={100} value={p.label}
                onChange={e=>patch({markers:markers.map((m,k)=>i===k?{...m,label:e.target.value}:m)})}/>
              <button onClick={()=>{patch({markers:markers.filter((_,k)=>i!==k)}); place(null)}} aria-label={tx.remove} title={tx.remove}><IcX size={14}/></button>
            </div>
            <div className="ms-row">
              <span>{gps(p)}</span><button aria-pressed={placing===i} onClick={()=>place(placing===i?null:i)}>{sx.move}</button>
              <button onClick={()=>fly(p)}>{sx.go}</button>
            </div>
          </div>)}
        </fieldset>}
        {tab===2 && <fieldset disabled={playing}>
          <h3>{sx.framing}</h3>
          {slider('Zoom',view.zoom,0,19,.1,zoom=>go({...view,zoom}))}
          {slider(sx.pitch,view.pitch,0,80,1,pitch=>go({...view,pitch}),'°')}
          {slider(sx.bearing,view.bearing,-180,180,1,bearing=>go({...view,bearing}),'°')}
          <div className="ms-item">
            <h3>{index===0?sx.openingView:sx.viewPrefix+(index+1)}</h3>
            <input aria-label={sx.viewName} className="field" maxLength={100} value={step.label}
              onChange={e=>{update({label:e.target.value});setView({...view,label:e.target.value})}}/>
            {toggle(sx.pinSurfaceView,!!step.surface,bind)}
            {step.surface && <p>{sx.mapButtonsNowChange}</p>}
            {index>0 && <>
              <label className="ms-row"><span>{sx.legDurationSeconds}</span>
                <input className="pt-duration" type="number" min=".1" max="120" step=".1" key={index+'-'+legSeconds(step,plan.seconds)}
                  defaultValue={legSeconds(step,plan.seconds)}
                  onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur()}}
                  onBlur={e=>{
                    const n=+e.target.value
                    const value=Math.max(.1,Math.min(120,Math.round(n*10)/10))
                    e.target.value=String(value)
                    if(value!==legSeconds(step,plan.seconds)){setScrub(null);update({duration:value})}
                  }}/>
              </label>
              <div className="ms-row">
                <select aria-label={sx.easing} value={step.ease??'smooth'} onChange={e=>update({ease:e.target.value as Ease})}>
                  {easings.map((mode,i)=><option value={mode} key={mode}>
                    {sx.easingNames[i]}
                  </option>)}
                </select>
                {step.duration!==undefined && <button onClick={()=>{
                  const next=stops.slice()
                  next[index]={...step}
                  delete next[index].duration
                  pose(next,index)
                }}>{sx.autoDuration}</button>}
              </div>
            </>}
            {index>0 && toggle(sx.orbitFlight,step.orbit,orbit=>update({orbit}))}
            <button className="ms-primary" onClick={()=>{setScrub(null);update({...framing(view),orbit:step.orbit,label:step.label})}}>{sx.useCurrentFraming}</button>
            <div className="ms-row">
              {[-1,1].map(d=><button key={d} disabled={!stops[index+d]} aria-label={d===-1?sx.moveEarlier:sx.moveLater} title={d===-1?sx.moveEarlier:sx.moveLater} onClick={()=>{
                const next=[...stops]
                next.splice(index,1)
                next.splice(index+d,0,step)
                pose(next,index+d)
              }}>{d===-1?<IcChevronLeft size={14}/>:<IcChevronRight size={14}/>}</button>)}
              <button disabled={stops.length===1} onClick={remove}>{tx.remove}</button>
              <button onClick={()=>visit(index)}>{sx.restore}</button>
            </div>
          </div>
          <h3>{tx.tourTitle}</h3>
          {toggle(sx.continueAfterFirstClick,plan.automatic,automatic=>patch({automatic}))}
          {slider(sx.defaultTime,plan.seconds,1,12,.5,seconds=>{setScrub(null);patch({seconds})},' s')}
          <p>{sx.dragDiamondRetimeClick}</p>
        </fieldset>}
        {tab===3 && <fieldset>
          <h3>pitch_map_propose</h3>
          <p>{sx.pasteAgentSJson}</p>
          <div className="ms-row">
            <button onClick={()=>code(JSON.stringify(draft(),null,2))}>{sx.wholeMap}</button>
            <button onClick={()=>code(JSON.stringify({version:1,style},null,2))}>{sx.styleOnly}</button>
            <button onClick={()=>navigator.clipboard.writeText(json).catch(()=>warn(sx.selectCopyText))}>{sx.copy}</button>
          </div>
          <textarea aria-label="JSON" className="field" spellCheck={false} rows={18} value={json} onChange={e=>code(e.target.value)}/>
          <button className="ms-primary" onClick={()=>{
            try { reset(readPlan(JSON.parse(json), draft())) }
            catch(e){warn(String(e).slice(0,120))}
          }}>{sx.validatePreview}</button>
        </fieldset>}
      </aside>
    </div>
  </dialog>
}
