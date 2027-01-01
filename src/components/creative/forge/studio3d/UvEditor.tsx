import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import { beginPreview, cancelPreview, commitPreview, editMesh, setEditSelection, setPreview } from '@/lib/studio3d/editor'
import { moveUvs, uvIslands } from '@/lib/studio3d/mesh/uv'
import { fromFaces } from '@/lib/studio3d/mesh/selection'
import * as A from '@/lib/studio3d/actions'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { useStudio, useStudioShallow } from './context'

/**
 * The UV editor (28.16.7, #733): the edited mesh's faces laid out in UV space
 * over the image they wear, beside the viewport.
 *
 * Click a face to select it (Shift adds), double-click for its island; drag
 * what is selected to move it — one undo step per drag. The buttons unwrap
 * (along seams), smart-project, pack, fit to the square, turn a quarter and
 * flip; what they act on is the selection, or every face when none is.
 * Selecting here selects in the viewport, and the other way round: it is one
 * selection.
 */

const PAD = 16
/** Above this many faces only the selection's islands are drawn: a 100,000-face outline is noise, and slow to draw. */
const DRAW_ALL = 20_000

export function UvEditor() {
  const api = useStudio()
  const { store, words } = api
  const w = words.uv
  const view = useStudioShallow((s) => {
    const target = editMesh(s)
    return { mesh: target?.mesh ?? null, faces: target?.edit.selection.faces ?? null, object: target?.object ?? null, readOnly: s.readOnly, materials: s.doc.materials }
  })
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 360, h: 360 })
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const drag = useRef<{ x: number; y: number; moved: boolean; face: number } | null>(null)

  // the image of the slot the selection wears (the first slot when nothing is selected)
  const imageId = useMemo(() => {
    if (!view.mesh || !view.object) return null
    const first = view.faces && view.faces.size ? [...view.faces][0] : 0
    const slot = view.mesh.faceMaterials[first] ?? 0
    const materialId = view.object.slots[slot] ?? null
    return materialId ? view.materials[materialId]?.textureAssetId ?? null : null
  }, [view.mesh, view.faces, view.object, view.materials])
  useEffect(() => {
    let cancelled = false
    setImageUrl(null)
    if (imageId) void getAssetUrl(imageId).then((url) => !cancelled && setImageUrl(url ?? null))
    return () => {
      cancelled = true
    }
  }, [imageId])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const measure = () => setSize({ w: Math.max(120, element.clientWidth), h: Math.max(120, element.clientHeight) })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // the UV square [0, 1]² in the panel, v up
  const side = Math.max(60, Math.min(size.w, size.h) - PAD * 2)
  const ox = (size.w - side) / 2
  const oy = (size.h - side) / 2
  const toScreen = (u: number, v: number): [number, number] => [ox + u * side, oy + (1 - v) * side]
  const toUv = (x: number, y: number): [number, number] => [(x - ox) / side, 1 - (y - oy) / side]

  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const ratio = window.devicePixelRatio || 1
    element.width = size.w * ratio
    element.height = size.h * ratio
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.w, size.h)
    // the square
    context.strokeStyle = 'rgba(128,128,128,0.6)'
    context.lineWidth = 1
    context.strokeRect(ox, oy, side, side)
    const mesh = view.mesh
    if (!mesh) return
    const selected = view.faces ?? new Set<number>()
    const drawn = mesh.faces.length <= DRAW_ALL ? mesh.faces.map((_, f) => f) : uvIslands(mesh, selected).flat()
    const path = (f: number) => {
      const uv = mesh.uvs[f]
      if (!uv) return
      for (let i = 0; i < uv.length; i += 2) {
        const [x, y] = toScreen(uv[i], uv[i + 1])
        if (i === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      }
      context.closePath()
    }
    context.beginPath()
    for (const f of drawn) if (!selected.has(f)) path(f)
    context.strokeStyle = 'rgba(200,200,200,0.55)'
    context.stroke()
    context.beginPath()
    for (const f of selected) path(f)
    context.fillStyle = 'rgba(255,140,40,0.22)'
    context.fill()
    context.strokeStyle = 'rgba(255,140,40,0.95)'
    context.stroke()
  }, [view.mesh, view.faces, size, ox, oy, side])

  /** The face under a point, the last drawn on top. */
  const faceAt = (x: number, y: number): number | null => {
    const mesh = view.mesh
    if (!mesh) return null
    const [u, v] = toUv(x, y)
    for (let f = mesh.faces.length - 1; f >= 0; f--) {
      const uv = mesh.uvs[f]
      if (uv && inside(u, v, uv)) return f
    }
    return null
  }

  const select = (faces: number[], add: boolean) => {
    const target = editMesh(store.getState())
    if (!target) return
    const current = add ? [...target.edit.selection.faces] : []
    const next = new Set(current)
    for (const f of faces) {
      if (add && next.has(f)) next.delete(f)
      else next.add(f)
    }
    setEditSelection(store, fromFaces(target.mesh, next), 'face')
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !view.mesh) return
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const f = faceAt(x, y)
    if (f !== null && view.faces?.has(f) && !event.shiftKey && !view.readOnly) {
      // a drag of the selection
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { x, y, moved: false, face: f }
      beginPreview(store)
      return
    }
    select(f === null ? [] : [f], event.shiftKey)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const start = drag.current
    if (!start) return
    const box = event.currentTarget.getBoundingClientRect()
    const du = (event.clientX - box.left - start.x) / side
    const dv = -(event.clientY - box.top - start.y) / side
    start.moved = start.moved || Math.abs(du) + Math.abs(dv) > 0.001
    const state = store.getState()
    const base = state.previewBase
    const target = base && editMesh(base)
    if (!target) return
    const moved = moveUvs(target.mesh, target.edit.selection.faces, { offset: [du, dv] })
    setPreview(store, { doc: { ...base.doc, meshes: { ...base.doc.meshes, [target.object.meshId]: moved } } })
  }

  const onPointerUp = () => {
    const start = drag.current
    drag.current = null
    if (!start) return
    if (start.moved) commitPreview(store, 'uv transform')
    else {
      // a click on a selected face, not a drag: that face alone
      cancelPreview(store)
      select([start.face], false)
    }
  }

  const onDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!view.mesh) return
    const box = event.currentTarget.getBoundingClientRect()
    const f = faceAt(event.clientX - box.left, event.clientY - box.top)
    if (f === null) return
    const island = uvIslands(view.mesh).find((faces) => faces.includes(f)) ?? [f]
    select(island, event.shiftKey)
  }

  const button = (label: string, run: () => void, icon?: string) => (
    <button type="button" className="btn h-7 px-2 text-[11px]" disabled={!view.mesh || view.readOnly} onClick={run} title={label}>
      {icon && <CreativeIcon id={icon} size={12} />}
      {label}
    </button>
  )

  return (
    <section aria-label={w.title} className="flex min-h-0 flex-1 flex-col bg-panel" data-uv-editor>
      <header className="flex flex-wrap items-center gap-1 border-b border-bord px-2 py-1.5">
        <h2 className="mr-1 text-xs font-medium">{w.title}</h2>
        {button(w.unwrap, () => A.unwrapSelected(store, 'seams'), 'studio3d.uv')}
        {button(w.smart, () => A.unwrapSelected(store, 'smart'))}
        {button(w.pack, () => A.packSelectedUvs(store))}
        {button(w.fit, () => A.transformSelectedUvs(store, { fit: true }))}
        {button(w.rotate, () => A.transformSelectedUvs(store, { rotation: 90 }))}
        {button(w.flipU, () => A.transformSelectedUvs(store, { scale: [-1, 1] }))}
        {button(w.flipV, () => A.transformSelectedUvs(store, { scale: [1, -1] }))}
        {button(w.bigger, () => A.transformSelectedUvs(store, { scale: [2, 2] }))}
        {button(w.smaller, () => A.transformSelectedUvs(store, { scale: [0.5, 0.5] }))}
      </header>
      <div ref={host} className="relative min-h-0 flex-1 overflow-hidden">
        {imageUrl && view.mesh && (
          <img
            src={imageUrl}
            alt=""
            aria-hidden
            className="pointer-events-none absolute opacity-80 select-none"
            style={{ left: ox, top: oy, width: side, height: side }}
          />
        )}
        <canvas
          ref={canvas}
          role="img"
          aria-label={view.mesh ? w.layout(view.faces?.size ?? 0, view.mesh.faces.length) : w.hint}
          className="absolute inset-0 h-full w-full touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        />
        {!view.mesh && <p className="absolute inset-0 grid place-items-center p-4 text-center text-xs text-muted">{w.hint}</p>}
      </div>
    </section>
  )
}

/** Whether a point is inside a polygon given as flat u, v pairs (even–odd). */
function inside(u: number, v: number, uv: number[]): boolean {
  let hit = false
  const n = uv.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ui = uv[i * 2]
    const vi = uv[i * 2 + 1]
    const uj = uv[j * 2]
    const vj = uv[j * 2 + 1]
    if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi || 1e-12) + ui) hit = !hit
  }
  return hit
}
