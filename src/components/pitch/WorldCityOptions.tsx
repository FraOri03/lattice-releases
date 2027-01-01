import { useRef, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import type { Shot, CityZone, WorldStyle } from '@/lib/pitch/worldPlan'
import { potsdam } from '@/lib/pitch/runtime/worldSurvey'
import { bologna, areaAt, coverageURL, demoURL, validBrowserKey, type CityState } from '@/lib/pitch/runtime/worldCity'
import { studioCopy } from '@/lib/i18n/pitchStudioMessages'

interface Props {
  style:WorldStyle
  shot:Shot
  state:CityState
  linked:boolean
  setKey:(key:string)=>void
  paint:(p:Partial<WorldStyle>)=>void
  go:(q:Shot)=>void
}

export default function WorldCityOptions({style,shot,state,linked,setKey,paint,go}:Props){
  const lang=useLocale()
  const sx = studioCopy[lang]
  const input=useRef<HTMLInputElement>(null)
  const [invalid,warn]=useState(false)
  const zones=style.cityZones
  const selected=areaAt(style,shot)
  const continuous=style.cityMode==='google'
  const b=style.paint.buildings
  const hidden=!b.visible || !b.opacity || style.buildings==='footprint'
  const setZones=(cityZones:CityZone[])=>paint({cityZones})
  const jump=(z:CityZone)=>go({...shot,label:z.label,longitude:z.longitude,latitude:z.latitude,
    zoom:18.2,pitch:49,bearing:12,orbit:false})
  const add=(zone:CityZone)=>{
    if(zones.length<48 && !zones.some(z=>z.latitude===zone.latitude && z.longitude===zone.longitude && !!z.standard===!!zone.standard)) setZones([...zones,zone])
    jump(zone)
  }
  const link=()=>{
    if(linked) {setKey('');warn(false);return}
    const value=input.current!.value.trim()
    input.current!.value=''
    warn(!validBrowserKey(value))
    if(validBrowserKey(value)) setKey(value)
  }
  return <section className="pc-city">
    <h3>{sx.satelliteBuildings}</h3>
    <select value={style.cityMode} aria-label={sx.satelliteBuildings}
      onChange={e=>paint({cityMode:e.target.value as WorldStyle['cityMode']})}>
      <option value="google">{sx.google3dStreaming}</option>
      <option value="survey">{sx.n3dTilesPotsdam}</option>
      <option value="auto">{sx.autoSelectedAreas}</option>
      <option value="standard">{sx.standardBuildings}</option>
      <option value="image">{sx.imageryOnlyPlain}</option>
    </select>
    <div className="ms-row">
      <button onClick={()=>{paint({cityMode:'google',cityZones:zones.some(z=>z.label===bologna.label)||zones.length>=48?zones:[...zones,bologna]});jump(bologna)}}>
        {sx.bolognaGoogle}</button>
      <button onClick={()=>{paint({cityMode:'survey'});go({...shot,...potsdam,orbit:false})}}>
        {sx.potsdamNoKey}</button>
    </div>
    {style.cityMode==='survey' && <p>{sx.lgbAerialSurveyCentral}</p>}
    {hidden && (style.cityMode==='auto'||continuous||style.cityMode==='survey') && <button onClick={()=>paint({buildings:'detailed',paint:{...style.paint,buildings:{...b,visible:true,opacity:b.opacity||1}}})}>
        {sx.enable3dBuildings}</button>}
    {(style.cityMode==='auto' || continuous) && <>
      <div className="ms-row">
        <button disabled={zones.length>=48 || !!selected?.standard || shot.zoom<14}
          onClick={()=>{
            const standard=continuous || !!selected
            const label=shot.label || sx.areaPrefix+(zones.length+1)
            const area={latitude:shot.latitude,longitude:shot.longitude,radius:standard?Math.min(250,selected?.radius??250):1000,
              altitude:0,label,standard}
            if(standard) setZones([...zones,area])
            else add(area)
          }}>{continuous || selected?sx.excludeHere:sx.areaHere}</button>
      </div>
      <p>{continuous?sx.googleStreamsCityDuring:
        sx.googleFromZoom(Math.max(14,b.minZoom))} <a href={coverageURL} target="_blank" rel="noreferrer">{sx.googleCoverage}</a></p>
      {selected && (!continuous || selected.standard) && <p>{selected.standard?sx.excludedAreaImageryOnly:
        sx.if3dImageryMissing}</p>}
      <details open={!linked||state==='failed'||undefined}>
        <summary>{linked?sx.googleKeyConfigured:sx.connectGoogleMaps}</summary>
        {!linked && <p>{sx.noGoogleKeyLead}
          <a href={demoURL} target="_blank" rel="noreferrer">{sx.getFreeDemoKey}</a></p>}
        <p>{sx.keyStaysDevice}</p>
        <div className="ms-row">
          {!linked && <input ref={input} type="password" autoComplete="off" placeholder={sx.browserKey}
            aria-label={sx.googleMapsKey} onKeyDown={e=>{if(e.key==='Enter') link()}}/>}
          <button onClick={link}>{linked?sx.disconnect:sx.connect}</button>
        </div>
        {invalid && <p role="alert">{sx.checkKeyFormat}</p>}
        {state==='failed' && <p>{sx.google3dUnavailableCheck}</p>}
      </details>
      {zones.map((z,i)=>{
        const patch=(p:Partial<CityZone>)=>setZones(zones.map((v,k)=>i===k?{...z,...p}:v))
        return <details key={i}>
          <summary>{z.standard?sx.excludedPrefix:''}{z.label} · {z.radius} m</summary>
          <label className="ms-slider">{sx.radius}<input type="range" min="100" max="30000" step="50"
            value={z.radius} onChange={e=>patch({radius:+e.target.value})}/><b>{z.radius} m</b></label>
          {!z.standard && <label className="ms-row"><span>{sx.heightWithoutDemM}</span>
            <input type="number" min="-450" max="9000" value={z.altitude} onChange={e=>patch({altitude:Math.min(9000,Math.max(-450,+e.target.value))})}/></label>}
          <div className="ms-row"><button onClick={()=>jump(z)}>{sx.show}</button>
            <button onClick={()=>setZones(zones.filter((_,k)=>i!==k))}>{sx.removeArea}</button></div>
        </details>
      })}
    </>}
  </section>
}
