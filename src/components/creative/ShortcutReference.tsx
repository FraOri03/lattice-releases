import { useMemo, useState } from 'react'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { IcX } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { creativeText } from '@/lib/creative/tools/terminology'
import { shortcutReference } from '@/lib/creative/tools/toolRegistry'

/**
 * The searchable shortcut reference (25.3).
 *
 * Rendered from the shortcut registry, so it cannot drift from what the keys
 * actually do — which is the difference between this and
 * `components/ui/ShortcutsDialog.tsx`, whose rows are a hand-written list.
 * That list is right for the app shell, where the bindings live in a dozen
 * components; it would be wrong here, where they all pass through one registry
 * that already refuses a conflict.
 *
 * It shows what the **active environment** can do: the shared bindings plus its
 * own. A reference listing four environments' keys to somebody working in one
 * is a reference nobody reads twice.
 */
export function ShortcutReference({
  modeId,
  onClose,
}: {
  modeId: string
  onClose: () => void
}) {
  const t = useI18n()
  const [query, setQuery] = useState('')
  const bindings = useMemo(() => shortcutReference(modeId), [modeId])

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return bindings
      .map((binding) => ({ binding, label: creativeText(t, binding.labelKey) }))
      .filter(
        ({ binding, label }) =>
          !needle ||
          label.toLowerCase().includes(needle) ||
          binding.combo.toLowerCase().includes(needle),
      )
  }, [bindings, query, t])

  return (
    <div
      role="dialog"
      aria-label={t.creative.shell.shortcutsTitle}
      className="absolute top-full right-2 z-30 mt-1 flex max-h-96 w-80 flex-col rounded-lg border border-bord bg-panel shadow-xl"
    >
      <header className="flex items-center gap-1 border-b border-bord px-2 py-1.5">
        <h2 className="min-w-0 flex-1 truncate text-[11px] font-semibold">
          {t.creative.shell.shortcutsTitle}
        </h2>
        <button
          type="button"
          aria-label={t.creative.panel.close}
          onClick={onClose}
          className="cursor-pointer rounded p-0.5 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <IcX size={11} />
        </button>
      </header>
      <div className="border-b border-bord p-1.5">
        <input
          className="field h-6 w-full rounded-md px-1.5 text-[11px]"
          type="search"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t.creative.shell.shortcutsSearch}
          placeholder={t.creative.shell.shortcutsSearch}
        />
      </div>
      {rows.length === 0 ? (
        <p className="p-3 text-[11px] text-muted">{t.creative.shell.shortcutsEmpty}</p>
      ) : (
        <dl className="min-h-0 flex-1 overflow-auto p-1.5">
          {rows.map(({ binding, label }) => (
            <div key={binding.combo} className="flex items-center gap-2 py-0.5 text-[11px]">
              <dt className="min-w-0 flex-1 truncate text-muted">{label}</dt>
              <dd>
                <kbd className="rounded border border-bord bg-panel2 px-1 py-0.5 font-mono text-[10px] text-ink">
                  {prettyCombo(binding.combo)}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

