import { usePhotoStore } from '@/store/photoStore'
import { resolvePhotoIcon } from '@/lib/photo/icons'
import { elementLabel } from '@/lib/photo/room'
import { IcPanelsObjectLock, IcPanelsObjectUnlock, IcPanelsVisibilityOff, IcPanelsVisibilityOn } from '@/components/lattice-glyphs/panels'
import { IcCube } from '@/components/Icons'
import { PpSceneRow } from '@/components/photo/pp'
import { useStudioWords } from '@/components/photo/studioWords'
import type { PhotoElement } from '@/types/photo'

const ICONS = {
  eyeOn: <IcPanelsVisibilityOn size={16} />,
  eyeOff: <IcPanelsVisibilityOff size={16} />,
  lock: <IcPanelsObjectLock size={16} />,
  unlock: <IcPanelsObjectUnlock size={16} />,
}

/**
 * The set's objects, one row each: its drawing, "C1 · Mirrorless camera", the
 * eye and the lock. In the library's Layers tab and under the inspector.
 */
export function PhotoSceneObjects({ query = '', className = '' }: { query?: string; className?: string }) {
  const w = useStudioWords()
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const selectedId = usePhotoStore((s) => s.selectedElementId)
  const select = usePhotoStore((s) => s.selectElement)
  const update = usePhotoStore((s) => s.updateElement)
  const pushHistory = usePhotoStore((s) => s.pushHistory)
  const elements: PhotoElement[] = (shots.find((s) => s.id === activeShotId) ?? shots[0])?.elements ?? []
  const q = query.trim().toLowerCase()
  const rows = elements.filter((el) => !q || elementLabel(el, elements).toLowerCase().includes(q))

  if (!rows.length) {
    return <p className="px-2 py-4 text-center text-xs text-muted">{elements.length ? w.noResults : w.emptyLayers}</p>
  }
  return (
    <div className={className} role="list">
      {rows.map((el) => (
        <div key={el.id} role="listitem">
          <PpSceneRow
            url={resolvePhotoIcon(el)?.url}
            fallback={<IcCube size={14} />}
            label={elementLabel(el, elements)}
            selected={el.id === selectedId}
            hidden={el.hidden}
            locked={el.locked}
            onSelect={() => select(el.id)}
            onToggleHidden={() => {
              update(el.id, { hidden: !el.hidden })
              pushHistory()
            }}
            onToggleLocked={() => {
              update(el.id, { locked: !el.locked })
              pushHistory()
            }}
            hideLabel={w.hideObject}
            showLabel={w.showObject}
            lockLabel={w.lockObject}
            unlockLabel={w.unlockObject}
            icons={ICONS}
          />
        </div>
      ))}
    </div>
  )
}
