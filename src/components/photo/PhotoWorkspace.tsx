import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { usePhotoStore } from '@/store/photoStore'
import { toast } from '@/components/ui/Toaster'
import { insertPresetById } from '@/lib/photo/insert'
import type { PhotoCategoryId } from '@/lib/photo/library'
import { PhotoCanvas } from '@/components/photo/PhotoCanvas'
import { PhotoCanvasToolbar } from '@/components/photo/PhotoCanvasToolbar'
import { PhotoLibraryPanel } from '@/components/photo/PhotoLibraryPanel'
import { PhotoInspectorPanel } from '@/components/photo/PhotoInspectorPanel'
import { PhotoHeader, PhotoShotList, PhotoStatusBar, PhotoViewBar } from '@/components/photo/PhotoChrome'
import { PhotoAI } from '@/components/photo/PhotoAI'
import { PhotoScenePreview } from '@/components/photo/PhotoSceneRender'
import { PhotoCameraView } from '@/components/photo/PhotoCameraView'
import { AssetBrowserDialog, ExportDialog, FramingDialog, ImportSvgDialog, RenameDialog, RoomDialog, ShotDialog } from '@/components/photo/PhotoDialogs'
import type { PhotoActions } from '@/components/photo/PhotoMenus'
import { useStudioWords } from '@/components/photo/studioWords'
import { sendActiveShotTo3d } from '@/components/photo/sendTo3dAction'

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

type Dialog =
  | { kind: 'browser'; category: PhotoCategoryId }
  | { kind: 'import' }
  | { kind: 'room' }
  | { kind: 'export' }
  | { kind: 'rename' }
  | { kind: 'shot'; shotId: string }
  | { kind: 'framing'; cameraId?: string }

/**
 * Photo mode: the Photoplanner. A 2D studio/set planner (cameras, lights,
 * subjects and props on the set's plan) with per-project scenes, laid out as
 * the owner's frames draw it: the setup's header, the library and layers on
 * the left, the plan with its view bar, its toolbar and the shot list in the
 * middle, the inspector on the right, a status strip at the foot. In Forge it
 * draws all of that itself — the Studios own their controls. Lazy-loaded from
 * ModeWorkspaces and from Forge.
 */
export default function PhotoWorkspace({ inForge = false, readOnly = false }: { inForge?: boolean; readOnly?: boolean }) {
  const w = useStudioWords()
  const activeProjectId = useStore((s) => s.activeProjectId)
  const loadProject = usePhotoStore((s) => s.loadProject)
  const ready = usePhotoStore((s) => s.projectId === activeProjectId && s.shots.length > 0)
  const aiPanelOpen = usePhotoStore((s) => s.aiPanelOpen)
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const selectShot = usePhotoStore((s) => s.selectShot)
  const room = usePhotoStore((s) => s.room)
  const showQuotes = usePhotoStore((s) => s.showQuotes)
  const [cameraView, setCameraView] = useState(false)
  const [showCones, setShowCones] = useState(true)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [category, setCategory] = useState<PhotoCategoryId>('cameras')
  const fileRef = useRef<HTMLInputElement>(null)
  const shot = shots.find((item) => item.id === activeShotId) ?? shots[0]

  useEffect(() => {
    loadProject(activeProjectId)
  }, [activeProjectId, loadProject])

  const importScene = useCallback(() => fileRef.current?.click(), [])
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-importing the same file
    if (!file) return
    const reader = new FileReader()
    reader.onload = (event) => {
      const text = event.target?.result
      const ok = typeof text === 'string' && usePhotoStore.getState().loadFromJSON(text)
      if (ok) toast.success(w.importedTitle, w.importedBody)
      else toast.warning(w.importFailedTitle, w.importFailedBody)
    }
    reader.readAsText(file)
  }

  const actions: PhotoActions = {
    openFraming: (cameraId) => setDialog({ kind: 'framing', cameraId }),
    openBrowser: (c) => setDialog({ kind: 'browser', category: (c as PhotoCategoryId) ?? category }),
    openImport: () => setDialog({ kind: 'import' }),
    openRoom: () => setDialog({ kind: 'room' }),
    openExport: () => setDialog({ kind: 'export' }),
    openRename: () => setDialog({ kind: 'rename' }),
    toggleCameraView: () => setCameraView((v) => !v),
    importScene,
  }

  // Mode-scoped hotkeys (listener lives only while Photo mode is mounted)
  useEffect(() => {
    if (readOnly) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target)) return
      const s = usePhotoStore.getState()
      const key = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) s.redo()
        else s.undo()
        return
      }
      if ((e.metaKey || e.ctrlKey) && key === 'y') {
        e.preventDefault()
        s.redo()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (key === 'v') s.setTool('select')
      else if (key === 'h') s.setTool('pan')
      else if (key === 'm') s.setTool('measure')
      else if (key === 'c') insertPresetById('cameras.dslr')
      else if (key === 'l') insertPresetById('lighting.octa')
      else if (key === 'escape' && s.tool !== 'select') s.setTool('select')
      else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedElementId) {
        const current = s.shots.find((sh) => sh.id === s.activeShotId)
        const el = current?.elements.find((it) => it.id === s.selectedElementId)
        if (el && !el.locked) s.deleteElement(el.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readOnly])

  if (!ready) {
    return (
      <section className="flex h-full min-w-0 flex-1 items-center justify-center bg-panel text-xs text-muted">
        {w.loading}
      </section>
    )
  }

  const close = () => setDialog(null)

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-panel text-ink">
      {!readOnly && <PhotoHeader actions={actions} />}
      <div className="flex min-h-0 flex-1">
        {!readOnly && (
          <PhotoLibraryPanel
            category={category}
            onCategory={setCategory}
            onOpenBrowser={() => setDialog({ kind: 'browser', category })}
            onOpenImport={() => setDialog({ kind: 'import' })}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex-none">
            <PhotoViewBar cameraView={cameraView} onCameraView={setCameraView} showCones={showCones} onCones={setShowCones} onOpenRoom={() => !readOnly && setDialog({ kind: 'room' })} />
          </div>
          {readOnly && (
            <div className="flex h-8 flex-none items-center border-b border-bord px-2">
              <select aria-label={w.shots} value={shot?.id} onChange={(event) => selectShot(event.target.value)} className="ml-auto max-w-56 bg-panel2 px-2 text-xs">
                {shots.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            {cameraView && shot ? (
              <PhotoCameraView shot={shot} />
            ) : readOnly ? (
              <PhotoScenePreview shots={shots} shotId={activeShotId} showLighting={showCones} room={room} quotes={showQuotes} className="h-full w-full bg-bg" />
            ) : (
              <>
                <PhotoCanvas showLighting={showCones} />
                <PhotoCanvasToolbar actions={actions} onSendTo3d={() => void sendActiveShotTo3d(w, inForge)} />
              </>
            )}
          </div>
          {!readOnly && <PhotoShotList onOpenShot={(shotId) => setDialog({ kind: 'shot', shotId })} />}
        </div>
        {!readOnly && aiPanelOpen && <PhotoAI />}
        {!readOnly && <PhotoInspectorPanel onOpenFraming={(cameraId) => setDialog({ kind: 'framing', cameraId })} />}
      </div>
      <PhotoStatusBar />

      <input ref={fileRef} type="file" accept=".json,application/json" onChange={onFile} className="hidden" aria-hidden tabIndex={-1} />

      {dialog?.kind === 'browser' && <AssetBrowserDialog initialCategory={dialog.category} onClose={close} />}
      {dialog?.kind === 'import' && <ImportSvgDialog onClose={close} onImported={setCategory} />}
      {dialog?.kind === 'room' && <RoomDialog onClose={close} />}
      {dialog?.kind === 'export' && <ExportDialog onClose={close} />}
      {dialog?.kind === 'rename' && <RenameDialog onClose={close} />}
      {dialog?.kind === 'shot' && <ShotDialog shotId={dialog.shotId} onClose={close} />}
      {dialog?.kind === 'framing' && <FramingDialog cameraId={dialog.cameraId} onClose={close} />}
    </section>
  )
}
