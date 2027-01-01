import { onCatalog } from '@/lib/i18n'
import { catalogueExtension, extendCreativeCatalogue } from '../tools/terminology'

/**
 * The words of the shared layer tree (26.7).
 *
 * The tree is the Core's — Trace fills it now, Forge in 28.3 — so its words
 * are the suite's, one key read by every environment. Like the paint panels'
 * (`paintMessages.ts`), they are registered as the `layerTree` namespace of
 * the creative catalogue by the chunk that draws the tree, not bundled into
 * the first load.
 */

export const layerTreeEn = {
  search: 'Find by name',
  filter: 'Show',
  all: 'Everything',
  hiddenOnly: 'Hidden',
  lockedOnly: 'Locked',
  noMatch: 'Nothing matches',
  show: (name: string) => `Show ${name}`,
  hide: (name: string) => `Hide ${name}`,
  lock: (name: string) => `Lock ${name}`,
  unlock: (name: string) => `Unlock ${name}`,
  hiddenState: 'hidden',
  lockedState: 'locked',
  hiddenByParent: 'hidden with what contains it',
  lockedByParent: 'locked with what contains it',
  expand: (name: string) => `Expand ${name}`,
  collapse: (name: string) => `Collapse ${name}`,
  renameField: (name: string) => `New name for ${name}`,
  renamed: (name: string) => `Renamed to ${name}`,
  keys:
    'Arrow keys move through the list; Right and Left open and close; Space selects, Ctrl+Space adds, Shift with arrows extends; ' +
    'F2 renames; H hides or shows; L locks or unlocks; Alt with arrows moves the selection up, down, out of its container or into the one below',
  selected: (n: number) => (n === 1 ? '1 selected' : `${n} selected`),
  count: (n: number) => (n === 1 ? '1 item' : `${n} items`),
  hidden: (name: string) => `${name} hidden`,
  shown: (name: string) => `${name} shown`,
  locked: (name: string) => `${name} locked`,
  unlocked: (name: string) => `${name} unlocked`,
  moved: (name: string) => `${name} moved`,
  cannotMove: 'It cannot go there',
  dragging: (n: number) => (n === 1 ? 'Moving 1 item. Escape cancels' : `Moving ${n} items. Escape cancels`),
  dropAbove: (name: string) => `Drop above ${name}`,
  dropBelow: (name: string) => `Drop below ${name}`,
  dropInto: (name: string) => `Drop into ${name}`,
}

export type LayerTreeCatalog = typeof layerTreeEn

export const layerTreeIt: LayerTreeCatalog = {
  search: 'Cerca per nome',
  filter: 'Mostra',
  all: 'Tutto',
  hiddenOnly: 'Nascosti',
  lockedOnly: 'Bloccati',
  noMatch: 'Nessun risultato',
  show: (name: string) => `Mostra ${name}`,
  hide: (name: string) => `Nascondi ${name}`,
  lock: (name: string) => `Blocca ${name}`,
  unlock: (name: string) => `Sblocca ${name}`,
  hiddenState: 'nascosto',
  lockedState: 'bloccato',
  hiddenByParent: 'nascosto con ciò che lo contiene',
  lockedByParent: 'bloccato con ciò che lo contiene',
  expand: (name: string) => `Espandi ${name}`,
  collapse: (name: string) => `Comprimi ${name}`,
  renameField: (name: string) => `Nuovo nome per ${name}`,
  renamed: (name: string) => `Rinominato in ${name}`,
  keys:
    'Le frecce scorrono l’elenco; Destra e Sinistra aprono e chiudono; Spazio seleziona, Ctrl+Spazio aggiunge, Maiusc con le frecce estende; ' +
    'F2 rinomina; H nasconde o mostra; L blocca o sblocca; Alt con le frecce sposta la selezione su, giù, fuori dal contenitore o dentro quello sotto',
  selected: (n: number) => (n === 1 ? '1 selezionato' : `${n} selezionati`),
  count: (n: number) => (n === 1 ? '1 elemento' : `${n} elementi`),
  hidden: (name: string) => `${name} nascosto`,
  shown: (name: string) => `${name} visibile`,
  locked: (name: string) => `${name} bloccato`,
  unlocked: (name: string) => `${name} sbloccato`,
  moved: (name: string) => `${name} spostato`,
  cannotMove: 'Non può andare lì',
  dragging: (n: number) => (n === 1 ? 'Spostamento di 1 elemento. Esc annulla' : `Spostamento di ${n} elementi. Esc annulla`),
  dropAbove: (name: string) => `Rilascia sopra ${name}`,
  dropBelow: (name: string) => `Rilascia sotto ${name}`,
  dropInto: (name: string) => `Rilascia dentro ${name}`,
}

let registered = false

/** Register the tree's words in both catalogues. Idempotent. */
export function registerLayerTreeCatalogue(): void {
  if (registered) return
  registered = true
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'layerTree', layerTreeEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'layerTree', layerTreeIt))
}

/** The tree's words for the catalogue in use; English before registration. */
export function layerTreeText(catalog: object): LayerTreeCatalog {
  return catalogueExtension<LayerTreeCatalog>(catalog, 'layerTree') ?? layerTreeEn
}
