/** What the card and project colours are called. Beside the swatches, not in the catalog the first load reads. */
import type { CardColor } from '@/types/model'

const en: Record<CardColor, string> & { label: string } = {
  label: 'Colour',
  gray: 'Grey',
  blue: 'Blue',
  purple: 'Purple',
  green: 'Green',
  orange: 'Orange',
  red: 'Red',
  yellow: 'Yellow',
}

const it: typeof en = {
  label: 'Colore',
  gray: 'Grigio',
  blue: 'Blu',
  purple: 'Viola',
  green: 'Verde',
  orange: 'Arancione',
  red: 'Rosso',
  yellow: 'Giallo',
}

export const colorCopy = { en, it }
