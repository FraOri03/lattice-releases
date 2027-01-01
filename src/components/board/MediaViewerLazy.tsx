import { lazy, Suspense, type ComponentProps } from 'react'

export type { MediaFact } from './MediaViewer'

/**
 * The Board's picture viewer, loaded the first time a picture is looked at
 * closer (36.27). Every card imports THIS module, never ./MediaViewer, so the
 * viewer — its zoom, its facts, its focus trap — stays out of the first load,
 * as ThreeDViewerLazy keeps three.js out. It opens on a double click, and
 * shows nothing until it has arrived.
 */
const MediaViewerImpl = lazy(() => import('./MediaViewer').then((m) => ({ default: m.MediaViewer })))

export function MediaViewer(props: ComponentProps<typeof MediaViewerImpl>) {
  return (
    <Suspense fallback={null}>
      <MediaViewerImpl {...props} />
    </Suspense>
  )
}
