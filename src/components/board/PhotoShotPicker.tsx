import { useStore } from '@/store/useStore'
import { usePhotoScene } from '@/lib/photo/usePhotoScene'
import { resolveCardShot } from '@/lib/photo/shots'
import type { BoardNode } from '@/types/model'
import { IcEdit } from '@/components/Icons'
import { openPhotoStudio } from '@/lib/photo/openPhotoStudio'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useLocale } from '@/lib/i18n'

const FOLLOW = 'follow-active'

/**
 * Inspector control for a photo card: which shot of the project's scene
 * the card shows.
 *
 * Default is to follow whatever Photo mode has open — which means every
 * unpinned card shows the same shot and changes as you click around the
 * shot list. Pinning is what turns a card into a stable view, and is the
 * only way to put several setups on one board at once.
 */
export function PhotoShotPicker({ node }: { node: BoardNode }) {
  const tx = boardCardCopy[useLocale()]
  const projectId = useStore((s) => s.activeProjectId)
  const updateCardData = useStore((s) => s.updateCardData)

  const { shots, activeShotId } = usePhotoScene(projectId)
  const resolved = resolveCardShot(shots, activeShotId, node.data.shotId)

  return (
    <>
      <div className="insp-h">{tx.shotShown}</div>
      {shots.length ? (
        <select
          className="field"
          value={node.data.shotId ?? FOLLOW}
          onChange={(e) =>
            updateCardData(node.id, {
              shotId: e.target.value === FOLLOW ? undefined : e.target.value,
            })
          }
        >
          <option value={FOLLOW}>{tx.followTheActiveShot}</option>
          {shots.map((shot) => (
            <option key={shot.id} value={shot.id}>
              #{shot.number} — {shot.name}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-xs text-muted">{tx.thisProjectHasNo}</p>
      )}

      {resolved.kind === 'missing' && (
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-danger">
          {tx.theShotThisCard}
        </p>
      )}
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
        {tx.followingMeansTheCard}
      </p>

      <button className="btn mt-2 w-full" onClick={() => openPhotoStudio(resolved.kind === 'pinned' ? resolved.shot.id : undefined)}>
        <IcEdit size={12} /> {tx.openPhotoMode}
      </button>
    </>
  )
}
