import type { Shot, WorldStyle } from '../worldPlan'

const circumference=40075016.68557849
const radians=Math.PI/180
const service='https://servizigis.regione.emilia-romagna.it/wms/'
export const inEmilia = (s:Pick<Shot,'longitude'|'latitude'>) =>
  s.longitude>=9.15 && s.longitude<=12.86 && s.latitude>=43.70 && s.latitude<=45.17
export type DetailState = 'base'|'loading'|'open'|'bologna'|'regional'|'agea'|'maptiler'
export const attributions = {
  base:'', loading:'', open:'OpenAerialMap contributors / HOT',
  bologna:'Ortofoto 2025 © Comune di Bologna · ODbL',
  regional:'Ortofoto RER 2023/24 e 2025/26 · Regione Emilia-Romagna · CC BY 4.0',
  agea:'Ortofoto 2023 © AGEA · Regione Emilia-Romagna · Solo consultazione',
  maptiler:'© MapTiler · https://www.maptiler.com/copyright/',
}
export interface DetailOptions { agea?:boolean; maptiler?:string }
export interface DetailMap {
  getSource(id:string):unknown
  getLayer(id:string):unknown
  addSource(id:string,source:object):void
  addLayer(layer:object,before:string):void
  removeSource(id:string):void
  removeLayer(id:string):void
  setPaintProperty(id:string,key:string,value:unknown):void
}
type Frame={x:number;y:number;span:number;pixels:number;regional:boolean;bologna:boolean}
type Photo={canvas:HTMLCanvasElement;state:DetailState;frame:Frame}
export function frameFor(shot:Shot,ratio:number):Frame|null {
  if (shot.zoom<12 || Math.abs(shot.latitude)>85) return null
  const x=shot.longitude/360, y=Math.asinh(Math.tan(shot.latitude*radians))/(2*Math.PI)
  // Normalized Mercator units. The camera zoom is defined at 720px height.
  const span=Math.min(1.7,Math.max(.7,ratio))*720/(512*2**shot.zoom)
  if (Math.abs(x)+span>.5 || Math.abs(y)+span>.5) return null
  const bologna=shot.latitude>=44.421 && shot.latitude<=44.557 && shot.longitude>=11.229 && shot.longitude<=11.434
  return {x,y,span,pixels:1536,regional:inEmilia(shot),bologna}
}
export function sameFrame(a:Frame,b:Frame) {
  return Math.hypot(a.x-b.x,a.y-b.y)<a.span*.13 && b.span/a.span>.77 && b.span/a.span<1.3 && a.regional===b.regional && a.bologna===b.bologna
}
export function coversCenter(current:Frame,next:Frame) {
  const scale=next.span/current.span
  return current.regional===next.regional && scale>=.25 && scale<=4 &&
    Math.hypot(current.x-next.x,current.y-next.y)<current.span*.36
}
export function corners({x,y,span}:Frame) {
  const d=span/2
  return [[-d,d],[d,d],[d,-d],[-d,-d]].map(([u,v])=>[(x+u)*360,Math.atan(Math.sinh((y+v)*2*Math.PI))/radians])
}
function wms(f:Frame,layer:string) {
  const {x,y,span,pixels}=f,d=span/2
  const bbox=[x-d,y-d,x+d,y+d].map(n=>(n*circumference).toFixed(3)).join(',')
  const format=layer==='Agea2023_RGB'?'jpeg':'png'
  return service+layer.toLowerCase()+'?service=WMS&request=GetMap&version=1.1.1&layers='+layer+
    '&styles=&format=image/'+format+'&transparent=true&srs=EPSG:3857&width='+pixels+'&height='+pixels+'&bbox='+bbox
}
async function bitmap(url:string,signal:AbortSignal) {
  const res=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer'})
  if (!res.ok || !res.headers.get('Content-Type')?.startsWith('image/')) return
  const blob=await res.blob()
  if (!blob.size || blob.size>16*1024*1024) return
  return createImageBitmap(blob)
}
function opaqueCenter(ctx:CanvasRenderingContext2D) {
  const {width:w}=ctx.canvas
  const sample=ctx.getImageData(w/2-8,w/2-8,16,16).data
  return sample.some((v,i)=>i%4===3 && v>128)
}
// Probe only the central XYZ tile. The open mosaic returns transparent images
// in uncovered areas and a catalogue grid below z14, neither counts as detail.
async function mosaic(ctx:CanvasRenderingContext2D,f:Frame,key:string|undefined,signal:AbortSignal,cityLevel?:number) {
  const z=cityLevel??Math.min(20,Math.max(14,Math.round(Math.log2(5/f.span))))
  const count=2**z, x=(f.x+.5)*count, y=(.5-f.y)*count, w=f.pixels/(f.span*count)
  const tile=async(i:number,j:number)=>{
    const a=Math.floor(x)+i,b=Math.floor(y)+j
    if (b<0 || b>=count || a<0 || a>=count) return
    const path=z+'/'+a+'/'+b
    const im=await bitmap(cityLevel?'https://sitmappe.comune.bologna.it/tms/tileserver/Ortofoto2025/'+path+'.png':
      key?'https://api.maptiler.com/tiles/satellite-v2/'+path+'.jpg?key='+encodeURIComponent(key):
      'https://global.imagery.hotosm.org/'+path+'.png',signal)
    if (!im) return
    const l=Math.round(f.pixels/2+(a-x)*w),t=Math.round(f.pixels/2+(b-y)*w)
    ctx.drawImage(im,l,t,Math.round(f.pixels/2+(a+1-x)*w)-l,Math.round(f.pixels/2+(b+1-y)*w)-t)
    im.close()
  }
  await tile(0,0)
  if (!opaqueCenter(ctx)) return false
  const queue:number[][]=[]
  const radius=cityLevel?2:3
  for(let i=-radius;i<=radius;i++) for(let j=-radius;j<=radius;j++) {
    if ((i||j) && Math.max(Math.abs(Math.floor(x)+i+.5-x),Math.abs(Math.floor(y)+j+.5-y))*w<f.pixels/2+w/2) queue.push([i,j])
  }
  const worker=async()=>{
    while(queue.length && !signal.aborted) {
      const [i,j]=queue.shift()!
      try { await tile(i,j) } catch { /* gaps show the global base */ }
    }
  }
  await Promise.all(Array.from({length:4},worker))
  return true
}
async function resolvePhoto(f:Frame,options:DetailOptions,signal:AbortSignal):Promise<Photo|null> {
  const agea=options.agea && f.regional && !options.maptiler
  if(agea) f={...f,span:Math.min(f.span*.8,6000/circumference),pixels:1280}
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=f.pixels
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!
  let state:DetailState='base'
  if (f.bologna && !agea && !options.maptiler) {
    // Detailed 5x5 central tiles, then a cheap coarser ring behind them.
    // Two zoom levels down covers four times the width per tile.
    const z=Math.min(21,Math.max(14,Math.round(Math.log2(5/f.span))))
    const wide={...f,span:f.span*1.65,pixels:2048}
    canvas.width=canvas.height=wide.pixels
    if(await mosaic(ctx,wide,undefined,signal,z).catch(()=>false)) {
      if(signal.aborted) return null
      state='bologna'
      f=wide
      ctx.globalCompositeOperation='destination-over'
      await mosaic(ctx,wide,undefined,signal,z-2).catch(()=>false)
      ctx.globalCompositeOperation='source-over'
    } else canvas.width=canvas.height=f.pixels
  }
  if (state==='base' && f.regional && !options.maptiler) {
    for(const layer of options.agea?['Agea2023_RGB']:['RER2023_24_RGB','RER2025_26_RGB']) {
      if(signal.aborted) return null
      const im=await bitmap(wms(f,layer),signal).catch(()=>undefined)
      if(!im) continue
      ctx.drawImage(im,0,0,f.pixels,f.pixels)
      im.close()
      if (agea) {
        // JPEG has no alpha. Mask the white background outside the service area.
        const data=ctx.getImageData(0,0,f.pixels,f.pixels)
        const p=data.data
        for(let i=0;i<p.length;i+=4) if (p[i]>249 && p[i+1]>249 && p[i+2]>249) p[i+3]=0
        ctx.putImageData(data,0,0)
      }
      if (opaqueCenter(ctx)) { state=options.agea?'agea':'regional'; break }
    }
  }
  if (state==='base') {
    if (signal.aborted) return null
    ctx.clearRect(0,0,f.pixels,f.pixels)
    if (!await mosaic(ctx,f,options.maptiler,signal)) return null
    state=options.maptiler?'maptiler':'open'
  }
  if (signal.aborted) return null
  const r=f.pixels/2
  const edge=ctx.createRadialGradient(r,r,r*(state==='bologna'?.74:.52),r,r,r)
  edge.addColorStop(0,'black')
  edge.addColorStop(1,'transparent')
  ctx.globalCompositeOperation='destination-in'
  ctx.fillStyle=edge
  ctx.fillRect(0,0,f.pixels,f.pixels)
  // A static canvas is uploaded once. Avoid a lossy WebP encode/decode cycle
  // on every view change. This buffer is excluded from poster capture.
  return {canvas,state,frame:f}
}

// No imagery or keys enter the plan, poster or HTML payload. Only the current
// frame is held in memory. An aborted response can never cover a newer view.
export function detailControl(map:DetailMap,report:(s:DetailState)=>void) {
  let options:DetailOptions={}
  let active:AbortController|undefined
  let target:Frame|null=null
  let cached:(Photo & {requested:Frame})|undefined
  let timer=0, opacity=1, paused=false, visible=false
  const id='focus-photo'
  function detach() {
    if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(id)) map.removeSource(id)
  }
  function show() {
    if (paused || !visible || !cached || !map.getLayer('borders')) return
    if (!map.getSource(id)) {
      map.addSource(id,{type:'canvas',animate:false,canvas:cached.canvas,coordinates:corners(cached.frame)})
      map.addLayer({id,type:'raster',source:id,paint:{'raster-opacity':opacity,'raster-fade-duration':220}},'borders')
    }
    report(cached.state)
  }
  function cancelRequest() {
    window.clearTimeout(timer)
    active?.abort()
    active=undefined
    target=null
  }
  function release() {
    if (cached) {
      detach()
      cached.canvas.width=cached.canvas.height=0
      cached=undefined
    }
  }
  function clear(){
    cancelRequest()
    release()
    report('base')
  }
  function update(style:WorldStyle,shot:Shot,ratio:number) {
    if (paused) return
    const f=style.hd ? frameFor(shot,ratio) : null
    visible=style.surface==='satellite'
    if (!f) { clear(); return }
    const reusable=cached && sameFrame(cached.requested,f) && coversCenter(cached.frame,f)
    if (!visible) {
      cancelRequest()
      if (reusable) { detach(); report('base') }
      else clear()
      return
    }
    if (opacity!==style.satellite && map.getLayer(id)) map.setPaintProperty(id,'raster-opacity',style.satellite)
    opacity=style.satellite
    if (cached && reusable) {
      if(target!==cached.requested) cancelRequest()
      target=cached.requested
      show()
      return
    }
    if (target && target!==cached?.requested && sameFrame(target,f)) { show(); return }
    cancelRequest()
    // Leave the georeferenced inset in place during a small zoom or pan.
    // A distant frame cannot be used as evidence of HD coverage.
    if(cached && !coversCenter(cached.frame,f)) release()
    target=f
    if(!cached) report('loading')
    timer=window.setTimeout(async()=>{
      const controller=new AbortController()
      active=controller
      const limit=window.setTimeout(()=>controller.abort(),22000)
      try {
        const photo=await resolvePhoto(f,options,controller.signal)
        if (!photo || controller.signal.aborted || target!==f) return
        release()
        cached={...photo,requested:f}
        show()
      } catch { /* leave EOX and editing fully available */ }
      finally {
        window.clearTimeout(limit)
        if (target===f) {
          active=undefined
          if(cached?.requested!==f){release();report('base')}
        }
      }
    },260)
  }
  return {
    clear, update, detach,
    configure(next:DetailOptions) {
      if(!!options.agea===!!next.agea && (options.maptiler||'')===(next.maptiler||'')) return
      clear()
      options=next
    },
    pause(value:boolean) { paused=value; if(value && cached) detach(); if (!value) show() },
  }
}
