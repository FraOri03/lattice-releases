import { lazy, Suspense } from 'react'
import { useUiStore } from '@/store/useUiStore'

/**
 * Mounts the product guide when something has asked for it (phase 42).
 *
 * The guide is two full-screen surfaces and a catalogue of prose, and almost
 * nobody needs them on any given visit — so they are a separate chunk, fetched
 * the first time `guideView` leaves `none`. This file is the only part of the
 * guide in the entry bundle, and it is a selector and a `lazy`.
 */
const GuideHost = lazy(() => import('./GuideHost'))

/**
 * The page the guide is about to be drawn on. The welcome comes before Home: a
 * new person used to see Home, start reading it, and lose it a moment later.
 */
const Blank = () => <div aria-hidden data-look="page" className="fixed inset-0 z-[70] bg-bg" />

export function GuideLayer() {
  const view = useUiStore((s) => s.guideView)
  if (view === 'none') return null
  if (view === 'wait') return <Blank />
  return (
    <Suspense fallback={<Blank />}>
      <GuideHost view={view} />
    </Suspense>
  )
}
