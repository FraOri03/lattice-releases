import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PresentationDocMeta } from '@/types/model'
import { useI18n, useLocale } from '@/lib/i18n'
import { TitleInput } from '@/components/ui/TitleInput'
import { pitchCopy, stepName } from '@/lib/i18n/pitchMessages'
import { presenceService } from '@/lib/collab/PresenceService'
import { toast } from '@/components/ui/Toaster'
import { studioEdits } from '@/lib/pitch/mapNeeds'
import { plainDoc, presentableScenes, type ComponentPatch, type MapComponent, type PitchBody, type PitchComponent, type PitchStep } from '@/lib/pitch/model'
import { clampStep, sceneStateAt } from '@/lib/pitch/steps'
import {
  addComponents,
  addScene,
  addStep,
  duplicateComponents,
  duplicateScene,
  moveComponents,
  moveScene,
  patchAtStep,
  removeComponents,
  removeScene,
  removeStep,
  reorderComponents,
  updateComponent,
  updateDeck,
  updateScene,
  updateStep,
  setStepTiming,
  appendSteps,
} from '@/lib/pitch/edit'
import { assetFor, makeEntry, type PickedFile, type CatalogCategory, type CatalogEntry } from '@/lib/pitch/catalog'
import { textFields } from '@/lib/pitch/markdown'
import { dropScene, pruneSections, removeSection, renameSection, sectionFromScene, toggleSection } from '@/lib/pitch/sections'
import type { PitchAsset } from '@/lib/pitch/model'
import { usePitchDeck, type AgentChange } from './usePitchDeck'
import { PitchStage, type StageRect } from './PitchStage'
import { TimelinePanel } from './TimelinePanel'
import { timelineCopy } from '@/lib/i18n/pitchTimelineMessages'
import { SceneRail } from './SceneRail'
import { PitchInspector, type InspectorTab } from './PitchInspector'
import { arrangeActions } from './arrangeActions'
import { motionActions } from './motionActions'
import { PanelReveal } from './PanelReveal'
import type { AlignEdge } from '@/lib/pitch/arrange'
import { EditorAi } from '@/components/ai/EditorAi'
import { InsertDialog } from './InsertDialog'
import { InsertBar } from './InsertBar'
import { editCopy, entryCopy } from '@/lib/i18n/pitchEditMessages'
import { ExportPanel } from './ExportPanel'
import { PreviewDialog } from './PreviewDialog'
import { HtmlImportDialog } from './HtmlImportDialog'
import { importCopy } from '@/lib/i18n/pitchImportMessages'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { collabCopy } from '@/lib/i18n/pitchCollabMessages'
import { diffDecks } from '@/lib/pitch/merge'
import { slidesToShow, veiled, type Veil } from '@/lib/pitch/agentShow'
import { prefersReducedMotion } from '@/lib/theme/animateTheme'
import { useLinkPart } from '@/lib/nav/linkPart'

// the presenter, its player and its timers load when someone presents (43.5)
// Monaco comes only with code mode (43.11)
/** Figma's align keys, read by `KeyboardEvent.code` (after 43) */
/** Where the bar is narrow, the words of the ways in give way to their icons: Present and Export stay in sight. */
const BAR_WORDS = '@max-[1110px]:sr-only'

const ALIGN_KEYS: Record<string, AlignEdge> = { KeyA: 'left', KeyD: 'right', KeyW: 'top', KeyS: 'bottom', KeyH: 'hcenter', KeyV: 'vcenter' }
const MapStudio = lazy(() => import('./StudioHost'))
const CodeMode = lazy(() => import('./CodeMode').then((m) => ({ default: m.CodeMode })))
// the media library (43.13)
const AssetsMode = lazy(() => import('./AssetsMode').then((m) => ({ default: m.AssetsMode })))
// collaboration and recovery (43.14)
const CollabMode = lazy(() => import('./CollabMode').then((m) => ({ default: m.CollabMode })))
// AI authoring with review (43.15)
const AiMode = lazy(() => import('./AiMode').then((m) => ({ default: m.AiMode })))
/** Lighter HTML slides (43.16): only loads when somebody opens it */
const OptimizeDialog = lazy(() => import('./OptimizeDialog').then((m) => ({ default: m.OptimizeDialog })))
/** What an agent changed, with its undo (44.5) */
const AgentStrip = lazy(() => import('./AgentStrip'))
/** Its change coming in, with its cursors (44.6) */
const AgentShow = lazy(() => import('./AgentShow'))
const PresenterSession = lazy(() => import('./PresenterSession').then((m) => ({ default: m.PresenterSession })))
import {
  IcCode,
  IcDownload,
  IcEye,
  IcImage,
  IcPlay,
  IcPlus,
  IcRedo,
  IcSparkles,
  IcUndo,
  IcUpload,
  IcUsers,
  IcZoomIn,
  IcZoomOut,
} from '@/components/Icons'

/**
 * Lattice Pitch, the editor (43.6, frame 554:109369).
 *
 * Replaces the slide editor. Everything it changes goes through the pure
 * edits in `lib/pitch/edit`, so one history covers drags, inspector fields,
 * inserts and scene operations. It draws with the runtime, previews and
 * presents with the runtime, and exports through the runtime: there is one
 * idea of what a deck looks like, not an editor's and a player's.
 */

const clampZoom = (z: number) => Math.max(0.1, Math.min(2, z))

export default function PitchWorkspace({ meta }: { meta: PresentationDocMeta }) {
  const tx = pitchCopy[useLocale()]
  const untitled = useI18n().untitled.present
  const updatePresentMeta = useStore((st) => st.updatePresentMeta)
  const locale = useLocale()
  const etx = editCopy[locale]
  const deck = usePitchDeck(meta)
  const { body, apply, undo, redo, seal, readOnly } = deck

  const [sceneId, setSceneId] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // the component edited on the stage, and where the double-click that began it landed (after 43)
  const [editing, setEditing] = useState<string | null>(null)
  const editAt = useRef<{ x: number; y: number } | undefined>(undefined)
  // selecting something else, or nothing, ends editing on the stage
  useEffect(() => {
    if (editing && !(selected.size === 1 && selected.has(editing))) setEditing(null)
  }, [selected, editing])
  const [tab, setTab] = useState<InspectorTab>('component')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [fitScale, setFitScale] = useState(0.5)
  const [insert, setInsert] = useState<CatalogCategory | null>(null)
  const [studio, setStudio] = useState<{ map: MapComponent; fresh?: boolean } | null>(null)
  const [exporting, setExporting] = useState(false)
  const [optimizing, setOptimizing] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  // a session survives a trip back to the editor: its windows and timer keep going
  const [presenting, setPresenting] = useState<'off' | 'shown' | 'hidden'>('off')
  const area = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const deckInput = useRef<HTMLInputElement>(null)
  const pendingEntry = useRef<CatalogEntry | null>(null)
  /** the category last inserted from, where "More components" opens */
  const lastCategory = useRef<CatalogCategory>('text')
  /** the component and field a picture is being chosen for: a video's poster (43.8), a map's pictures (43.10) */
  const pictureFor = useRef<{ id: string; field: string; kind: PitchAsset['kind'] } | null>(null)
  const dragBase = useRef<PitchBody | null>(null)
  const [timelineOpen, setTimelineOpen] = useState(false)
  // an agent's change, coming in slide by slide (44.6): the slides left to show, and what is not seen yet
  const [show, setShow] = useState<{ before: PitchBody; after: PitchBody; slides: string[] } | null>(null)
  const [veil, setVeil] = useState<Veil | null>(null)
  // the timeline's playhead between steps, previewed on the stage (after 43)
  const [frame, setFrame] = useState<{ ms: number; playing: boolean } | null>(null)
  const [mode, setMode] = useState<'visual' | 'code' | 'assets' | 'collab' | 'ai'>('visual')
  // a version or a merge shown before it is restored or synced (43.14)
  const [previewBody, setPreviewBody] = useState<PitchBody | null>(null)
  // a web deck under review before it comes in (43.12)
  const [webDeck, setWebDeck] = useState<File | null>(null)
  const itx = importCopy[useLocale()]
  const ttx = timelineCopy[useLocale()]

  useEffect(() => () => presenceService.setEditing(undefined), [meta.id])

  // offline and back (43.14): say where the changes go
  const ctx = collabCopy[useLocale()]
  const wasOnline = useRef(deck.online)
  useEffect(() => {
    if (wasOnline.current === deck.online) return
    wasOnline.current = deck.online
    if (!deck.online) toast.info(ctx.wentOffline)
    else if (deck.localOnly && deck.base && deck.body) toast.info(ctx.backOnline(diffDecks(deck.base, deck.body).length), undefined, { label: ctx.open, run: () => setMode('collab') })
  }, [deck.online, deck.localOnly, deck.base, deck.body, ctx])

  useEffect(() => {
    setSceneId(null)
    setStep(0)
    setSelected(new Set())
  }, [meta.id])

  useEffect(() => {
    if (deck.migrated) toast.info(tx.migratedNotice)
  }, [deck.migrated, tx.migratedNotice])

  const scene = body ? (body.scenes.find((s) => s.id === sceneId) ?? body.scenes[0]) : null
  const sceneIndex = body && scene ? body.scenes.indexOf(scene) : 0
  const at = scene ? clampStep(scene, step) : 0
  const state = useMemo(() => (scene ? sceneStateAt(scene, at) : []), [scene, at])
  // peers see the scene this session is on (43.14)
  const presenceDetail = scene ? ctx.sceneLabel(sceneIndex + 1, scene.title) : undefined
  useEffect(() => {
    presenceService.setEditing({ kind: 'doc', id: meta.id, title: meta.title, detail: presenceDetail })
  }, [meta.id, meta.title, presenceDetail])
  const single = selected.size === 1 ? (state.find((c) => selected.has(c.id)) ?? null) : null

  // the stage fits the space it has
  useEffect(() => {
    const el = area.current
    if (!el || !body) return
    const compute = () => setFitScale(Math.max(0.1, Math.min((el.clientWidth - 48) / body.stage.w, (el.clientHeight - 48) / body.stage.h)))
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    return () => ro.disconnect()
  }, [body?.stage.w, body?.stage.h, body])
  const scale = zoom === 'fit' ? fitScale : zoom

  const pickScene = useCallback((id: string) => {
    setSceneId(id)
    setStep(0)
    setSelected(new Set())
  }, [])

  // the AI panel's link to this slide, or to what is selected on it (44.7)
  useLinkPart(
    body && meta.id,
    () => (scene ? { at: scene.id, items: [...selected], ...(selected.size ? {} : { label: presenceDetail }) } : null),
    ({ at: slide, items }) => {
      const to = body?.scenes.find((s) => s.id === slide)
      if (!to) return
      pickScene(to.id)
      setSelected(new Set(items.filter((id) => to.components.some((c) => c.id === id))))
    },
  )

  /* ---------------- an agent's change, seen (44.6) ---------------- */

  const watchAgent = () => {
    const change = deck.agentChange
    if (!change || !body) return
    const slides = slidesToShow(change.before, change.after).filter((id) => body.scenes.some((s) => s.id === id))
    if (!slides.length) return
    pickScene(slides[0])
    setShow({ ...change, slides })
  }
  const nextShown = (skipped: boolean) => {
    const rest = skipped ? [] : (show?.slides.slice(1).filter((id) => body?.scenes.some((s) => s.id === id)) ?? [])
    if (rest.length) pickScene(rest[0])
    setShow(show && rest.length ? { ...show, slides: rest } : null)
  }
  // it shows by itself on the slide in view, unless this person is in the middle of something
  const shownFor = useRef<AgentChange | null>(null)
  useEffect(() => {
    const change = deck.agentChange
    if (!change || shownFor.current === change) return
    shownFor.current = change
    if (!scene || editing || dragBase.current || deck.unsaved || presenting === 'shown' || mode !== 'visual' || document.hidden || prefersReducedMotion()) return
    if (slidesToShow(change.before, change.after).includes(scene.id)) setShow({ ...change, slides: [scene.id] })
  }, [deck.agentChange, scene, editing, deck.unsaved, presenting, mode])

  /* ---------------- edits at the current step ---------------- */

  const sid = scene?.id ?? ''
  // another scene starts on its steps, not on the last one's previewed moment
  useEffect(() => setFrame(null), [sid])

  /** Geometry and visibility at this step: the component at step 0, the step's patch after. */
  const atStep = useCallback(
    (b: PitchBody, id: string, patch: ComponentPatch): PitchBody => {
      if (at === 0) return updateComponent(b, sid, id, patch as Partial<PitchComponent>)
      return patchAtStep(b, sid, at, id, patch)
    },
    [at, sid],
  )

  const onMove = (ids: string[], dx: number, dy: number, final: boolean) => {
    if (final) {
      dragBase.current = null
      seal()
      return
    }
    const base = (dragBase.current ??= body)
    if (!base || !scene) return
    if (at === 0) apply(() => moveComponents(base, sid, ids, dx, dy), { coalesceKey: 'drag' })
    else {
      const before = sceneStateAt(base.scenes.find((s) => s.id === sid)!, at)
      apply(() => ids.reduce((b, id) => {
        const c = before.find((x) => x.id === id)
        return c && !c.locked ? patchAtStep(b, sid, at, id, { x: Math.round(c.x + dx), y: Math.round(c.y + dy) }) : b
      }, base), { coalesceKey: 'drag' })
    }
  }

  const onResize = (id: string, rect: StageRect, final: boolean) => {
    if (final) {
      dragBase.current = null
      seal()
      return
    }
    const base = (dragBase.current ??= body)
    if (!base) return
    apply(() => atStep(base, id, rect), { coalesceKey: 'resize' })
  }

  const onComponent = (id: string, patch: Partial<PitchComponent>) => {
    // a plain text becomes plain paragraphs; one that brings its own document keeps it (after 43)
    const p = 'text' in patch && typeof patch.text === 'string' && !('doc' in patch) ? { ...patch, doc: plainDoc(patch.text) } : patch
    apply((b) => updateComponent(b, sid, id, p as Partial<PitchComponent>))
  }

  const removeSelected = () => {
    if (!selected.size) return
    apply((b) => removeComponents(b, sid, [...selected]))
    setSelected(new Set())
  }

  const duplicateSelected = () => {
    if (!selected.size || !body) return
    const r = duplicateComponents(body, sid, [...selected])
    apply(() => r.body)
    setSelected(new Set(r.ids))
  }

  const nudge = (dx: number, dy: number) => {
    if (!selected.size) return
    if (at === 0) apply((b) => moveComponents(b, sid, [...selected], dx, dy), { coalesceKey: 'nudge' })
    else apply((b) => [...selected].reduce((acc, id) => {
      const c = state.find((x) => x.id === id)
      return c ? patchAtStep(acc, sid, at, id, { x: c.x + dx, y: c.y + dy }) : acc
    }, b), { coalesceKey: 'nudge' })
  }

  /* ---------------- insert ---------------- */

  const insertEntry = async (entry: CatalogEntry, files?: File[]) => {
    if (!body || !scene) return
    lastCategory.current = entry.category
    let picked: PickedFile[] | undefined
    if (entry.needs) {
      if (!files?.length) {
        pendingEntry.current = entry
        fileInput.current!.accept = `${entry.needs === 'images' ? 'image' : entry.needs}/*`
        fileInput.current!.multiple = entry.needs === 'images'
        fileInput.current!.click()
        setInsert(null)
        return
      }
      const stored = await storeFiles(files, entry.needs === 'images' ? 'image' : entry.needs)
      if (!stored) return
      picked = stored
    }
    const made = makeEntry(body, entry.id, picked, entryCopy[locale])
    setInsert(null)
    if (!made) return
    // a map from the studio entry opens the studio; nothing lands on the slide until it is saved (#965)
    if (entry.id === 'terrain' && made.components[0]?.type === 'map') {
      setStudio({ map: made.components[0], fresh: true })
      return
    }
    // a second heading does not land on the first: step down and right until the place is free
    const taken = new Set(scene.components.map((c) => `${c.x},${c.y}`))
    let k = 0
    while (k < 12 && made.components.some((c) => taken.has(`${c.x + k * 40},${c.y + k * 40}`))) k++
    const components = k ? made.components.map((c) => ({ ...c, x: c.x + k * 40, y: c.y + k * 40 })) : made.components
    apply((b) => {
      const withAssets = made.assets.length ? { ...b, assets: { ...b.assets, ...Object.fromEntries(made.assets.map((a) => [a.id, a])) } } : b
      return appendSteps(addComponents(withAssets, sid, components), sid, made.steps ?? [])
    })
    setSelected(new Set(components.map((c) => c.id)))
    setTab('component')
  }

  /** Files into the vault, measured when they are pictures; null (and a warning) when one fails. */
  const storeFiles = async (files: File[], kind: PitchAsset['kind'] | undefined): Promise<PickedFile[] | null> => {
    const { importAsAsset } = await import('@/lib/import/ImportService')
    const picked: PickedFile[] = []
    for (const file of files) {
      const stored = await importAsAsset(file).catch(() => null)
      if (!stored || stored.kind !== 'asset') {
        toast.warning(tx.insertFailed, stored?.kind === 'error' ? stored.message : undefined)
        return null
      }
      let width: number | undefined
      let height: number | undefined
      if (kind !== 'video' && kind !== 'audio' && typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(file).catch(() => null)
        if (bmp) {
          width = bmp.width
          height = bmp.height
          bmp.close()
        }
      }
      picked.push({ name: file.name, mime: file.type, assetId: stored.asset.id, bytes: file.size, width, height })
    }
    return picked
  }

  /**
   * Choose a file for a component's field: a poster, a map's picture, and
   * after 43 an image's, video's or audio's own file; `items` adds pictures
   * to a gallery and `items.N` replaces one.
   */
  const pickPicture = (id: string, field: string, kind: 'image' | 'video' | 'audio' = 'image') => {
    pictureFor.current = { id, field, kind }
    pendingEntry.current = null
    fileInput.current!.accept = `${kind}/*`
    fileInput.current!.multiple = field === 'items'
    fileInput.current!.click()
  }

  const setPicture = async (componentId: string, field: string, kind: PitchAsset['kind'], files: File[]) => {
    const picked = await storeFiles(files, kind)
    if (!picked?.length) return
    const assets = picked.map((f) => assetFor(kind, f))
    const item = /^items\.(\d+)$/.exec(field)
    apply((b) => {
      const withAsset = { ...b, assets: { ...b.assets, ...Object.fromEntries(assets.map((a) => [a.id, a])) } }
      const change = (c: PitchComponent): PitchComponent => {
        if (c.id !== componentId) return c
        if (c.type === 'gallery' && field === 'items') return { ...c, items: [...c.items, ...assets.map((a) => ({ assetId: a.id, alt: '' }))] }
        if (c.type === 'gallery' && item) return { ...c, items: c.items.map((x, i) => (i === Number(item[1]) ? { ...x, assetId: assets[0].id } : x)) }
        return { ...c, [field]: assets[0].id } as typeof c
      }
      return { ...withAsset, scenes: withAsset.scenes.map((sc) => ({ ...sc, components: sc.components.map(change) })) }
    })
  }

  const importDeckFile = async (file: File) => {
    if (/\.(?:html?|zip)$/i.test(file.name)) {
      setWebDeck(file)
      return
    }
    const { deckFormatOf, importDeck } = await import('@/lib/pitch/importDeck')
    const format = deckFormatOf(file.name)
    if (!format) return
    try {
      const { body: imported, report } = await importDeck(file, format)
      apply((b) => ({ ...b, scenes: [...b.scenes, ...imported.scenes], assets: { ...b.assets, ...imported.assets } }))
      if (imported.scenes[0]) pickScene(imported.scenes[0].id)
      if (report.length) toast.info(report.slice(0, 3).join(' · '))
    } catch (e) {
      const { importReason } = await import('@/lib/import/importWords')
      toast.warning(tx.insertFailed, importReason(e))
    }
  }

  // the inspector's Arrange, also behind Figma's Alt keys (after 43)
  const motion = scene
    ? motionActions({ scene, at, selected: [...selected], playheadMs: frame && !frame.playing ? frame.ms : null, label: ttx.motionStep, apply, setStep })
    : undefined
  const arrange = body && scene ? arrangeActions({ body, sceneId: sid, state, selected, apply, atStep, onCrop: (id) => { editAt.current = undefined; setEditing(id) } }) : undefined

  /* ---------------- keys ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return
      if (studio || insert || exporting || previewing || presenting === 'shown') return
      const mod = e.ctrlKey || e.metaKey
      // editing on the stage owns the keys, but for undo, redo and Esc to leave it (after 43)
      if (editing && !(mod && ['z', 'y'].includes(e.key.toLowerCase()))) {
        if (e.key === 'Escape') setEditing(null)
        return
      }
      // code mode has no stage selection: only undo and redo reach the deck
      if (mode !== 'visual' && !(mod && ['z', 'y'].includes(e.key.toLowerCase()))) return
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        duplicateSelected()
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(state.map((c) => c.id)))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!selected.size || readOnly) return
        e.preventDefault()
        removeSelected()
      } else if (e.altKey && !mod && arrange && !readOnly && ALIGN_KEYS[e.code]) {
        // Alt+A/D/W/S/H/V align, Alt+Shift+H/V space evenly, as in Figma; e.code, since Option types a symbol on a Mac
        e.preventDefault()
        const to = selected.size > 1 ? 'selection' : 'slide'
        const k = ALIGN_KEYS[e.code]
        if (e.shiftKey && (k === 'hcenter' || k === 'vcenter')) arrange.onDistribute(k === 'hcenter' ? 'hspace' : 'vspace', to, null, null)
        else if (!e.shiftKey) arrange.onAlign(k, to, null)
      } else if (e.key === 'Escape') setSelected(new Set())
      else if (e.key.startsWith('Arrow') && selected.size && !readOnly) {
        e.preventDefault()
        const d = e.shiftKey ? 10 : 1
        nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0)
      } else if (e.key === 'PageDown' && scene) setStep((s) => Math.min(scene.steps.length - 1, s + 1))
      else if (e.key === 'PageUp') setStep((s) => Math.max(0, s - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!body || !scene) {
    return <div className="grid flex-1 place-items-center text-[12px] text-muted">{tx.loadingDeck}</div>
  }

  const openStudio = (id: string) => {
    const map = scene.components.find((c) => c.id === id)
    if (!readOnly && map?.type === 'map') setStudio({ map })
  }
  const presentable = presentableScenes(body)
  const presentIndex = Math.max(0, presentable.indexOf(scene))

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-bg text-ink">
      {/* sub-top bar; the library and collaboration have their own (43.13, 43.14) */}
      {mode !== 'assets' && mode !== 'collab' && (
      <div className="@container flex-none border-b border-bord bg-panel">
      <div className="scroll-edges flex items-center gap-2 overflow-x-auto px-3 py-1.5">
        <TitleInput
          className="w-44 min-w-24 shrink truncate rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-semibold outline-none hover:border-bord focus:border-accent disabled:hover:border-transparent"
          value={meta.title}
          fallback={untitled}
          created={{ id: meta.id, at: meta.createdAt }}
          disabled={readOnly}
          onSave={(title) => updatePresentMeta(meta.id, { title })}
          aria-label={tx.deckTitle}
          title={meta.title}
        />
        <div className="ml-1 flex gap-1" role="group" aria-label={tx.visual}>
          {(['visual', 'code'] as const).map((m) => (
            <button
              key={m}
              className={`btn !py-0.5 ${mode === m ? '!border-[#ff9a3c] !bg-[#ff9a3c] !text-black' : ''}`}
              aria-pressed={mode === m}
              onClick={() => {
                deck.flush()
                setMode(m)
              }}
            >
              {m === 'code' && <IcCode size={12} />} {m === 'code' ? tx.code : tx.visual}
            </button>
          ))}
          <button
            className={`btn !py-0.5 ${mode === 'ai' ? '!border-[#ff9a3c] !bg-[#ff9a3c] !text-black' : ''}`}
            aria-pressed={mode === 'ai'}
            onClick={() => {
              deck.flush()
              setMode('ai')
            }}
          >
            <IcSparkles size={12} /> {tx.ai}
          </button>
        </div>
        <span className="ml-2 text-[11px] whitespace-nowrap text-muted tabular-nums @max-[1240px]:hidden">{tx.position(sceneIndex + 1, body.scenes.length, at + 1, scene.steps.length)}</span>
        <span className="flex-1" />
        {readOnly && <span className="rounded bg-panel2 px-2 py-0.5 text-[11px] text-muted">{tx.readOnly}</span>}
        <button className="icon-btn" aria-label={tx.undo} title={tx.undo} disabled={!deck.canUndo} onClick={undo}><IcUndo size={14} /></button>
        <button className="icon-btn" aria-label={tx.redo} title={tx.redo} disabled={!deck.canRedo} onClick={redo}><IcRedo size={14} /></button>
        {!readOnly && (
          <button className="btn !py-0.5" title={tx.import} onClick={() => deckInput.current?.click()}><IcUpload size={12} /> <span className={BAR_WORDS}>{tx.import}</span></button>
        )}
        <button className="btn !py-0.5" title={tx.assets} onClick={() => { deck.flush(); setMode('assets') }}><IcImage size={12} /> <span className={BAR_WORDS}>{tx.assets}</span></button>
        <button
          className={`btn !py-0.5 ${deck.localOnly ? '!text-pitch' : ''}`}
          title={deck.localOnly ? ctx.status.retained : tx.collaboration}
          onClick={() => { deck.flush(); setMode('collab') }}
        >
          <IcUsers size={12} /> <span className={BAR_WORDS}>{tx.collaboration}</span>{deck.localOnly ? ' •' : ''}
        </button>
        <button className="btn !py-0.5" onClick={() => setPreviewing(true)}><IcEye size={12} /> {tx.preview}</button>
        <button
          className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !py-0.5 !text-black"
          onClick={() => {
            deck.flush()
            setPresenting('shown')
          }}
        >
          <IcPlay size={12} /> {tx.present}
        </button>
        <button className="btn !py-0.5" onClick={() => { deck.flush(); setExporting(true) }}><IcDownload size={12} /> {tx.export}</button>
      </div>
      </div>
      )}

      {mode === 'collab' ? (
        <Suspense fallback={<div className="flex-1" />}>
          <CollabMode meta={meta} deck={deck} sceneId={scene.id} onBack={() => setMode('visual')} onPreview={setPreviewBody} />
        </Suspense>
      ) : mode === 'assets' ? (
        <Suspense fallback={<div className="flex-1" />}>
          <AssetsMode
            body={body}
            title={meta.title}
            readOnly={readOnly}
            apply={(patch) => apply(patch)}
            onBack={() => setMode('visual')}
            onImport={() => deckInput.current?.click()}
            onExport={() => { deck.flush(); setExporting(true) }}
            onOpenScene={(id) => {
              setMode('visual')
              pickScene(id)
            }}
          />
        </Suspense>
      ) : mode === 'code' ? (
        <Suspense fallback={<div className="flex-1" />}>
          <CodeMode body={body} sceneId={scene.id} readOnly={readOnly} onApply={(next) => apply(() => next)} />
        </Suspense>
      ) : (
      <div className="flex min-h-0 flex-1">
        <SceneRail
          body={body}
          sceneId={scene.id}
          step={at}
          tx={tx}
          readOnly={readOnly}
          onPick={pickScene}
          onPickStep={(k) => setStep(k)}
          onAdd={() => {
            const r = addScene(body, scene.id, tx.untitledScene)
            apply(() => r.body)
            pickScene(r.sceneId)
          }}
          onDuplicate={(id) => {
            const r = duplicateScene(body, id)
            apply(() => r.body)
            pickScene(r.sceneId)
          }}
          onDelete={(id) => {
            const i = body.scenes.findIndex((s) => s.id === id)
            apply((b) => pruneSections(removeScene(b, id)))
            if (id === scene.id) pickScene(body.scenes[i + 1]?.id ?? body.scenes[i - 1]?.id ?? '')
          }}
          onDrop={(id, drop) => apply((b) => dropScene(b, id, drop, etx.section((b.sections?.length ?? 0) + 1)))}
          onNewSection={(id) => apply((b) => sectionFromScene(b, id, etx.section((b.sections?.length ?? 0) + 1)).body)}
          onRenameSection={(id, title) => apply((b) => renameSection(b, id, title))}
          onToggleSection={(id) => apply((b) => toggleSection(b, id))}
          onRemoveSection={(id) => apply((b) => removeSection(b, id))}
          onToggleHidden={(id) => apply((b) => updateScene(b, id, { hidden: !b.scenes.find((s) => s.id === id)?.hidden || undefined }))}
          onMove={(id, to) => apply((b) => moveScene(b, id, to))}
        />

        {mode === 'ai' ? (
          <Suspense fallback={<div className="flex-1" />}>
            <AiMode meta={meta} deck={deck} scene={scene} sceneNumber={sceneIndex + 1} component={single} readOnly={readOnly} onBack={() => setMode('visual')} onOptimize={() => { deck.flush(); setOptimizing(true) }} />
          </Suspense>
        ) : (
        <>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-center gap-2 px-4 pt-3 pb-1 text-[11.5px] text-muted">
            <span className="truncate">{String(sceneIndex + 1).padStart(2, '0')} / {scene.title || tx.untitledScene}</span>
            <span className="flex-1" />
            <span className="rounded bg-panel2 px-1.5 py-0.5 tabular-nums">16:9</span>
            <button className="icon-btn" aria-label={tx.zoomOut} title={tx.zoomOut} onClick={() => setZoom(clampZoom(scale / 1.2))}><IcZoomOut size={13} /></button>
            <button className="h-6 w-12 text-center tabular-nums hover:text-ink" title={tx.fit} onClick={() => setZoom('fit')}>{Math.round(scale * 100)}%</button>
            <button className="icon-btn" aria-label={tx.zoomIn} title={tx.zoomIn} onClick={() => setZoom(clampZoom(scale * 1.2))}><IcZoomIn size={13} /></button>
          </div>
          {deck.agent && (
            <Suspense fallback={null}>
              <AgentStrip deckId={meta.id} session={deck.agent} slideIds={body.scenes.map((s) => s.id)} onSwap={readOnly || deck.localOnly ? null : deck.swapAgent} onShow={pickScene} onWatch={deck.agentChange && !prefersReducedMotion() ? watchAgent : null} playing={!!show} />
            </Suspense>
          )}
          <div ref={area} className="flex min-h-0 flex-1 overflow-auto p-6" onPointerDown={(e) => e.target === e.currentTarget && setSelected(new Set())}>
            <div className="relative m-auto">
              {show && (
                <Suspense fallback={null}>
                  <AgentShow key={show.slides[0]} by={deck.agent?.by ?? ''} before={show.before} after={show.after} sceneId={show.slides[0]} scale={scale} onVeil={setVeil} onDone={(skipped) => nextShown(skipped)} />
                </Suspense>
              )}
              <PitchStage
                body={body}
                scene={veiled(scene, veil)}
                step={at}
                scale={scale}
                selected={selected}
                readOnly={readOnly}
                tx={tx}
                onSelect={(ids, additive) =>
                  setSelected((prev) => {
                    if (!additive) return new Set(ids)
                    const next = new Set(prev)
                    for (const id of ids) next.has(id) ? next.delete(id) : next.add(id)
                    return next
                  })
                }
                onMove={onMove}
                onResize={onResize}
                editing={editing}
                editAt={editAt.current}
                frame={timelineOpen ? frame : null}
                onExitFrame={() => setFrame(null)}
                onEdit={(id, at) => {
                  setSelected(new Set([id]))
                  // a world map, a terrain or a marker map opens the map studio (#965); a classic globe is edited where it stands
                  const target = scene.components.find((c) => c.id === id)
                  if (target?.type === 'map' && studioEdits(target)) {
                    openStudio(id)
                    return
                  }
                  editAt.current = at
                  setEditing(id)
                }}
                onEndEdit={() => setEditing(null)}
                onPatch={(id, patch, mode) => {
                  // a crop moves the box too (after 43): the box at this step, the rest on the component
                  const { x, y, w, h, ...own } = patch
                  const box = Object.fromEntries(Object.entries({ x, y, w, h }).filter(([, v]) => v !== undefined)) as ComponentPatch
                  const write = (b: PitchBody) => {
                    const next = Object.keys(own).length ? updateComponent(b, sid, id, own as Partial<PitchComponent>) : b
                    return Object.keys(box).length ? atStep(next, id, box) : next
                  }
                  if (mode === 'once') {
                    seal()
                    apply(write)
                    seal()
                  } else apply(write, { coalesceKey: `stage-${id}` })
                }}
                onSeal={seal}
                onText={(id, doc) => apply((b) => updateComponent(b, sid, id, textFields(doc) as Partial<PitchComponent>))}
              />
            </div>
          </div>

          <PanelReveal open={timelineOpen}>
            <TimelinePanel
              tx={ttx}
              scene={scene}
              sceneNumber={sceneIndex + 1}
              step={at}
              selected={selected}
              readOnly={readOnly}
              onPickStep={(k) => setStep(k)}
              onSelect={(id) => setSelected(new Set([id]))}
              onAddMotion={motion?.onAddMotion}
              onTransitionLength={(ms, final) => {
                if (ms !== null) apply((b) => updateScene(b, sid, { transitionMs: ms }), { coalesceKey: 'transition-length' })
                if (final) seal()
              }}
              onTiming={(k, id, timing, final) => {
                if (timing) apply((b) => setStepTiming(b, sid, k, id, timing), { coalesceKey: 'timing' })
                if (final) seal()
              }}
              onPreview={() => setPreviewing(true)}
              onFrame={setFrame}
              previewing={frame != null}
              onStepLength={(k, durationMs, final) => {
                if (durationMs !== null) apply((b) => updateStep(b, sid, k, { durationMs }), { coalesceKey: 'step-length' })
                if (final) seal()
              }}
              onOpenMap={(id) => {
                // the map's own timeline is the studio's (#965); a classic globe is edited where it stands
                const target = scene.components.find((c) => c.id === id)
                setSelected(new Set([id]))
                if (target?.type === 'map' && studioEdits(target)) openStudio(id)
              }}
              onClose={() => {
                setFrame(null)
                setTimelineOpen(false)
              }}
            />
          </PanelReveal>
          {/* steps */}
          <div className="flex flex-none items-center gap-2 border-t border-bord px-4 py-2">
            <span className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.steps}</span>
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto" role="tablist" aria-label={tx.steps}>
              {scene.steps.map((s, k) => (
                <div key={s.id} className="group relative flex-none">
                  <button
                    role="tab"
                    aria-selected={k === at}
                    onClick={() => setStep(k)}
                    className={`rounded-md px-4 py-1.5 text-[12px] ${k === at ? 'bg-panel2 text-pitch' : 'text-muted hover:bg-panel2 hover:text-ink'}`}
                  >
                    <span className="tabular-nums">{String(k + 1).padStart(2, '0')}</span> {stepName(s.label, tx)}
                  </button>
                  {k > 0 && !readOnly && (
                    <button
                      className="absolute -top-1 -right-1 hidden h-4 w-4 place-items-center rounded-full bg-panel text-[10px] text-muted shadow group-hover:grid hover:text-ink"
                      aria-label={tx.deleteStep}
                      title={tx.deleteStep}
                      onClick={() => {
                        apply((b) => removeStep(b, sid, k))
                        setStep((cur) => (cur >= k ? Math.max(0, cur - 1) : cur))
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button className="btn !py-0.5" aria-pressed={timelineOpen} onClick={() => setTimelineOpen((v) => !v)}>
              {ttx.timeline}
            </button>
            {!readOnly && (
              <button
                className="btn !py-0.5"
                onClick={() => {
                  const r = addStep(body, sid, at)
                  apply(() => r.body)
                  setStep(r.index)
                  setTab('scene')
                }}
              >
                <IcPlus size={12} /> {tx.addStep}
              </button>
            )}
          </div>

          {/* the Insert bar: families that open by holding (after 43) */}
          {!readOnly && (
            <div className="flex flex-none justify-center pb-2">
              <InsertBar
                tx={tx}
                etx={etx}
                hasSelection={selected.size > 0}
                onInsert={(entry) => void insertEntry(entry)}
                onMore={() => setInsert(lastCategory.current)}
                onSelectTool={() => setSelected(new Set())}
                onDuplicate={duplicateSelected}
                onFront={() => apply((b) => reorderComponents(b, sid, [...selected], 'front'))}
                onBack={() => apply((b) => reorderComponents(b, sid, [...selected], 'back'))}
                onDelete={removeSelected}
              />
            </div>
          )}

          {/* speaker notes */}
          <NotesLine
            key={scene.id}
            tx={tx}
            value={scene.script}
            readOnly={readOnly}
            onCommit={(script) => apply((b) => updateScene(b, sid, { script }))}
          />
        </div>

        <PitchInspector
          tx={tx}
          tab={tab}
          onTab={setTab}
          body={body}
          scene={scene}
          step={at}
          selected={single}
          selectedCount={selected.size}
          readOnly={readOnly}
          onComponent={onComponent}
          onOpenStudio={openStudio}
          onPickPicture={pickPicture}
          onAppendSteps={(steps) => apply((b) => appendSteps(b, sid, steps))}
          onEditOnStage={(id) => {
            editAt.current = undefined
            setEditing(id)
          }}
          onMapTour={(id, patch: Partial<MapComponent>, steps: PitchStep[]) => apply((b) => appendSteps(updateComponent(b, sid, id, patch as Partial<PitchComponent>), sid, steps))}
          onAtStep={(id, patch) => apply((b) => atStep(b, id, patch))}
          arrange={arrange}
          {...motion}
          onScene={(patch) => apply((b) => updateScene(b, sid, patch))}
          onStep={(k, patch) => apply((b) => updateStep(b, sid, k, patch))}
          onTheme={(theme) => apply((b) => updateDeck(b, { theme: { ...b.theme, ...theme } }))}
          onSettings={(settings) => apply((b) => updateDeck(b, { settings: { ...b.settings, ...settings } }))}
          deckAi={<EditorAi editor="present" id={meta.id} title={meta.title} read={async () => (await import('@/lib/ai/editorText')).deckText(body)} />}
        />
        </>
        )}
      </div>
      )}

      {/* status */}
      {mode !== 'assets' && mode !== 'collab' && (
      <div className="flex flex-none items-center gap-3 border-t border-bord bg-panel px-3 py-1 text-[10.5px] text-muted" role="status">
        <span className="tabular-nums">{tx.statusPosition(sceneIndex + 1, body.scenes.length, at + 1, scene.steps.length)}</span>
        <span className="text-pitch">{tx.webDeck}</span>
        <span>{tx.objects(scene.components.length)}</span>
        <span className="flex-1" />
        {deck.localOnly ? (
          <button className="text-pitch hover:underline" onClick={() => setMode('collab')}>{ctx.status.retained}</button>
        ) : (
          <span>{deck.unsaved ? tx.saving : tx.saved}</span>
        )}
      </div>
      )}

      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          const entry = pendingEntry.current
          const target = pictureFor.current
          e.target.value = ''
          e.target.multiple = false
          pendingEntry.current = null
          pictureFor.current = null
          if (files[0] && target) void setPicture(target.id, target.field, target.kind, target.field === 'items' ? files : [files[0]])
          else if (files.length && entry) void insertEntry(entry, files)
        }}
      />
      <input
        ref={deckInput}
        type="file"
        hidden
        accept=".pptx,.odp,.html,.htm,.zip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void importDeckFile(file)
        }}
      />
      {insert && <InsertDialog tx={tx} sceneNumber={sceneIndex + 1} initial={insert} onInsert={(entry) => void insertEntry(entry)} onClose={() => setInsert(null)} />}
      {studio && !readOnly && <Suspense fallback={null}>
        <MapStudio fresh={studio.fresh} body={body} original={studio.map} onClose={() => setStudio(null)}
          onSave={async (change, files, steps) => {
            const { replaceTour } = await import('@/lib/pitch/mapTour')
            const picked = files.length ? await storeFiles(files.map((p) => p.file), 'image') : []
            if (!picked) return false
            const assets = Object.fromEntries(picked.map((p, i) => {
              const id = files[i].id
              return [id, { ...assetFor('image', p), id }]
            }))
            const { map, fresh } = studio
            apply((b) => {
              const current = { ...b, assets: { ...b.assets, ...assets } }
              const next = fresh ? addComponents(current, sid, [{ ...map, ...change }]) : updateComponent(current, sid, map.id, change)
              return steps ? { ...next, scenes: next.scenes.map((s) => s.id !== sid ? s :
                { ...s, steps: replaceTour(s.steps, map.id, steps) }) } : next
            })
            if (steps) setStep(0)
            setSelected(new Set([map.id]))
            setTab('component')
            return true
          }} />
      </Suspense>}
      {exporting && <ExportPanel tx={tx} body={body} title={meta.title} onClose={() => setExporting(false)} onOptimize={() => { setExporting(false); setOptimizing(true) }} />}
      {optimizing && (
        <Suspense fallback={null}>
          <OptimizeDialog body={body} title={meta.title} onClose={() => setOptimizing(false)} />
        </Suspense>
      )}
      {presenting !== 'off' && (
        <Suspense fallback={null}>
          <PresenterSession
            meta={meta}
            body={body}
            start={{ scene: presentIndex, step: at }}
            hidden={presenting === 'hidden'}
            onBack={() => setPresenting('hidden')}
            onEnd={() => setPresenting('off')}
          />
        </Suspense>
      )}
      {webDeck && (
        <HtmlImportDialog
          file={webDeck}
          onClose={() => setWebDeck(null)}
          onChooseAnother={() => {
            setWebDeck(null)
            deckInput.current?.click()
          }}
          onDone={({ body: imported, title, layers, originalKept }) => {
            setWebDeck(null)
            // a web deck comes in as a presentation of its own
            const s = useStore.getState()
            const id = s.createPresentDoc({ title }, imported)
            s.openPresent(id)
            // the deck as it came in stays recoverable from version history (43.14)
            void (async () => {
              await storage.putDocument(id, imported)
              const { versionHistory } = await import('@/lib/collab/VersionHistoryService')
              await versionHistory.create(s.activeProjectId, 'present', id, 'Imported original', title)
            })().catch(() => undefined)
            toast.info(itx.imported(imported.scenes.length, layers))
            if (!originalKept) toast.warning(itx.originalNotKept)
          }}
        />
      )}
      {previewing && <PreviewDialog tx={tx} body={body} start={{ scene: presentIndex, step: at }} onClose={() => setPreviewing(false)} />}
      {previewBody && <PreviewDialog tx={tx} body={previewBody} start={{ scene: 0, step: 0 }} onClose={() => setPreviewBody(null)} />}
    </div>
  )
}

function NotesLine({ tx, value, readOnly, onCommit }: { tx: typeof pitchCopy.en; value: string; readOnly: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <label className="mx-4 mb-3 flex flex-none items-start gap-3 rounded-lg bg-panel px-3 py-2 text-[11.5px]">
      <span className="flex-none pt-0.5 font-semibold text-muted">{tx.speakerNotes}</span>
      <textarea
        className="min-h-[20px] flex-1 resize-y bg-transparent outline-none"
        rows={1}
        readOnly={readOnly}
        placeholder={tx.notesPlaceholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== value && onCommit(draft)}
      />
    </label>
  )
}
