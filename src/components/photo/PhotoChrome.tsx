import { useRef, useState } from 'react'
import { IcChevronDown } from '@/components/Icons'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { formatRoomSize, shotDisplayName as plainName } from '@/lib/photo/room'
import { IcBoardPhotoScene } from '@/components/lattice-glyphs/board'
import { IcCommonCommentAdd, IcCommonFileExport, IcCommonMoreCommands, IcCommonRedo, IcCommonUndo, IcCommonVersionHistory } from '@/components/lattice-glyphs/common'
import { IcPanelsAdd } from '@/components/lattice-glyphs/panels'
import { IcPpBeam, IcPpCamera, IcPpMeasure } from '@/components/photo/photoGlyphs'
import { PpButton, PpControl, PpMenu, PpShotCard } from '@/components/photo/pp'
import { projectRows, setupRows, type PhotoActions } from '@/components/photo/PhotoMenus'
import { useStudioWords } from '@/components/photo/studioWords'

/**
 * The header strip of the frames: the setup ("Studio A / Frontal portrait") with
 * its menu, the Saved badge, undo and redo, comments and versions (drawn off:
 * the studio has neither yet), Export and the setup's more-menu.
 */
export function PhotoHeader({ actions }: { actions: PhotoActions }) {
  const w = useStudioWords()
  const room = usePhotoStore((s) => s.room)
  const shotName = usePhotoStore((s) => (s.shots.find((sh) => sh.id === s.activeShotId) ?? s.shots[0])?.name ?? '')
  const canUndo = usePhotoStore((s) => s.historyIndex > 0)
  const canRedo = usePhotoStore((s) => s.historyIndex < s.history.length - 1)
  const undo = usePhotoStore((s) => s.undo)
  const redo = usePhotoStore((s) => s.redo)
  const projectRef = useRef<HTMLButtonElement | null>(null)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const [menu, setMenu] = useState<'project' | 'more' | null>(null)

  return (
    <header className="flex h-11 flex-none items-center gap-2 border-b border-bord bg-panel px-3">
      <PpControl
        ref={projectRef}
        icon={<IcBoardPhotoScene size={16} />}
        label={`${room.name} / ${plainName(shotName)}`}
        menu
        aria-haspopup="menu"
        aria-expanded={menu === 'project'}
        pressed={menu === 'project'}
        onClick={() => setMenu(menu === 'project' ? null : 'project')}
        className="max-w-[320px]"
      />
      <PpMenu anchorRef={projectRef} open={menu === 'project'} onClose={() => setMenu(null)} heading={`${room.name} / ${plainName(shotName)}`} rows={projectRows(w, actions)} label={w.setup} align="start" />
      <div className="flex-1" />
      <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-ok">{w.saved}</span>
      <PpControl icon={<IcCommonUndo size={16} />} aria-label={w.undo} title={`${w.undo} (Ctrl+Z)`} disabled={!canUndo} onClick={undo} />
      <PpControl icon={<IcCommonRedo size={16} />} aria-label={w.redo} title={`${w.redo} (Ctrl+Shift+Z)`} disabled={!canRedo} onClick={redo} />
      <PpControl icon={<IcCommonCommentAdd size={16} />} aria-label={w.addComment} title={`${w.addComment} — ${w.comingSoon}`} disabled />
      <PpControl icon={<IcCommonVersionHistory size={16} />} aria-label={w.versionHistory} title={`${w.versionHistory} — ${w.comingSoon}`} disabled />
      <PpButton primary onClick={actions.openExport} className="!h-8 gap-2">
        <IcCommonFileExport size={16} aria-hidden />
        {w.export}
      </PpButton>
      <PpControl
        ref={moreRef}
        icon={<IcCommonMoreCommands size={16} />}
        aria-label={w.moreCommands}
        title={w.moreCommands}
        aria-haspopup="menu"
        aria-expanded={menu === 'more'}
        pressed={menu === 'more'}
        onClick={() => setMenu(menu === 'more' ? null : 'more')}
      />
      <PpMenu anchorRef={moreRef} open={menu === 'more'} onClose={() => setMenu(null)} heading={w.setup} rows={setupRows(w, actions)} label={w.moreCommands} align="end" />
    </header>
  )
}

/** The strip over the canvas: plan or camera view on the left, the set, the cones and the dimensions on the right. */
export function PhotoViewBar({
  cameraView,
  onCameraView,
  showCones,
  onCones,
  onOpenRoom,
}: {
  cameraView: boolean
  onCameraView: (on: boolean) => void
  showCones: boolean
  onCones: (on: boolean) => void
  onOpenRoom: () => void
}) {
  const w = useStudioWords()
  const locale = useLocale()
  const room = usePhotoStore((s) => s.room)
  const showQuotes = usePhotoStore((s) => s.showQuotes)
  const toggleQuotes = usePhotoStore((s) => s.toggleQuotes)
  return (
    <div className="flex h-11 min-w-0 flex-none items-center gap-2 overflow-hidden border-b border-bord bg-panel px-2" role="toolbar" aria-label={w.view}>
      <PpControl icon={<IcBoardPhotoScene size={16} />} label={w.plan} pressed={!cameraView} onClick={() => onCameraView(false)} />
      <PpControl icon={<IcPpCamera size={16} />} label={w.cameraView} pressed={cameraView} onClick={() => onCameraView(true)} />
      <div className="flex-1" />
      <PpControl
        icon={<IcBoardPhotoScene size={16} />}
        label={`${room.name} · ${formatRoomSize(room, locale)}`}
        menu
        onClick={onOpenRoom}
        aria-haspopup="dialog"
        title={w.roomTitle}
        className="!flex-initial"
      />
      <PpControl icon={<IcPpBeam size={16} />} label={w.cones} pressed={showCones && !cameraView} disabled={cameraView} onClick={() => onCones(!showCones)} />
      <PpControl icon={<IcPpMeasure size={16} />} label={w.quotes} pressed={showQuotes && !cameraView} disabled={cameraView} onClick={toggleQuotes} />
    </div>
  )
}

const SHOT_LIST_FOLDED = 'lattice.photo.shotListFolded'

/** Whether the shot list was left folded — a per-person convenience, so it may come back unfolded where storage is not there. */
function readFolded(): boolean {
  try {
    return localStorage.getItem(SHOT_LIST_FOLDED) === '1'
  } catch {
    return false
  }
}

/**
 * The shot list under the canvas: a card a shot, the open one marked, and the
 * shot's details. The arrow at its head folds it to its header — the canvas
 * takes the room — and unfolds it; it is remembered on this device.
 */
export function PhotoShotList({ onOpenShot }: { onOpenShot: (shotId: string) => void }) {
  const w = useStudioWords()
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const select = usePhotoStore((s) => s.selectShot)
  const add = usePhotoStore((s) => s.addShot)
  const duplicate = usePhotoStore((s) => s.duplicateShot)
  const remove = usePhotoStore((s) => s.deleteShot)
  const move = usePhotoStore((s) => s.moveShot)
  const menu = useMenu()
  const [target, setTarget] = useState<string | null>(null)
  const [folded, setFolded] = useState(readFolded)
  const fold = (next: boolean) => {
    setFolded(next)
    try {
      localStorage.setItem(SHOT_LIST_FOLDED, next ? '1' : '0')
    } catch {
      // not remembered, and still folded for now
    }
  }

  const index = shots.findIndex((s) => s.id === target)
  const entries: MenuEntry[] = target
    ? [
        { id: 'open', label: w.shotDetails, onSelect: () => onOpenShot(target) },
        { id: 'earlier', label: w.moveEarlier, disabled: index <= 0, onSelect: () => move(target, -1) },
        { id: 'later', label: w.moveLater, disabled: index < 0 || index >= shots.length - 1, onSelect: () => move(target, 1) },
        { id: 'sep', separator: true },
        { id: 'dup', label: w.duplicateShot, onSelect: () => duplicate(target) },
        { id: 'del', label: w.deleteShot, danger: true, disabled: shots.length <= 1, onSelect: () => remove(target) },
      ]
    : []

  return (
    <section aria-label={w.shotListTitle} className={`flex flex-none flex-col gap-3 border-t border-bord bg-panel p-4 ${folded ? '' : 'h-[200px]'}`}>
      <div className="flex h-8 flex-none items-center gap-3">
        <button
          type="button"
          aria-expanded={!folded}
          aria-label={folded ? w.expandShots : w.collapseShots}
          title={folded ? w.expandShots : w.collapseShots}
          onClick={() => fold(!folded)}
          className="-ml-2 flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <IcChevronDown size={16} aria-hidden className={`transition-transform ${folded ? 'rotate-180' : ''}`} />
        </button>
        <h2 className="text-xs font-semibold text-ink">{w.shotListTitle}</h2>
        <span className="text-[10px] font-medium text-muted">{w.shotCount(shots.length)}</span>
        <div className="flex-1" />
        <PpControl icon={<IcBoardPhotoScene size={16} />} label={w.shotDetails} onClick={() => onOpenShot(activeShotId)} />
      </div>
      <div hidden={folded} className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto pb-1">
        {shots.map((shot) => {
          const cam = shot.elements.find((e) => e.type === 'camera')
          const technical = cam && cam.type === 'camera' ? `${cam.focalLength} mm · ${cam.aperture} · ISO ${cam.iso}` : w.noCameraInShot
          return (
            <PpShotCard
              key={shot.id}
              number={String(shot.number).padStart(2, '0')}
              status={w.shotStatus[shot.status] ?? shot.status}
              title={plainName(shot.name)}
              technical={technical}
              selected={shot.id === activeShotId}
              onClick={() => select(shot.id)}
              onContextMenu={(e) => {
                setTarget(shot.id)
                menu.onContextMenu(e)
              }}
            />
          )
        })}
        <PpControl icon={<IcPanelsAdd size={16} />} label={w.newShot} onClick={add} className="border-bord" />
      </div>
      <ContextMenu menu={menu} entries={entries} label={w.shotListTitle} />
    </section>
  )
}

/** The 24 px strip at the foot: the set, what is on it, and the keys. */
export function PhotoStatusBar() {
  const w = useStudioWords()
  const room = usePhotoStore((s) => s.room)
  const objects = usePhotoStore((s) => (s.shots.find((sh) => sh.id === s.activeShotId) ?? s.shots[0])?.elements.length ?? 0)
  const shots = usePhotoStore((s) => s.shots.length)
  return (
    <footer className="flex h-6 flex-none items-center gap-4 border-t border-bord bg-panel px-1.5 text-[10px] leading-[14px] font-medium text-muted">
      <span className="text-ink">{room.name}</span>
      <span>{w.objectsAndShots(objects, shots)}</span>
      <span className="flex-1" />
      <span className="hidden md:inline">{w.shortcuts}</span>
    </footer>
  )
}

