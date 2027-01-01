import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { isAdjustmentLayer } from '@/lib/creative/modes/forge/model/types'
import { AdjustmentEditor } from './ForgeAdjustPanels'
import { useForgeText } from './useForgeText'

/**
 * An adjustment layer's controls, opened right above its row (owner,
 * 2026-11-21: "mi dovrebbe aprire il pannello subito sopra il livello, non da
 * altre parti"). A double-click on the row of an adjustment — or Enter on it —
 * opens this instead of sending the person to a panel somewhere else in the
 * workspace: the controls appear where the eye already is, and the layer they
 * change stays in sight under them.
 *
 * It sits above the row, its arrow pointing at it, as wide as the Layers panel
 * (never narrower than the controls need); where there is no room above, it
 * opens below. It follows the row as the panel scrolls or the window resizes,
 * closes with Escape, the close button, a press outside it, or when the layer
 * stops being an adjustment — and gives focus back to the row it came from.
 */

const GAP = 6
const MIN_WIDTH = 300
const MIN_ROOM = 240

interface Place {
  left: number
  width: number
  /** Distance from the viewport's top (opening below) or bottom (opening above). */
  edge: number
  above: boolean
  maxHeight: number
  arrow: number
}

function placeFor(anchor: HTMLElement): Place | null {
  if (!anchor.isConnected) return null
  const r = anchor.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(Math.max(r.width, MIN_WIDTH), vw - 16)
  const left = Math.min(Math.max(8, r.left + r.width / 2 - width / 2), vw - width - 8)
  const roomAbove = r.top - GAP - 8
  const roomBelow = vh - r.bottom - GAP - 8
  const above = roomAbove >= MIN_ROOM || roomAbove >= roomBelow
  const arrow = Math.min(Math.max(16, r.left + Math.min(r.width, 160) / 2 - left), width - 16)
  return above
    ? { left, width, edge: vh - r.top + GAP, above, maxHeight: Math.max(120, roomAbove), arrow }
    : { left, width, edge: r.bottom + GAP, above, maxHeight: Math.max(120, roomBelow), arrow }
}

export function AdjustmentPopover({ editor, layerId, anchor, readOnly, onClose }: { editor: ForgeEditor; layerId: string; anchor: HTMLElement; readOnly: boolean; onClose: () => void }) {
  const text = useForgeText()
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )
  const ref = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Place | null>(() => placeFor(anchor))
  const layer = editor.payload?.tree.objects[layerId]
  const alive = !!layer && isAdjustmentLayer(layer)

  const close = useCallback(() => {
    onClose()
    // back to where the person was: the row, or the tree that holds it
    const tree = anchor.closest<HTMLElement>('[role="tree"]')
    ;(tree ?? anchor).focus?.()
  }, [anchor, onClose])

  // follow the row: the Layers panel scrolls, the dock resizes, the window does
  useLayoutEffect(() => {
    const update = () => setPlace(placeFor(anchor))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    observer?.observe(anchor)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      observer?.disconnect()
    }
  }, [anchor])

  // the row went away (the layer was deleted, the list re-rendered without it): nothing to point at
  useEffect(() => {
    if (!alive || !place) onClose()
  }, [alive, place, onClose])

  // Escape, or a press anywhere else, closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target || ref.current?.contains(target) || anchor.contains(target)) return
      // a menu or a dialogue opened from inside it lives in a portal of its own
      if ((target as HTMLElement).closest?.('[role="menu"], [role="dialog"], [role="listbox"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [anchor, close, onClose])

  // focus into it on open, so the keyboard reaches the controls at once
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input, select, button:not([data-close]), [tabindex]:not([tabindex="-1"])')
    first?.focus({ preventScroll: true })
  }, [layerId])

  if (!alive || !place || !layer || !isAdjustmentLayer(layer)) return null
  const kind = text.adjust.kinds[layer.domain.adjustment.kind as keyof typeof text.adjust.kinds] ?? text.layers.kinds.adjustment
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={text.adjust.popover(layer.name)}
      data-adjustment-popover
      className="fixed z-[60] flex flex-col rounded-lg border border-bord bg-panel text-ink shadow-xl"
      style={{
        left: place.left,
        width: place.width,
        maxHeight: place.maxHeight,
        ...(place.above ? { bottom: place.edge } : { top: place.edge }),
      }}
    >
      {/* the arrow, pointing at the row the controls belong to */}
      <span
        aria-hidden
        className="absolute h-2.5 w-2.5 rotate-45 border-bord bg-panel"
        style={{
          left: place.arrow - 5,
          ...(place.above ? { bottom: -6, borderRightWidth: 1, borderBottomWidth: 1 } : { top: -6, borderLeftWidth: 1, borderTopWidth: 1 }),
        }}
      />
      <div className="flex flex-none items-center gap-2 border-b border-bord px-3 py-2">
        <CreativeIcon id="forge.layers.adjustment" size={13} className="flex-none text-muted" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-semibold">{kind}</p>
          {layer.name !== kind && <p className="truncate text-[10px] text-muted">{layer.name}</p>}
        </div>
        <button
          type="button"
          data-close
          aria-label={text.adjust.popoverClose}
          title={text.adjust.popoverClose}
          onClick={close}
          className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <CreativeIcon id="ui.close" size={12} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <AdjustmentEditor editor={editor} layer={layer} readOnly={readOnly} />
      </div>
    </div>,
    document.body,
  )
}
