import { useEffect, useState } from 'react'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { loadPitchBody } from '@/lib/pitch/load'
import { presentableScenes, type PitchBody } from '@/lib/pitch/model'
import { SceneThumb } from '@/components/pitch/SceneRail'
import { IcChevronLeft, IcChevronRight } from '@/components/Icons'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useLocale } from '@/lib/i18n'

/**
 * Expanded card body: the scene as Pitch's runtime draws it (43.17), at its
 * last step, plus a scene navigator. A deck still stored as slides is read
 * through the migration that opens it. Re-reads the body when the deck's
 * updatedAt changes so edits made in the workspace (or by a collaborator)
 * reflect on the card.
 */
export default function ExpandedDeck({ presentId, onOpen }: { presentId: string; onOpen: () => void }) {
  const tx = boardCardCopy[useLocale()]
  const updatedAt = useStore((s) => s.presentDocs[presentId]?.updatedAt)
  const [body, setBody] = useState<PitchBody | null>(null)
  const [index, setIndex] = useState(0)

  useEffect(() => {
    let alive = true
    void storage
      .getDocument(presentId)
      .then((raw) => alive && setBody(loadPitchBody(raw)))
      .catch(() => alive && setBody(loadPitchBody(undefined)))
    return () => {
      alive = false
    }
  }, [presentId, updatedAt])

  if (!body) {
    return (
      <div className="nodrag flex h-full items-center justify-center" onDoubleClick={onOpen}>
        <span className="placeholder">{tx.loadingSlides}</span>
      </div>
    )
  }

  const scenes = presentableScenes(body)
  const count = scenes.length
  const safeIndex = Math.max(0, Math.min(index, count - 1))
  const scene = scenes[safeIndex]

  return (
    <div
      className="nodrag flex h-full flex-col"
      onDoubleClick={onOpen}
      title={tx.readOnlyPreviewDouble}
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-panel2 p-2">
        <div className="max-h-full overflow-hidden rounded shadow-sm ring-1 ring-bord">
          {scene ? <SceneThumb body={body} scene={scene} width={248} /> : <span className="placeholder">{tx.emptyDeckDoubleClick}</span>}
        </div>
      </div>
      <div className="flex flex-none items-center justify-between border-t border-bord px-2 py-1">
        <button
          className="icon-btn h-6 w-6"
          title={tx.previousSlide}
          aria-label={tx.previousSlide}
          disabled={safeIndex === 0}
          onClick={(e) => {
            e.stopPropagation()
            setIndex((i) => Math.max(0, Math.min(i, count - 1) - 1))
          }}
        >
          <IcChevronLeft size={13} />
        </button>
        <span className="text-[10.5px] text-muted">
          Slide {count ? safeIndex + 1 : 0} / {count}
        </span>
        <button
          className="icon-btn h-6 w-6"
          title={tx.nextSlide}
          aria-label={tx.nextSlide}
          disabled={safeIndex >= count - 1}
          onClick={(e) => {
            e.stopPropagation()
            setIndex((i) => Math.min(count - 1, i + 1))
          }}
        >
          <IcChevronRight size={13} />
        </button>
      </div>
    </div>
  )
}
