import { rangeScale as distance,verticalFov } from '../worldFlight'
import type { CityZone, Location, Shot, WorldStyle } from '../worldPlan'
import { inSurvey, surveyLayer, type SurveyState } from './worldSurvey'
import { bearing } from '../worldMotion'

export type CityState=SurveyState|'standard'|'image'|'outside'|'key'|'loading'|'google'|'failed'
export const demoURL='https://developers.google.com/maps/documentation/javascript/demo-key'
export const coverageURL='https://developers.google.com/maps/documentation/javascript/3d/coverage?hl=it'
export const bologna:CityZone={label:'Bologna · Centro',latitude:44.48896,longitude:11.34265,radius:1200,altitude:70}
const radians=Math.PI/180
import { cityKey, validBrowserKey } from './cityKey'

export { cityKey, validBrowserKey }

export function areaAt(s:WorldStyle,q:Shot):CityZone|undefined {
  // A loaded Google terrain scene can still be flat. Only use areas explicitly
  // enabled in the editor, and use the smallest one in case of overlap.
  let found:CityZone|undefined
  for(const z of s.cityZones??[]){
    if(found && (found.radius<z.radius || found.radius===z.radius && !z.standard)) continue
    const dy=(q.latitude-z.latitude)*radians/2
    const dx=bearing(q.longitude-z.longitude)*radians/2
    const h=Math.sin(dy)**2+Math.cos(q.latitude*radians)*Math.cos(z.latitude*radians)*Math.sin(dx)**2
    if(h<=Math.sin(z.radius/12742000)**2) found=z
  }
  return found
}

const globe={altitude:undefined}
type Target={altitude?:number}
export function cityZone(s:WorldStyle,q:Shot):Target|undefined {
  const b=s.paint.buildings
  if(s.surface!=='satellite'||!s.satellite||!b.visible||!b.opacity||s.buildings==='footprint') return
  if(s.cityMode!=='google' && (s.cityMode!=='auto' || q.zoom<Math.max(14,b.minZoom))) return
  const area=areaAt(s,q)
  if(area?.standard) return
  // Continuous mode keeps the same viewer across zoom thresholds and city boundaries.
  return area ?? (s.cityMode==='google'?globe:undefined)
}


export function cityCamera(q:Shot,altitude?:number) {
  return {center:{lat:q.latitude,lng:q.longitude,...(altitude==null?{}:{altitude})},range:distance(q.latitude)/2**q.zoom,
    heading:(q.bearing+360)%360,tilt:q.pitch}
}
type Pose=ReturnType<typeof cityCamera>
export function fromCityCamera(q:Shot,pose:Pose):Shot|null {
  const {center,range,heading,tilt}=pose
  if(!center || ![center.lat,center.lng,range,heading,tilt].every(Number.isFinite) || range<=0) return null
  return {...q,latitude:Math.max(-85,Math.min(85,center.lat)),longitude:bearing(center.lng),
    zoom:Math.max(0,Math.min(19,Math.log2(distance(center.lat)/range))),bearing:bearing(heading),pitch:Math.max(0,Math.min(80,tilt))}
}

type Scene=HTMLElement & Pose & {mode:string}
export interface CityLibrary {
  Map3DElement:new(options:object)=>Scene
  Marker3DElement:new(options:object)=>HTMLElement
  Polyline3DElement:new(options:object)=>HTMLElement
}
type GoogleWindow=Window & {
  google?:{maps?:{importLibrary?:(name:string)=>Promise<CityLibrary>}}
  __pitchCityReady?:()=>void
}
const pending=new WeakMap<Window,{key:string;promise:Promise<CityLibrary>}>()
export function googleCityLibrary(win:GoogleWindow,key:string):Promise<CityLibrary>{
  const loaded=pending.get(win)
  if(loaded) return loaded.key===key ? loaded.promise : Promise.reject(Error('Reload to change Google project'))
  if(!validBrowserKey(key) || win.google?.maps?.importLibrary) return Promise.reject(Error('Google configuration'))
  const promise=new Promise<CityLibrary>((resolve,reject)=>{
    const script=win.document.createElement('script')
    const done=()=>{
      win.clearTimeout(timeout)
      script.remove()
      delete win.__pitchCityReady
    }
    const fail=()=>{done();reject(Error('Google Maps unavailable'))}
    const timeout=win.setTimeout(fail,15000)
    win.__pitchCityReady=()=>{
      const maps=win.google?.maps
      if(!maps?.importLibrary) {fail();return}
      done()
      resolve(maps.importLibrary('maps3d'))
    }
    script.async=true
    script.referrerPolicy='strict-origin-when-cross-origin'
    script.onerror=fail
    script.src='https://maps.googleapis.com/maps/api/js?v=weekly&loading=async&callback=__pitchCityReady&key='+encodeURIComponent(key)
    win.document.head.append(script)
  })
  pending.set(win,{key,promise})
  void promise.catch(()=>pending.delete(win))
  return promise
}

interface Hooks {
  status:(state:CityState)=>void
  camera:(q:Shot)=>void
  pin?:(p:Location)=>void
  altitude:(q:Shot)=>number|null
}
interface View {q:Shot;s:WorldStyle;markers:Location[];connect:boolean;zone:Target}
export function cityLayer(host:HTMLElement,hooks:Hooks,load=googleCityLibrary){
  const win=host.ownerDocument.defaultView!
  let key='',state:CityState='standard',gone=false
  let survey:ReturnType<typeof surveyLayer>|undefined
  let view:View|undefined, scene:Scene|undefined, lib:CityLibrary|undefined
  let request=0, timer=0, raf=0, interactive=false,failed=false,attempting=false
  let overlayKey='', overlays:HTMLElement[]=[]
  const status=(next:CityState)=>{
    if(next===state || gone) return
    state=next
    hooks.status(next)
  }
  function remove(){
    if(!attempting && !scene) return
    ++request
    win.clearTimeout(timer)
    win.cancelAnimationFrame(raf)
    raf=0
    attempting=interactive=false
    scene?.remove()
    scene=undefined
    overlays=[]
    overlayKey=''
  }
  function overlaysFor(v:View) {
    // An unsupported marker or line must never tear down a working 3D viewer.
    try { drawOverlays(v) } catch { for(const node of overlays) node.remove(); overlays=[] }
  }
  function drawOverlays(v:View) {
    if(!scene||!lib) return
    const api=lib
    const {q,s,markers,connect}=v
    const pins=s.paint.pins.visible && q.zoom>=s.paint.pins.minZoom && s.paint.pins.opacity>0
    const path=connect && s.paint.route.visible && q.zoom>=s.paint.route.minZoom && s.paint.route.opacity>0
    const id=JSON.stringify([pins,path,markers,s.paint.route.color,s.routeWidth,s.pinHeight,s.paint.text.visible])
    if(overlayKey===id) return
    overlayKey=id
    for(const node of overlays) node.remove()
    overlays=[]
    const coords=markers.map(p=>({lat:p.latitude,lng:p.longitude}))
    if(path && markers.length>1) overlays.push(new api.Polyline3DElement({
      path:coords,strokeColor:s.paint.route.color,strokeWidth:s.routeWidth,drawsOccludedSegments:true,
    }))
    if(pins) markers.forEach((p,i)=>overlays.push(new api.Marker3DElement({
      position:{...coords[i],altitude:s.pinHeight},altitudeMode:'RELATIVE_TO_GROUND',
      label:s.paint.text.visible?p.label:'',extruded:!!s.pinHeight,drawsWhenOccluded:true,
    })))
    scene.append(...overlays)
  }
  function fail(){
    failed=true
    remove()
    status('failed')
  }
  const pose=(v:View)=>cityCamera(v.q,hooks.altitude(v.q)??v.zone.altitude)
  function sync(el:Scene,prev:View,v:View){
    const a=prev.q,b=v.q
    const shifted=a.latitude!==b.latitude || a.longitude!==b.longitude || prev.zone.altitude!==v.zone.altitude
    if(!shifted && a.zoom===b.zoom && a.bearing===b.bearing && a.pitch===b.pitch) return
    interactive=false
    const next=pose(v)
    // Keep Google's own ground target when only orbiting or zooming.
    if(shifted) el.center=next.center
    if(shifted || a.zoom!==b.zoom) el.range=next.range
    if(a.bearing!==b.bearing) el.heading=next.heading
    if(a.pitch!==b.pitch) el.tilt=next.tilt
  }
  function start(){
    const token=++request
    attempting=true
    status('loading')
    timer=win.setTimeout(()=>{if(token===request)fail()},20000)
    void load(win,key).then(api=>{
      if(gone || !view || token!==request) return
      lib=api
      const opening=view
      const el=scene=new api.Map3DElement({...pose(opening),mode:opening.s.satelliteLabels?'HYBRID':'SATELLITE',qualityMode:'FIDELITY',defaultUIHidden:true,
        fov:verticalFov,maxTilt:80,gestureHandling:'GREEDY'})
      el.style.cssText='position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;pointer-events:none'
      el.className='pw-city'
      const live=()=>!gone && scene===el && token===request
      el.addEventListener('gmp-error',()=>{if(live())fail()})
      el.addEventListener('gmp-steadychange',ev=>{
        if(!live() || !attempting || !view || !(ev as Event & {isSteady?:boolean}).isSteady) return
        win.clearTimeout(timer)
        attempting=false
        // Let the first frame settle even during long flights, then catch up once.
        try { sync(el,opening,view) } catch { fail(); return }
        el.style.opacity='1'
        el.style.pointerEvents='auto'
        status('google')
      })
      const grab=()=>{if(live())interactive=true}
      for(const event of ['pointerdown','wheel','keydown','touchstart']) el.addEventListener(event,grab,{capture:true,passive:true})
      const moved=()=>{
        if(!interactive || !live() || raf) return
        raf=win.requestAnimationFrame(()=>{
          raf=0
          if(!view || !interactive || !live()) return
          const next=fromCityCamera(view.q,el)
          if(next) hooks.camera(next)
        })
      }
      for(const prop of ['center','range','tilt','heading']) el.addEventListener('gmp-'+prop+'change',moved)
      el.addEventListener('gmp-click',ev=>{
        const p=(ev as Event & {position?:Pose['center']}).position
        if(live() && p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) hooks.pin?.({latitude:p.lat,longitude:p.lng,label:''})
      })
      host.insertBefore(el,host.querySelector('.pw-switch'))
      overlaysFor(view)
    }).catch(()=>{if(!gone && token===request)fail()})
  }
  return {
    configure(value:string){
      if(key===value && !failed) return
      remove()
      key=value
      failed=false
    },
    update(s:WorldStyle,q:Shot,markers:Location[],connect:boolean,fromGoogle=false){
      if(gone) return
      if(s.surface==='satellite' && s.cityMode==='survey' && s.satellite>0 &&
          s.paint.buildings.visible && s.paint.buildings.opacity>0 && s.buildings!=='footprint' && inSurvey(q)){
        if(!survey){
          view=undefined
          remove()
          survey=surveyLayer(host,status)
        }
        survey.update(q,s,markers,connect)
        return
      }
      survey?.dispose()
      survey=undefined
      const zone=cityZone(s,q)
      if(!zone || !key || failed){
        view=undefined
        remove()
        status(s.surface==='satellite' && s.cityMode==='survey'?'no-mesh':
          !zone ? s.surface==='satellite' && s.cityMode==='image'?'image':
          s.surface==='satellite' && (s.cityMode==='auto'||s.cityMode==='google')?'outside':'standard' : !key?'key':'failed')
        return
      }
      const previous=view
      view={q,s,markers,connect,zone}
      if(!scene){
        if(!attempting) start()
        return
      }
      try {
        if(previous?.s.satelliteLabels!==s.satelliteLabels) scene.mode=s.satelliteLabels?'HYBRID':'SATELLITE'
        if(!attempting && !fromGoogle && previous) sync(scene,previous,view)
        if(!previous || previous.s!==s || previous.markers!==markers || previous.connect!==connect ||
          Math.floor(previous.q.zoom*2)!==Math.floor(q.zoom*2)) overlaysFor(view)
      } catch {fail()}
    },
    dispose(){
      gone=true
      survey?.dispose()
      view=undefined
      remove()
      key=''
    },
  }
}
