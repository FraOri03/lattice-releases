import type { Location, Shot, WorldStyle } from '../worldPlan'

// The catalogue is code-owned. A deck or MCP proposal cannot inject a script,
// tileset URL or credentials. Cesium is fetched only for the public survey.
export const potsdam={latitude:52.39688,longitude:13.06161,altitude:75,zoom:17.2,pitch:56,bearing:26,label:'Potsdam · Alter Markt'}
export const surveyURL='https://isk.geobasis-bb.de/geodienste/lgb/3d_sentinel/3dmeshes/tileset.json'
const cdn='https://cesium.com/downloads/cesiumjs/releases/1.148.1/Build/Cesium/'
const rad=Math.PI/180
export type SurveyState='survey'|'streaming'|'no-mesh'|'survey-error'
export function inSurvey(q:Shot){
  // Conservative operating area around the preset. The viewer still has to
  // report actual drawn geometry before it can replace the satellite image.
  return q.zoom>=14 && Math.hypot((q.latitude-potsdam.latitude)*111320,
    (q.longitude-potsdam.longitude)*67940)<2100
}
interface Signal<T=void> {addEventListener(fn:(e:T)=>void):()=>void}
interface Tiles {
  tileVisible:Signal<{geometricError:number;content:{trianglesLength:number}}>
  tileFailed:Signal<{message:string}>
  loadProgress:Signal<number>
  totalMemoryUsageInBytes:number
  maximumScreenSpaceError:number
  destroy():void
}
interface Viewer {
  resolutionScale:number
  camera:{lookAt(point:unknown,offset:unknown):void;frustum:{fov:number}}
  scene:{
    primitives:{add(t:Tiles):void}
    renderError:Signal;preRender:Signal;postRender:Signal
    requestRender():void
    screenSpaceCameraController:{enableInputs:boolean}
  }
  entities:{add(o:object):void;removeAll():void}
  resize():void
  destroy():void
}
export interface CesiumAPI {
  Viewer:new (node:HTMLElement,options:object)=>Viewer
  Cesium3DTileset:{fromUrl(url:string,options:object):Promise<Tiles>}
  Cartesian3:{fromDegrees(lng:number,lat:number,alt:number):unknown}
  HeadingPitchRange:new (heading:number,pitch:number,range:number)=>unknown
  Color:{fromCssColorString(value:string):unknown}
}
const scripts=new WeakMap<Window,Promise<CesiumAPI>>()
function engine(win:Window):Promise<CesiumAPI>{
  const current=scripts.get(win)
  if(current) return current
  const p=new Promise<CesiumAPI>((resolve,reject)=>{
    const doc=win.document
    const script=doc.createElement('script')
    const css=doc.createElement('link')
    css.rel='stylesheet'
    css.href=cdn+'Widgets/widgets.css'
    script.src=cdn+'Cesium.js'
    const fail=()=>{css.remove();script.remove();reject(Error('Cesium unavailable'))}
    script.onerror=fail
    script.onload=()=>{
      const lib=(win as Window & {Cesium?:CesiumAPI}).Cesium
      if(lib?.Cesium3DTileset) resolve(lib)
      else fail()
    }
    doc.head.append(css,script)
  })
  scripts.set(win,p)
  void p.catch(()=>scripts.delete(win))
  return p
}

export function surveyLayer(host:HTMLElement,status:(s:SurveyState)=>void,load=engine){
  const doc=host.ownerDocument,win=doc.defaultView!
  const node=doc.createElement('div')
  node.className='pw-survey'
  node.style.cssText='position:absolute;inset:0;pointer-events:none;opacity:0;overflow:hidden'
  host.insertBefore(node,host.querySelector('.pw-switch'))
  let disposed=false,ready=false,seen=false,failed=false
  let api:CesiumAPI|undefined,viewer:Viewer|undefined,tiles:Tiles|undefined
  let latest:{q:Shot;s:WorldStyle;pins:Location[];connect:boolean}|undefined
  let pinKey='',settle=0
  const releases:(()=>void)[]=[]
  const timeout=win.setTimeout(fail,90000)
  function dispose(){
    if(disposed) return
    disposed=true
    win.clearTimeout(timeout)
    win.clearTimeout(settle)
    for(const release of releases) release()
    viewer?.destroy()
    viewer=undefined
    node.remove()
  }
  function fail(){
    if(disposed) return
    dispose()
    status('survey-error')
  }
  function sync(){
    if(!api || !viewer || !latest || disposed) return
    const {q,s,pins,connect}=latest
    const {Cartesian3,HeadingPitchRange,Color}=api
    const {camera,scene,entities}=viewer
    const aspect=node.clientWidth/Math.max(1,node.clientHeight)
    viewer.resize()
    camera.frustum.fov=2*Math.atan(Math.max(1,aspect)/3)
    const range=40075016.68557849*Math.cos(q.latitude*rad)*1080/(512*2**q.zoom)
    camera.lookAt(Cartesian3.fromDegrees(q.longitude,q.latitude,potsdam.altitude),
      new HeadingPitchRange(q.bearing*rad,(q.pitch-90)*rad,range))
    const {pins:pin,route,text}=s.paint
    const marks=pin.visible && !!pin.opacity && q.zoom>=pin.minZoom
    const line=connect && route.visible && !!route.opacity && q.zoom>=route.minZoom
    const key=JSON.stringify([pins,marks,line,route.color,pin.color,text.visible,s.pinHeight,s.routeWidth])
    if(pinKey!==key){
      pinKey=key
      entities.removeAll()
      const positions=pins.map(p=>Cartesian3.fromDegrees(p.longitude,p.latitude,potsdam.altitude+s.pinHeight))
      if(line && pins.length>1) entities.add({polyline:{positions,width:s.routeWidth,material:Color.fromCssColorString(route.color)}})
      if(marks) pins.forEach((p,i)=>entities.add({position:positions[i],
        point:{pixelSize:13,color:Color.fromCssColorString(pin.color),outlineWidth:2,disableDepthTestDistance:Infinity},
        ...(text.visible && p.label?{label:{text:p.label,font:'15px sans-serif',showBackground:true,disableDepthTestDistance:Infinity}}:{})}))
    }
    if(tiles){
      const active=tiles
      active.maximumScreenSpaceError=48
      win.clearTimeout(settle)
      settle=win.setTimeout(()=>{
        if(disposed) return
        active.maximumScreenSpaceError=12
        scene.requestRender()
      },230)
    }
    scene.requestRender()
  }
  status('streaming')
  void load(win).then(async lib=>{
    if(disposed) return
    api=lib
    const v=viewer=new lib.Viewer(node,{
      baseLayer:false,globe:false,skyBox:false,skyAtmosphere:false,animation:false,timeline:false,
      baseLayerPicker:false,fullscreenButton:false,geocoder:false,homeButton:false,infoBox:false,
      sceneModePicker:false,selectionIndicator:false,navigationHelpButton:false,scene3DOnly:true,
      requestRenderMode:true,maximumRenderTimeChange:Infinity,showRenderLoopErrors:false,
    })
    const credit=doc.createElement('span')
    credit.style.cssText='position:absolute;bottom:30px;right:2px;background:#101826cf;color:white;font:10px system-ui;padding:2px 4px'
    credit.textContent='© GeoBasis-DE / LGB · dl-de/by-2-0'
    node.append(credit)
    v.resolutionScale=Math.min(2,Math.max(1,800/Math.max(1,node.clientWidth)))
    const scene=v.scene
    scene.screenSpaceCameraController.enableInputs=false
    releases.push(scene.renderError.addEventListener(()=>queueMicrotask(fail)))
    sync()
    const dataset=await lib.Cesium3DTileset.fromUrl(surveyURL,{
      maximumScreenSpaceError:10,cacheBytes:128*1024*1024,maximumCacheOverflowBytes:64*1024*1024,
      dynamicScreenSpaceError:false,foveatedScreenSpaceError:false,cullRequestsWhileMoving:false,skipLevelOfDetail:true,immediatelyLoadDesiredLevelOfDetail:true,preferLeaves:true,showCreditsOnScreen:true,
    })
    if(disposed){dataset.destroy();return}
    tiles=dataset
    releases.push(scene.preRender.addEventListener(()=>{seen=false}),
      dataset.tileVisible.addEventListener(()=>{seen=true}),
      dataset.tileFailed.addEventListener(()=>{failed=true}),
      scene.postRender.addEventListener(()=>{
        if(disposed) return
        if(seen && !ready){
          ready=true
          win.clearTimeout(timeout)
          node.style.opacity='1'
          status('survey')
        } else if(!seen && ready){
          ready=false
          node.style.opacity='0'
          status(failed?'survey-error':'streaming')
        }
      }))
    scene.primitives.add(dataset)
    sync()
  }).catch(fail)
  return {
    update(q:Shot,s:WorldStyle,pins:Location[],connect:boolean){
      latest={q,s,pins,connect}
      try {sync()} catch {fail()}
    },
    dispose,
  }
}
