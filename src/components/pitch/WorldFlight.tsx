import {drawVolumes,type Volume} from '@/lib/pitch/runtime/worldBuildings'
import {worldAttribution} from '@/lib/pitch/runtime/worldStyle'
import {useLayoutEffect,useImperativeHandle,useMemo,useReducer,useRef,useState, type Ref,type PointerEvent} from 'react'
import {Navigator} from '@/components/creative/forge/studio3d/viewport/navigator'
import {arrows,fieldOfView,horizontalFov,verticalFov,moveAim,moveEye,rig,track,type Point3} from '@/lib/pitch/worldFlight'
import type {Shot} from '@/lib/pitch/worldPlan'
import { IcZoomIn, IcZoomOut } from '@/components/Icons'
import type { StudioCopy } from '@/lib/i18n/pitchStudioMessages'

export type FlightHead={follow(q:Shot):void}
const W=324,H=218
type Drag={x:number;y:number;i:number;q:Shot;eye:Point3;pan:boolean;vertical:boolean;aim:boolean}
type Props={
  aspect:number;showPath:boolean;model:Volume[];opacity:number
  ref:Ref<FlightHead>;stops:Shot[];index:number;view:Shot;playing:boolean;sx:StudioCopy
  edit:(q:Shot,i:number)=>void;visit:(i:number)=>void
}

function fit(nav:Navigator,tour:ReturnType<typeof track>,top=false,corners:Point3[]=[]){
  const pts=tour.points.concat(tour.keys.map(k=>k.target),corners)
  const mid=(values:number[])=>(Math.min(...values)+Math.max(...values))/2
  const pitch=top?Math.PI/2:.93,s=Math.sin(pitch),c=Math.cos(pitch)
  const xs=pts.map(p=>p.x),vs=pts.map(p=>p.z*s-p.y*c)
  const x=mid(xs),y=mid(pts.map(p=>p.y)),z=(mid(vs)+y*c)/s
  const units=Math.max(.12,(Math.max(...xs)-Math.min(...xs))/(W-68),(Math.max(...vs)-Math.min(...vs))/(H-52))
  nav.autoPerspective=false
  nav.state={...nav.state,projection:'orthographic',yaw:0,pitch,
    target:nav.state.target.clone().set(x,y,z),distance:units*H/2/Math.tan(Math.PI*nav.state.fov/360)}
  nav.setSize(W,H)
}

export default function WorldFlight({ref,aspect,showPath,model,opacity,stops,index,view,playing,sx,edit,visit}:Props) {
  // Keep the frame of reference fixed even while dragging the very first shot.
  const [origin]=useState(stops[0])
  const tour=useMemo(()=>track(stops,origin),[stops,origin])
  const [revision,redraw]=useReducer(x=>x+1,0)
  const [nav]=useState(()=>{const n=new Navigator(redraw);fit(n,tour);return n})
  const buildings=useRef<HTMLCanvasElement>(null)
  const credit=useRef<HTMLSpanElement>(null)
  useLayoutEffect(()=>{
    const canvas=buildings.current
    if(!canvas || !credit.current) return
    const visible=model.length>0 && drawVolumes(canvas,model,origin,p=>{
      const v=nav.state.target.clone().set(p.x,p.y,p.z).project(nav.camera)
      return {x:(1+v.x)*W/2,y:(1-v.y)*H/2}
    },W,H)
    canvas.hidden=credit.current.hidden=!visible
  },[model,origin,nav,revision])
  const cursor=useRef<SVGGElement>(null)
  const sight=useRef<SVGPathElement>(null)
  const rays=useRef<SVGPathElement>(null)
  const footprint=useRef<SVGPathElement>(null)
  const target=useRef<SVGGElement>(null)
  const live=useRef(view)
  const drag=useRef<Drag|null>(null)
  const project=(p:Point3)=>{
    const point=nav.state.target.clone().set(p.x,p.y,p.z).project(nav.camera)
    return {x:(1+point.x)*W/2,y:(1-point.y)*H/2}
  }
  // Update just the five SVG elements on a timeline tick. The geometry
  // behind them only repaints when the grid or its building data changes.
  function follow(q:Shot){
    live.current=q
    const f=fieldOfView(q,origin,aspect)
    const xy=(p:Point3)=>{
      const v=project(p)
      return v.x.toFixed(2)+','+v.y.toFixed(2)
    }
    const eye=xy(f.eye),aim=xy(f.target),corners=f.corners.map(xy)
    cursor.current?.setAttribute('transform','translate('+eye+')')
    target.current?.setAttribute('transform','translate('+aim+')')
    sight.current?.setAttribute('d','M'+eye+'L'+aim)
    rays.current?.setAttribute('d',corners.map((p,i)=>'M'+eye+'L'+p+'L'+corners[(i+1)%4]+'Z').slice(0,f.open?3:4).join(''))
    footprint.current?.setAttribute('d','M'+corners.join('L')+(f.open?'':'Z'))
  }
  useImperativeHandle(ref,()=>({follow}))
  useLayoutEffect(()=>{follow(playing?live.current:view)})
  const path=tour.points.map(project)
  const units=nav.unitsPerPixel()
  const spacing=10**Math.round(Math.log10(38*units))
  const plane={x:Math.round(nav.state.target.x/spacing)*spacing,z:Math.round(nav.state.target.z/spacing)*spacing}
  function begin(e:PointerEvent<SVGSVGElement>){
    const id=(e.target as Element).closest('[data-waypoint]')?.getAttribute('data-waypoint')
    const aiming=!!(e.target as Element).closest('[data-aim]')
    const i=aiming?index:id==null?-1:Number(id)
    if(i>=0 && playing) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={x:e.clientX,y:e.clientY,i,q:stops[i],eye:tour.keys[i]?.eye,aim:aiming,pan:e.button!==0||e.altKey,vertical:e.shiftKey}
    if(i>=0) visit(i)
  }
  function move(e:PointerEvent<SVGSVGElement>){
    const d=drag.current
    if(!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const scale=W/e.currentTarget.getBoundingClientRect().width
    const dx=(e.clientX-d.x)*scale,dy=(e.clientY-d.y)*scale
    if(d.i<0){
      if(d.pan) nav.pan(dx,dy)
      else {
        nav.orbit(dx,dy)
        if(nav.state.pitch<.18){nav.state.pitch=.18;nav.apply()}
      }
      d.x=e.clientX
      d.y=e.clientY
      return
    }
    if(playing) return
    const {pitch,yaw}=nav.state
    const side=dx*units,depth=dy*units/Math.sin(pitch)
    const dxWorld=side*Math.cos(yaw)+depth*Math.sin(yaw)
    const dzWorld=-side*Math.sin(yaw)+depth*Math.cos(yaw)
    if(d.aim){
      const base=rig(d.q,origin).target
      edit(moveAim(d.q,origin,base.x+dxWorld,base.z+dzWorld),d.i)
      return
    }
    const p=d.vertical?{...d.eye,y:d.eye.y-dy*units}:{...d.eye,
      x:d.eye.x+dxWorld,z:d.eye.z+dzWorld}
    edit(moveEye(d.q,origin,p),d.i)
  }
  const reset=(top=false)=>{fit(nav,tour,top);redraw()}
  return <div className="pf-view">
    <div className="pf-scene">
    <canvas aria-hidden="true" ref={buildings} width={W*3} height={H*3} style={{opacity}}/>
    <svg viewBox={'0 0 '+W+' '+H} aria-label={sx.n3dCameraPath}
      onContextMenu={e=>e.preventDefault()} onPointerDown={begin} onPointerMove={move}
      onLostPointerCapture={()=>{drag.current=null}} onWheel={e=>nav.dolly(e.deltaY>0?1.12:1/1.12)}>
      {Array.from({length:31},(_,i)=>(i-15)*spacing).map(k=>{
        const pt=(x:number,z:number)=>project({x:x+plane.x,y:0,z:z+plane.z})
        const r=spacing*15,a=pt(k,-r),b=pt(k,r),c=pt(-r,k),d=pt(r,k)
        return <path key={k} d={`M${a.x} ${a.y}L${b.x} ${b.y}M${c.x} ${c.y}L${d.x} ${d.y}`} stroke="#a9d8ff1c"/>
      })}
      <g transform={'translate(19 23) rotate('+nav.state.yaw*180/Math.PI+')'} fill="#cadbe9">
        <path d="M0 -10l4 14-4-3-4 3Z"/><text y="15" fontSize="9" textAnchor="middle">N</text>
      </g>
      {tour.keys.map(({eye},i)=>{
        const a=project(eye),b=project({...eye,y:0})
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#89a2b9" strokeDasharray="2 4"/>
      })}
      <g pointerEvents="none" strokeLinejoin="round">
        <path ref={rays} fill="#45def5" fillOpacity=".095" stroke="#88edff" strokeOpacity=".64" strokeWidth="1.1"/>
        <path ref={footprint} fill="#20d9ed" fillOpacity=".13" stroke="#80eeff" strokeWidth="1.4" strokeDasharray="5 3"/>
        <path ref={sight} fill="none" stroke="#abf8ff" strokeWidth="1.5"/>
      </g>

      {showPath && <><polyline fill="none" points={path.map(p=>p.x+','+p.y).join(' ')} stroke="#ffac59" strokeWidth="2" strokeDasharray="5 5"/>
      {arrows(path,25).map((a,i)=><path key={i} d="M-5-4L1 0-5 4" transform={`translate(${a.x} ${a.y}) rotate(${a.angle})`}
        stroke="#ffba6b" fill="none" strokeWidth="2.6"/>)}</>}
      <g ref={cursor} pointerEvents="none">
        <circle r="14" fill="#68f7ef38" stroke="#64ece6" strokeWidth="2"/>
      </g>
      <g ref={target} data-aim="" stroke="#78edf6" strokeWidth="1.6" cursor="crosshair">
        <title>{sx.dragCameraTarget}</title>
        <circle r="7" fill="#122638"/><path d="M-11 0h8M3 0h8M0-11v8M0 3v8"/>
        <circle r="12" fill="transparent" stroke="none"/>
      </g>
      {tour.keys.map(({eye},i)=>{
        const a=project(eye)
        return <g key={i} role="button" aria-label={'Waypoint '+(i+1)+' · '+stops[i].label} aria-pressed={i===index}
          tabIndex={playing?-1:0} onKeyDown={e=>{if(!playing && (e.key==='Enter'||e.key===' ')){e.preventDefault();visit(i)}}}
          transform={`translate(${a.x} ${a.y})`} data-waypoint={i}>
          <circle r="11" fill={i===index?'#ffb65f':'#eef4fc'} stroke="#122538" strokeWidth="2"/>
          <text y="4" fill="#111e2c" textAnchor="middle" fontSize="11" fontWeight="800">{i+1}</text>
        </g>
      })}
    </svg>
    <span ref={credit} style={{display:opacity?undefined:'none'}}>{worldAttribution}</span>
    </div>
    <div className="pf-bar">
      <button onClick={()=>reset()}>3D</button>
      <button onClick={()=>reset(true)}>{sx.top}</button>
      <button aria-label={sx.zoomOutTrack} title={sx.zoomOutTrack} onClick={()=>nav.dolly(1.25)}><IcZoomOut size={13}/></button>
      <button aria-label={sx.zoomTrack} title={sx.zoomTrack} onClick={()=>nav.dolly(.8)}><IcZoomIn size={13}/></button>
      <button title={sx.fitPathFieldView+' · '+Math.round(horizontalFov(aspect))+'° × '+Math.round(verticalFov)+'°'}
        onClick={()=>{fit(nav,tour,nav.state.pitch===Math.PI/2,fieldOfView(live.current,origin,aspect).corners);redraw()}}>
        FOV {Math.round(horizontalFov(aspect))}°
      </button>
      <small>{+spacing.toPrecision(2)} m</small>
    </div>
  </div>
}
