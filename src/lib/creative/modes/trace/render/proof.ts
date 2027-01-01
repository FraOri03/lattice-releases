import { fromXyzD50, srgb, toXyzD50, xyzToLab } from '../../../services/color'
import { deltaE2000, GAMUT_TOLERANCE } from '../../../services/colorManagement'
import { deviceToXyz, profileTransform, SRGB_PROFILE, type IccProfile, type RenderingIntent } from '../../../services/icc'

/**
 * Soft proofing (26.11): the screen's colours as a printing condition would
 * print them — and where it cannot.
 *
 * What the canvas draws is sRGB; the proof is a function from those colours
 * to what the press makes of them, shown on the same screen. It is baked into
 * a grid — `size` points a side over sRGB — that the GPU looks up for every
 * pixel when it presents the view, so proofing costs one texture read per
 * pixel and nothing per object: pan, zoom and edit at full speed.
 *
 * - **colour**: sRGB → the profile's ink under the proof's intent → back to
 *   the screen, relative colorimetric with black point compensation — or,
 *   simulating the paper, absolutely: the sheet's tint and the ink's real
 *   black shown as they are;
 * - **gamut**: whether the colour survives the round trip through the
 *   profile, colorimetrically, within the gamut tolerance — kept in the
 *   alpha channel, which the GPU turns into a hatch over the colours that
 *   will not print as they look.
 *
 * The proof is a preview: the document is not touched, and the canvas says
 * so while it is on.
 */

export interface ProofLut {
  /** What the GPU's texture cache keys on. */
  key: string
  size: number
  /** RGBA, eight bits: the proofed colour, and 255 in alpha where it is outside the profile's gamut. Laid out as `size` slices of blue side by side, red across, green down. */
  data: Uint8Array
}

export interface ProofOptions {
  intent: RenderingIntent
  bpc: boolean
  /** Simulate the paper and the ink's black. */
  paper: boolean
}

const LUTS = new WeakMap<IccProfile, Map<string, ProofLut>>()

const to8 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255)

/** The proof of `profile` as a grid over sRGB; null when the profile cannot go both ways. */
export function proofLut(profile: IccProfile, options: ProofOptions, size = 17): ProofLut | null {
  const key = `${options.intent}:${options.bpc}:${options.paper}:${size}`
  let byKey = LUTS.get(profile)
  const hit = byKey?.get(key)
  if (hit) return hit
  const toInk = profileTransform(SRGB_PROFILE, profile, { intent: options.intent, bpc: options.paper ? false : options.bpc })
  const toScreen = options.paper ? null : profileTransform(profile, SRGB_PROFILE, { intent: 'relative', bpc: true })
  const absolute = options.paper ? deviceToXyz(profile, 'absolute') : null
  const gamutIn = profileTransform(SRGB_PROFILE, profile, { intent: 'relative', bpc: false })
  const gamutOut = profile.toXyz('relative')
  if (!toInk || (!toScreen && !absolute) || !gamutIn || !gamutOut) return null
  const n = size
  const data = new Uint8Array(n * n * n * 4)
  const rgb = [0, 0, 0]
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        rgb[0] = r / (n - 1)
        rgb[1] = g / (n - 1)
        rgb[2] = b / (n - 1)
        const ink = toInk(rgb)
        const shown = absolute ? fromXyzD50(absolute(ink), 'srgb').components : toScreen!(ink)
        const want = xyzToLab(toXyzD50(srgb(rgb[0], rgb[1], rgb[2])))
        const got = xyzToLab(gamutOut(gamutIn(rgb)))
        const out = deltaE2000(want, got) > GAMUT_TOLERANCE
        const o = (g * n * n + b * n + r) * 4
        data[o] = to8(shown[0])
        data[o + 1] = to8(shown[1])
        data[o + 2] = to8(shown[2])
        data[o + 3] = out ? 255 : 0
      }
    }
  }
  const lut: ProofLut = { key: `${profile.name}#${key}#${Math.random().toString(36).slice(2, 8)}`, size: n, data }
  if (!byKey) {
    byKey = new Map()
    LUTS.set(profile, byKey)
  }
  byKey.set(key, lut)
  return lut
}

/** Look a colour up in a proof as the GPU does — trilinearly — for tests and for a readout. */
export function proofAt(lut: ProofLut, r: number, g: number, b: number): { rgb: number[]; outOfGamut: boolean } {
  const n = lut.size
  const at = (ri: number, gi: number, bi: number, c: number) => lut.data[(gi * n * n + bi * n + ri) * 4 + c] / 255
  const f = [r, g, b].map((v) => Math.min(1, Math.max(0, v)) * (n - 1))
  const i0 = f.map((v) => Math.min(n - 2, Math.floor(v)))
  const t = f.map((v, k) => v - i0[k])
  const out = [0, 0, 0, 0]
  for (let corner = 0; corner < 8; corner++) {
    const dr = corner & 1
    const dg = (corner >> 1) & 1
    const db = (corner >> 2) & 1
    const w = (dr ? t[0] : 1 - t[0]) * (dg ? t[1] : 1 - t[1]) * (db ? t[2] : 1 - t[2])
    if (w === 0) continue
    for (let c = 0; c < 4; c++) out[c] += w * at(i0[0] + dr, i0[1] + dg, i0[2] + db, c)
  }
  return { rgb: out.slice(0, 3), outOfGamut: out[3] > 0.5 }
}
