import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '@/store/useStore'
import { openIdOf } from '@/lib/tabs/openEntity'
import { useLinkPart } from '@/lib/nav/linkPart'
import type { DrawingSummary } from '@/lib/creative/modes/drawingIndex'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import { IcPlus } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { migrateProjectScene } from '@/lib/studio3d/sceneDocument'
import { keepOpenScenes } from '@/lib/studio3d/liveScenes'
import { SCENE_FILE_EXTENSION, SCENE_FILE_MIME } from '@/lib/studio3d/sceneFile'
import { backupScene, createScene, exportScene, importSceneFromFile, renameScene } from './sceneActions'
import { RevisionsDialog } from './Revisions'
import { UvEditor } from './UvEditor'
import { creativeVersions, provideVersionSource } from '@/lib/creative/services/versions'
import { captureScene, revisionScene, SCENE_VERSION_POLICY } from '@/lib/studio3d/sceneRevisions'
import { toast } from '@/components/ui/Toaster'
import { ContextMenu, type MenuController, type MenuEntry } from '@/components/ui/ContextMenu'
import { downloadBlob } from '@/lib/download'
import { detached } from '@/lib/async/detached'
import { commit, update, type Params, type StudioStore } from '@/lib/studio3d/editor'
import { comboOf, resolveKey } from '@/lib/studio3d/keymap'
import * as A from '@/lib/studio3d/actions'
import { installStudioIcons } from './icons'
import { StudioContext, type StudioApi } from './context'
import { runOperator, type MenuId, type OperatorContext, type StudioUi } from './operators'
import { useStudio3dWords, type StudioWords } from './words'
import { readLayout, useScene, writeLayout, type LayoutPrefs, type SaveResult, type SaveStatus } from './useScene'
import { menuFor, opItem } from './menus'
import { Header } from './Header'
import { ToolShelf } from './ToolShelf'
import { Viewport } from './Viewport'
import { Outliner } from './Outliner'
import { Properties } from './Properties'
import { StatusBar } from './StatusBar'
import { ModelPicker, OperatorSearch, RenameDialog } from './Dialogs'
import { PieMenu, type PieItem } from './PieMenu'
import type { ModalInfo, NavigationPreset } from './viewport/interaction'

installStudioIcons()

/** The material node editor (28.16.13): its own chunk, loaded the first time it opens. */
const MaterialsWorkspace = lazy(() => import('./materials/MaterialsWorkspace'))

/**
 * The 3D Studio: a scene editor in the Forge environment, with the working
 * habits 3D artists bring from the tools they know — a viewport you orbit,
 * Object and Edit modes, G/R/S with axis keys and typed values, extrude,
 * inset and loop cut, modifiers, an outliner and a properties editor, pie
 * menus and a command search — inside Lattice: its theme, its two languages,
 * its project assets in and out, and its work modes (Review is read-only).
 *
 * The final render is not here: the render engine plugs in on top of the
 * scene later. What is here is everything up to it.
 */
export default function Studio3D({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const words = useStudio3dWords()
  // the scene shown is the one whose tab is selected (28.16.2)
  const sceneId = useStore((s) => openIdOf(s, 'scene'))
  const known = useStore((s) => s.drawingsKnown)
  const [none, setNone] = useState(false)
  const entered = useRef(false)

  // the scenes kept in memory follow the tabs: a closed tab lets its history go
  const openTabs = useStore(useShallow((s) => Object.values(s.tabSessions).flatMap((session) => session.tabs.filter((tab) => tab.kind === 'scene').map((tab) => tab.id))))
  useEffect(() => keepOpenScenes(new Set(openTabs)), [openTabs])

  // entering the 3D Studio opens the project's last scene, or brings the first studio's over; with none, the empty state
  useEffect(() => {
    if (sceneId) {
      entered.current = true
      setNone(false)
      return
    }
    if (!known) return
    if (entered.current) {
      // the last scene's tab was closed here: the empty state, with the project's scenes to pick from
      setNone(true)
      return
    }
    let cancelled = false
    void (async () => {
      const migrated = await migrateProjectScene(projectId, words.scenes.defaultTitle).catch(() => null)
      // entered only once the entry has been seen through: an effect run twice (React's
      // development double mount) cancels the first look and must not count it
      if (cancelled) return
      entered.current = true
      if (migrated) {
        toast.info(words.notices.migrated)
        useStore.getState().openCreativeDocument('forge', migrated, 'scene')
        return
      }
      const s = useStore.getState()
      const remembered = s.lastCreativeTab[`${projectId}:scene`]
      const last = remembered && s.drawings[remembered]?.kind === 'scene' && s.drawings[remembered].projectId === projectId ? remembered : latestScene(s.drawings, projectId)
      if (last) s.openCreativeDocument('forge', last, 'scene')
      else setNone(true)
    })()
    return () => {
      cancelled = true
    }
  }, [sceneId, known, projectId, words])

  if (sceneId) return <SceneEditor key={sceneId} projectId={projectId} sceneId={sceneId} readOnly={readOnly} words={words} />
  if (none) return <NoScene projectId={projectId} readOnly={readOnly} words={words} />
  return (
    <section aria-label={words.title} aria-busy="true" className="grid min-h-0 min-w-0 flex-1 place-items-center bg-panel text-xs text-muted">
      {words.scenes.opening}
    </section>
  )
}

function latestScene(drawings: Record<string, DrawingSummary>, projectId: string): string | undefined {
  let best: [string, DrawingSummary] | undefined
  for (const entry of Object.entries(drawings)) {
    if (entry[1].projectId !== projectId || entry[1].kind !== 'scene') continue
    if (!best || entry[1].modifiedAt > best[1].modifiedAt) best = entry
  }
  return best?.[0]
}

/** The 3D Studio with no scene open: create one, import one, or pick one of the project's. */
function NoScene({ projectId, readOnly, words }: { projectId: string; readOnly: boolean; words: StudioWords }) {
  const drawings = useStore((s) => s.drawings)
  const input = useRef<HTMLInputElement>(null)
  const scenes = Object.entries(drawings)
    .filter(([, d]) => d.projectId === projectId && d.kind === 'scene')
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center bg-bg">
      <EmptyRegion
        kind="none"
        icon={<CreativeIcon id="forge.workspace.3d-studio" size={26} />}
        title={words.scenes.none}
        body={words.scenes.noneBody}
        action={readOnly ? undefined : { label: words.scenes.create, icon: <IcPlus size={13} aria-hidden />, onClick: () => void createScene(projectId, words).catch(detached('studio3d create scene')) }}
      >
        {!readOnly && (
          <button type="button" onClick={() => input.current?.click()} className="btn mt-1 h-7 cursor-pointer rounded-md px-2.5 text-[12px]">
            {words.scenes.import}
          </button>
        )}
        {scenes.length > 0 && (
          <ul aria-label={words.scenes.list} className="mt-2 w-full max-w-sm overflow-hidden rounded-lg border border-bord text-left">
            {scenes.slice(0, 8).map(([id, d]) => (
              <li key={id} className="border-b border-bord last:border-b-0">
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-[12px] hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset"
                  onClick={() => useStore.getState().openCreativeDocument('forge', id, 'scene')}
                >
                  <CreativeIcon id="forge.workspace.3d-studio" size={13} />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </EmptyRegion>
      <SceneFileInput inputRef={input} projectId={projectId} words={words} />
    </div>
  )
}

/** The hidden picker for a scene file. */
function SceneFileInput({ inputRef, projectId, words }: { inputRef: RefObject<HTMLInputElement | null>; projectId: string; words: StudioWords }) {
  return (
    <input
      ref={inputRef}
      type="file"
      hidden
      accept={`${SCENE_FILE_EXTENSION},${SCENE_FILE_MIME},application/zip`}
      onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void importSceneFromFile(projectId, file, words).catch(detached('studio3d import scene'))
      }}
    />
  )
}

/** One scene, opened: its store (kept while its tab is), or why it could not be. */
function SceneEditor({ projectId, sceneId, readOnly, words }: { projectId: string; sceneId: string; readOnly: boolean; words: StudioWords }) {
  const { store, problem, missing, status, saveNow } = useScene(projectId, sceneId, readOnly)

  // the AI panel's link to this scene, or to the objects selected in it (44.7)
  useLinkPart(
    store && sceneId,
    () => ({ items: [...(store?.getState().selection.ids ?? [])] }),
    ({ items }) => store && A.selectObjects(store, items),
  )

  useEffect(() => {
    if (missing) toast.warning(words.notices.missingMeshes(missing))
  }, [missing, words])

  if (problem) {
    return (
      <section aria-label={words.title} className="grid min-h-0 min-w-0 flex-1 place-items-center bg-panel p-6 text-center text-xs text-muted">
        <p role="alert">{problem === 'newer' ? words.scenes.newer : problem === 'damaged' ? words.scenes.damaged : words.scenes.notFound}</p>
      </section>
    )
  }
  if (!store) {
    return (
      <section aria-label={words.title} aria-busy="true" className="grid min-h-0 min-w-0 flex-1 place-items-center bg-panel text-xs text-muted">
        {words.loading}
      </section>
    )
  }
  return <Studio key={sceneId} projectId={projectId} sceneId={sceneId} store={store} words={words} status={status} saveNow={saveNow} />
}

type PointMenu = { entries: MenuEntry[]; x: number; y: number; label: string } | null
type PieKind = 'shading' | 'view' | 'snap' | 'pivot' | 'orientation' | 'selectMode'
type Pie = { kind: PieKind; x: number; y: number; releaseKey?: string } | null

type PointMenuId = 'similar' | 'add' | 'context' | 'apply' | 'merge' | 'objectDelete' | 'meshDelete'
const isPointMenu = (menu: MenuId): menu is PointMenuId => ['similar', 'add', 'context', 'apply', 'merge', 'objectDelete', 'meshDelete'].includes(menu)

const PIE_OF_MENU: Partial<Record<MenuId, PieKind>> = {
  shadingPie: 'shading',
  viewPie: 'view',
  snapPie: 'snap',
  pivotPie: 'pivot',
  orientationPie: 'orientation',
  selectModePie: 'selectMode',
}

function Studio({ projectId, sceneId, store, words, status, saveNow }: { projectId: string; sceneId: string; store: StudioStore; words: StudioWords; status: SaveStatus; saveNow(): Promise<SaveResult> }) {
  const root = useRef<HTMLElement>(null)
  const viewportBox = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const sceneInput = useRef<HTMLInputElement>(null)
  const [renamingScene, setRenamingScene] = useState(false)
  const [revisionsOpen, setRevisionsOpen] = useState(false)
  const sceneTitle = useStore((s) => s.drawings[sceneId]?.title ?? words.scenes.defaultTitle)
  const sceneTitleRef = useRef(sceneTitle)
  sceneTitleRef.current = sceneTitle
  const [layout, setLayout] = useState<LayoutPrefs>(readLayout)
  const [maximized, setMaximized] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [pointMenu, setPointMenu] = useState<PointMenu>(null)
  const [pie, setPie] = useState<Pie>(null)
  const [modal, setModal] = useState<ModalInfo | null>(null)
  /** The scene, or the Materials screen in its place (the node editor of the frames). */
  const [materials, setMaterials] = useState<{ open: boolean; id?: string }>({ open: false })
  const materialsOpen = useRef(false)
  materialsOpen.current = materials.open
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const lastKey = useRef<string | undefined>(undefined)

  useEffect(() => writeLayout(layout), [layout])

  /** Where a menu opened from the keyboard appears: at the pointer over the viewport, else the viewport's middle. */
  const menuPoint = useCallback(() => {
    if (pointer.current) return pointer.current
    const box = viewportBox.current?.getBoundingClientRect()
    return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  }, [])

  const notify = useCallback((text: string) => {
    toast.info(text)
  }, [])

  const context = useRef<OperatorContext>({ store, engine: null, interaction: null, words, ui: null as unknown as StudioUi })
  context.current.words = words

  const [navigation, setNavigationState] = useState<NavigationPreset>(layout.navigation)
  const setNavigation = useCallback((preset: NavigationPreset) => {
    setNavigationState(preset)
    setLayout((current) => ({ ...current, navigation: preset }))
  }, [])

  const importFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    const { importFiles: importAll } = await import('@/lib/import/ImportService')
    const outcomes = await importAll(files)
    for (const outcome of outcomes) {
      if (outcome.kind === 'error') {
        toast.error(words.notices.importFailed(outcome.fileName), outcome.message)
        continue
      }
      if (outcome.kind !== 'asset' || outcome.asset.kind !== 'model3d') continue
      const asset = outcome.asset
      if (asset.projectId !== projectId) useStore.getState().patchAsset(asset.id, { projectId })
      if (['glb', 'gltf', 'obj', 'stl'].includes((asset.ext || '').toLowerCase())) {
        A.addModel(store, asset.id, asset.name)
        toast.success(words.notices.imported(asset.name))
      }
    }
  }, [projectId, store, words])

  const saveToProject = useCallback(async (blob: Blob, fileName: string) => {
    const { importFile } = await import('@/lib/import/ImportService')
    const outcome = await importFile(new File([blob], fileName, { type: blob.type }))
    if (outcome.kind === 'error') throw new Error(outcome.message)
    if ('asset' in outcome && outcome.asset.projectId !== projectId) useStore.getState().patchAsset(outcome.asset.id, { projectId })
    toast.success(words.notices.savedToProject(fileName))
  }, [projectId, words])

  /** Files take the scene's title (28.16.2: a project has several). */
  const sceneName = useCallback(() => {
    const base = (sceneTitleRef.current || 'scene').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'scene'
    return base
  }, [])

  const ui: StudioUi = useMemo(() => ({
    notify,
    openMenu: (menu: MenuId) => {
      const at = menuPoint()
      const api = apiRef.current
      const pieKind = PIE_OF_MENU[menu]
      if (pieKind) {
        setPie({ kind: pieKind, x: at.x, y: at.y, releaseKey: lastKey.current })
        return
      }
      if (!isPointMenu(menu)) return
      const label = menu === 'add' ? words.menus.add : menu === 'merge' ? words.menus.merge : menu === 'similar' ? words.ops['select.similar'] : menu === 'apply' ? words.menus.apply : menu === 'context' ? words.menus.context : words.menus.delete
      setPointMenu({ entries: menuFor(api, menu), x: at.x, y: at.y, label })
    },
    openSearch: () => setSearchOpen(true),
    rename: (id: string) => setRenaming(id),
    pickModel: () => setPicking(true),
    importModel: () => fileInput.current?.click(),
    exportScene: (format, toProject) => {
      const doc = store.getState().doc
      const name = `${sceneName()}.${format}`
      void import('./viewport/exporters')
        .then(({ exportFile }) => exportFile(doc, format))
        .then(async ({ blob, missing }) => {
          if (toProject) await saveToProject(blob, name)
          else {
            downloadBlob(name, blob)
            toast.success(words.notices.exported(name))
          }
          // the file is written; what could not go in it is said, not hidden
          if (missing.length) toast.warning(words.notices.leftOut(missing))
        })
        .catch(() => toast.error(words.notices.exportFailed))
    },
    snapshot: (toProject) => {
      const engine = context.current.engine
      if (!engine) return
      const name = `${sceneName()}-view.png`
      void engine.snapshot().then(async (blob) => {
        if (!blob) {
          toast.error(words.notices.exportFailed)
          return
        }
        if (toProject) await saveToProject(blob, name)
        else downloadBlob(name, blob)
      }).catch(() => toast.error(words.notices.exportFailed))
    },
    toggle: (panel) => {
      if (panel === 'maximize') setMaximized((value) => !value)
      else setLayout((current) => ({ ...current, [panel]: !current[panel] }))
    },
    focusLastOp: () => document.getElementById('studio3d-adjust-last')?.focus(),
    newScene: () => void createScene(projectId, words).catch(detached('studio3d new scene')),
    importScene: () => sceneInput.current?.click(),
    exportSceneFile: () => void exportScene(sceneTitleRef.current, store.getState().doc, words),
    renameScene: () => setRenamingScene(true),
    revisions: () => setRevisionsOpen(true),
    saveRevision: () => {
      const channel = creativeVersions()
      if (!channel) {
        notify(words.revisions.unavailable)
        return
      }
      void channel.save(projectId, sceneId, words.revisions.manualLabel).then((entry) => {
        if (entry) toast.success(words.revisions.saved)
        else toast.error(words.revisions.failed)
      })
    },
    backupScene: () => void backupScene(sceneTitleRef.current, store.getState().doc, words),
    convertToMesh: () => {
      const state = store.getState()
      const id = state.selection.active
      const object = id ? state.doc.objects[id] : undefined
      if (!id || object?.type !== 'model') return
      notify(words.notices.converting(object.name))
      void import('./convertModel').then(({ convertModelObject }) => convertModelObject(store, id, projectId)).then((outcome) => {
        if (outcome.ok) toast.success(words.notices.converted(object.name, outcome.triangles, outcome.slots))
        else if (outcome.reason === 'animated') toast.warning(words.notices.convertAnimated)
        else if (outcome.reason === 'empty') toast.warning(words.notices.convertEmpty)
        else if (outcome.reason === 'readOnly') notify(words.notices.readOnly)
        else toast.error(words.notices.convertFailed)
      }).catch(() => toast.error(words.notices.convertFailed))
    },
    save: () => {
      // the notice follows what the storage answered, not the attempt
      void saveNow().then((result) => {
        if (result === 'saved') notify(words.notices.saved)
        else if (result === 'failed') toast.error(words.notices.saveFailed)
        else if (result === 'readOnly') notify(words.notices.readOnly)
      })
    },
  }), [menuPoint, notify, projectId, sceneId, saveNow, saveToProject, sceneName, store, words])

  // revisions (28.16.4): the version service captures and restores this scene through its store while it is open
  useEffect(() => {
    const withdraw = provideVersionSource(sceneId, {
      capture: () => captureScene(store.getState().doc, sceneTitleRef.current),
      restore: async (data) => {
        const read = await revisionScene(data)
        if (!read) return false
        if (read.missing.length) toast.warning(words.notices.missingMeshes(read.missing.length))
        return commit(store, 'restore revision', () => ({ doc: read.doc, mode: 'object', edit: null, selection: { ids: [], active: null } }))
      },
    })
    // the 3D policy: a revision is due after enough steps, for long enough
    let edits = 0
    let since = Date.now()
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.past.length === previous.past.length || state.readOnly) return
      edits++
      if (!SCENE_VERSION_POLICY.due({ edits, sinceMs: Date.now() - since, size: state.doc.order.length })) return
      creativeVersions()?.due(projectId, sceneId)
      edits = 0
      since = Date.now()
    })
    return () => {
      unsubscribe()
      withdraw()
    }
  }, [projectId, sceneId, store, words])
  context.current.ui = ui

  const run = useCallback((id: string, params?: Params) => runOperator(context.current, id, params), [])
  const openMaterials = useCallback((materialId?: string) => setMaterials({ open: true, id: materialId }), [])
  const api: StudioApi = useMemo(() => ({ projectId, sceneId, store, words, context: context.current, run, navigation, setNavigation, openMaterials }), [projectId, sceneId, store, words, run, navigation, setNavigation, openMaterials])
  const apiRef = useRef(api)
  apiRef.current = api

  /* ---------------- keys ---------------- */

  const handleKey = useCallback((event: KeyboardEvent) => {
    // the material editor has its own keys; the viewport's act there only with the pointer over its 3D view (the split)
    if (materialsOpen.current && !pointer.current) return
    const target = event.target as HTMLElement | null
    const typing = !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    const interaction = context.current.interaction
    if (interaction?.busy) {
      if (interaction.handleKey(event)) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    if (typing) return
    if (event.repeat && !['NumpadPlus', 'NumpadMinus'].some((code) => event.code === code)) return
    const combo = comboOf(event)
    const binding = resolveKey(combo, store.getState().mode)
    if (!binding) return
    event.preventDefault()
    event.stopPropagation()
    lastKey.current = event.code
    run(binding.operator)
  }, [run, store])

  useEffect(() => {
    const element = root.current
    if (!element) return
    const onKey = (event: KeyboardEvent) => handleKey(event)
    const onKeyUp = (event: KeyboardEvent) => context.current.interaction?.handleKeyUp(event)
    // keys pressed with nothing focused, the pointer over the studio, are the studio's too
    const onWindowKey = (event: KeyboardEvent) => {
      if (event.target !== document.body || !pointer.current) return
      handleKey(event)
    }
    element.addEventListener('keydown', onKey)
    element.addEventListener('keyup', onKeyUp)
    window.addEventListener('keydown', onWindowKey)
    return () => {
      element.removeEventListener('keydown', onKey)
      element.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('keydown', onWindowKey)
    }
  }, [handleKey])

  /* ---------------- menus ---------------- */

  const pointController: MenuController | null = pointMenu
    ? {
        open: true,
        anchor: { x: pointMenu.x, y: pointMenu.y },
        triggerRef: { current: null },
        onContextMenu: () => {},
        toggle: () => {},
        close: () => {
          setPointMenu(null)
          requestAnimationFrame(() => context.current.engine?.canvas.focus({ preventScroll: true }))
        },
      }
    : null

  const pieItems = (kind: PieKind): PieItem[] => {
    const state = store.getState()
    const item = (id: string, icon?: string): PieItem => {
      const entry = opItem(api, id)
      return { id, label: entry.label, icon, disabled: entry.disabled, hint: entry.disabledReason, run: () => run(id) }
    }
    if (kind === 'shading') {
      return [
        { id: 'wireframe', label: words.shading.wireframe, icon: 'studio3d.wireframe', checked: state.shading === 'wireframe', run: () => update(store, { shading: 'wireframe' }) },
        { id: 'material', label: words.shading.material, icon: 'studio3d.material', checked: state.shading === 'material', run: () => update(store, { shading: 'material' }) },
        { id: 'solid', label: words.shading.solid, icon: 'studio3d.solid', checked: state.shading === 'solid', run: () => update(store, { shading: 'solid' }) },
        { id: 'rendered', label: words.shading.rendered, icon: 'studio3d.rendered', disabled: true, hint: words.renderSoon, run: () => {} },
        { id: 'xray', label: words.shading.xray, icon: 'studio3d.xray', checked: state.xray, run: () => update(store, { xray: !store.getState().xray }) },
        { id: 'lights', label: words.shading.sceneLights, icon: 'studio3d.light', checked: state.sceneLights, run: () => update(store, { sceneLights: !store.getState().sceneLights }) },
      ]
    }
    // Blender's . and , pies: where things turn and scale about, and along which axes
    if (kind === 'pivot') {
      return (['median', 'active', 'individual', 'cursor'] as const).map((pivot) => ({
        id: pivot,
        label: words.pivot[pivot],
        icon: 'studio3d.pivot',
        checked: state.pivot === pivot,
        run: () => update(store, { pivot }),
      }))
    }
    if (kind === 'orientation') {
      return (['global', 'local'] as const).map((orientation) => ({
        id: orientation,
        label: words.orientation[orientation],
        icon: 'studio3d.orientation',
        checked: state.orientation === orientation,
        run: () => update(store, { orientation }),
      }))
    }
    // Ctrl+Tab in Edit mode: vertices, edges or faces
    if (kind === 'selectMode') {
      return (['vert', 'edge', 'face'] as const).map((mode) => ({
        id: mode,
        label: words.selectModes[mode],
        icon: `studio3d.${mode}`,
        checked: state.edit?.selectMode === mode,
        run: () => run(`mode.${mode}`),
      }))
    }
    if (kind === 'view') {
      return [
        item('view.left'),
        item('view.right'),
        item('view.bottom'),
        item('view.top'),
        item('view.back'),
        item('view.camera', 'studio3d.camera'),
        item('view.front'),
        item('view.frameSelected', 'studio3d.frame'),
      ]
    }
    return [
      item('snap.cursorToSelected', 'studio3d.cursor'),
      item('snap.selectionToCursor'),
      item('snap.cursorToOrigin', 'studio3d.cursor'),
      item('snap.selectionToGrid'),
      item('snap.cursorToActive', 'studio3d.cursor'),
    ]
  }

  /* ---------------- layout ---------------- */

  /** The three edges to drag: what each one sizes, and which way it grows. */
  const SPLITS = {
    sidebar: { size: 'sidebarWidth', min: 220, max: 640, vertical: true, label: words.sidebar },
    uv: { size: 'uvWidth', min: 240, max: 900, vertical: true, label: words.uv.title },
    outliner: { size: 'outlinerHeight', min: 96, max: 900, vertical: false, label: words.outliner.title },
  } as const
  const splitter = (kind: keyof typeof SPLITS) => {
    const { size, min, max, vertical, label } = SPLITS[kind]
    // a panel on the right grows as its edge goes left
    const sign = vertical ? -1 : 1
    const resize = (from: typeof layout, by: number) => setLayout({ ...from, [size]: Math.min(max, Math.max(min, from[size] + sign * by)) })
    return (
      <div
        role="separator"
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        aria-label={label}
        aria-valuenow={Math.round(layout[size])}
        aria-valuemin={min}
        aria-valuemax={max}
        tabIndex={0}
        className={`${vertical ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'} flex-none bg-bord/60 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none`}
        onKeyDown={(event) => {
          const [back, forward] = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
          if (event.key !== back && event.key !== forward) return
          event.preventDefault()
          event.stopPropagation()
          resize(layout, (event.key === forward ? 1 : -1) * (event.shiftKey ? 64 : 16))
        }}
        onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
          event.preventDefault()
          const element = event.currentTarget
          element.setPointerCapture(event.pointerId)
          const at = vertical ? event.clientX : event.clientY
          const move = (e: PointerEvent) => resize(layout, (vertical ? e.clientX : e.clientY) - at)
          const up = () => {
            element.removeEventListener('pointermove', move)
            element.removeEventListener('pointerup', up)
          }
          element.addEventListener('pointermove', move)
          element.addEventListener('pointerup', up)
        }}
      />
    )
  }

  const renameTarget = renaming ? store.getState().doc.objects[renaming] : undefined
  const showSidebar = layout.sidebar && !maximized
  const showToolbar = layout.toolbar && !maximized

  return (
    <StudioContext.Provider value={api}>
      <section
        ref={root}
        aria-label={words.title}
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel text-ink"
        onPointerMove={(event) => {
          const box = viewportBox.current?.getBoundingClientRect()
          pointer.current = box && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom ? { x: event.clientX, y: event.clientY } : null
        }}
        onPointerLeave={() => {
          pointer.current = null
        }}
      >
        {materials.open ? (
          <Suspense fallback={<div className="grid min-h-0 flex-1 place-items-center text-xs text-muted">{words.loading}</div>}>
            <MaterialsWorkspace
              initialMaterialId={materials.id}
              onBack={() => setMaterials({ open: false })}
              viewportBox={viewportBox}
              renderViewport={() => (
                <Viewport
                  onModal={setModal}
                  onContextMenu={(x, y) => {
                    setPointMenu({ entries: menuFor(api, 'context'), x, y, label: words.menus.context })
                  }}
                />
              )}
            />
          </Suspense>
        ) : (
          <>
        {!maximized && <Header status={status} />}
        <div className="flex min-h-0 flex-1">
          {showToolbar && <ToolShelf />}
          <div ref={viewportBox} className="relative flex min-h-0 min-w-0 flex-1">
            <Viewport
              onModal={setModal}
              onContextMenu={(x, y) => {
                setPointMenu({ entries: menuFor(api, 'context'), x, y, label: words.menus.context })
              }}
            />
          </div>
          {layout.uvEditor && !maximized && (
            <>
              {splitter('uv')}
              <div className="flex min-h-0 flex-none flex-col" style={{ width: layout.uvWidth }}>
                <UvEditor />
              </div>
            </>
          )}
          {showSidebar && (
            <>
              {splitter('sidebar')}
              <aside aria-label={words.sidebar} className="flex min-h-0 flex-none flex-col bg-panel" style={{ width: layout.sidebarWidth }}>
                <div className="flex min-h-0 flex-none flex-col" style={{ height: layout.outlinerHeight }}>
                  <Outliner />
                </div>
                {splitter('outliner')}
                <div className="flex min-h-0 flex-1 flex-col">
                  <Properties />
                </div>
              </aside>
            </>
          )}
        </div>
        {!maximized && <StatusBar modal={modal} />}
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept=".glb,.gltf,.obj,.stl,.mtl,.bin,.png,.jpg,.jpeg,.webp"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            void importFiles(files).catch(detached('studio3d import'))
          }}
        />
      </section>
      {pointMenu && pointController && <ContextMenu menu={pointController} label={pointMenu.label} entries={pointMenu.entries} />}
      {pie && (
        <PieMenu
          x={pie.x}
          y={pie.y}
          releaseKey={pie.releaseKey}
          title={words.menus[`${pie.kind}Pie` as const]}
          items={pieItems(pie.kind)}
          onClose={() => setPie(null)}
        />
      )}
      {searchOpen && <OperatorSearch onClose={() => setSearchOpen(false)} />}
      <SceneFileInput inputRef={sceneInput} projectId={projectId} words={words} />
      {revisionsOpen && <RevisionsDialog title={sceneTitle} onClose={() => setRevisionsOpen(false)} />}
      {renamingScene && (
        <RenameDialog
          title={words.scenes.renameTitle}
          name={sceneTitle}
          onRename={(name) => void renameScene(sceneId, name).catch(detached('studio3d rename scene'))}
          onClose={() => setRenamingScene(false)}
        />
      )}
      {renameTarget && (
        <RenameDialog
          name={renameTarget.name}
          onRename={(name) => A.renameObject(store, renameTarget.id, name)}
          onClose={() => setRenaming(null)}
        />
      )}
      {picking && (
        <ModelPicker
          onPick={(assetId, name) => A.addModel(store, assetId, name)}
          onImport={() => fileInput.current?.click()}
          onClose={() => setPicking(false)}
        />
      )}
    </StudioContext.Provider>
  )
}
