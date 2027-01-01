import { lazy, Suspense } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { IcSquare } from '@/components/Icons'
import { CardChrome } from './CardChrome'
import { mediaOf } from './MediaPicture'

/**
 * The artboard card, loaded with the first artboard a board shows (36.27).
 * The card brings the project's snapshot library and Trace's open requests
 * with it, which most boards never need, so none of it is in the first load.
 * Until it arrives the card's own frame holds its place, framed or not as the
 * card says.
 */
const ArtboardCardNode = lazy(() => import('./ArtboardCardNode').then((m) => ({ default: m.ArtboardCardNode })))

export function ArtboardCard(props: NodeProps<BoardNode>) {
  const { data, selected } = props
  return (
    <Suspense
      fallback={
        <CardChrome
          data={data}
          selected={selected}
          icon={<IcSquare size={13} />}
          title={data.title ?? ''}
          minWidth={160}
          minHeight={120}
          frameless={!mediaOf(data, 'vector').frame}
        >
          <div className="h-full" />
        </CardChrome>
      }
    >
      <ArtboardCardNode {...props} />
    </Suspense>
  )
}
