import { toXyzD50, type ColorSpace } from './color'
import { ICC_D50 } from './icc'

/**
 * Writing an RGB display profile (26.12) — what a raster export embeds so
 * its pixels mean what they meant on the canvas: a Display P3 PNG says it is
 * Display P3, instead of being read as sRGB and losing its gamut.
 *
 * A matrix/TRC profile, ICC v4: the primaries as the Core's own colour
 * conversions place them in D50 (Bradford-adapted, as every ICC display
 * profile is), the sRGB tone curve as a parametric curve, the adaptation
 * matrix in `chad`. Made from the published primaries of the space, not
 * copied from any vendor's file: there is nothing here anyone holds rights to
 * (see `docs/colour-licensing.md`).
 */

class Bytes {
  private readonly parts: number[] = []
  u8(v: number) {
    this.parts.push(v & 0xff)
    return this
  }
  u16(v: number) {
    return this.u8(v >> 8).u8(v)
  }
  u32(v: number) {
    return this.u16(v >>> 16).u16(v & 0xffff)
  }
  s15(v: number) {
    return this.u32(Math.round(v * 65536) >>> 0)
  }
  sig(s: string) {
    for (let i = 0; i < 4; i++) this.u8(s.charCodeAt(i))
    return this
  }
  pad4() {
    while (this.parts.length % 4) this.parts.push(0)
    return this
  }
  get length() {
    return this.parts.length
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.parts.push(b[i] & 0xff)
    return this
  }
  done(): Uint8Array {
    return new Uint8Array(this.parts)
  }
}

function mluc(text: string): Uint8Array {
  const b = new Bytes().sig('mluc').u32(0).u32(1).u32(12)
  b.u8(0x65).u8(0x6e).u8(0x55).u8(0x53)
  b.u32(text.length * 2).u32(28)
  for (let i = 0; i < text.length; i++) b.u16(text.charCodeAt(i))
  return b.pad4().done()
}

const xyz = (v: readonly number[]) => new Bytes().sig('XYZ ').u32(0).s15(v[0]).s15(v[1]).s15(v[2]).done()

/** An ICC parametric curve (`para`) of function type `fn` with its parameters. */
function paraCurve(fn: number, params: readonly number[]): Uint8Array {
  const b = new Bytes().sig('para').u32(0).u16(fn).u16(0)
  for (const p of params) b.s15(p)
  return b.pad4().done()
}

/** The sRGB tone curve, as ICC parametric curve type 3. */
function srgbCurve(): Uint8Array {
  return paraCurve(3, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045])
}

/** The RGB spaces whose profiles are written: the Core's four working spaces (28.13 added Adobe RGB and ProPhoto). */
export type ProfiledSpace = Extract<ColorSpace, 'srgb' | 'display-p3' | 'adobe-rgb' | 'prophoto'>

/**
 * A space's own tone curve: sRGB's for sRGB and Display P3, Adobe RGB's pure power
 * of 563/256 (type 0), and ProPhoto's gamma 1.8 with its linear toe below 1/32 of
 * the encoded range (type 3: Y = (aX + b)^g from X = d, Y = cX below it, a = 1,
 * b = 0, c = 1/16, d = 1/32 — the curve `services/color.ts` decodes it with).
 */
function curveOf(space: ProfiledSpace): Uint8Array {
  if (space === 'adobe-rgb') return paraCurve(0, [563 / 256])
  if (space === 'prophoto') return paraCurve(3, [1.8, 1, 0, 1 / 16, 1 / 32])
  return srgbCurve()
}

/** Bradford: D65 to D50, the adaptation the Core's conversions use. */
const BRADFORD_D65_D50 = [1.0478112, 0.0228866, -0.050127, 0.0295424, 0.9904844, -0.0170491, -0.0092345, 0.0150436, 0.7521316]

function sf32(values: readonly number[]): Uint8Array {
  const b = new Bytes().sig('sf32').u32(0)
  for (const v of values) b.s15(v)
  return b.done()
}

/** ProPhoto is defined against D50 already: nothing was adapted, and the `chad` tag says so. */
const IDENTITY_ADAPTATION = [1, 0, 0, 0, 1, 0, 0, 0, 1]

/**
 * An ICC v4 display profile for one of the Core's RGB working spaces — sRGB,
 * Display P3, Adobe RGB, ProPhoto — with that space's own tone curve, named
 * `description`.
 */
export function rgbDisplayProfile(space: ProfiledSpace, description: string): Uint8Array {
  const primary = (c: number[]) => toXyzD50({ space, components: c, alpha: 1 })
  const curve = curveOf(space)
  const tags: { sig: string; data: Uint8Array }[] = [
    { sig: 'desc', data: mluc(description) },
    { sig: 'cprt', data: mluc('No copyright, use freely') },
    { sig: 'wtpt', data: xyz(ICC_D50) },
    { sig: 'rXYZ', data: xyz(primary([1, 0, 0])) },
    { sig: 'gXYZ', data: xyz(primary([0, 1, 0])) },
    { sig: 'bXYZ', data: xyz(primary([0, 0, 1])) },
    { sig: 'rTRC', data: curve },
    { sig: 'gTRC', data: curve },
    { sig: 'bTRC', data: curve },
    { sig: 'chad', data: sf32(space === 'prophoto' ? IDENTITY_ADAPTATION : BRADFORD_D65_D50) },
  ]
  const tableSize = 4 + tags.length * 12
  let at = 128 + tableSize
  // identical tag data is shared: the three curves are one element
  const placed: { sig: string; offset: number; length: number; data: Uint8Array }[] = []
  for (const t of tags) {
    const same = placed.find((p) => p.data === t.data)
    if (same) {
      placed.push({ ...t, offset: same.offset, length: same.length })
      continue
    }
    const offset = (at + 3) & ~3
    at = offset + t.data.length
    placed.push({ ...t, offset, length: t.data.length })
  }
  const size = (at + 3) & ~3
  const b = new Bytes()
  b.u32(size).u32(0).u8(4).u8(0x30).u16(0)
  b.sig('mntr').sig('RGB ').sig('XYZ ')
  // the date: fixed, so the same space always makes the same bytes
  for (const v of [2026, 1, 1, 0, 0, 0]) b.u16(v)
  // platform, flags, manufacturer, model, attributes (two words), then the rendering intent
  b.sig('acsp').u32(0).u32(0).u32(0).u32(0).u32(0).u32(0)
  b.u32(0)
  b.s15(ICC_D50[0]).s15(ICC_D50[1]).s15(ICC_D50[2])
  b.u32(0)
  for (let i = 0; i < 16; i++) b.u8(0)
  for (let i = 0; i < 28; i++) b.u8(0)
  b.u32(tags.length)
  for (const t of placed) b.sig(t.sig).u32(t.offset).u32(t.length)
  for (const t of placed) {
    if (b.length > t.offset) continue
    while (b.length < t.offset) b.u8(0)
    b.bytes(t.data)
  }
  while (b.length < size) b.u8(0)
  return b.done()
}
