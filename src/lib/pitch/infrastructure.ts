import { networks, type Network, type WorldStyle } from './worldPlan'

type NetworkLine = { group:number; color:string; width:number; filter:unknown[]; source?:string; points?:boolean; dashed?:boolean }
const classes=(...values:string[])=>['in','class',...values]
const sub=(...values:string[])=>['in','subclass',...values]
export const lines:Record<Network,NetworkLine>={
  motorway:{group:0,color:'#ff8d35',width:4,filter:classes('motorway','trunk')},
  arterial:{group:0,color:'#ffd36a',width:3,filter:classes('primary','secondary','tertiary')},
  local:{group:0,color:'#f6f2df',width:1.5,filter:classes('minor','service','raceway')},
  railway:{group:1,color:'#ff655c',width:4,filter:['all',classes('rail','transit'),['!in','subclass','tram','subway','light_rail','monorail','funicular']]},
  metro:{group:1,color:'#ae85ff',width:3.5,filter:sub('subway','light_rail','monorail')},
  tram:{group:1,color:'#00d8cd',width:2.5,filter:sub('tram')},
  bus:{group:1,color:'#ffbd2c',width:3,filter:classes('busway','bus_guideway')},
  cycle:{group:2,color:'#82ef72',width:2.5,filter:['any',sub('cycleway'),['==','bicycle','designated']]},
  trail:{group:2,color:'#ffce69',width:2.5,dashed:true,filter:['all',classes('path','track'),['!=','subclass','cycleway']]},
  lifts:{group:2,color:'#69ecff',width:3,filter:['any',classes('aerialway'),sub('funicular')]},
  ferry:{group:3,color:'#42caff',width:3,dashed:true,filter:classes('ferry')},
  airport:{group:3,color:'#dfb4ff',width:4,filter:classes('runway','taxiway','apron','helipad','aerodrome'),source:'aeroway'},
  bridge:{group:3,color:'#fc9f72',width:3,filter:['any',['==','brunnel','bridge'],classes('bridge','pier')]},
  tunnel:{group:3,color:'#d5c6fd',width:3,dashed:true,filter:['==','brunnel','tunnel']},
  station:{group:1,color:'#fff6d8',width:5,filter:['any',classes('railway'),sub('station','halt','bus_station','subway_entrance','tram_stop')],source:'poi',points:true},
  port:{group:3,color:'#66e1ef',width:5,filter:['any',classes('harbor','harbour'),sub('ferry_terminal','marina')],source:'poi',points:true},
}
export const highlight=(style:WorldStyle,key:Network)=>({...lines[key],...style.infrastructure[key]})
export const activeNetworks=(style:WorldStyle)=>networks.filter(k=>style.infrastructure[k]?.enabled)
export const hasOverlay=(style:WorldStyle)=>activeNetworks(style).length>0 || !!style.roadQuery.trim()

/** Draw overlays independently of the muted base. A thin contrasting casing keeps
 * the route readable on snow, imagery and dark terrain. Disabled groups cost no layers. */
export function infrastructureLayers(style:WorldStyle) {
  const layers:Record<string,unknown>[]=[]
  const draw=(name:string,config:NetworkLine)=>{
    const {color,width,filter,source='transportation',points,dashed}=config
    const base={source:'planet','source-layer':source,filter}
    const id='infra-'+name
    const rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16))
    const outline=rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>105?'#0c1827':'#ffffff'
    if (points) {
      layers.push({...base,id,type:'circle',paint:{'circle-color':color,'circle-radius':width,
        'circle-stroke-width':1.6,'circle-stroke-color':outline}})
      return
    }
    const line={...base,type:'line',layout:{'line-cap':dashed?'butt':'round','line-join':'round'}}
    const stroke=(extra:number)=>['interpolate',['linear'],['zoom'],3,width*.44+extra*.45,11,width+extra,18,width*1.65+extra]
    layers.push({...line,id:id+'-edge',paint:{'line-color':outline,'line-width':stroke(2.4),'line-opacity':.78}},
      {...line,id,paint:{'line-color':color,'line-width':stroke(0),...(dashed?{'line-dasharray':[2,1.3]}:{})}})
  }
  for(const key of activeNetworks(style)) draw(key,highlight(style,key))
  const query=style.roadQuery.trim().toLowerCase()
  if(query) draw('name',{group:0,color:style.roadAccent,width:4,source:'transportation_name',
    filter:['>=',['index-of',query,['downcase',['concat',['coalesce',['get','name'],''],' ',['coalesce',['get','ref'],'']]]],0]})
  return layers
}
