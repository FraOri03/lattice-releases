import { savesWhenAsked } from '@/lib/storage/handOver'
import { useCallback, useEffect, useState } from 'react'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { createStudioStore, DEFAULT_OVERLAYS, type StudioStore, type ViewPrefs } from '@/lib/studio3d/editor'
import type { SceneDoc } from '@/lib/studio3d/model'
import { readSceneDocument, writeSceneDocument } from '@/lib/studio3d/sceneDocument'
import { shareScene } from '@/lib/studio3d/sharing'
import { keepLiveScene, liveScene } from '@/lib/studio3d/liveScenes'
import type { NavigationPreset } from './viewport/interaction'

/**
 * Opening a scene and keeping it saved.
 *
 * Since 28.16.2 a scene is a Forge document of its own (`sceneDocument.ts`):
 * it loads from the Creative Core's store with its meshes from their blobs,
 * and is written back half a second after the last change — never in the
 * middle of a drag, always when its tab is left, the studio closes or the
 * page is hidden.
 *
 * The person's own way of working — shading, overlays, pivot, snapping, the
 * navigation preset, which panels are open and how wide — is kept per
 * browser, not per scene; the view each scene was last seen from is kept per
 * scene.
 */

export type SaveStatus = 'saved' | 'saving' | 'failed'

/**
 * What an explicit save did: written, refused by the storage, not attempted
 * because the project is open for viewing, or not attempted because a drag is
 * still deciding what the scene is.
 */
export type SaveResult = 'saved' | 'failed' | 'readOnly' | 'busy'

const PREFS_KEY = () => vaultKey('lattice-studio3d-prefs-v1')
const VIEW_KEY = (id: string) => vaultKey(`lattice-studio3d-view-v1:${id}`)

export interface LayoutPrefs {
  navigation: NavigationPreset
  /**
   * 2 since Blender's navigation became the default (owner, 2026-11-21: "gli
   * stessi shortcut di blender"). A layout saved before it kept the old default
   * without anyone choosing it, so it starts on Blender's too; one saved since
   * keeps what the person picked.
   */
  navigationVersion?: number
  sidebar: boolean
  toolbar: boolean
  sidebarWidth: number
  outlinerHeight: number
  /** The UV editor beside the viewport (28.16.7), and its width. */
  uvEditor: boolean
  uvWidth: number
}

const DEFAULT_LAYOUT: LayoutPrefs = { navigation: 'standard', navigationVersion: 2, sidebar: true, toolbar: true, sidebarWidth: 300, outlinerHeight: 220, uvEditor: false, uvWidth: 380 }

type StoredPrefs = Partial<ViewPrefs> & { layout?: Partial<LayoutPrefs> }

function readStored(): StoredPrefs {
  try {
    const raw = JSON.parse(vaultLocal.getItem(PREFS_KEY()) ?? '{}') as unknown
    return raw && typeof raw === 'object' ? (raw as StoredPrefs) : {}
  } catch {
    return {}
  }
}

function writeStored(prefs: StoredPrefs): void {
  try {
    vaultLocal.setItem(PREFS_KEY(), JSON.stringify(prefs))
  } catch {
    // a full or blocked storage keeps the defaults
  }
}

export function readViewPrefs(): Partial<ViewPrefs> {
  const stored = readStored()
  const out: Partial<ViewPrefs> = {}
  const pick = <K extends keyof ViewPrefs>(key: K, valid: (value: unknown) => boolean) => {
    if (valid(stored[key])) out[key] = stored[key] as ViewPrefs[K]
  }
  pick('shading', (v) => v === 'wireframe' || v === 'solid' || v === 'material')
  pick('pivot', (v) => v === 'median' || v === 'active' || v === 'individual' || v === 'cursor')
  pick('orientation', (v) => v === 'global' || v === 'local')
  pick('snap', (v) => typeof v === 'boolean')
  pick('snapIncrement', (v) => typeof v === 'number' && v > 0 && v < 1000)
  pick('snapTo', (v) => ['increment', 'vertex', 'edge', 'edgeMid', 'face'].includes(v as string))
  pick('snapBase', (v) => v === 'closest' || v === 'center' || v === 'active')
  pick('snapAlign', (v) => typeof v === 'boolean')
  pick('xray', (v) => typeof v === 'boolean')
  pick('sceneLights', (v) => typeof v === 'boolean')
  pick('proportional', (v) => typeof v === 'boolean')
  pick('proportionalSize', (v) => typeof v === 'number' && v > 0 && v < 1000)
  if (stored.overlays && typeof stored.overlays === 'object') {
    const overlays = { ...DEFAULT_OVERLAYS }
    for (const key of Object.keys(DEFAULT_OVERLAYS) as (keyof typeof DEFAULT_OVERLAYS)[]) {
      if (typeof stored.overlays[key] === 'boolean') overlays[key] = stored.overlays[key]
    }
    out.overlays = overlays
  }
  return out
}

export function readLayout(): LayoutPrefs {
  const layout = readStored().layout ?? {}
  return {
    navigation: layout.navigationVersion === 2 && layout.navigation === 'lattice' ? 'lattice' : 'standard',
    navigationVersion: 2,
    sidebar: typeof layout.sidebar === 'boolean' ? layout.sidebar : DEFAULT_LAYOUT.sidebar,
    toolbar: typeof layout.toolbar === 'boolean' ? layout.toolbar : DEFAULT_LAYOUT.toolbar,
    sidebarWidth: clamp(layout.sidebarWidth, 220, 640, DEFAULT_LAYOUT.sidebarWidth),
    outlinerHeight: clamp(layout.outlinerHeight, 96, 900, DEFAULT_LAYOUT.outlinerHeight),
    uvEditor: typeof layout.uvEditor === 'boolean' ? layout.uvEditor : DEFAULT_LAYOUT.uvEditor,
    uvWidth: clamp(layout.uvWidth, 240, 900, DEFAULT_LAYOUT.uvWidth),
  }
}

export function writeLayout(layout: LayoutPrefs): void {
  writeStored({ ...readStored(), layout })
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

/** The view a scene was last seen from; a scene moved over from its project's record (28.16.2) starts from the project's. */
export function readView(sceneId: string, projectId?: string): unknown {
  try {
    return JSON.parse(vaultLocal.getItem(VIEW_KEY(sceneId)) ?? (projectId ? vaultLocal.getItem(VIEW_KEY(projectId)) : null) ?? 'null')
  } catch {
    return null
  }
}

export function writeView(sceneId: string, view: unknown): void {
  try {
    vaultLocal.setItem(VIEW_KEY(sceneId), JSON.stringify(view))
  } catch {
    // the view is a convenience
  }
}

export type SceneProblem = 'not-found' | 'newer' | 'damaged'

export function useScene(projectId: string, sceneId: string, readOnly: boolean) {
  const [store, setStore] = useState<StudioStore | null>(() => liveScene(sceneId)?.store ?? null)
  const [problem, setProblem] = useState<SceneProblem | null>(null)
  const [missing, setMissing] = useState(0)
  const [status, setStatus] = useState<SaveStatus>('saved')

  useEffect(() => {
    let cancelled = false
    const kept = liveScene(sceneId)
    if (kept) {
      // most recently shown last: the oldest hidden scene is let go first
      keepLiveScene(sceneId, kept)
      // what was wrong with the scene before this one
      setProblem(null)
      setMissing(0)
      setStore(kept.store)
      return
    }
    setStore(null)
    setProblem(null)
    void readSceneDocument(sceneId).then((read) => {
      if (cancelled) return
      if (!read.ok) {
        setProblem(read.reason)
        return
      }
      const created = createStudioStore(read.doc, { readOnly, prefs: readViewPrefs() })
      keepLiveScene(sceneId, { store: created, saved: read.doc })
      setMissing(read.missing.length)
      setStore(created)
    })
    return () => {
      cancelled = true
    }
    // the read-only flag is followed below, without reloading the scene
  }, [sceneId])

  useEffect(() => {
    store?.setState({ readOnly })
  }, [store, readOnly])

  // saving: debounced after a change, never mid-drag, flushed on the way out (another tab, another workspace, the page hidden)
  useEffect(() => {
    if (!store) return
    let timer = 0
    let pending = false
    const entry = () => liveScene(sceneId)
    const flush = () => {
      window.clearTimeout(timer)
      const state = store.getState()
      const saved = entry()?.saved
      if (state.previewBase || state.doc === saved || state.readOnly) return
      const doc = state.doc
      pending = true
      setStatus('saving')
      void writeScene(sceneId, doc).then((ok) => {
        pending = false
        const kept = entry()
        if (ok && kept) kept.saved = doc
        setStatus(ok ? (store.getState().doc === doc ? 'saved' : 'saving') : 'failed')
      })
    }
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.doc !== previous.doc && !state.readOnly) {
        if (!pending) setStatus('saving')
        window.clearTimeout(timer)
        timer = window.setTimeout(flush, 500)
      }
      if (previous.previewBase && !state.previewBase) {
        window.clearTimeout(timer)
        timer = window.setTimeout(flush, 300)
      }
      // the person's way of working, as they change it
      if (
        state.shading !== previous.shading || state.overlays !== previous.overlays || state.pivot !== previous.pivot ||
        state.orientation !== previous.orientation || state.snap !== previous.snap || state.snapIncrement !== previous.snapIncrement ||
        state.snapTo !== previous.snapTo || state.snapBase !== previous.snapBase || state.snapAlign !== previous.snapAlign ||
        state.xray !== previous.xray || state.sceneLights !== previous.sceneLights || state.proportional !== previous.proportional ||
        state.proportionalSize !== previous.proportionalSize
      ) {
        writeStored({
          ...readStored(),
          shading: state.shading,
          overlays: state.overlays,
          pivot: state.pivot,
          orientation: state.orientation,
          snap: state.snap,
          snapIncrement: state.snapIncrement,
          snapTo: state.snapTo,
          snapBase: state.snapBase,
          snapAlign: state.snapAlign,
          xray: state.xray,
          sceneLights: state.sceneLights,
          proportional: state.proportional,
          proportionalSize: state.proportionalSize,
        })
      }
    })
    const hide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', flush)
    const unasked = savesWhenAsked(flush)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', flush)
      unasked()
      flush()
    }
  }, [store, sceneId])

  // the scene as everybody in the project has it (45.1), for as long as it is shown
  useEffect(() => (store ? shareScene(projectId, sceneId, store) : undefined), [store, projectId, sceneId])

  /**
   * Write the scene now, and say how it went — the caller announces the
   * result, never the attempt. A read-only project has nothing to write, and
   * a drag in progress is not a scene yet (it ends in its own save).
   */
  const saveNow = useCallback(async (): Promise<SaveResult> => {
    if (!store) return 'busy'
    const state = store.getState()
    if (state.readOnly) return 'readOnly'
    if (state.previewBase) return 'busy'
    const doc = state.doc
    setStatus('saving')
    const ok = await writeScene(sceneId, doc)
    const kept = liveScene(sceneId)
    if (ok && kept) kept.saved = doc
    // a change made while writing is still to be written: the debounced saver has it
    setStatus(ok ? (store.getState().doc === doc ? 'saved' : 'saving') : 'failed')
    return ok ? 'saved' : 'failed'
  }, [store, sceneId])

  return { store, problem, missing, status, saveNow }
}

async function writeScene(sceneId: string, doc: SceneDoc): Promise<boolean> {
  try {
    await writeSceneDocument(sceneId, doc)
    return true
  } catch {
    return false
  }
}
