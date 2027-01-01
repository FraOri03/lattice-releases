import {bearing,sampleShot} from './worldMotion'
import type {Shot} from './worldPlan'

const rad=Math.PI/180
// Both the map camera and the inspector use a vertical distance of 1.5 frame heights.
export const verticalFov=2*Math.atan(1/3)/rad
export const horizontalFov=(aspect:number)=>2*Math.atan(aspect*Math.tan(verticalFov*rad/2))/rad
const circumference=40075016.68557849
const unit=circumference/360
export const rangeScale=(lat:number)=>circumference*Math.cos(lat*rad)*1080/512
export interface Point3 {x:number;y:number;z:number}
export type Pixel={x:number;y:number}

// A local frame, in metres relative to the look-at plane. Forge uses +Y up, +Z south.
// Range/tilt are the same ones sent to Google's camera, including on an orbit.
export function ground(longitude:number,latitude:number,origin:Shot){
  return {x:bearing(longitude-origin.longitude)*unit*Math.cos(origin.latitude*rad),z:(origin.latitude-latitude)*unit}
}

export function rig(q:Shot,origin:Shot) {
  const {x,z}=ground(q.longitude,q.latitude,origin)
  const range=rangeScale(q.latitude)/2**q.zoom, radius=range*Math.sin(q.pitch*rad)
  return {target:{x,y:0,z},eye:{x:x-radius*Math.sin(q.bearing*rad),y:range*Math.cos(q.pitch*rad),z:z+radius*Math.cos(q.bearing*rad)}}
}

/** Cast the four viewport rays onto the local target plane. At a grazing
 * angle the upper edge can intersect the sky. Cap it and leave that edge open. */
export function fieldOfView(q:Shot,origin:Shot,aspect:number){
  const {eye,target}=rig(q,origin)
  const pitch=q.pitch*rad,b=q.bearing*rad
  const sin=Math.sin(pitch),cos=Math.cos(pitch),east=Math.sin(b),north=Math.cos(b)
  const vertical=Math.tan(verticalFov*rad/2)
  const horizontal=vertical*(Number.isFinite(aspect) && aspect>0?aspect:16/9)
  const maxDepth=4*rangeScale(q.latitude)/2**q.zoom
  const corner=(side:number,up:number):Point3=>{
    const depth=eye.y/Math.max(eye.y/maxDepth,cos-up*vertical*sin)
    const forward=depth*(sin+up*vertical*cos),right=depth*side*horizontal
    return {x:eye.x+east*forward+north*right,y:0,z:eye.z-north*forward+east*right}
  }
  return {eye,target,open:cos-vertical*sin<=eye.y/maxDepth,
    corners:[corner(-1,1),corner(-1,-1),corner(1,-1),corner(1,1)]}
}

export function moveEye(q:Shot,origin:Shot,eye:Point3):Shot {
  const {target}=rig(q,origin)
  const dx=eye.x-target.x,dz=eye.z-target.z,radius=Math.hypot(dx,dz)
  const height=Math.max(1,eye.y)
  return {...q,zoom:Math.min(19,Math.max(0,Math.log2(rangeScale(q.latitude)/Math.hypot(radius,height)))),
    bearing:radius<1e-5?q.bearing:bearing(Math.atan2(-dx,dz)/rad),pitch:Math.min(80,Math.atan2(radius,height)/rad)}
}

/** Move the point of interest across the ground while leaving the eye in place. */
export function moveAim(q:Shot,origin:Shot,x:number,z:number){
  const next={...q,latitude:Math.max(-85,Math.min(85,origin.latitude-z/unit)),
    longitude:bearing(origin.longitude+x/(unit*Math.cos(origin.latitude*rad)))}
  return moveEye(next,origin,rig(q,origin).eye)
}

export function track(stops:Shot[],origin=stops[0]){
  const keys=stops.map(q=>rig(q,origin))
  const points=[keys[0].eye]
  for(let i=1;i<stops.length;i++){
    const q=stops[i], count=q.ease==='hold'?1:q.orbit?72:24
    for(let n=1;n<=count;n++) points.push(rig(sampleShot(stops[i-1],q,n/count),origin).eye)
  }
  return {points,keys}
}

// Space arrows in screen units, so a change of speed does not bunch them up.
export function arrows(points:Pixel[],gap:number){
  const marks=[]
  let left=gap/2
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)
    if(!Number.isFinite(d)) continue
    for(;left<=d && marks.length<400;left+=gap) marks.push({x:a.x+dx*left/d,y:a.y+dy*left/d,angle:Math.atan2(dy,dx)/rad})
    if(marks.length>=400) break
    left-=d
  }
  return marks
}
