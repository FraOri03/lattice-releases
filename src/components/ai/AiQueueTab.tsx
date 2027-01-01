import { Suspense, lazy, useCallback, useRef } from 'react'
import { useUiStore } from '@/store/useUiStore'
import { useAiActivity } from '@/lib/ai/activity'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { SwitcherTab } from '@/components/shell/SwitcherTab'
import { useI18n } from '@/lib/i18n'
import { IcClock } from '@/components/Icons'

/**
 * The clock in the top bar, and the creation queue behind it.
 *
 * ## Why the queue has a handle of its own
 *
 * A generation takes tens of seconds and does not hold the app still, which
 * is the whole design — you start one and go back to the board. The state
 * that follows from that is a question you ask from wherever you went: how
 * far along, how much longer, and which folder the file is going to appear
 * in. Reaching it through the AI panel means reopening the surface you
 * launched from, past the price list, to read a clock.
 *
 * So the queue sits beside the AI tab and the ComfyUI one, on the icon that
 * says what it is about — and it is the same store either way, so the panel's
 * job list and this cannot disagree.
 *
 * ## Why the panel is lazy and this file is not
 *
 * Exactly the arrangement [`AiTab`](./AiTab.tsx) uses, for exactly the same
 * reason: this tab is mounted on every page load, `AiQueuePanel` pulls in
 * `lib/ai` — the store, the catalogue, the cost tables — and #11's main
 * bundle budget must not pay for a panel most sessions never open. What
 * stays eager is a button, a popover and one number.
 */
const AiQueuePanel = lazy(() => import('./AiQueuePanel'))

export function AiQueueTab() {
  const t = useI18n()
  const anchor = useRef<HTMLButtonElement>(null)
  const open = useUiStore((s) => s.aiQueueOpen)
  const setOpen = useUiStore((s) => s.setAiQueueOpen)
  /*
   * The count comes from `activity`, not from the jobs store: that tiny
   * store exists so a tab can show how many generations are running without
   * dragging the whole AI seam into the main bundle behind it.
   */
  const running = useAiActivity((s) => s.running)

  /* Focus goes back to the tab when the panel closes — an Escape that leaves
     the ring on a removed node restarts a keyboard user at the top of the
     page, which `docs/accessibility.md` calls out for every overlay. */
  const close = useCallback(() => {
    setOpen(false)
    anchor.current?.focus()
  }, [setOpen])

  return (
    <>
      <SwitcherTab
        ref={anchor}
        icon={<IcClock size={13} />}
        label={t.modes.aiQueue}
        labelled={false}
        active={open}
        badge={running}
        onClick={() => (open ? close() : setOpen(true))}
        ariaLabel={t.topbar.aiQueueAria(running)}
        title={open ? t.topbar.aiQueueClose : t.topbar.aiQueueOpen}
      />
      <AnchoredPopover
        anchorRef={anchor}
        open={open}
        onClose={close}
        role="dialog"
        label={t.aiQueue.title}
        className="flex max-h-[32rem] w-[23rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden"
      >
        <Suspense
          fallback={
            <div className="p-4 text-[11px] text-muted" role="status">
              {t.aiQueue.title}
            </div>
          }
        >
          <AiQueuePanel onClose={close} />
        </Suspense>
      </AnchoredPopover>
    </>
  )
}
