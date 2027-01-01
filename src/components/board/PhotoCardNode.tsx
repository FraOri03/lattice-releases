import { lazy, Suspense } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { usePhotoScene } from '@/lib/photo/usePhotoScene'
import { resolveCardShot } from '@/lib/photo/shots'
import { CardChrome } from './CardChrome'
import { IcCamera, IcExternal } from '@/components/Icons'
import { openPhotoStudio } from '@/lib/photo/openPhotoStudio'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useLocale } from '@/lib/i18n'

type Props = NodeProps<BoardNode>

/**
 * The preview draws the scene — the light simulation and the 80 drawings of the
 * set — which only a board that shows a photo card needs, so it arrives with
 * the first card and the first load does not carry it. The card's own frame
 * and text are here at once.
 */
const PhotoScenePreview = lazy(() =>
  import('@/components/photo/PhotoSceneRender').then((m) => ({ default: m.PhotoScenePreview })),
)

/**
 * Window onto one shot of the project's Photo-mode set: renders its
 * layout and lighting fit-to-bounds, and follows edits in real time. The
 * scene itself is only edited in Photo mode.
 *
 * A card either PINS a shot (data.shotId, chosen in the Inspector) or
 * follows whichever shot the editor has open. Pinning is what lets one
 * board show several setups side by side — an unpinned card mirrors the
 * editor's cursor, so every unpinned card shows the same thing.
 */
export function PhotoCardNode({ id, data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  const projectId = useStore((s) => s.activeProjectId)
  const updateCardData = useStore((s) => s.updateCardData)

  const { shots, activeShotId } = usePhotoScene(projectId)
  const resolved = resolveCardShot(shots, activeShotId, data.shotId)
  const shot = resolved.kind === 'active' || resolved.kind === 'pinned' ? resolved.shot : null
  const pinned = resolved.kind === 'pinned'
  const open = () => openPhotoStudio(shot?.id)
  const sourceHint = pinned
    ? tx.alwaysThisShot
    : tx.followsTheShot

  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcCamera size={13} />}
      title={shot ? shot.name : resolved.kind === 'missing' ? tx.shotDeleted : tx.photoScene}
      minWidth={240}
      minHeight={180}
      actions={
        <button
          className="icon-btn h-6 w-6"
          title={tx.openPhotoMode}
          aria-label={tx.openPhotoMode}
          onClick={open}
        >
          <IcExternal size={11} />
        </button>
      }
    >
      {shot ? (
        <div
          className="flex h-full flex-col"
          onDoubleClick={open}
          title={tx.doubleClickToOpenPhoto}
        >
          <div className="min-h-0 w-full flex-1 bg-bg">
            <Suspense fallback={<div className="h-full w-full" />}>
              <PhotoScenePreview shots={shots} shotId={shot.id} className="h-full w-full" />
            </Suspense>
          </div>
          <div className="flex items-center justify-between border-t border-bord px-3 py-1.5 text-[10px] text-muted">
            <span>
              Shot #{shot.number} · {shot.elements.length} element
              {shot.elements.length === 1 ? '' : 's'}
            </span>
            <span title={sourceHint}>
              {pinned ? tx.pinned : tx.followingEditor} · {shots.length} shot
              {shots.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      ) : resolved.kind === 'missing' ? (
        <div className="placeholder">
          <IcCamera size={22} />
          {tx.thePinnedShotWas}
          <button
            className="btn nodrag"
            onClick={() => updateCardData(id, { shotId: undefined })}
          >
            {tx.followTheActiveShot}
          </button>
        </div>
      ) : (
        <div className="placeholder">
          <IcCamera size={22} />
          {tx.noPhotoSceneIn}
          <button className="btn nodrag" onClick={open}>
            {tx.openPhotoMode}
          </button>
        </div>
      )}
    </CardChrome>
  )
}
