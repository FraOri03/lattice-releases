import type { PhotoElement, PhotoLightElement, PhotoRoom, PhotoUnit } from '@/types/photo'

/**
 * The set, its units and the names the frames give things: "Studio A · 8 × 6 m",
 * "1,68 m", "1/8 · 75 Ws", "L1 · Key". Pure, so the inspector, the canvas, the
 * export and the tests read the same numbers.
 */

export const DEFAULT_ROOM: PhotoRoom = {
  name: 'Studio A',
  width: 800,
  depth: 600,
  height: 300,
  unit: 'm',
  gridStep: 20,
}

export const PHOTO_UNITS: readonly PhotoUnit[] = ['m', 'cm', 'ft']

const CM_PER_UNIT: Record<PhotoUnit, number> = { m: 100, cm: 1, ft: 30.48 }

/** Centimeters into a unit. */
export const toUnit = (cm: number, unit: PhotoUnit) => cm / CM_PER_UNIT[unit]
/** A value in a unit into centimeters. */
export const fromUnit = (value: number, unit: PhotoUnit) => value * CM_PER_UNIT[unit]

type Locale = 'en' | 'it'

/** 1.5 → "1.5" / "1,5": trailing zeros kept to `digits`, the way a field shows a measure. */
export function formatNumber(value: number, locale: Locale, digits = 2): string {
  if (!Number.isFinite(value)) return ''
  const text = (Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value).toFixed(digits)
  return locale === 'it' ? text.replace('.', ',') : text
}

/** What someone types into a field — a comma or a point, a real minus or a hyphen — as a number. */
export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/[−–]/g, '-').replace(',', '.')
  if (!/^-?\d*\.?\d+$/.test(cleaned) && !/^-?\d+\.?$/.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/** "37,50" → "37,5", "3.00" → "3": a measure without the zeros that only pad it. */
const trimZeros = (text: string) => text.replace(/([.,]\d*?)0+$/, '$1').replace(/[.,]$/, '')

/** The digits a unit is shown with: meters to the centimeter, feet to a tenth, centimeters whole. */
const DIGITS: Record<PhotoUnit, number> = { m: 2, cm: 0, ft: 1 }

/** How many decimals a field in a unit shows. */
export const lengthDigits = (unit: PhotoUnit) => DIGITS[unit]

/** "1,68 m" */
export function formatLength(cm: number, unit: PhotoUnit, locale: Locale): string {
  return `${formatNumber(toUnit(cm, unit), locale, DIGITS[unit])} ${unit}`
}

/** "8 × 6 m" */
export function formatRoomSize(room: PhotoRoom, locale: Locale): string {
  const digits = room.unit === 'cm' ? 0 : 1
  const w = trimZeros(formatNumber(toUnit(room.width, room.unit), locale, digits))
  const d = trimZeros(formatNumber(toUnit(room.depth, room.unit), locale, digits))
  return `${w} × ${d} ${room.unit}`
}

/** A footprint the way a tile shows it: "55 × 55 cm" under a meter, "0,9 × 1,2 m" from a meter up. */
export function formatFootprint(width: number, depth: number, locale: Locale): string {
  if (Math.max(width, depth) >= 100) {
    const m = (cm: number) => trimZeros(formatNumber(cm / 100, locale, 2))
    return `${m(width)} × ${m(depth)} m`
  }
  return `${Math.round(width)} × ${Math.round(depth)} cm`
}

/** Where a world coordinate sits measured from the room's top left corner — what the inspector shows. */
export const toRoomX = (x: number, room: PhotoRoom) => x + room.width / 2
export const toRoomY = (y: number, room: PhotoRoom) => y + room.depth / 2
export const fromRoomX = (x: number, room: PhotoRoom) => x - room.width / 2
export const fromRoomY = (y: number, room: PhotoRoom) => y - room.depth / 2

/* ---------------- flash power ---------------- */

/** A studio head's full output, Ws. */
export const HEAD_WS = 600

/** Stops below full power → the 0-100 intensity the light simulation reads. */
export const POWER_INTENSITY = [100, 87, 75, 62, 50, 37] as const

export const POWER_STOPS = POWER_INTENSITY.length

/** "1/8 · 75 Ws" */
export function powerLabel(stop: number, locale: Locale): string {
  const fraction = 2 ** stop
  return `1/${fraction} · ${trimZeros(formatNumber(HEAD_WS / fraction, locale, 2))} Ws`
}

/** The stop nearest to an intensity, for lights that never had one. */
export function stopOfIntensity(intensity: number): number {
  let best = 0
  for (let i = 1; i < POWER_INTENSITY.length; i++) {
    if (Math.abs(POWER_INTENSITY[i] - intensity) < Math.abs(POWER_INTENSITY[best] - intensity)) best = i
  }
  return best
}

/** Drawings of lights that are flashes (powered in Ws); the rest are continuous (powered in %). */
export const FLASH_ICON_IDS = new Set([
  'lighting.softbox',
  'lighting.octa',
  'lighting.strip',
  'lighting.beauty',
  'lighting.umbrella',
  'lighting.parabolic',
  'lighting.flash',
  'lighting.speedlight',
])

export function isFlashLight(light: PhotoLightElement): boolean {
  if (light.iconKey?.startsWith('lighting.')) return FLASH_ICON_IDS.has(light.iconKey)
  return ['softbox', 'stripbox', 'beauty_dish', 'open_face'].includes(light.lightType)
}

/* ---------------- what an object is called on the set ---------------- */

/**
 * The letter an object goes by on a plan: C camera, S subject, L light,
 * R reflector, B backdrop, F flag, G support gear, and for the rest W walls and
 * openings, M furniture, V vehicles, P props, N nature and E everything else.
 */
export function codeLetter(el: PhotoElement): string {
  if (el.type === 'camera') return 'C'
  if (el.type === 'person') return 'S'
  if (el.type === 'light') return el.lightType === 'bounce' ? 'R' : 'L'
  const id = el.iconKey ?? ''
  if (el.customSvgPath === 'backdrop') return 'B'
  if (el.customSvgPath === 'flag') return 'F'
  if (id.startsWith('grip.')) return 'G'
  if (id.startsWith('furniture.')) return 'M'
  if (id.startsWith('vehicles.')) return 'V'
  if (id.startsWith('props.')) return 'P'
  if (['tree', 'rock', 'plant', 'hedge'].includes(el.customSvgPath ?? '')) return 'N'
  if (id.startsWith('environment.')) return 'W'
  return 'E'
}

/** "C1": the letter and the object's place among those with the same letter, in set order. */
export function elementCode(el: PhotoElement, all: readonly PhotoElement[]): string {
  const letter = codeLetter(el)
  let n = 0
  for (const other of all) {
    if (codeLetter(other) === letter) n++
    if (other.id === el.id) return `${letter}${n}`
  }
  return `${letter}${n + 1}`
}

/** "C1 · Mirrorless camera" — a row of the set's object list. */
export function elementLabel(el: PhotoElement, all: readonly PhotoElement[]): string {
  return `${elementCode(el, all)} · ${el.label || el.name}`
}

/** Distance between two elements' centers, cm. */
export const distanceBetween = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

/** The angle, degrees in the canvas convention (0 = up), that points from one place to another. */
export function bearing(from: { x: number; y: number }, to: { x: number; y: number }): number {
  const deg = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 90
  return ((Math.round(deg) % 360) + 360) % 360
}

/** A shot's name without the "01 - " numbering older scenes carry in it: the card shows the number on its own. */
export const shotDisplayName = (name: string) => name.replace(/^\s*\d+\s*[-–.:]\s*/, '')
