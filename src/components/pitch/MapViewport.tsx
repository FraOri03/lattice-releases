import { useEffect, useRef, useState } from 'react'
import type { MapComponent, MapPoint, MapStop, PitchBody } from '@/lib/pitch/model'
import { flatOffset, mapView, renderMap, type LiveMap } from '@/lib/pitch/runtime/maps'
import { mountTerrain } from '@/lib/pitch/runtime/three/terrain3d'
import { STAGE_CSS } from '@/lib/pitch/runtime/styles'
import { resolveAppAsset } from '@/lib/pitch/appAssets'

export type Gesture = 'pan' | 'orbit' | 'pin'

export function MapViewport(props: {
  body: PitchBody; map: MapComponent; camera: MapStop; gesture: Gesture
  urls: Map<string, string>; onPoint: (p: MapPoint) => void; onView: (s: MapStop) => void
  fallback: string; transition: number; index: number
}) {
  const latest = useRef(props)
  latest.current = props
  const root = useRef<HTMLDivElement>(null)
  const live = useRef<LiveMap | null>(null)
  const [flat, setFlat] = useState(false)
  const { map, camera, index, transition } = props
  // Keep the WebGL context across camera gestures. Reload only for a change to the surface or pins.
  const key = JSON.stringify([map.kind, map.imageAssetId, map.heightAssetId, map.layers, map.markers, map.route,
    map.routeFromMarkers, map.relief, map.look, map.ink, map.contours, map.hideLabels, map.labelSize, map.elevation])
  const view = () => {
    const { map: m, camera, index } = latest.current
    return mapView({ ...m, stop: index, stops: m.stops.map((s, i) => i === index ? camera : s), revealed: undefined })
  }
  useEffect(() => {
    const host = root.current!
    const { body, urls } = latest.current
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = STAGE_CSS + '.pmap{width:100%;height:100%}.pmap-tag,.pmap-label{font-size:' + Math.max(10, (map.labelSize ?? 22) * 0.68) + 'px!important}'
    const resolveAsset = async (id: string) => urls.get(id) ?? resolveAppAsset(body.assets[id])
    const v = view()
    const box = renderMap(v, { doc: document, body, still: true, resolveAsset })
    shadow.replaceChildren(style, box)
    let stage: LiveMap | null = null
    if (v.kind === 'terrain') {
      try {
        stage = mountTerrain(box, v, {
          theme: body.theme, resolveAsset,
          gesture: () => latest.current.gesture,
          onView: (s) => latest.current.onView(s),
          onPoint: (p) => latest.current.onPoint(p),
        })
      } catch { stage = null }
    }
    setFlat(!stage && v.kind === 'terrain')
    if (stage) box.classList.add('pmap-gl')
    else {
      box.onclick = (e) => {
        if (latest.current.gesture !== 'pin') return
        const rect = box.getBoundingClientRect()
        const { tx, ty, z } = flatOffset(latest.current.camera)
        latest.current.onPoint({ x: ((e.clientX - rect.left) / rect.width - tx) / z, y: ((e.clientY - rect.top) / rect.height - ty) / z })
      }
      stage = { update(next) {
        const plane = box.querySelector<HTMLElement>('.pmap-plane')
        const { tx, ty, z } = flatOffset(next.stops[next.stop])
        if (plane) plane.style.transform = 'translate(' + tx * 100 + '%, ' + ty * 100 + '%) scale(' + z + ')'
      } }
    }
    live.current = stage
    return () => { live.current = null; stage?.dispose?.(); shadow.replaceChildren() }
  }, [key, map.labelSize])
  useEffect(() => { live.current?.update(view(), transition > 0, transition) }, [index, camera, transition])
  return <>
    <div ref={root} className="ms-viewport" style={{ aspectRatio: map.w / map.h, '--map-ratio': map.w / map.h } as React.CSSProperties} />
    {flat && <span className="ms-fallback">{props.fallback}</span>}
  </>
}
