import { lazy, Suspense } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { IcPresentation } from '@/components/Icons'
import { CardChrome } from './CardChrome'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useI18n, useLocale } from '@/lib/i18n'

// the deck, the runtime that draws it and the slide migration load only when a card is expanded
const ExpandedDeck = lazy(() => import('./PresentationCardPreview'))

/**
 * Presentation board card (Phase 8 board integration).
 *  - compact:  title + snippet + slide count (double-click → workspace)
 *  - expanded: the scene as Pitch draws it, with a scene navigator (43.17)
 * Full mode is the presentation workspace itself (openPresent).
 *
 * The deck body is lazy-loaded from storage only when the card is
 * expanded, mirroring how the spreadsheet card defers its grid — a
 * compact deck card costs nothing beyond its digested metadata.
 */
export function PresentationCardNode({ data, selected }: NodeProps<BoardNode>) {
  const tx = boardCardCopy[useLocale()]
  const u = useI18n().units
  const meta = useStore((s) => (data.presentId ? s.presentDocs[data.presentId] : undefined))
  const openPresent = useStore((s) => s.openPresent)
  const mode = data.mode ?? 'compact'

  if (!meta) {
    return (
      <CardChrome
        data={data}
        selected={selected}
        icon={<IcPresentation size={13} />}
        title={tx.missingPresentation}
        minWidth={200}
        minHeight={110}
      >
        <div className="placeholder">{tx.thisPresentationWasDeleted}</div>
      </CardChrome>
    )
  }

  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcPresentation size={13} />}
      title={meta.title}
      minWidth={240}
      minHeight={150}
    >
      {mode === 'compact' ? (
        <div
          className="flex h-full cursor-default flex-col px-3 py-2"
          onDoubleClick={() => openPresent(meta.id)}
          title={tx.doubleClickToOpenIn}
        >
          <p className="min-h-0 flex-1 overflow-hidden text-[12px] leading-relaxed text-muted">
            {meta.snippet || tx.emptyDeckDoubleClick}
          </p>
          <div className="flex flex-none items-center gap-2 pt-1.5 text-[10.5px] text-muted">
            <span>
              {u.slides(meta.slideCount)}
            </span>
            <span>·</span>
            <span>{u.edited(new Date(meta.updatedAt).toLocaleDateString())}</span>
            {meta.sourceAssetId && (
              <>
                <span>·</span>
                <span>{u.imported}</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <Suspense fallback={<div className="placeholder flex h-full items-center justify-center">{tx.loadingSlides}</div>}>
          <ExpandedDeck presentId={meta.id} onOpen={() => openPresent(meta.id)} />
        </Suspense>
      )}
    </CardChrome>
  )
}
