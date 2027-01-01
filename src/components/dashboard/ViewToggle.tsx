import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { IcAlignLeft, IcBoard } from '@/components/Icons'

/**
 * Grid or list, for the project sections (13.2 §3).
 *
 * Two buttons carrying `aria-pressed` rather than one that toggles, per
 * 13.5 §4: a single control has to describe both its current state and what it
 * would do, and one of the two always ends up wrong.
 *
 * What it governs is deliberately narrow — the project sections and nothing
 * else. The resume rail is a horizontal shortcut rather than a collection, the
 * workspace chips are chips, the stat tiles are tiles. A toggle that silently
 * governs half a page is why the prototype's reads as broken.
 */
export function ViewToggle() {
  const t = useI18n()
  const view = useStore((s) => s.dashboardView)
  const setView = useStore((s) => s.setDashboardView)

  const pick = (next: 'grid' | 'list') => {
    if (next === view) return
    setView(next)
    announce(next === 'grid' ? t.announcements.gridView : t.announcements.listView)
  }

  return (
    <div className="flex flex-none items-center gap-0.5 rounded-full border border-bord p-1">
      <button
        className={`flex h-7 w-9 cursor-pointer items-center justify-center rounded-full ${
          view === 'grid' ? 'bg-ink text-bg' : 'text-muted hover:text-ink'
        }`}
        aria-pressed={view === 'grid'}
        aria-label={t.cards.gridView}
        onClick={() => pick('grid')}
      >
        <IcBoard size={14} />
      </button>
      <button
        className={`flex h-7 w-9 cursor-pointer items-center justify-center rounded-full ${
          view === 'list' ? 'bg-ink text-bg' : 'text-muted hover:text-ink'
        }`}
        aria-pressed={view === 'list'}
        aria-label={t.cards.listView}
        onClick={() => pick('list')}
      >
        <IcAlignLeft size={14} />
      </button>
    </div>
  )
}
