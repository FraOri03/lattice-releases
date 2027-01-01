import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { toast } from '@/components/ui/Toaster'
import { editMesh, update } from '@/lib/studio3d/editor'
import { stats } from '@/lib/studio3d/mesh/topology'
import { useStudio, useStudioShallow } from './context'
import { StudioEngine, type GpuBackend, type ScreenRect } from './viewport/engine'
import { Interaction, type ModalInfo } from './viewport/interaction'
import type { NamedView } from './viewport/navigator'
import { PALETTES } from './viewport/palette'
import { installStudio3dDevHooks } from './viewport/devHooks'
import { useLocale } from '@/lib/i18n'
import { acceptMaterial, droppedMaterial, wear } from './materialDrag'
import { NavGizmo } from './NavGizmo'
import { AdjustLast } from './AdjustLast'
import { readView, writeView } from './useScene'

/**
 * The viewport and what is drawn over it: the view's name, the operation in
 * progress with its numbers, the selection box, the orientation gizmo, the
 * camera's frame, and the panel that adjusts the last operation.
 */
export function Viewport({ onContextMenu, onReady, onModal }: { onContextMenu(clientX: number, clientY: number): void; onReady?(engine: StudioEngine | null): void; onModal?(info: ModalInfo | null): void }) {
  const api = useStudio()
  const { store, words } = api
  const locale = useLocale()
  const host = useRef<HTMLDivElement>(null)
  const [engine, setEngine] = useState<StudioEngine | null>(null)
  const [failed, setFailed] = useState(false)
  const [backend, setBackend] = useState<GpuBackend | null>(null)
  // a new engine for each lost GPU device: three's WebGPU renderer does not come back from one
  const [generation, setGeneration] = useState(0)
  const [modal, setModal] = useState<ModalInfo | null>(null)
  const [box, setBox] = useState<ScreenRect | null>(null)
  const [viewState, setViewState] = useState<{ named: NamedView; orthographic: boolean }>({ named: 'user', orthographic: false })
  const wordsRef = useRef(words)
  wordsRef.current = words
  const [frame, setFrame] = useState<ScreenRect | null>(null)
  const listeners = useRef(new Set<() => void>())
  const theme = useStore((s) => s.theme)
  const themeRef = useRef(theme)
  themeRef.current = theme
  const navigationRef = useRef(api.navigation)
  navigationRef.current = api.navigation
  const contextMenuRef = useRef(onContextMenu)
  contextMenuRef.current = onContextMenu
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onModalRef = useRef(onModal)
  onModalRef.current = onModal

  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  useEffect(() => {
    const element = host.current
    if (!element) return
    let created: StudioEngine
    let interaction: Interaction | null = null
    let viewTimer = 0
    const describe = () => {
      // the engine's first resize reports a view before the constructor has returned
      if (!created) return
      const nav = created.navigator
      // the view, not its name: the name is the current language's, at render
      setViewState({ named: nav.named, orthographic: nav.camera.type === 'OrthographicCamera' })
      setFrame(nav.inCameraView ? created.cameraFrame(store.getState().doc) : null)
    }
    try {
      created = new StudioEngine(element, PALETTES[themeRef.current], {
        onAssetError: (name) => toast.warning(wordsRef.current.notices.assetFailed(name)),
        onView: () => {
          if (!created) return
          for (const listener of listeners.current) listener()
          describe()
          window.clearTimeout(viewTimer)
          viewTimer = window.setTimeout(() => writeView(api.sceneId, created.navigator.serialize()), 400)
        },
        onGizmoStart: () => interaction?.gizmoStart(),
        onGizmoChange: (value) => interaction?.gizmoChange(value),
        onGizmoEnd: () => {
          const tool = store.getState().tool
          interaction?.gizmoEnd(tool === 'rotate' ? 'rotate' : tool === 'scale' ? 'scale' : 'translate')
        },
        onBackend: setBackend,
        onFailed: () => setFailed(true),
        onLost: () => setGeneration((n) => n + 1),
      })
    } catch {
      setFailed(true)
      return
    }
    interaction = new Interaction(
      {
        store,
        engine: created,
        navigation: () => navigationRef.current,
        label: (kind) => wordsRef.current.ops[kind === 'inset' ? 'mesh.inset' : kind === 'loopcut' ? 'mesh.loopCut' : `transform.${kind}`],
        onModal: (info) => {
          setModal(info)
          onModalRef.current?.(info)
        },
        onBox: setBox,
        onContextMenu: (x, y) => contextMenuRef.current(x, y),
        run: (id) => api.run(id),
      },
      created.canvas,
    )
    created.canvas.tabIndex = 0
    created.canvas.setAttribute('aria-label', words.viewport)
    api.context.engine = created
    api.context.interaction = interaction
    const saved = readView(api.sceneId, api.projectId)
    if (saved) created.navigator.restore(saved)
    created.sync(store.getState())
    if (!saved) {
      // a first look frames what has a surface: lights and cameras sit far out
      const doc = store.getState().doc
      const solids = doc.order.filter((id) => doc.objects[id]?.type === 'mesh' || doc.objects[id]?.type === 'model')
      const sphere = created.boundsOf(solids.length ? solids : undefined)
      if (sphere) created.navigator.frame(sphere.center, sphere.radius * 1.15, false)
    }
    const unsubscribe = store.subscribe((state) => created.sync(state))
    const uninstallDevHooks = installStudio3dDevHooks({ engine: created, store, run: (id) => api.run(id) })
    setEngine(created)
    onReadyRef.current?.(created)
    describe()
    return () => {
      unsubscribe()
      uninstallDevHooks()
      window.clearTimeout(viewTimer)
      writeView(api.sceneId, created.navigator.serialize())
      interaction?.dispose()
      api.context.engine = null
      api.context.interaction = null
      onReadyRef.current?.(null)
      created.dispose()
      setEngine(null)
      setBackend(null)
    }
    // the engine lives as long as the viewport (or its GPU device); words and theme are read through refs
  }, [store, generation])

  useEffect(() => {
    engine?.setPalette(PALETTES[theme])
  }, [engine, theme])

  const view = useStudioShallow((s) => {
    const target = editMesh(s)
    const active = s.selection.active ? s.doc.objects[s.selection.active] : undefined
    return {
      mode: s.mode,
      activeName: target ? target.object.name : active?.name ?? '',
      empty: s.doc.order.length === 0,
      showStats: s.overlays.stats,
      objects: s.doc.order.length,
      selectedObjects: s.selection.ids.length,
      editMeshData: target?.mesh ?? null,
      selectedVerts: target?.edit.selection.verts.size ?? 0,
      selectedEdges: target?.edit.selection.edges.size ?? 0,
      selectedFaces: target?.edit.selection.faces.size ?? 0,
      readOnly: s.readOnly,
      doc: s.doc,
    }
  })

  const editStats = useMemo(() => (view.editMeshData ? stats(view.editMeshData) : null), [view.editMeshData])

  useEffect(() => {
    if (engine?.navigator.inCameraView) setFrame(engine.cameraFrame(view.doc))
  }, [engine, view.doc])

  return (
    <div
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-bg"
      onDragOver={(event) => !view.readOnly && acceptMaterial(event)}
      onDrop={(event) => {
        // a material dropped on an object is the object's (28.16.14), in the slot of the face under the pointer
        const payload = engine && !view.readOnly ? droppedMaterial(event) : null
        const box = host.current?.getBoundingClientRect()
        if (!payload || !engine || !box) return
        event.preventDefault()
        const [x, y] = [event.clientX - box.left, event.clientY - box.top]
        void engine.pickObject(x, y).then((id) => {
          const object = id ? store.getState().doc.objects[id] : undefined
          if (object?.type !== 'mesh' && object?.type !== 'model') {
            toast.info(words.material.nothingThere)
            return
          }
          wear(store, locale, payload, [object.id], object.type === 'mesh' ? engine.slotAt(object.id, x, y) : 0)
          // Solid shows colours, not materials
          if (store.getState().shading === 'solid') update(store, { shading: 'material' })
        })
      }}
    >
      <div ref={host} role="region" aria-label={words.viewport} className="absolute inset-0" />
      {failed && (
        <p role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-xs text-muted">
          {words.rendererFailed}
        </p>
      )}
      {frame && <CameraFrame rect={frame} />}
      {engine && (
        <>
          <div className="pointer-events-none absolute top-2 left-3 text-xs text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
            <div className="font-medium">
              {viewState.named === 'camera'
                ? words.views.camera
                : `${words.views[viewState.named]} · ${viewState.orthographic ? words.views.orthographic : words.views.perspective}`}
            </div>
            <div className="text-white/75">
              {view.mode === 'edit' ? words.modes.edit : words.modes.object}
              {view.activeName ? ` · ${view.activeName}` : ''}
            </div>
            {view.showStats && (
              <div className="mt-1 space-y-0.5 text-[11px] text-white/80 tabular-nums">
                {editStats ? (
                  <>
                    <div>{words.status.verts(view.selectedVerts, editStats.verts)}</div>
                    <div>{words.status.edges(view.selectedEdges, editStats.edges)}</div>
                    <div>{words.status.faces(view.selectedFaces, editStats.faces)}</div>
                    <div>{words.status.tris(editStats.tris)}</div>
                  </>
                ) : (
                  <div>{words.status.objects(view.selectedObjects, view.objects)}</div>
                )}
                {backend && <div>{words.status.backend(backend === 'webgpu' ? 'WebGPU' : 'WebGL 2')}</div>}
              </div>
            )}
          </div>
          <div className="absolute top-2 right-2">
            <NavGizmo engine={engine} words={words} subscribe={subscribe} onCamera={() => api.run('view.camera')} />
          </div>
          {modal && <ModalHeader info={modal} />}
          {modal?.circle && (
            <div
              aria-hidden
              className="pointer-events-none absolute rounded-full border border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
              style={{ left: modal.circle.x - modal.circle.r, top: modal.circle.y - modal.circle.r, width: modal.circle.r * 2, height: modal.circle.r * 2 }}
            />
          )}
          {box && (
            <div
              aria-hidden
              className="pointer-events-none absolute border border-dashed border-white/90 bg-white/10 mix-blend-difference"
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          )}
          {view.empty && !modal && (
            <div className="pointer-events-none absolute inset-x-0 bottom-16 flex justify-center">
              <div className="rounded-lg bg-black/45 px-4 py-2 text-center text-xs text-white/90">
                <div className="font-medium">{words.emptyScene}</div>
                <div className="text-white/75">{words.emptyHint}</div>
              </div>
            </div>
          )}
          <AdjustLast />
        </>
      )}
    </div>
  )
}

/** The output frame while looking through the camera: outside it, dimmed. */
function CameraFrame({ rect }: { rect: ScreenRect }) {
  const shade = 'pointer-events-none absolute bg-black/45'
  return (
    <>
      <div aria-hidden className={shade} style={{ left: 0, top: 0, right: 0, height: rect.y }} />
      <div aria-hidden className={shade} style={{ left: 0, top: rect.y + rect.h, right: 0, bottom: 0 }} />
      <div aria-hidden className={shade} style={{ left: 0, top: rect.y, width: rect.x, height: rect.h }} />
      <div aria-hidden className={shade} style={{ left: rect.x + rect.w, top: rect.y, right: 0, height: rect.h }} />
      <div aria-hidden className="pointer-events-none absolute border border-white/70" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
    </>
  )
}

function ModalHeader({ info }: { info: ModalInfo }) {
  const { words } = useStudio()
  const name =
    info.kind === 'box'
      ? words.ops['select.box']
      : info.kind === 'inset'
        ? words.ops['mesh.inset']
        : info.kind === 'loopcut'
          ? words.ops['mesh.loopCut']
          : info.kind === 'circle'
            ? words.ops['select.circle']
          : info.kind === 'knife'
            ? words.ops['mesh.knife']
            : words.ops[`transform.${info.kind}`]
  const orientation = info.orientation === 'local' ? words.orientation.local : words.orientation.global
  const constraint =
    info.axis === 'normal'
      ? words.modal.normal
      : info.axis
        ? info.plane
          ? words.modal.plane(info.axis, orientation)
          : words.modal.along(info.axis, orientation)
        : info.kind === 'translate' || info.kind === 'rotate'
          ? words.modal.view
          : ''
  const unit = info.kind === 'rotate' ? '°' : info.kind === 'scale' ? '×' : ''
  const values = info.kind === 'knife'
    ? words.modal.knifePoints(info.points ?? 0)
    : info.kind === 'loopcut'
    ? words.modal.cuts(info.cuts ?? 1)
    : info.kind === 'inset'
      ? `${words.modal.insetThickness} ${fmt(info.values[0])}${info.values.length > 1 ? ` · ${words.modal.insetDepth} ${fmt(info.values[1])}` : ''}`
      : info.values.map((v) => `${fmt(v)}${unit}`).join('  ')
  const flags = [info.snapping ? words.modal.snapping : '', info.precision ? words.modal.precision : '', info.typed ? words.modal.typed(info.typed) : ''].filter(Boolean).join(' · ')
  return (
    <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
      <div className="max-w-[80%] rounded-md bg-black/60 px-3 py-1.5 text-center text-xs text-white shadow-lg">
        {info.kind === 'box' ? (
          <span>{words.modal.boxHint}</span>
        ) : (
          <>
            <span className="font-semibold">{name}</span>
            {values && <span className="ml-2 tabular-nums">{values}</span>}
            {constraint && <span className="ml-2 text-white/75">{constraint}</span>}
            {flags && <span className="ml-2 text-[#9bd6ff]">{flags}</span>}
          </>
        )}
      </div>
    </div>
  )
}

const fmt = (value: number | undefined) => (value === undefined ? '' : Number(value.toFixed(3)).toString())
