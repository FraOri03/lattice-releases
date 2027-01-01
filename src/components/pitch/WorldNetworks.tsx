import { useLocale } from '@/lib/i18n'
import {activeNetworks, highlight, lines} from '@/lib/pitch/infrastructure'
import {networks, type Highlight, type Network, type WorldStyle} from '@/lib/pitch/worldPlan'
import { studioCopy } from '@/lib/i18n/pitchStudioMessages'

export default function WorldNetworks({style,paint}:{style:WorldStyle;paint:(change:Partial<WorldStyle>)=>void}) {
  const language=useLocale()
  const sx = studioCopy[language]
  const titles=sx.networkGroups
  const names:Record<Network,string>={
    motorway:sx.motorwaysTrunks,arterial:sx.mainRoads,
    local:sx.localRoads,railway:sx.railways,metro:sx.subwayLightRail,
    tram:'Tram',bus:sx.busLanes,cycle:sx.cycleways,trail:sx.trailsTracks,
    lifts:sx.liftsFuniculars,ferry:sx.ferries,airport:sx.airfields,
    bridge:sx.bridgesPiers,tunnel:sx.tunnels,station:sx.stationsStops,
    port:sx.ports,
  }
  const enabled=activeNetworks(style)
  const set=(k:Network,value:Highlight)=>paint({infrastructure:{...style.infrastructure,[k]:{...style.infrastructure[k],...value}}})
  function preset(keys:readonly Network[]){
    paint({roadQuery:'',infrastructure:Object.fromEntries(networks.map(k=>[k,{...style.infrastructure[k],enabled:keys.includes(k)}]))})
  }
  return <fieldset className="pw-net">
    <h3>{sx.infrastructure} <small>{enabled.length} / {networks.length}</small></h3>
    <div className="pn-presets">
      <button onClick={()=>preset(['motorway','arterial','railway','metro','station'])}>{sx.mobility}</button>
      <button onClick={()=>preset(['lifts','trail','cycle'])}>{sx.mountain}</button>
      <button onClick={()=>preset(networks)}>{sx.all}</button>
      <button onClick={()=>preset([])}>{sx.none}</button>
    </div>
    <div className="ms-row">
      <input className="field" placeholder={sx.roadNameRefE} aria-label={sx.highlightRoad}
        value={style.roadQuery} maxLength={80} onChange={e=>paint({roadQuery:e.target.value})}/>
      <input type="color" aria-label={sx.matchColor} value={style.roadAccent} onChange={e=>paint({roadAccent:e.target.value})}/>
    </div>
    <label className="ms-slider">{sx.backgroundRoads}
      <input type="range" min={0} max={100} value={Math.round(style.context*100)} onChange={e=>paint({context:+e.target.value/100})}/>
      <b>{Math.round(style.context*100)}%</b>
    </label>
    <p>{sx.combineNetworksIsolateOne}</p>
    {titles.map((title,i)=><section key={title}>
      <h3>{title}</h3>
      {networks.filter(k=>lines[k].group===i).map(k=>{
        const item=highlight(style,k)
        return <div key={k} className="pn-line">
          <div className="ms-row">
            <label><input type="checkbox" checked={!!item.enabled} onChange={e=>set(k,{enabled:e.target.checked})}/>{names[k]}</label>
            <input type="color" aria-label={names[k]} value={item.color} onChange={e=>set(k,{color:e.target.value,enabled:true})}/>
            <button aria-pressed={enabled.length===1 && !!item.enabled} onClick={()=>preset([k])}>{sx.solo}</button>
          </div>
          {item.enabled && <div className="ms-row pn-edit">
            <input type="range" min={.5} max={12} step={.5} aria-label={sx.widthPrefix+names[k]} value={item.width}
              onChange={e=>set(k,{width:+e.target.value})}/>
            <b>{item.width} px</b>
            {!item.points && <button aria-pressed={!!item.dashed} aria-label={sx.dashPrefix+names[k]} onClick={()=>set(k,{dashed:!item.dashed})}>┄</button>}
          </div>}
        </div>
      })}
    </section>)}
  </fieldset>
}
