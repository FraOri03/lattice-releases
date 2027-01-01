import type { SocketType, Vec3 } from './types'

/**
 * Socket types and the implicit conversions between them.
 *
 * Float, colour and vector convert into each other the way every node-based
 * shading system does: a float spreads over three channels, a colour reads as
 * its luminance, a vector as the average of its components, and a colour and a
 * vector swap channels one for one. A shader converts to nothing and nothing
 * converts to a shader, so a link from a texture into a material output's
 * surface, or from a shader into a roughness, is refused.
 */

export const SOCKET_TYPES: readonly SocketType[] = ['float', 'color', 'vector', 'shader']

export function canConvert(from: SocketType, to: SocketType): boolean {
  if (from === to) return true
  return from !== 'shader' && to !== 'shader'
}

/** A value while a graph is evaluated: a float, or three channels (a linear colour or a vector). */
export type DataValue = number | Vec3

/** Convert an evaluated value along a link. Shaders carry no value, so `undefined`. */
export function convertValue(value: DataValue, from: SocketType, to: SocketType): DataValue | undefined {
  if (from === 'shader' || to === 'shader') return undefined
  if (from === to) return value
  if (typeof value === 'number') return to === 'float' ? value : [value, value, value]
  if (to === 'float') return from === 'color' ? luminance(value) : (value[0] + value[1] + value[2]) / 3
  return [value[0], value[1], value[2]]
}

/* ---------------- colour ---------------- */

const HEX = /^#[0-9a-f]{6}$/i

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}

/** `#rrggbb` to sRGB channels in 0…1. */
export function hexToRgb(hex: string): Vec3 {
  if (!isHexColor(hex)) return [0, 0, 0]
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
}

/** sRGB channels to `#rrggbb`, each clamped to 0…1. */
export function rgbToHex(rgb: Vec3): string {
  return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, Number.isFinite(c) ? c : 0)) * 255).toString(16).padStart(2, '0')).join('')}`
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function linearToSrgb(c: number): number {
  if (c <= 0) return 0
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
}

export function hexToLinear(hex: string): Vec3 {
  const [r, g, b] = hexToRgb(hex)
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

export function linearToHex(linear: Vec3): string {
  return rgbToHex([linearToSrgb(linear[0]), linearToSrgb(linear[1]), linearToSrgb(linear[2])])
}

/** Rec. 709 luminance of a linear colour: how a colour reads as a float. */
export function luminance(linear: Vec3): number {
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

/** Hue, saturation, value, each 0…1, of an RGB triple. */
export function rgbToHsv([r, g, b]: Vec3): Vec3 {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
    if (h < 0) h += 1
  }
  return [h, max > 0 ? d / max : 0, max]
}

export function hsvToRgb([h, s, v]: Vec3): Vec3 {
  const hue = ((h % 1) + 1) % 1
  const i = Math.floor(hue * 6)
  const f = hue * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  switch (i % 6) {
    case 0: return [v, t, p]
    case 1: return [q, v, p]
    case 2: return [p, v, t]
    case 3: return [p, q, v]
    case 4: return [t, p, v]
    default: return [v, p, q]
  }
}
