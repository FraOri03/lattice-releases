import type { Shot } from '../worldPlan'
import {ground,type Point3,type Pixel} from '../worldFlight'

// One OpenMapTiles property order for both MapLibre extrusions and the two
// orthographic previews. Units are metres above the local ground plane.
const tops=['render_height','height'], bottoms=['render_min_height','min_height'], floors=['building:levels','levels']
const get=(names:string[],fallback:unknown=0)=>['coalesce',...names.map(name=>['get',name]),fallback]
const positive=(v:unknown)=>['max',0,['to-number',v,0]]
export const volumeHeight=positive(get(tops,['*',3,['to-number',get(floors),0]]))
export const volumeBase=positive(get(bottoms))

type Props=Record<string,unknown>
type Ring=number[][]
type Geometry={type:'Polygon';coordinates:Ring[]}|{type:'MultiPolygon';coordinates:Ring[][]}
export interface BuildingFeature {properties:Props;geometry:Geometry}
export interface Volume {rings:Ring[];height:number;base:number;lon:number;lat:number}

export function levels(p:Props){
  function read(names:string[],fallback=0) {
    for(const n of names) if(p[n]!=null){
      const value=Number(p[n])
      return Number.isFinite(value)?Math.max(0,value):0
    }
    return fallback
  }
  const height=read(tops,3*read(floors)),base=read(bottoms)
  return p.hide_3d!==true && height>base?{height,base}:null
}

// Query only tiles already decoded by the main map. Keep tile-clipped parts
// with the same feature id and collapse identical geometries on shared edges.
export function collectVolumes(features:BuildingFeature[],view:Shot):Volume[]{
  const byShape=new Map<string,Volume & {rank:number}>()
  for(const feature of features){
    const h=levels(feature.properties)
    if(!h) continue
    const g=feature.geometry
    if(!g) continue
    const polygons=g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[]
    for(const rings of polygons){
      const outer=rings[0]
      if(!outer || outer.length<4 || rings.some(r=>r.length<4)) continue
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
      for(const [x,y] of outer){
        minX=Math.min(minX,x);maxX=Math.max(maxX,x)
        minY=Math.min(minY,y);maxY=Math.max(maxY,y)
      }
      const lon=(minX+maxX)/2,lat=(minY+maxY)/2
      const {x,z}=ground(lon,lat,view),distance=Math.hypot(x,z)
      if(!Number.isFinite(distance) || distance>1600) continue
      const key=[minX,minY,maxX,maxY,outer.length,outer[0][0],outer[0][1],h.height,h.base].join('/')
      byShape.set(key,{...h,rings,lon,lat,rank:distance/Math.sqrt(h.height-h.base)})
    }
  }
  const result:Volume[]=[]
  let budget=22000
  for(const v of [...byShape.values()].sort((a,b)=>a.rank-b.rank)){
    const size=v.rings.reduce((n,r)=>n+r.length,0)
    if(size>budget) continue
    budget-=size
    result.push(v)
    if(result.length>=600) break
  }
  return result
}

// Project the small vector model once per view or tile change. Alpha is
// applied to the entire canvas, so overlapping walls do not obscure the path.
export function drawVolumes(canvas:HTMLCanvasElement,volumes:Volume[],origin:Shot,
  project:(p:Point3)=>Pixel,width:number,height:number){
  const ctx=canvas.getContext('2d')
  if(!ctx) return false
  ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0)
  ctx.clearRect(0,0,width,height)
  const o=project({x:0,y:0,z:0})
  const axis=(x:number,y:number,z:number)=>{
    const p=project({x,y,z})
    return {x:p.x-o.x,y:p.y-o.y}
  }
  const u=axis(1,0,0),v=axis(0,1,0),w=axis(0,0,1)
  const point=(lon:number,lat:number,level:number)=>{
    const {x,z}=ground(lon,lat,origin)
    return {x:o.x+x*u.x+level*v.x+z*w.x,y:o.y+x*u.y+level*v.y+z*w.y}
  }
  const order=volumes.map(b=>({b,depth:point(b.lon,b.lat,0).y})).sort((a,b)=>a.depth-b.depth)
  ctx.lineWidth=.55
  ctx.lineJoin='round'
  let drawn=false
  for(const {b} of order){
    const dy=(b.height-b.base)*v.y,dx=(b.height-b.base)*v.x
    const rings=b.rings.map(r=>r.map(([x,y])=>point(x,y,b.base)))
    const outer=rings[0]
    const xs=outer.map(p=>p.x),ys=outer.map(p=>p.y)
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),d=Math.max(...ys)
    if(r+Math.max(0,dx)<0 || l+Math.min(0,dx)>width || d+Math.max(0,dy)<0 || t+Math.min(0,dy)>height ||
      Math.max(r-l,d-t,Math.abs(dy))<1) continue
    drawn=true
    if(Math.abs(dy)>.25){
      for(const ring of rings){
        // Winding varies between tile encoders. Draw the far side first.
        const edges=ring.slice(1).map((a,i)=>({a,b:ring[i]})).sort((a,b)=>a.a.y+a.b.y-b.a.y-b.b.y)
        for(const {a,b} of edges){
          ctx.beginPath()
          ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(b.x+dx,b.y+dy);ctx.lineTo(a.x+dx,a.y+dy)
          ctx.closePath()
          ctx.fillStyle=(a.x-b.x)*(a.y-b.y)>0?'#6798b8':'#416382'
          ctx.fill()
        }
      }
    }
    ctx.beginPath()
    for(const ring of rings){
      ctx.moveTo(ring[0].x+dx,ring[0].y+dy)
      for(let i=1;i<ring.length;i++) ctx.lineTo(ring[i].x+dx,ring[i].y+dy)
      ctx.closePath()
    }
    ctx.fillStyle=b.height>=50?'#d8f6ff':'#8ab2ce'
    ctx.fill('evenodd')
    ctx.strokeStyle='#213950'
    ctx.stroke()
  }
  return drawn
}
