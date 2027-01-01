import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import type { EmptyCase } from '@/lib/onboarding/emptyCase'
import { IcBoard, IcGraph, IcNote, IcRefresh } from '@/components/Icons'

export type EmptyReason = 'no-entities' | 'all-filtered' | 'single-entity'

/**
 * Why the canvas is empty, and what to do about it — never a blank dark
 * canvas.
 *
 * Two of the three reasons are the same case in 23.6's vocabulary (*you have
 * not made one yet*) and the third is the one the graph is the clearest example
 * of: a filter is hiding everything, nothing has been removed, and the state
 * clears its own cause.
 */
const CASE: Record<EmptyReason, EmptyCase> = {
  'no-entities': 'none',
  'single-entity': 'none',
  'all-filtered': 'filtered',
}

export function GraphEmptyState({
  reason,
  onResetFilters,
}: {
  reason: EmptyReason
  onResetFilters: () => void
}) {
  const t = useI18n().emptyState.graph
  const openNote = useStore((s) => s.openNote)
  const createNote = useStore((s) => s.createNote)
  const setViewMode = useStore((s) => s.setViewMode)

  const filtered = reason === 'all-filtered'
  const single = reason === 'single-entity'

  return (
    <div className="flex h-full flex-col justify-center bg-bg">
      <EmptyRegion
        kind={CASE[reason]}
        icon={<IcGraph size={26} />}
        title={filtered ? t.filteredTitle : single ? t.singleTitle : t.title}
        body={filtered ? t.filteredBody : single ? t.singleBody : t.body}
        teach={filtered ? undefined : t.tip}
        action={
          filtered
            ? {
                label: t.reset,
                icon: <IcRefresh size={13} aria-hidden />,
                onClick: onResetFilters,
              }
            : {
                label: t.action,
                icon: <IcNote size={13} aria-hidden />,
                onClick: () => openNote(createNote()),
              }
        }
        secondary={
          filtered
            ? undefined
            : {
                label: t.openBoard,
                icon: <IcBoard size={13} className="mr-1.5 inline" aria-hidden />,
                onClick: () => setViewMode('board'),
              }
        }
      />
    </div>
  )
}
