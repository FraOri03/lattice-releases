import { useRef, useState } from 'react'
import type { PageMargin, PageSize, RichDocMeta } from '@/types/model'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { useStore } from '@/store/useStore'
import {
  PAGE_MARGINS_MM,
  PAGE_SIZES_MM,
  pageSetupOf,
} from '@/lib/richdoc/pageSetup'
import { IcChevronDown, IcDoc } from '@/components/Icons'
import { documentBarCopy } from '@/lib/i18n/documentBarMessages'
import { useLocale } from '@/lib/i18n'

/**
 * The Document editor's page menu: switch between the continuous reading
 * surface and A4/Letter paged layout, and pick size + margins. Writes to
 * the document's `page` meta, so the choice persists and the same setup
 * drives both the on-screen sheet and the export.
 */
export function PageSetupMenu({ doc, disabled }: { doc: RichDocMeta; disabled?: boolean }) {
  const tx = documentBarCopy[useLocale()]
  const updateDocMeta = useStore((s) => s.updateDocMeta)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const setup = pageSetupOf(doc.page)

  /*
   * This replaces a `fixed inset-0` catcher. That div covered the editor
   * while the menu was open, so the click that dismissed the menu was
   * swallowed instead of landing where the user aimed it — and at z-20 it
   * also sat over the document's own surface. The shared layer consumes no
   * clicks and needs no element.
   */
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: root })

  const patch = (over: Partial<typeof setup>) =>
    updateDocMeta(doc.id, { page: { ...setup, ...over } })

  return (
    <span className="relative" ref={root}>
      <button
        className="flex flex-none items-center gap-1 rounded-md border border-bord px-2 py-1 text-[11px] text-muted hover:text-ink disabled:opacity-40"
        title={tx.pageLayout}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <IcDoc size={12} />
        {setup.mode === 'paged' ? tx.pagedLayout(PAGE_SIZES_MM[setup.size].label, setup.margin) : tx.continuous}
        <IcChevronDown size={11} />
      </button>
      {open && (
          <div
            className="popover-in absolute top-8 right-0 z-30 w-52 rounded-lg border border-bord bg-panel p-2 shadow-xl"
            role="menu"
          >
            <div className="insp-h mt-0">{tx.layout}</div>
            <div className="mb-1 flex rounded-md border border-bord p-0.5">
              {(
                [
                  ['continuous', tx.continuous],
                  ['paged', tx.pages],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  className={`flex-1 cursor-pointer rounded px-2 py-1 text-[11px] font-medium ${
                    setup.mode === mode ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'
                  }`}
                  onClick={() => patch({ mode })}
                >
                  {label}
                </button>
              ))}
            </div>

            {setup.mode === 'paged' && (
              <>
                <div className="insp-h">{tx.pageSize}</div>
                <select
                  className="field h-7 cursor-pointer py-0 text-[11px]"
                  value={setup.size}
                  onChange={(e) => patch({ size: e.target.value as PageSize })}
                  aria-label={tx.pageSize}
                >
                  {(Object.keys(PAGE_SIZES_MM) as PageSize[]).map((s) => (
                    <option key={s} value={s}>
                      {PAGE_SIZES_MM[s].label} ({PAGE_SIZES_MM[s].w}×{PAGE_SIZES_MM[s].h} mm)
                    </option>
                  ))}
                </select>

                <div className="insp-h">{tx.margins}</div>
                <select
                  className="field h-7 cursor-pointer py-0 text-[11px]"
                  value={setup.margin}
                  onChange={(e) => patch({ margin: e.target.value as PageMargin })}
                  aria-label={tx.margins}
                >
                  {(Object.keys(PAGE_MARGINS_MM) as PageMargin[]).map((m) => (
                    <option key={m} value={m}>
                      {tx.margin[m]} ({PAGE_MARGINS_MM[m].value} mm)
                    </option>
                  ))}
                </select>

                <p className="mt-2 text-[10px] leading-snug text-muted">
                  {tx.dashedLines(PAGE_SIZES_MM[setup.size].label)}
                </p>
              </>
            )}
            {setup.mode === 'continuous' && (
              <p className="mt-1 text-[10px] leading-snug text-muted">
                {tx.oneContinuousSurfaceBest}
              </p>
            )}
          </div>
      )}
    </span>
  )
}
