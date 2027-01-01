import type { Shot } from './worldPlan'

export const bearing=(angle:number)=>((angle%360+540)%360)-180
export const legSeconds=(s:Shot,seconds:number)=>s.duration ?? seconds*(s.orbit?2:1)
const round=(t:number)=>Math.round(t*1000)/1000

export function keyTimes(stops:Shot[],seconds:number) {
  let total=0
  return stops.map((s,i)=>i===0?0:total=round(total+legSeconds(s,seconds)))
}

function eased(t:number,ease:Shot['ease']) {
  return ease==='linear'?t:ease==='in'?t*t:ease==='out'?t*(2-t):ease==='hold'?0:t*t*(3-2*t)
}

/** Interpolate the shortest path around the date line. An orbit adds one turn.
 * Pull back only when two detailed endpoints cannot fit the intervening distance. */
export function sampleShot(a:Shot,b:Shot,t:number):Shot {
  if(t<=0 || (b.ease==='hold' && t<1)) return a
  if(t>=1) return b
  const p=eased(t,b.ease)
  const dx=bearing(b.longitude-a.longitude), dy=b.latitude-a.latitude
  const distance=Math.hypot(dx*Math.cos((a.latitude+b.latitude)*Math.PI/360),dy)
  const pull=Math.max(0,Math.min(a.zoom,b.zoom)-Math.log2(250/Math.max(.00001,distance)))
  return {...b,longitude:bearing(a.longitude+dx*p),latitude:a.latitude+dy*p,
    zoom:Math.max(0,a.zoom+(b.zoom-a.zoom)*p-4*p*(1-p)*pull),
    pitch:a.pitch+(b.pitch-a.pitch)*p,bearing:bearing(a.bearing+((b.orbit?360:0)+bearing(b.bearing-a.bearing))*p)}
}

export function sampleTrack(stops:Shot[],times:number[],time:number) {
  const end=times.length-1
  const t=Math.max(0,Math.min(times[end],time))
  const i=times.findIndex(v=>v>=t)
  const fraction=i>0?(t-times[i-1])/(times[i]-times[i-1]):1
  const shot=i>0?sampleShot(stops[i-1],stops[i],fraction):stops[0]
  return {index:i,shot,fraction}
}

/** Retiming one key must not slide its neighbours down the track. */
export function moveKey(stops:Shot[],times:number[],index:number,time:number) {
  if(index<=0 || index>=stops.length || !Number.isFinite(time)) return stops
  const prev=times[index-1], next=times[index+1]
  const min=Math.max(prev+.1,next===undefined?0:next-120)
  const max=Math.min(prev+120,next===undefined?Infinity:next-.1)
  const t=Math.min(max,Math.max(min,time))
  return stops.map((s,i)=>i===index?{...s,duration:round(t-prev)}:
    i===index+1?{...s,duration:round(next-t)}:s)
}

export function insertKey(stops:Shot[],seconds:number,time:number,shot:Shot) {
  const times=keyTimes(stops,seconds)
  const next=times.findIndex(t=>t>=time)
  const end=times.at(-1)!
  if(stops.length>=60 || !Number.isFinite(time)) return null
  if(next<0) {
    const duration=round(time-end)
    if(duration<.1 || duration>120) return null
    return {stops:[...stops,{...shot,duration}],index:stops.length}
  }
  if(next===0 || round(time-times[next-1])<.1 || round(times[next]-time)<.1) return null
  const copy=stops.slice()
  const before=stops[next-1], after=stops[next]
  const first={...shot,duration:round(time-times[next-1])}
  const last={...after,duration:round(times[next]-time)}
  if(after.ease) first.ease=after.ease
  // Splitting the second half of a clockwise orbit must not reverse the first
  // leg and add a full turn to the remaining one.
  if(after.orbit) {
    const t=first.duration/(times[next]-times[next-1])
    const total=360+bearing(after.bearing-before.bearing)
    const expected=total*eased(t,after.ease)
    const delta=bearing(first.bearing-before.bearing)
    first.orbit=expected-delta>=180
    last.orbit=total-(delta+(first.orbit?360:0))-bearing(after.bearing-first.bearing)>=180
  }
  copy.splice(next,1,first,last)
  return {stops:copy,index:next}
}
