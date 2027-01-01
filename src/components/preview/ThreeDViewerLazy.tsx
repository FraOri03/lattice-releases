import { lazy, Suspense } from 'react'
import type { AssetDoc } from '@/types/model'
import { useInViewport } from '@/lib/perf/useInViewport'
import { useViewerSlot } from '@/lib/perf/useViewerSlot'
import { ThreePlaceholder } from '@/components/board/ThreePlaceholder'
import { shellCopy } from '@/lib/i18n/shellMessages'
import { useLocale } from '@/lib/i18n'

/**
 * Lazy, viewport-gated wrapper around the real three.js asset viewer.
 *
 * PERF-1: every consumer (asset preview pane, doc embed block, board asset
 * card) imports THIS module, never ./ThreeDViewer directly, so three.js only
 * enters via the lazy chunk and stays out of the main bundle.
 *
 * PERF-2: the heavy viewer mounts only while on-screen and within the live-
 * viewer budget, and receives `active` so it renders on-demand (pausing when
 * the tab is hidden). A stable placeholder holds the space otherwise.
 */
const ThreeDViewerImpl = lazy(() =>
  import('./ThreeDViewer').then((m) => ({ default: m.ThreeDViewer })),
)

export function ThreeDViewer({
  url,
  ext,
  asset,
}: {
  url?: string
  ext: string
  asset?: AssetDoc
}) {
  const tx = shellCopy[useLocale()]
  const { ref, onScreen, active } = useInViewport<HTMLDivElement>()
  // A diagnostic label, not the slot key: the budget counts viewers, and one
  // asset can be open in several of them at once (33.4).
  const hasSlot = useViewerSlot(asset?.id ?? url ?? 'model', onScreen)
  const mount = onScreen && hasSlot
  return (
    <div ref={ref} className="relative h-full w-full">
      {mount ? (
        <Suspense fallback={<ThreePlaceholder label={tx.loading3d} />}>
          <ThreeDViewerImpl url={url} ext={ext} asset={asset} active={active} />
        </Suspense>
      ) : (
        <ThreePlaceholder
          label={tx.a3dModel}
          hint={onScreen ? tx.pausedTooMany3d : tx.scrollIntoViewTo}
        />
      )}
    </div>
  )
}
