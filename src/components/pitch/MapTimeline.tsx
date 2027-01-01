import { forwardRef, useImperativeHandle, useRef, useState, type PointerEvent } from 'react'
import { useLocale } from '@/lib/i18n'
import type { Shot } from '@/lib/pitch/worldPlan'
import { moveKey } from '@/lib/pitch/worldMotion'
import './MapTimeline.css'
import { IcChevronLeft, IcChevronRight, IcRestore, IcTrash, IcZoomIn, IcZoomOut } from '@/components/Icons'
import { studioCopy } from '@/lib/i18n/pitchStudioMessages'

export interface TimelineClock { display:(time:number)=>void }
interface Props {
  times:number[]
  shots:Shot[]
  index:number
  time:number
  playing:boolean
  play:()=>void
  seek:(time:number)=>void
  select:(i:number)=>void
  pose:(stops:Shot[],index:number)=>void
  append:()=>void
  insert:()=>void
  remove:()=>void
}

const stamp=(time:number)=>{
  const tenths=Math.round(time*10)
  return [Math.floor(tenths/600),Math.floor(tenths/10)%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+tenths%10
}

export const MapTimeline=forwardRef<TimelineClock,Props>(function MapTimeline(p,ref){
  const lang=useLocale()
  const sx = studioCopy[lang]
  const [zoom,setZoom]=useState(1)
  const [drag,setDrag]=useState<{index:number;time:number;length:number}|null>(null)
  const track=useRef<HTMLDivElement>(null)
  const playhead=useRef<HTMLDivElement>(null)
  const display=useRef<HTMLOutputElement>(null)
  const end=p.times.at(-1)!
  const length=drag?.length ?? Math.max(6,end+Math.min(5,Math.max(1.5,end*.12)))
  const position=(s:number)=>100*s/length+'%'
  const shown=drag?.time ?? p.time
  const unit=[.25,.5,1,2,5,10,15,30,60,120,300,600].find(n=>length/n/zoom<=14) ?? 900
  const ticks=Array.from({length:Math.floor(length/unit)+1},(_,i)=>i*unit)
  useImperativeHandle(ref,()=>({display(time){
    if (!playhead.current || !display.current) return
    const area=track.current?.parentElement
    if(area && zoom>1) {
      const px=area.scrollWidth*time/length
      if(px>area.scrollLeft+area.clientWidth-15 || px<area.scrollLeft) area.scrollLeft=Math.max(0,px-35)
    }
    playhead.current.style.left=position(time)
    const label=stamp(time)
    if(display.current.textContent!==label){
      track.current?.firstElementChild?.setAttribute('aria-valuenow',String(+time.toFixed(1)))
      display.current.textContent=label
    }
  }}))
  const timeAt=(e:PointerEvent)=>{
    const rect=track.current!.getBoundingClientRect()
    return Math.max(0,Math.min(length,Math.round((e.clientX-rect.left)/rect.width*length*10)/10))
  }
  const exact=p.times.findIndex(t=>Math.abs(t-p.time)<.05)
  const next=p.times.findIndex(t=>t>p.time+.05)
  const prev=p.times.filter(t=>t<p.time-.05).length-1
  const jump=(i:number)=>{ if(i>=0 && i<p.times.length) p.select(i) }
  const place=(index:number,time:number)=>p.pose(moveKey(p.shots,p.times,index,time),index)
  return <section className="pt-track" aria-label={sx.mapTimeline}>
    <div className="pt-bar">
      <button title={sx.returnStart} onClick={()=>jump(0)} aria-label={sx.start}><IcRestore size={13}/></button>
      <button disabled={prev<0} onClick={()=>jump(prev)} aria-label={sx.previousKeyframe} title={sx.previousKeyframe}><IcChevronLeft size={13}/></button>
      <button className="pt-play" disabled={!end} onClick={p.play}>{p.playing?sx.pause:sx.play}</button>
      <button disabled={next<0} onClick={()=>jump(next)} aria-label={sx.nextKeyframe} title={sx.nextKeyframe}><IcChevronRight size={13}/></button>
      <output ref={display}>{stamp(shown)}</output><span>/ {stamp(end)}</span>
      <div className="ms-spacer"/>
      <button className="pt-key" disabled={p.playing || p.shots.length>=60} onClick={exact>=0?p.append:p.insert}
        title={exact>=0?sx.appendEnd:sx.insertPlayhead}>{sx.keyframe}</button>
      <button disabled={p.playing || exact<0} onClick={p.insert}>{sx.update}</button>
      <button disabled={p.playing || exact<0 || p.shots.length===1} onClick={p.remove} aria-label={sx.deleteKeyframe} title={sx.deleteKeyframe}><IcTrash size={13}/></button>
      <button onClick={()=>setZoom(Math.max(1,zoom/2))} disabled={zoom===1} aria-label={sx.zoomOutTimeline} title={sx.zoomOutTimeline}><IcZoomOut size={13}/></button>
      <button onClick={()=>setZoom(Math.min(32,zoom*2))} disabled={zoom===32} aria-label={sx.zoomTimeline} title={sx.zoomTimeline}><IcZoomIn size={13}/></button>
    </div>
    <div className="pt-scroll">
      <div className="pt-lane" ref={track} style={{width:zoom*100+'%'}}
        onPointerDown={e=>{ if(e.button!==0) return; e.currentTarget.setPointerCapture(e.pointerId);p.seek(timeAt(e)) }}
        onPointerMove={e=>{
          if(!e.currentTarget.hasPointerCapture(e.pointerId) || drag) return
          const time=timeAt(e)
          if(time!==p.time) p.seek(time)
        }}>
        <div className="pt-ticks" role="slider" aria-label={sx.playhead} tabIndex={0}
          aria-valuemin={0} aria-valuemax={length} aria-valuenow={shown}
          onKeyDown={e=>{
            if(['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){
              e.preventDefault()
              p.seek(e.key==='Home'?0:e.key==='End'?end:Math.max(0,Math.min(length,shown+(e.key==='ArrowRight'?.1:-.1))))
            }
          }}>
          {ticks.map(n=><span key={n} style={{left:position(n)}}>{n}s</span>)}
        </div>
        {p.shots.map((q,i)=>{
          const time=drag?.index===i?drag.time:p.times[i]
          const before=drag?.index===i-1?drag.time:p.times[i-1]
          const title=(i+1)+' · '+q.label+' · '+stamp(time)
          return <div key={i}>
            {i>0 && <div className={'pt-clip'+(p.index===i?' active':'')} style={{left:position(before),width:position(time-before)}}>
              <span>{q.orbit?'↻ ':''}{q.label} · {+(time-before).toFixed(2)}s</span>
            </div>}
            <button type="button" className="pt-diamond" aria-label={title} title={title}
              aria-pressed={i===p.index} style={{left:position(time)}}
              onPointerDown={e=>{
                e.stopPropagation()
                if(e.button!==0) return
                p.select(i)
                if(i>0){e.currentTarget.setPointerCapture(e.pointerId);setDrag({index:i,time,length})}
              }}
              onPointerMove={e=>{
                if(!drag || drag.index!==i || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                const target=timeAt(e)
                if(target===drag.time) return
                const moved=moveKey(p.shots,p.times,i,target)
                setDrag({...drag,time:Math.round((p.times[i-1]+moved[i].duration!)*1000)/1000})
              }}
              onPointerUp={()=>{if(drag && drag.time!==p.times[i]) place(i,drag.time);setDrag(null)}}
              onPointerCancel={()=>setDrag(null)}
              onClick={e=>{if(e.detail===0) p.select(i)}}
              onKeyDown={e=>{
                if(i && (e.key==='ArrowLeft'||e.key==='ArrowRight')){
                  e.preventDefault()
                  place(i,time+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?1:.1))
                }
              }}>◆</button>
          </div>
        })}
        <div className="pt-head" ref={playhead} style={{left:position(shown)}}/>
      </div>
    </div>
  </section>
})
