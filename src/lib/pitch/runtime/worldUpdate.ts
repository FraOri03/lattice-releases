import type { Location, WorldStyle } from '../worldPlan'
import { markerSources, worldSpecification } from './worldStyle'
import type { DetailMap } from './worldDetail'

export interface EditableMap extends DetailMap {
  setLayoutProperty(id:string,key:string,value:unknown):void
  setFilter(id:string,value:unknown):void
  setLayerZoomRange(id:string,min:number,max:number):void
}

type Layer=Record<string,unknown>
const equal=(a:unknown,b:unknown)=>a===b || (typeof a==='object' && typeof b==='object' && JSON.stringify(a)===JSON.stringify(b))

// The live satellite inset belongs to the canvas, not the serializable style.
// Retain it when changing paint, layout, transport categories or marker data.
function updateLayers(map:EditableMap,previous:Layer[],next:Layer[]) {
  const old=new Map(previous.map(l=>[l.id,l]))
  const keep=new Set(next.map(l=>l.id))
  for(const l of previous) if(!keep.has(l.id)) map.removeLayer(String(l.id))
  // Shared layers keep their relative order. Work backwards so new siblings
  // always have an existing anchor, including pairs of line and casing.
  for(let i=next.length-1;i>=0;i--){
    const layer=next[i], id=String(layer.id), before=old.get(id)
    if(!before){
      map.addLayer(layer,String(next[i+1].id))
      continue
    }
    for(const kind of ['paint','layout'] as const){
      const a=(before[kind] ?? {}) as Layer, b=(layer[kind] ?? {}) as Layer
      for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
        if(equal(a[key],b[key])) continue
        if(kind==='paint') map.setPaintProperty(id,key,b[key]??null)
        else map.setLayoutProperty(id,key,b[key]??null)
      }
    }
    if(!equal(before.filter,layer.filter)) map.setFilter(id,layer.filter??null)
    if(before.minzoom!==layer.minzoom) map.setLayerZoomRange(id,Number(layer.minzoom??0),24)
  }
}

export function updateWorld(map:EditableMap,previous:WorldStyle,next:WorldStyle,layers:Layer[],
  styleChanged:boolean,markers:Location[],connect:boolean,dataChanged:boolean) {
  if(previous.surface!==next.surface || previous.globe!==next.globe || previous.relief!==next.relief ||
    !!previous.pinHeight!==!!next.pinHeight || !map.getLayer('land')) return null
  if(dataChanged || previous.pinHeight!==next.pinHeight){
    const sources=markerSources(next,markers,connect)
    for(const [id,source] of Object.entries(sources)){
      if(!dataChanged && id!=='beacons') continue
      const live=map.getSource(id) as {setData?:(data:object)=>void}|undefined
      if(!live?.setData) return null
      live.setData(source.data)
    }
  }
  if(!styleChanged) return layers
  const fresh=worldSpecification(next,[],false).layers
  updateLayers(map,layers,fresh)
  return fresh
}
