import {volumeHeight,volumeBase} from './worldBuildings'
import { hasOverlay, infrastructureLayers } from '../infrastructure'
import type { Location, WorldStyle, WorldLayer } from '../worldPlan'

export const worldAttribution = 'OpenFreeMap · © OpenMapTiles · © OpenStreetMap contributors'
export const satelliteAttribution = 'EOxCloudless · https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016) · CC BY 4.0'
export function worldCredit(s: WorldStyle) {
  return [worldAttribution, s.surface==='satellite' ? satelliteAttribution : '', s.relief || s.surface==='elevation' ? 'Elevation © Mapzen · USGS · SRTM' : ''].filter(Boolean).join('   /   ')
}

/** Physical GPS beacons in meters. Longitude spacing contracts with latitude. */
function beacon(p: Location, height: number) {
  const d = height / (14 * 111320)
  const dx = d / Math.cos(p.latitude * Math.PI / 180)
  const ring = Array.from({length:12},(_,i) => [
    p.longitude + dx * Math.cos(i*Math.PI/6),
    Math.max(-85.051129, Math.min(85.051129, p.latitude + d*Math.sin(i*Math.PI/6))),
  ])
  ring.push(ring[0])
  return { type:'Feature', properties:{}, geometry:{type:'Polygon',coordinates:[ring]} }
}

/** Split the polyline at the date line instead of drawing a detour across the world. */
export function routeSegments(points:Location[]) {
  const segments:number[][][]=[]
  let path:number[][]=[]
  for (const p of points) {
    const prev=path.at(-1)
    if (prev && Math.abs(prev[0]-p.longitude)>180) {
      const edge=prev[0]>0?180:-180
      const dx=p.longitude + 2*edge - prev[0]
      const lat=dx ? prev[1]+(p.latitude-prev[1])*(edge-prev[0])/dx : prev[1]
      path.push([edge,lat])
      segments.push(path)
      path=[[-edge,lat]]
    }
    path.push([p.longitude,p.latitude])
  }
  if (path.length>1) segments.push(path)
  return segments
}

// Corno360 uses the same blue ramp from sea level to 2400 m. Interpolate
// between real DEM heights, with a thin brighter isoline every 100 m.
export function heightRamp(low:string, high:string) {
  function mix(a:string,b:string,f:number) {
    return '#' + [1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-f) +
      parseInt(b.slice(i,i+2),16)*f).toString(16).padStart(2,'0')).join('')
  }
  const ramp:unknown[]=['interpolate',['linear'],['elevation'],0,low]
  for (let h=100; h<=3000; h+=100) {
    const tone=mix(low,high,Math.min(1,h/2400))
    ramp.push(h-6,tone,h,mix(tone,'#b3eeff',h%500===0?.37:.16),h+6,tone)
  }
  ramp.push(5000,mix(high,'#eefaff',.6),8800,'#eefaff')
  return ramp
}

export function markerSources(s:WorldStyle, markers:Location[], connect:boolean) {
  const sources:Record<string,{type:string;data:object;tolerance?:number;maxzoom?:number}>={
    points: { type: 'geojson', data: { type: 'FeatureCollection', features: markers.map((p,i) => ({
      type: 'Feature', properties: { index:i, label: p.label || String(i + 1) },
      geometry: { type: 'Point', coordinates: [p.longitude,p.latitude] },
    })) } },
    path: { type: 'geojson', data: { type: 'FeatureCollection', features: connect && markers.length > 1 ? [{
      type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: routeSegments(markers) },
    }] : [] } },
  }
  if (s.pinHeight) sources.beacons = {
    type:'geojson', data:{type:'FeatureCollection',features:markers.map(p=>beacon(p,s.pinHeight))},
    tolerance:0, maxzoom:19,
  }
  return sources
}

/** Keep all data endpoints in code. Neither user styles nor AI plans contain URLs. */
export function worldSpecification(s: WorldStyle, markers: Location[], connect: boolean) {
  const sources: Record<string, object> = {
    planet: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    ...markerSources(s,markers,connect),
  }
  const photo = s.surface==='satellite' && s.satellite>0
  if (photo) sources.satellite = {
    type: 'raster', tileSize: 256, minzoom: 0, maxzoom: 14,
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
  }
  const elevation = {
    type: 'raster-dem', tileSize: 256, encoding: 'terrarium', maxzoom: 14,
    tiles: ['https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'],
  }
  if (s.relief > 0) sources.dem = elevation
  if (s.surface==='elevation') sources.hypsometry = { ...elevation }
  const p = s.paint
  const context=hasOverlay(s)?s.context:photo && s.cityMode!=='standard'?.18:1
  const layers: Record<string, unknown>[] = []
  function add(id: string, key: WorldLayer, type: string, sourceLayer: string, paint: object, extra: Record<string, unknown> = {}) {
    const l = p[key]
    layers.push({
      id, type, minzoom: l.minZoom, ...(sourceLayer ? { source: 'planet', 'source-layer': sourceLayer } : {}),
      ...extra, layout: { ...extra.layout as object, visibility: l.visible ? 'visible' : 'none' },
      paint: { [type + '-color']: l.color, [type + '-opacity']: l.opacity, ...paint },
    })
  }
  add('land','land','background','',{})
  add('fields','green','fill','landcover',{})
  add('parks','green','fill','park',{})
  if (s.surface==='elevation') {
    layers.push({id:'hypsometry',type:'color-relief',source:'hypsometry',
      paint:{'color-relief-color':heightRamp(s.low,s.high)}},
    {id:'shading',type:'hillshade',source:'hypsometry',paint:{
      'hillshade-exaggeration':.68,'hillshade-shadow-color':'#020d1e',
      'hillshade-highlight-color':'#bdeeff','hillshade-accent-color':'#162936',
      'hillshade-illumination-anchor':'map','hillshade-illumination-direction':315,
    }})
  }
  add('water','water','fill','water',{})
  add('rivers','water','line','waterway', { 'line-opacity':p.water.opacity*(s.surface==='elevation'?.21:1), 'line-width': ['interpolate',['linear'],['zoom'],6,.5,16,3] }, { minzoom: Math.max(6,p.water.minZoom) })
  if (photo) layers.push({ id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-opacity': s.satellite, 'raster-fade-duration': 210, 'raster-contrast': -.015, 'raster-brightness-min':.075, 'raster-saturation':.08 } })
  add('borders','borders','line','boundary', { 'line-dasharray': [3,2], 'line-width': ['interpolate',['linear'],['zoom'],1,.6,6,1.3] }, { filter: ['<=','admin_level',2] })
  add('roads','roads','line','transportation', {
    'line-opacity':p.roads.opacity*context,
    'line-width': ['interpolate',['exponential',1.45],['zoom'],5,.6*s.roadWidth,11,1.3*s.roadWidth,16,5*s.roadWidth,19,15*s.roadWidth],
  }, { filter: ['!in','class','rail','transit','ferry','aerialway'], layout: { 'line-cap': 'round', 'line-join':'round' } })
  add('rail','rail','line','transportation', { 'line-opacity':p.rail.opacity*context, 'line-dasharray':[4,2], 'line-width': ['interpolate',['linear'],['zoom'],7,.85,16,3] },
    { filter: ['in','class','rail','transit'] })
  // OMT marks parent shells with hide_3d when parts provide the real outline.
  const height=volumeHeight,base=volumeBase
  const useHeight=['>',height,base]
  // In streaming modes the survey provider owns every building. Even while
  // loading or offline the photographic base must never grow invented volumes.
  const imageOnly=s.surface==='satellite' && s.cityMode!=='standard'
  const facade=s.sourceColors?['to-color',['get','colour'],['get','building:colour'],p.buildings.color]:p.buildings.color
  if (!imageOnly && s.buildings!=='height') {
    add('footprints','buildings','fill','building',{'fill-color':facade,'fill-outline-color':p.land.color},
      s.buildings==='footprint'?{}:{filter:['all',['!=',['get','hide_3d'],true],['!',useHeight]]})
  }
  if(!imageOnly && s.buildings!=='footprint') add('buildings','buildings','fill-extrusion','building', {
    'fill-extrusion-opacity':p.buildings.opacity,
    'fill-extrusion-height':height,'fill-extrusion-base':base,'fill-extrusion-color':facade,
    'fill-extrusion-vertical-gradient':true,
  },{filter:['all',['!=',['get','hide_3d'],true],useHeight]})
  layers.push(...infrastructureLayers(s))
  add('route','route','line','', { 'line-width': s.routeWidth }, { source:'path', layout:{ 'line-cap':'round','line-join':'round' } })
  if (s.pinHeight) add('beacons','pins','fill-extrusion','',{
    'fill-extrusion-height':s.pinHeight,'fill-extrusion-base':0,'fill-extrusion-vertical-gradient':true,
  },{source:'beacons',minzoom:Math.max(p.pins.minZoom,10)})
  const font = ['Noto Sans Regular']
  const halo = { 'text-halo-color': p.land.color, 'text-halo-width': 1.5 }
  const label = ['coalesce',['get','name:it'],['get','name:latin'],['get','name']]
  const labels = (id: string, source: string, minzoom: number, layout: object) => {
    layers.push({ id, type:'symbol', source:'planet', 'source-layer':source, minzoom:Math.max(p.text.minZoom,minzoom),
      layout:{ 'text-field':label,'text-font':font,'text-size':s.fontSize, visibility:(s.surface==='satellite'?s.satelliteLabels:p.text.visible)?'visible':'none', ...layout },
      paint:{ 'text-color':p.text.color,'text-opacity':p.text.opacity*(id==='street-names' && !photo?context:1),...halo } })
  }
  labels('street-names','transportation_name',13,{ 'symbol-placement':'line','text-size':s.fontSize*.8 })
  labels('places','place',0,{ 'text-size':['interpolate',['linear'],['zoom'],0,s.fontSize*.8,10,s.fontSize*1.14],
    'symbol-sort-key':['coalesce',['get','rank'],10] })
  add('pin-halo','pins','circle','', { 'circle-radius':12,'circle-opacity':.23*p.pins.opacity }, {source:'points'})
  add('pins','pins','circle','', { 'circle-radius':6,'circle-stroke-width':2,'circle-stroke-color':'#ffffff','circle-stroke-opacity':p.pins.opacity }, {source:'points'})
  layers.push({id:'pin-labels', type:'symbol',source:'points',minzoom:p.pins.minZoom,
    layout:{ 'text-field':['get','label'],'text-font':font,'text-size':s.fontSize+2,'text-anchor':'bottom',
      'text-offset':s.pinHeight ? [0,-1.7] : [0,-.8], 'text-allow-overlap':false, visibility:p.pins.visible && p.text.visible?'visible':'none' },
    paint:{'text-color':p.text.color,'text-opacity':p.pins.opacity,...halo}})
  return {
    version:8, sources, layers, transition:{duration:100,delay:0}, glyphs:'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    projection:{type:s.globe?'globe':'mercator'},
    ...(s.relief ? {terrain:{source:'dem',exaggeration:s.relief}} : {}),
  }
}
