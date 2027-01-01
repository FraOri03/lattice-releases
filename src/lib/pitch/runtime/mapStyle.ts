import type { MapComponent } from '../model.js'

export const looks = {
  natural: { filter: 'none', accent: '#ff8238', low: '#304c48', high: '#d8d69e' },
  paper: { filter: 'grayscale(1) contrast(.65) brightness(1.48) sepia(.24)', accent: '#bf331e', low: '#797668', high: '#fff3da' },
  night: { filter: 'grayscale(1) sepia(1) hue-rotate(163deg) saturate(2) brightness(.66) contrast(1.15)', accent: '#8bf4fe', low: '#0c2032', high: '#629ccb' },
  graphite: { filter: 'grayscale(1) contrast(1.26)', accent: '#eaff48', low: '#24272a', high: '#bcbdbe' },
  alpine: { filter: 'saturate(.58) sepia(.3) hue-rotate(35deg) contrast(1.12)', accent: '#ffb52e', low: '#224331', high: '#c4cc97' },
  oxide: { filter: 'grayscale(1) sepia(1) saturate(2.4) hue-rotate(-34deg) contrast(1.1)', accent: '#fff2ce', low: '#551d19', high: '#e18046' },
}
export type Look = keyof typeof looks
export const isLook = (v: unknown): v is Look => typeof v === 'string' && Object.hasOwn(looks, v)
export const mapInk = (v: MapComponent, fallback: string) => v.ink ?? (v.look ? looks[v.look].accent : fallback)
