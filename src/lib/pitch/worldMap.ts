import type { MapComponent, MapStop } from './model.js'
import { readGPS, validBounds } from './geo.js'
import { emptyPlan, readPlan, initialShot, type Shot, type WorldPlan } from './worldPlan.js'

const timing=(s:Shot|MapStop)=>({
  ...(s.duration!==undefined?{duration:s.duration}:{}),...(s.ease?{ease:s.ease}:{}),
})
export const toShot = (s: MapStop): Shot => ({
  ...timing(s), ...(s.surface ? {surface:s.surface} : {}), longitude:s.x, latitude:s.y, zoom:s.zoom, pitch:s.tilt ?? 0, bearing:((s.heading ?? 0)+540)%360-180, label:s.label, orbit:!!s.orbit,
})
export const fromShot = (s: Shot): MapStop => ({
  ...timing(s), ...(s.surface ? {surface:s.surface} : {}), x:s.longitude, y:s.latitude, zoom:s.zoom, tilt:s.pitch, heading:(s.bearing+360)%360, label:s.label, orbit:s.orbit,
})
export function planFromMap(m: MapComponent): WorldPlan {
  const plan = emptyPlan()
  if (m.kind !== 'globe') return plan
  return { ...plan, style:m.world ?? plan.style, markers:m.markers.map((p) => ({ longitude:p.x, latitude:p.y, label:p.label })),
    stops:m.stops.length ? m.stops.map((s) => m.world ? toShot(s) : { ...toShot(s), zoom:Math.max(0,Math.log2(s.zoom)+1),pitch:Math.min(80,s.tilt??0) }) : [initialShot],
    automatic:m.worldAuto ?? true, seconds:m.worldSeconds ?? 3 }
}
/** Map a bounded terrain's UV coordinates back to physical GPS positions.
 * Its perspective differs from Mercator, so the zoom is an estimate based on width. */
export function planFromTerrain(m:MapComponent):WorldPlan|null {
  const b=m.bounds
  if (!validBounds(b) || b.north>85.051129 || b.south< -85.051129 ||
    !m.stops.length || m.stops.length>60 || m.markers.length>250) return null
  const gps=(point:{x:number;y:number;label:string})=>{
    const p=readGPS(b,point)
    return {longitude:p.x,latitude:p.y,label:point.label.slice(0,100)}
  }
  const span=b.east-b.west
  const pixelWidth=720*m.w/Math.max(1,m.h)
  return readPlan({
    style:{surface:'elevation',theme:'midnight',relief:1.35,pinHeight:150,
      paint:{route:{visible:!!m.routeFromMarkers},roads:{opacity:.35},text:{visible:false},pins:{color:'#ffad43'}}},
    markers:m.markers.map(gps),
    stops:m.stops.map(s=>({
      ...gps(s), zoom:Math.max(0,Math.min(19,Math.log2(360*pixelWidth*s.zoom/(512*span)))),
      pitch:Math.max(0,Math.min(80,90-(s.tilt??45))),bearing:((s.heading??0)+540)%360-180,orbit:!!s.orbit,
    })),
  })
}
export function planPatch(p: WorldPlan): Partial<MapComponent> {
  return { kind:'globe', world:p.style, markers:p.markers.map((m) => ({ x:m.longitude, y:m.latitude, label:m.label })),
    stops:p.stops.map(fromShot), stop:0, revealed:undefined, route:[], grid:false, land:true,
    bounds:undefined,elevation:undefined,look:undefined,contours:undefined,
    imageAssetId:undefined, heightAssetId:undefined, layers:[], routeFromMarkers:true,
    oceanColor:p.style.paint.water.color, landColor:p.style.paint.land.color, interactive:true, worldLive:true, worldSeconds:p.seconds, worldAuto:p.automatic }
}
