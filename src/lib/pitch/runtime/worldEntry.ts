import { cityZone, cityKey, validBrowserKey, type CityState } from './worldCity'
import { worldCanvas } from './worldCanvas'
import { inEmilia } from './worldDetail'
import { toShot } from '../worldMap'
import { sampleShot } from '../worldMotion'
import { surfaces, surfaceStyle, type Surface } from '../worldPlan'
import type { LiveMap, MapView } from './maps'

// A key entered in the player follows slide remounts within this document only.
const playbackKeys=new WeakMap<Document,string>()
function mountWorld(host: HTMLElement, v: MapView): LiveMap | null {
  if (!v.world) return null
  let view=v, index=v.stop, override:Surface|undefined
  let consult=false
  let city:CityState='standard'
  let useGoogle=true
  let browserKey=playbackKeys.get(host.ownerDocument) || cityKey(host.ownerDocument.defaultView!)
  const pins = (view:MapView) => view.markers.slice(0,view.revealed).map((p) => ({ longitude:p.x, latitude:p.y, label:p.label }))
  let names:boolean|undefined
  const look = ()=>{
    const style=surfaceStyle(view.world!,override ?? view.stops[index].surface)
    return names===undefined?style:{...style,satelliteLabels:names}
  }
  const doc=host.ownerDocument
  const it=doc.documentElement.lang.startsWith('it')
  const labels=it ? ['Mappa','Altimetria','Satellite'] : ['Map','Elevation','Satellite']
  // Keep the poster visible during startup and on provider or WebGL failure.
  const canvas = worldCanvas(host, look(), pins(v), !!v.routeFromMarkers, toShot(v.stops[index]), {
    settled:()=>refresh(),
    city:state=>{
      city=state
      if(state==='google' || state==='survey') host.classList.add('pw-ready')
      queueMicrotask(refresh)
    },
    status(state) {
      if (state==='ready') host.classList.add('pw-ready')
      if (state==='failed') host.classList.remove('pw-ready')
    },
  })
  host.setAttribute('role','group')
  const tools=doc.createElement('div')
  tools.className='pw-switch'
  tools.dataset.interactive='map'
  tools.setAttribute('role','group')
  tools.setAttribute('aria-label',it?'Tipo di mappa':'Map type')
  for (const event of ['pointerdown','click','dblclick']) tools.addEventListener(event,e=>e.stopPropagation())
  const buttons=surfaces.map((s,i)=>{
    const b=doc.createElement('button')
    b.type='button'
    b.textContent=labels[i]
    b.onclick=()=>{ override=s; apply() }
    tools.append(b)
    return b
  })
  const local=doc.createElement('button')
  local.type='button'
  local.title=it?'Ortofoto AGEA 2023 · Solo consultazione live':'AGEA 2023 · Live viewing only'
  local.textContent='AGEA HD'
  local.onclick=()=>{
    consult=!consult
    local.setAttribute('aria-pressed',String(consult))
    canvas.configure({agea:consult})
  }
  const switchCity=doc.createElement('button')
  switchCity.type='button'
  const panel=doc.createElement('dialog')
  panel.className='pw-key-panel'
  const info=doc.createElement('p')
  info.textContent=it?'Google Maps 3D usa una chiave browser con possibili costi sul tuo account. Vale per questa presentazione fino alla chiusura o alla ricarica.':
    'Google Maps 3D requires a browser key and may incur charges on your account. The key stays in this presentation until closed or reloaded.'
  const input=doc.createElement('input')
  input.type='password'
  input.autocomplete='off'
  input.placeholder=it?'Chiave browser per Maps JavaScript API':'Maps JavaScript API browser key'
  input.setAttribute('aria-label',input.placeholder)
  const close=doc.createElement('button')
  close.textContent=it?'Annulla':'Cancel'
  close.onclick=()=>panel.close()
  const submit=doc.createElement('button')
  submit.textContent=it?'Collega':'Connect'
  submit.onclick=()=>{
    if(!validBrowserKey(input.value.trim())){
      info.textContent=it?'Verifica la chiave browser.':'Check your browser key.'
      return
    }
    browserKey=input.value.trim()
    playbackKeys.set(doc,browserKey)
    panel.close()
    useGoogle=true
    canvas.cityKey(browserKey)
  }
  panel.onclose=()=>{input.value=''}
  for(const event of ['pointerdown','click','dblclick','keydown']) panel.addEventListener(event,e=>e.stopPropagation())
  panel.append(info,input,close,submit)
  switchCity.onclick=()=>{
    if(!browserKey || city==='failed') {panel.showModal();return}
    useGoogle=!useGoogle
    canvas.cityKey(useGoogle?browserKey:'')
    refresh()
  }
  const captions=doc.createElement('button')
  captions.type='button'
  captions.textContent=it?'Etichette':'Labels'
  captions.onclick=()=>{names=!look().satelliteLabels;apply()}
  tools.append(captions,local,switchCity)
  host.append(tools,panel)
  canvas.cityKey(browserKey)
  function refresh() {
    const s=look()
    captions.hidden=s.surface!=='satellite'
    captions.setAttribute('aria-pressed',String(!!s.satelliteLabels))
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(s.surface===surfaces[i])))
    const q=canvas.read()
    switchCity.hidden=!cityZone(s,q)
    switchCity.textContent=city==='google'?(it?'Solo fotografia':'Imagery only'):city==='loading'?'Google 3D…':
      city==='failed'?(it?'Google 3D · riprova':'Google 3D · retry'):'Google 3D'
    local.hidden=city==='google'||city==='loading'||city==='survey'||city==='streaming'||!(s.hd && s.surface==='satellite' && inEmilia(q) && q.zoom>=12)
  }
  function apply() {
    canvas.style(look(),pins(view),!!view.routeFromMarkers)
    refresh()
  }
  tools.addEventListener('pointerenter',refresh)
  host.addEventListener('focusin',refresh)
  host.addEventListener('pointerenter',refresh)
  refresh()
  return {
    dispose(){
      host.removeEventListener('focusin',refresh)
      host.removeEventListener('pointerenter',refresh)
      panel.remove()
      browserKey=''
      tools.remove()
      canvas.dispose()
    },
    // the playhead's frame between two steps: the player's own leg, `sampleShot`, at `t` (after 43)
    pose(from, to, t) {
      if (!from.world || !to.world) return
      const next=t>0 ? to : from
      if (next.stop!==index) override=undefined
      view=next
      index=next.stop
      apply()
      canvas.pose(sampleShot(toShot(from.stops[from.stop]),toShot(to.stops[to.stop]),t))
    },
    update(next, animate, ms) {
      if (!next.world) return
      const changed=next.stop!==index
      view=next
      index=next.stop
      if (changed) override=undefined
      apply()
      if (changed) canvas.go(toShot(next.stops[index]),animate ? ms : 0,{from:canvas.read()})
    },
  }
}
;(window as Window & { __pitchWorld?:typeof mountWorld }).__pitchWorld=mountWorld
