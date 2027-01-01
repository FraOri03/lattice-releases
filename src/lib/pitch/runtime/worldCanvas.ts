import {collectVolumes,type BuildingFeature,type Volume} from './worldBuildings'
import {bearing,sampleShot} from '../worldMotion'
import type { Shot, Location, WorldStyle } from '../worldPlan'
import { attributions, detailControl, type DetailOptions, type DetailState } from './worldDetail'
import { updateWorld, type EditableMap } from './worldUpdate'
import { cityLayer, type CityState } from './worldCity'
import { worldCredit, worldSpecification } from './worldStyle'

/** Narrow interface to the pinned UMD distribution. No provider SDK runs on the server. */
interface MapEvent { tile?:{state?:string}; point?: {x:number;y:number}; preventDefault?:()=>void; lngLat?: {lng: number; lat: number}; originalEvent?: Event; sourceId?: string; error?: Error }
interface GLMap extends EditableMap {
  setSourceTileLodParams(levels:number,ratio:number,source?:string):void
  on(event: string, handler: (e: MapEvent) => void): void
  once(event:string,handler:()=>void):void
  triggerRepaint():void
  resize(): void
  remove(): void
  stop(): void
  getCenter(): {lng:number;lat:number}
  getZoom(): number
  getPitch(): number
  queryTerrainElevation(point:[number,number]): number|null
  getBearing(): number
  getCanvas(): HTMLCanvasElement
  querySourceFeatures(source:string,options:{sourceLayer:string}):BuildingFeature[]
  queryRenderedFeatures(point:{x:number;y:number},options:object): {properties:{index:number}}[]
  isMoving(): boolean
  loaded(): boolean
  isSourceLoaded(id:string): boolean
  jumpTo(options:object): void
  flyTo(options:object): void
  setStyle(style:object, options?:object): void
  setTerrain(options:object|null): void
  getTerrain(): {source:string;exaggeration?:number}|null
}
interface Engine { Map: new (options: object) => GLMap }
type EngineWindow = Window & { maplibregl?: Engine }
export interface CanvasHooks {
  camera?: (s: Shot) => void
  buildings?:(model:Volume[])=>void
  pin?: (p: Location) => void
  movePin?: (i:number,p:Location) => void
  settled?: () => void
  detail?: (state:DetailState)=>void
  city?:(state:CityState)=>void
  status?: (s: 'loading'|'ready'|'partial'|'failed') => void
}
export {bearing}
export type CameraLeg={from:Shot; elapsed?:number; progress?:(t:number)=>void}
const camera = (q:Shot, offset:number) => ({
  center:[q.longitude,q.latitude], zoom:q.zoom + offset, pitch:q.pitch, bearing:q.bearing,
})

/** The relative zoom keeps the same framing on the stage, in a dialog and on a projector. */
export function worldCanvas(host: HTMLElement, style: WorldStyle, markers: Location[], connect: boolean, start: Shot, hooks: CanvasHooks = {}) {
  const win = host.ownerDocument.defaultView as EngineWindow
  const gl = win.maplibregl
  if (!gl) throw Error('MapLibre')
  const container = host.ownerDocument.createElement('div')
  container.className = 'pw-gl'
  const credit = host.ownerDocument.createElement('small')
  credit.className = 'pw-credit'
  credit.textContent = worldCredit(style)
  const optics = host.ownerDocument.createElement('div')
  optics.className='pw-optics'
  optics.style.cssText='position:absolute;inset:0;pointer-events:none;mask-image:radial-gradient(ellipse closest-side,transparent 52%,#000 121%)'
  function focus() {
    optics.hidden=style.surface!=='satellite' || !style.focus
    optics.style.maskImage='radial-gradient(ellipse closest-side,transparent '+(style.aperture*100)+'%,#000 '+(100+style.aperture*40)+'%)'
    optics.style.backdropFilter='blur('+(style.focus*5)+'px)'
  }
  focus()
  host.append(container, optics, credit)
  let current = start
  let offset = Math.log2(Math.max(100,host.clientHeight || 720) / 720)
  const initial=worldSpecification(style,markers,connect)
  let layers=initial.layers
  const map = new gl.Map({
    container, style:initial, ...camera(start,offset),
    pixelRatio:Math.max(1,Math.min(2,Math.max(1.5,win.devicePixelRatio || 1),4096/Math.max(1,host.clientWidth,host.clientHeight))),
    minZoom:-2, maxZoom:22, maxPitch:80, attributionControl:false, keyboard:false, cooperativeGestures:false,
    canvasContextAttributes:{preserveDrawingBuffer:!!hooks.camera,antialias:true},
    maxTileCacheSize:220, fadeDuration:130, centerClampedToGround:true,
    cancelPendingTileRequestsWhileZooming:false,
  })
  const mapKey=(s:WorldStyle)=>JSON.stringify({...s,focus:0,aperture:0,hd:false,cameraPath:false,pathBuildings:0})
  let last=mapKey(style), pinKey=JSON.stringify(markers)
  let frame = 0, gone = false, fault = false, manual = false, ready = false
  let problem = 0
  let detailState:DetailState='base'
  function credits() {
    credit.textContent=[worldCredit(style),attributions[detailState]].filter(Boolean).join('   /   ')
  }
  const detail=detailControl(map,s=>{
    if (gone || s===detailState) return
    detailState=s
    credits()
    hooks.detail?.(s)
  })
  let fromCity=false, cityActive=false
  const city=cityLayer(host,{
    status(state){
      const wasActive=cityActive
      cityActive=state==='google'||state==='survey'
      if(cityActive) detail.clear()
      else if(wasActive && style.surface==='satellite') sharpen(read())
      container.style.opacity=cityActive?'0':''
      optics.style.visibility=cityActive?'hidden':''
      credit.style.display=cityActive?'none':''
      hooks.city?.(state)
    },
    camera(q){
      cancel()
      manual=false
      recenter=false
      fromCity=true
      current=q
      try {
        map.stop()
        map.jumpTo(grounded(q))
        city.update(style,q,markers,connect,true)
        hooks.camera?.(q)
      } finally { fromCity=false }
    },
    altitude(q){
      const terrain=map.getTerrain()
      if(!terrain) return null
      const value=map.queryTerrainElevation([q.longitude,q.latitude])
      return value!=null && Number.isFinite(value)?value/(terrain.exaggeration||1):null
    },
    pin:hooks.pin,
  })
  let ratio=host.clientWidth/Math.max(1,host.clientHeight)
  const sharpen=(s:Shot)=>{ if(!cityActive) detail.update(style,s,ratio) }
  // Retain full detail near the camera at high pitch, decay toward the horizon.
  let raster:unknown
  const lod=()=>{
    const source=map.getSource('satellite')
    if (source && source!==raster) {
      raster=source
      map.setSourceTileLodParams(5,3.5,'satellite')
    }
  }
  map.on('styledata',lod)
  const report = (state: Parameters<NonNullable<CanvasHooks['status']>>[0]) => {
    if (!gone) hooks.status?.(state)
  }
  const read = (): Shot => ({ ...current, longitude:bearing(map.getCenter().lng), latitude:Math.min(85.051129,Math.max(-85.051129,map.getCenter().lat)),
    pitch:map.getPitch(), bearing:bearing(map.getBearing()), zoom:Math.max(0, Math.min(19, map.getZoom()-offset)) })
  // Satellite hides the main vector renderer. Its loaded planet tiles still
  // provide the same footprints as elevation without starting another map.
  let model:Volume[]=[],refreshId=0,inspect=false,dirty=true
  const needsModel=()=>inspect && !!hooks.buildings && !!style.pathBuildings
  function refreshBuildings(){
    if(gone || !needsModel() || !dirty || refreshId) return
    refreshId=win.setTimeout(()=>{
      refreshId=0
      if(gone || !needsModel() || !dirty) return
      if(frame && model.length) return
      const q=read()
      let next:Volume[]=[]
      try{
        if(q.zoom>=13 && map.getSource('planet')){
          next=collectVolumes(map.querySourceFeatures('planet',{sourceLayer:'building'}),q)
        }
      }catch{return} // The source can be between styles during a surface change.
      dirty=false
      if(!model.length && !next.length) return
      model=next
      hooks.buildings?.(model)
    },120)
  }
  const cancel = () => { win.cancelAnimationFrame(frame); frame = 0 }
  let recenter = !!style.relief
  // A fast flight may finish before the DEM arrives. Correct the target once,
  // on the first idle render with a real elevation, never after user gestures.
  const readyState = () => {
    if (gone) return
    refreshBuildings()
    if (recenter && map.getTerrain() && !manual && !frame && !map.isMoving()) {
      const height = map.queryTerrainElevation([current.longitude,current.latitude])
      if (height !== null && Number.isFinite(height)) {
        recenter=false
        map.jumpTo({...camera(current,offset),elevation:height})
      }
    }
    if (!frame && !map.isMoving()) { sharpen(read()); hooks.settled?.() }
    if (!problem && map.isSourceLoaded('planet')) {
      ready = true
      report(fault && hooks.camera ? 'partial' : 'ready')
    } else report('partial')
  }
  // Do not wait for distant tiles or the end of a flight before replacing
  // the SVG fallback. A visible base tile is enough to start the live player.
  map.on('sourcedata',e=>{
    if(e.sourceId==='planet' && e.tile?.state==='loaded'){dirty=true;refreshBuildings()}
    if (gone || ready || hooks.camera || e.tile?.state!=='loaded') return
    const base=style.surface==='satellite'?'satellite':style.surface==='elevation'?'hypsometry':'planet'
    if (e.sourceId===base) {
      ready=true
      problem=0
      report('ready')
    }
  })
  map.on('idle',readyState)
  map.on('error', (e) => {
    if (gone || e.sourceId==='focus-photo') return
    fault = true
    if (e.sourceId === 'planet' && !ready) problem++
    report(problem >= 3 ? 'failed' : 'partial')
  })
  map.on('movestart', (e) => {
    if (e.originalEvent) { cancel(); recenter=false; manual = true }
  })
  // Keep the map at native cadence. Limit React inspector updates while panning.
  let lastInspector=-Infinity
  map.on('move', () => {
    if (!fromCity && style.surface==='satellite' && (style.cityMode==='google' || style.cityMode==='survey' || style.cityMode==='auto' && style.cityZones?.length))
      city.update(style,read(),markers,connect)
    if (!manual || !hooks.camera) return
    const now=win.performance.now()
    if (now-lastInspector<32) return
    lastInspector=now
    current=read()
    hooks.camera(current)
  })
  map.on('moveend', () => {
    if(!frame && needsModel()){
      if(read().zoom<13 && model.length) dirty=true
      refreshBuildings()
    }
    if (manual) { current = read(); hooks.camera?.(current); manual = false; sharpen(current) }
  })
  let dragged = -1
  let suppressClick = false
  if (hooks.movePin) {
    // Let MapLibre pan everywhere except a direct grab of a GPS point.
    const ghost=host.ownerDocument.createElement('span')
    ghost.style.cssText='position:absolute;width:18px;height:18px;margin:-9px;pointer-events:none;border:3px solid white;border-radius:50%;box-shadow:0 2px 6px #0006;z-index:4'
    const move=(e:MapEvent)=>{
      if (dragged<0 || !e.point) return
      ghost.style.left=e.point.x+'px'
      ghost.style.top=e.point.y+'px'
    }
    const begin=(e:MapEvent)=>{
      suppressClick=false
      if (!e.point || (e.originalEvent as MouseEvent)?.button>0) return
      const hit=map.queryRenderedFeatures(e.point,{layers:['pins','pin-halo']})[0]
      if (!hit || !Number.isInteger(hit.properties.index)) return
      e.preventDefault?.()
      dragged=hit.properties.index
      ghost.style.background=style.paint.pins.color
      container.append(ghost)
      move(e)
    }
    const end=(e:MapEvent)=>{
      if (dragged<0) return
      if (e.lngLat && Math.abs(e.lngLat.lat)<=85.051129) {
        hooks.movePin?.(dragged,{longitude:bearing(e.lngLat.lng),latitude:e.lngLat.lat,label:''})
      }
      dragged=-1
      suppressClick=true
      ghost.remove()
    }
    map.on('mousedown',begin)
    map.on('mousemove',move)
    map.on('mouseup',end)
    map.on('mouseout',()=>end({}))
  }
  map.on('click', (e) => {
    if (suppressClick) { suppressClick=false; return }
    if (e.lngLat && Math.abs(e.lngLat.lat)<=85.051129) hooks.pin?.({ longitude:bearing(e.lngLat.lng),latitude:e.lngLat.lat,label:'' })
  })
  function grounded(s: Shot) {
    const target=camera(s,offset)
    const elevation=map.getTerrain() && map.queryTerrainElevation([s.longitude,s.latitude])
    return elevation!=null && Number.isFinite(elevation) ? {...target,elevation} : target
  }
  const go = (to: Shot, ms = 0, leg?:CameraLeg) => {
    manual = false
    cancel()
    map.stop()
    current = to
    sharpen(to)
    recenter = !!map.getTerrain()
    if (!ms || win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      map.jumpTo(grounded(to))
      return
    }
    if (!leg && !to.orbit) { map.flyTo({ ...camera(to,offset), duration:ms, essential:false }); return }
    // An ordinary bearing transition chooses the short arc and loses a full turn.
    const from=leg?.from ?? read(), time=win.performance.now()-(leg?.elapsed ?? 0)
    // An orbit holds one GPS position. Read the DEM once, then refine at rest.
    const fixed=from.longitude===to.longitude && from.latitude===to.latitude
    const base=fixed ? grounded(to) : null
    const tick = (now:number) => {
      if (gone) return
      const t = Math.min(1, Math.max(0, (now-time)/ms))
      const sample=sampleShot(from,to,t)
      if (t===1 || to.ease!=='hold') map.jumpTo(base ? {...base,...camera(sample,offset)} : grounded(sample))
      leg?.progress?.(t)
      frame = t<1 ? win.requestAnimationFrame(tick) : 0
    }
    frame = win.requestAnimationFrame(tick)
  }
  // A frame of a leg, for a timeline's playhead (after 43): the camera where the
  // flight would be, without flying; detail refreshes once the playhead rests.
  let rest=0
  const pose = (to: Shot) => {
    manual = false
    cancel()
    map.stop()
    current = to
    map.jumpTo(grounded(to))
    win.clearTimeout(rest)
    rest = win.setTimeout(() => { if (!gone) sharpen(current) },180)
  }
  const resize = () => {
    if (!host.clientHeight || gone) return
    ratio=host.clientWidth/host.clientHeight
    const next = Math.log2(Math.max(100,host.clientHeight)/720)
    map.resize()
    if (Math.abs(next-offset)>.001) { offset=next; if(!frame) go(current) }
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  const timeout = win.setTimeout(() => { if (!ready) report('failed') },18000)
  const watch = win.setInterval(() => { if (!host.isConnected) dispose() },1000)
  function dispose() {
    if (gone) return
    gone = true
    cancel()
    win.clearTimeout(rest)
    win.clearTimeout(refreshId)
    win.clearInterval(watch)
    win.clearTimeout(timeout)
    observer.disconnect()
    city.dispose()
    detail.clear()
    map.remove()
    optics.remove()
    container.remove()
    credit.remove()
  }
  return {
    go, pose, read, dispose,
    inspectBuildings(enabled:boolean){
      inspect=enabled
      if(enabled) refreshBuildings()
      else {win.clearTimeout(refreshId);refreshId=0}
    },
    cityKey(value:string) {
      city.configure(value)
      city.update(style,read(),markers,connect)
    },
    configure(options:DetailOptions) { detail.configure(options); sharpen(current) },
    stop() { cancel(); manual=false; map.stop(); current=read(); return current },
    style(next: WorldStyle, pins: Location[], line: boolean) {
      const key=style===next?last:mapKey(next)
      const points=markers===pins?pinKey:JSON.stringify(pins)
      const changed=key!==last, dataChanged=pinKey!==points || connect!==line
      const previous=style
      style=next
      if(!previous.pathBuildings && style.pathBuildings) refreshBuildings()
      if(previous.focus!==next.focus || previous.aperture!==next.aperture || previous.surface!==next.surface) focus()
      if(!changed && !dataChanged) { if(previous.hd!==next.hd) sharpen(current); return }
      last=key
      pinKey=points
      markers=pins
      connect=line
      city.update(style,read(),markers,connect,fromCity)
      let updated=null
      try { updated=updateWorld(map,previous,next,layers,changed,pins,line,dataChanged) }
      catch { /* A style may have been replaced while loading. Reconcile from the plan below. */ }
      if(updated){
        layers=updated
        if(previous.satellite!==next.satellite || previous.hd!==next.hd) sharpen(current)
        return
      }
      fault=false
      problem=0
      credits()
      detail.detach()
      const prevTerrain = map.getTerrain()
      recenter=!!next.relief && (!prevTerrain || next.relief!==prevTerrain.exaggeration || recenter)
      if (prevTerrain && !next.relief) map.setTerrain(null)
      const spec=worldSpecification(next,pins,line)
      layers=spec.layers
      try { map.setStyle(spec,{diff:true}) }
      catch { map.setStyle(spec,{diff:false}) }
      sharpen(current)
    },
    async snapshot():Promise<Blob|null> {
      // Only a composited still is persisted. Never store provider tiles in the deck.
      const hadPhoto=!!map.getLayer('focus-photo')
      detail.pause(true)
      try {
        // Wait for a fresh buffer without the live-only imagery.
        if (hadPhoto) {
          const redrawn=await new Promise<boolean>(resolve=>{
            const limit=win.setTimeout(()=>resolve(false),1500)
            map.once('render',()=>{ win.clearTimeout(limit); resolve(true) })
            map.triggerRepaint()
          })
          if (!redrawn) return null
        }
        return await still()
      } finally { if (!gone) detail.pause(false) }
    },
  }
  async function still():Promise<Blob|null> {
      const until = Date.now() + 4000
      while (!gone && !problem && (!map.loaded() || map.isMoving() || (recenter && map.getTerrain())) && Date.now()<until)
        await new Promise((resolve) => win.setTimeout(resolve,80))
      if (gone || !map.loaded() || map.isMoving() || !map.isSourceLoaded('planet') || problem) return null
      const frame=map.getCanvas()
      if (optics.hidden) return new Promise(resolve=>frame.toBlob(resolve,'image/webp',.94))
      const poster=host.ownerDocument.createElement('canvas')
      const w=poster.width=frame.width, h=poster.height=frame.height
      const ctx=poster.getContext('2d')!
      ctx.filter='blur('+(style.focus*5*w/Math.max(1,host.clientWidth))+'px)'
      ctx.drawImage(frame,0,0)
      ctx.filter='none'
      ctx.globalCompositeOperation='destination-in'
      ctx.scale(w/2,h/2)
      const fade=ctx.createRadialGradient(1,1,style.aperture,1,1,1+style.aperture*.4)
      fade.addColorStop(0,'transparent')
      fade.addColorStop(1,'black')
      ctx.fillStyle=fade
      ctx.fillRect(0,0,2,2)
      ctx.globalCompositeOperation='destination-over'
      ctx.drawImage(frame,0,0,2,2)
      return new Promise(resolve=>poster.toBlob(resolve,'image/webp',.94))
  }
}
export type WorldCanvas = ReturnType<typeof worldCanvas>
