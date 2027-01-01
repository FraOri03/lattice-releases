import { useSyncExternalStore, type KeyboardEvent } from 'react'
import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { catalogueExtension } from '@/lib/creative/tools/terminology'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { fluxEn, type FluxCatalog } from '@/lib/creative/modes/flux/i18n/messages'
import { formatTime } from '@/lib/creative/modes/flux/model/time'

/** Flux's catalogue for the active language; English only for the instant before `install.ts` has run. */
export function useFluxText(): FluxCatalog {
  const t = useI18n()
  return catalogueExtension<FluxCatalog>(t, 'flux') ?? fluxEn
}

/** Read the editor again when what a panel shows changes: not for the playhead, nor for a gesture under way. */
export function useFlux(editor: FluxEditor): void {
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )
}

/** Read it again at every change, the playhead's too. */
export function useFluxLive(editor: FluxEditor): void {
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )
}

/** A number as this person writes them: a comma or a point, and no more places than say something. */
export function useNumbers(): (n: number) => string {
  const locale = useStore((s) => s.locale)
  return (n) => new Intl.NumberFormat(locale, { maximumFractionDigits: n < 10 ? 1 : 0 }).format(n)
}

/** A number of frames as this person reads times. `at`: a moment of the sequence, which may not begin at zero. */
export function useTimes(editor: FluxEditor): { at: (frame: number) => string; lasts: (frames: number) => string } {
  const s = editor.sequence?.domain
  const { timeFormat } = editor.preferences
  if (!s) return { at: String, lasts: String }
  return {
    at: (f) => formatTime(timeFormat === 'timecode' ? f + s.startAt : f, s.rate, s.dropFrame, timeFormat),
    lasts: (f) => formatTime(f, s.rate, s.dropFrame, timeFormat),
  }
}

/**
 * Keys that mean something to the control they are pressed on stay with it: Space
 * presses a button one has come to by the keyboard, and does not play the film.
 */
export function ownKeys(e: KeyboardEvent<HTMLElement>): void {
  const at = e.target as HTMLElement
  if (at.closest('[role="menu"],[role="dialog"],[role="listbox"]')) return e.stopPropagation()
  const control = at.closest('button,select,[role="switch"],[role="tab"]')
  if (!control) return
  if (e.key === ' ' || e.key === 'Enter' || (e.key.startsWith('Arrow') && at.closest('[role="toolbar"],[role="tablist"],[role="radiogroup"]'))) e.stopPropagation()
}
