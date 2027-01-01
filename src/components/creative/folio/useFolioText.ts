import { useSyncExternalStore } from 'react'
import { useI18n } from '@/lib/i18n'
import { catalogueExtension } from '@/lib/creative/tools/terminology'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { folioEn, type FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'

/** Folio's catalogue for the active language; English only for the instant before `install.ts` has run. */
export function useFolioText(): FolioCatalog {
  const t = useI18n()
  return catalogueExtension<FolioCatalog>(t, 'folio') ?? folioEn
}

/** Read the editor again when what a panel shows changes: not for a pan or a zoom. */
export function useFolio(editor: FolioEditor): void {
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )
}
