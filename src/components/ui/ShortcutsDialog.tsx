import { useUiStore } from '@/store/useUiStore'
import { useRef } from 'react'
import { useModal } from '@/lib/ui/focusTrap'
import { useI18n, useLocale } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useOnboardingStore } from '@/store/onboardingStore'
import { IcBulb, IcKeyboard, IcX } from '@/components/Icons'
import { shellCopy } from '@/lib/i18n/shellMessages'
import { shortcutsCopy } from '@/lib/i18n/shortcutsMessages'

/** Keyboard shortcuts reference (Phase 7) — opened with Ctrl+/ or from the palette. */

export function ShortcutsDialog() {
  const locale = useLocale()
  const tx = shellCopy[locale]
  const open = useUiStore((s) => s.shortcutsOpen)
  const setOpen = useUiStore((s) => s.setShortcutsOpen)
  const t = useI18n()
  const tourDismissed = useOnboardingStore((s) => s.tourDismissed)
  const toured = useOnboardingStore((s) => s.toured)
  const panel = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)

  // Escape closes it, as its own "Close dialogs and panels — Esc" row says, and
  // while it is up Ctrl+K does not open the palette behind it (#785)
  useModal({ open, surface: panel, initial: closeButton, onClose: () => setOpen(false) })

  if (!open) return null

  return (
    <div
      className="modal-scrim-in fixed inset-0 z-[70] flex items-start justify-center bg-black/40 p-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
      role="dialog"
      aria-modal="true"
      aria-label={tx.keyboardShortcuts}
    >
      <div
        ref={panel}
        className="modal-panel-in w-full max-w-md rounded-xl border border-bord bg-panel p-4 shadow-xl"
      >
        <div className="mb-3 flex items-center gap-2">
          <IcKeyboard size={16} className="text-muted" />
          <span className="flex-1 text-[14px] font-bold">{tx.keyboardShortcuts}</span>
          <button
            ref={closeButton}
            className="icon-btn"
            aria-label={tx.closeShortcuts}
            onClick={() => setOpen(false)}
          >
            <IcX size={14} />
          </button>
        </div>
        {/* nothing in it takes focus, so the list itself does: arrows and Page keys scroll it */}
        <div role="group" tabIndex={0} aria-label={tx.keyboardShortcuts} className="max-h-[60vh] overflow-y-auto rounded-md pr-1 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
          {shortcutsCopy[locale].map((g) => (
            <div key={g.title} className="mb-3">
              <div className="insp-h !mt-0">{g.title}</div>
              {g.rows.map(([keys, what]) => (
                <div key={keys} className="flex items-center justify-between gap-3 py-1 text-[12px]">
                  <span className="text-muted">{what}</span>
                  <kbd className="rounded-md border border-bord bg-panel2 px-1.5 py-0.5 font-mono text-[10.5px]">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          ))}
        </div>

        {/* 23.5 — dismissing the first-look notes must not be destroying them.
            This is the "reopenable from Help" half of that promise, and it is
            here rather than only in Settings because Help is where somebody
            looks when they want to be told something again. */}
        {(tourDismissed || toured.length > 0) && (
          <div className="mt-3 border-t border-bord pt-3">
            <button
              className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-bord px-2.5 py-1.5 text-left text-[12px] hover:border-accent"
              onClick={() => {
                useOnboardingStore.setState({ tourDismissed: false, toured: [] })
                announce(t.tour.reopened)
                setOpen(false)
              }}
            >
              <IcBulb size={13} className="text-accent" aria-hidden />
              {t.tour.reopen}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
