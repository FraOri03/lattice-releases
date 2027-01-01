import { fromXyzD50, rgbDecode, rgbEncode, rgbLinearMatrix, xyzToLab } from '../../../services/color'
import type { RenderingIntent } from '../../../services/icc'
import { bakeGrid, parseIcc, profileTransform, type IccProfile } from '../../../services/icc'
import { rgbProfileOf, RGB_WORKING_SPACES, type RgbWorkingSpace } from '../../../services/colorManagement'

/**
 * Colour on import (28.12): what an embedded profile is, and the conversion
 * when it is neither of Forge's working spaces. Recognised by what the
 * profile does to colours — a sample of them compared in Lab — never by its
 * name, so the many sRGB profiles in the wild (v2, v4, a camera maker's
 * copy, a compact one) are all sRGB, and nothing called "sRGB" that is not
 * passes for it. Conversions go through the Core's ICC engine (26.11), the
 * one Trace converts with, relative colorimetric with black point
 * compensation.
 */

/** The Core's RGB working spaces (28.10 added Adobe RGB and ProPhoto to sRGB and Display P3). */
export type WorkingSpace = RgbWorkingSpace

export type ProfileVerdict =
  | { kind: 'same'; space: WorkingSpace; name: string }
  | { kind: 'convert'; profile: IccProfile; name: string; to: WorkingSpace }
  | { kind: 'unreadable'; name: string }
  | { kind: 'cmyk' | 'lab'; name: string }

/** How far apart (CIE76 ΔE, D50) two profiles may map any sampled colour and still be the same space. */
export const SAME_SPACE_DELTA_E = 1.5

function maxDeltaE(a: IccProfile, b: IccProfile): number {
  const ta = a.toXyz('relative')
  const tb = b.toXyz('relative')
  if (!ta || !tb) return Infinity
  let worst = 0
  const steps = [0, 0.1, 0.25, 0.5, 0.75, 1]
  for (const r of steps) {
    for (const g of steps) {
      for (const bl of steps) {
        const la = xyzToLab(ta([r, g, bl]))
        const lb = xyzToLab(tb([r, g, bl]))
        const d = Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2])
        if (!(d <= worst)) worst = Number.isFinite(d) ? d : Infinity
      }
    }
  }
  return worst
}

/** Does the profile reach colours sRGB cannot show? Then Display P3 keeps more of it. */
function wideGamut(profile: IccProfile): boolean {
  const to = profile.toXyz('relative')
  if (!to) return false
  for (const c of [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, 1, 1],
    [1, 0, 1],
    [1, 1, 0],
  ]) {
    const v = fromXyzD50(to(c), 'srgb').components
    if (v.some((x) => x < -0.02 || x > 1.02)) return true
  }
  return false
}

export function judgeProfile(bytes: Uint8Array): ProfileVerdict {
  const parsed = parseIcc(bytes)
  if (!parsed.ok) return { kind: 'unreadable', name: '' }
  const profile = parsed.profile
  const name = profile.name || 'ICC'
  if (profile.space === 'CMYK') return { kind: 'cmyk', name }
  if (profile.pcs === 'LAB' && profile.space !== 'RGB' && profile.space !== 'GRAY') return { kind: 'lab', name }
  if (profile.space === 'RGB') {
    // a file in one of the four spaces opens in it, with nothing converted
    for (const space of RGB_WORKING_SPACES) if (maxDeltaE(profile, rgbProfileOf(space)) < SAME_SPACE_DELTA_E) return { kind: 'same', space, name }
  }
  if (!profile.toXyz('relative')) return { kind: 'unreadable', name }
  return { kind: 'convert', profile, name, to: profile.space === 'RGB' && wideGamut(profile) ? 'display-p3' : 'srgb' }
}

/** A grid side for the conversion: 33 points per channel, interpolated, as LUT-based colour engines bake a transform. */
const GRID = 33

/**
 * Convert straight RGBA pixels in place from `profile` to a working space.
 * Alpha is untouched. A grey profile reads the red channel (a grey image's
 * three are equal).
 */
export function convertPixels(pixels: Uint8ClampedArray | Uint16Array, profile: IccProfile, to: WorkingSpace): boolean {
  return convertWith(pixels, profile, to, 'relative', true)
}

/**
 * The same, under an intent and black point compensation the caller chooses:
 * what Convert to Profile (28.10) does to the pixels of a document.
 */
export function convertWith(pixels: Uint8ClampedArray | Uint16Array, profile: IccProfile, to: WorkingSpace, intent: RenderingIntent, bpc: boolean): boolean {
  // between two of the four working spaces — a curve and a matrix each, black at zero in both — the intent and the black
  // point change nothing, and the arithmetic is exact: no grid, no interpolation next to a gamut's edge
  const known = RGB_WORKING_SPACES.find((s) => rgbProfileOf(s) === profile)
  if (known && intent !== 'absolute') {
    convertExact(pixels, known, to)
    return true
  }
  const stage = profileTransform(profile, rgbProfileOf(to), { intent, bpc })
  if (!stage) return false
  const max = pixels instanceof Uint16Array ? 65535 : 255
  const n = pixels.length >> 2
  if (profile.channels === 1) {
    const size = 4096
    const table = new Float32Array(size * 3)
    for (let i = 0; i < size; i++) table.set(stage([i / (size - 1)]).slice(0, 3), i * 3)
    for (let p = 0; p < n; p++) {
      const o = p * 4
      const f = (pixels[o] / max) * (size - 1)
      const i = Math.min(size - 2, Math.floor(f))
      const t = f - i
      for (let c = 0; c < 3; c++) pixels[o + c] = Math.round((table[i * 3 + c] * (1 - t) + table[(i + 1) * 3 + c] * t) * max)
    }
    return true
  }
  const grid = bakeGrid(stage, 3, 3, GRID).data
  const last = GRID - 1
  const s1 = GRID * 3
  const s0 = GRID * GRID * 3
  for (let p = 0; p < n; p++) {
    const o = p * 4
    const fr = (pixels[o] / max) * last
    const fg = (pixels[o + 1] / max) * last
    const fb = (pixels[o + 2] / max) * last
    const r0 = Math.min(last - 1, Math.floor(fr))
    const g0 = Math.min(last - 1, Math.floor(fg))
    const b0 = Math.min(last - 1, Math.floor(fb))
    const tr = fr - r0
    const tg = fg - g0
    const tb = fb - b0
    const base = r0 * s0 + g0 * s1 + b0 * 3
    for (let c = 0; c < 3; c++) {
      const at = (dr: number, dg: number, db: number) => grid[base + dr * s0 + dg * s1 + db * 3 + c]
      const c00 = at(0, 0, 0) * (1 - tb) + at(0, 0, 1) * tb
      const c01 = at(0, 1, 0) * (1 - tb) + at(0, 1, 1) * tb
      const c10 = at(1, 0, 0) * (1 - tb) + at(1, 0, 1) * tb
      const c11 = at(1, 1, 0) * (1 - tb) + at(1, 1, 1) * tb
      const v = (c00 * (1 - tg) + c01 * tg) * (1 - tr) + (c10 * (1 - tg) + c11 * tg) * tr
      pixels[o + c] = Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * max)
    }
  }
  return true
}

/**
 * Straight RGBA pixels from one working space to another, in place: decode the
 * curve, one 3 × 3 matrix in linear light, clip what the target cannot hold,
 * encode. Alpha is untouched. The decode is a table of every stored value, so
 * the only per-pixel curve is the encode.
 */
export function convertExact(pixels: Uint8ClampedArray | Uint16Array, from: WorkingSpace, to: WorkingSpace): void {
  if (from === to) return
  const max = pixels instanceof Uint16Array ? 65535 : 255
  const decode = rgbDecode(from)
  const encode = rgbEncode(to)
  const table = new Float32Array(max + 1)
  for (let v = 0; v <= max; v++) table[v] = decode(v / max)
  const m = rgbLinearMatrix(from, to)
  const clip = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x)
  const n = pixels.length >> 2
  for (let p = 0; p < n; p++) {
    const o = p * 4
    const r = table[pixels[o]]
    const g = table[pixels[o + 1]]
    const b = table[pixels[o + 2]]
    pixels[o] = Math.round(encode(clip(m[0] * r + m[1] * g + m[2] * b)) * max)
    pixels[o + 1] = Math.round(encode(clip(m[3] * r + m[4] * g + m[5] * b)) * max)
    pixels[o + 2] = Math.round(encode(clip(m[6] * r + m[7] * g + m[8] * b)) * max)
  }
}

/** Between Forge's working spaces, for an image placed into a document in another. */
export function convertBetween(pixels: Uint8ClampedArray | Uint16Array, from: WorkingSpace, to: WorkingSpace): void {
  if (from === to) return
  convertExact(pixels, from, to)
}
