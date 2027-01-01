import { linearToSrgb, rgbDecode, rgbLinearMatrix, xyzToLab, type MatrixRgbSpace } from '../../../services/color'
import { deltaE2000, GAMUT_TOLERANCE, rgbProfileOf, type RgbWorkingSpace } from '../../../services/colorManagement'
import { profileTransform, SRGB_PROFILE, type IccProfile, type RenderingIntent } from '../../../services/icc'

/**
 * Colour on the screen (28.10): what the document's numbers become on their
 * way to the display, and the soft proof laid over them.
 *
 * ## What the browser lets a page do, and what it does not
 *
 * A page is never told the monitor's profile. It can ask whether the display
 * is wide-gamut (`color-gamut: p3`) and a canvas can be tagged `srgb` or
 * `display-p3`, and the browser converts a tagged canvas to the display's
 * profile — but the page cannot see which profile that is, and Firefox and
 * some platforms do not manage a canvas at all. So Forge does the part that is
 * its own: the document's numbers are converted, **in the present shader, to
 * sRGB**, and the browser, if it manages colour, takes sRGB to the screen.
 * What follows from that is stated in `docs/limitations.md`: a wide-gamut
 * display shows an Adobe RGB, ProPhoto or Display P3 picture clipped to sRGB,
 * never wider; and a display the browser does not manage shows sRGB as the
 * display's own primaries, as it shows every web page.
 *
 * The shader does exact arithmetic for the four working spaces (a curve, a
 * matrix and a curve), the same arithmetic `convert` does; the functions here
 * are its twin in TypeScript, which the tests hold to the Core's conversion.
 */

/** The uniforms the display shader takes for a document's space. */
export interface DisplayTransform {
  /** The document's space is not sRGB: its numbers are converted before they are shown. */
  xform: boolean
  /** The document's curve: 0 sRGB's, 1 Adobe RGB's, 2 ProPhoto's. */
  trc: 0 | 1 | 2
  /** Linear document RGB to linear sRGB, column-major, as `uniformMatrix3fv` wants it. */
  toSrgb: Float32Array
}

const TRC: Record<MatrixRgbSpace, 0 | 1 | 2> = { srgb: 0, 'display-p3': 0, 'adobe-rgb': 1, prophoto: 2 }

export function displayTransformFor(space: RgbWorkingSpace): DisplayTransform {
  const m = rgbLinearMatrix(space, 'srgb')
  // row-major to column-major
  const toSrgb = new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
  return { xform: space !== 'srgb', trc: TRC[space], toSrgb }
}

const clip = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x)

/** The shader's arithmetic, for one colour: working-space values 0..1 as sRGB values 0..1, clipped to what sRGB holds. */
export function displayValue(space: RgbWorkingSpace, rgb: readonly [number, number, number]): [number, number, number] {
  if (space === 'srgb') return [clip(rgb[0]), clip(rgb[1]), clip(rgb[2])]
  const decode = rgbDecode(space)
  const m = rgbLinearMatrix(space, 'srgb')
  const r = decode(clip(rgb[0]))
  const g = decode(clip(rgb[1]))
  const b = decode(clip(rgb[2]))
  return [linearToSrgb(clip(m[0] * r + m[1] * g + m[2] * b)), linearToSrgb(clip(m[3] * r + m[4] * g + m[5] * b)), linearToSrgb(clip(m[6] * r + m[7] * g + m[8] * b))]
}

/* ------------------------------------------------------------------ */
/* Soft proof                                                          */
/* ------------------------------------------------------------------ */

/**
 * What a soft proof is told: the output profile, how colour is rendered into
 * it, and whether the paper's own white is simulated. A proof is a *preview of
 * the file*, never the file: it changes what the screen shows and nothing else
 * (the document, the history, an export), and the interface says so wherever it
 * is on.
 */
export interface ProofSetup {
  profile: IccProfile
  /** The profile's id in the project, for the cache key. */
  profileId: string
  intent: RenderingIntent
  bpc: boolean
  /** Show the paper's white as the paper's, as absolute colorimetric does. */
  paper: boolean
}

export interface ProofLut {
  /** What the table was made from; the same key, the same table. */
  key: string
  /** Nodes along each axis. */
  size: number
  /** RGBA8, `size³` texels, red fastest then green then blue. RGB is what the proof shows (sRGB); A is 255 where the colour is outside the output's gamut. */
  data: Uint8Array
}

/** Nodes along an axis: 33 is the size colour engines bake a transform at. */
export const PROOF_LUT_SIZE = 33

/**
 * The soft proof as a table over the document's own values: each node is a
 * document colour, taken through the output profile under the setup's intent
 * and back to the screen's sRGB, with a flag where the round trip through the
 * output profile moves the colour by more than the gamut tolerance (ΔE2000, as
 * `ColorEngine.gamut` says it) — a colour the output cannot hold as it looks.
 * The GPU samples it with trilinear filtering, so the proof is live at any zoom
 * and costs one lookup a pixel.
 */
export function buildProofLut(space: RgbWorkingSpace, setup: ProofSetup, version = 0, size = PROOF_LUT_SIZE): ProofLut | null {
  const source = rgbProfileOf(space)
  const out = setup.profile
  const into = profileTransform(source, out, { intent: setup.intent, bpc: setup.bpc })
  const plain = profileTransform(source, out, { intent: 'relative', bpc: false })
  const back = profileTransform(out, SRGB_PROFILE, setup.paper ? { intent: 'absolute', bpc: false } : { intent: 'relative', bpc: true })
  const toXyzSource = source.toXyz('relative')
  const toXyzOut = out.toXyz('relative')
  if (!into || !plain || !back || !toXyzSource || !toXyzOut) return null
  const data = new Uint8Array(size * size * size * 4)
  const last = size - 1
  const v = [0, 0, 0]
  let o = 0
  for (let k = 0; k < size; k++) {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        v[0] = i / last
        v[1] = j / last
        v[2] = k / last
        const shown = back(into(v))
        data[o] = Math.round(clip(shown[0]) * 255)
        data[o + 1] = Math.round(clip(shown[1]) * 255)
        data[o + 2] = Math.round(clip(shown[2]) * 255)
        const moved = deltaE2000(xyzToLab(toXyzSource(v)), xyzToLab(toXyzOut(plain(v))))
        data[o + 3] = moved > GAMUT_TOLERANCE ? 255 : 0
        o += 4
      }
    }
  }
  return { key: `${space}|${setup.profileId}|${setup.intent}|${setup.bpc ? 1 : 0}|${setup.paper ? 1 : 0}|${version}|${size}`, size, data }
}

/** The GPU's trilinear lookup, in TypeScript: the colour the proof shows for a document colour, and whether it is out of gamut. */
export function sampleProofLut(lut: ProofLut, rgb: readonly [number, number, number]): { rgb: [number, number, number]; outOfGamut: boolean } {
  const n = lut.size
  const last = n - 1
  const f = rgb.map((c) => clip(c) * last)
  const i0 = f.map((x) => Math.min(last - 1, Math.floor(x)))
  const t = f.map((x, a) => x - i0[a])
  const at = (dr: number, dg: number, db: number, c: number) => lut.data[(((i0[2] + db) * n + (i0[1] + dg)) * n + (i0[0] + dr)) * 4 + c]
  const lerp = (c: number): number => {
    const c00 = at(0, 0, 0, c) * (1 - t[0]) + at(1, 0, 0, c) * t[0]
    const c10 = at(0, 1, 0, c) * (1 - t[0]) + at(1, 1, 0, c) * t[0]
    const c01 = at(0, 0, 1, c) * (1 - t[0]) + at(1, 0, 1, c) * t[0]
    const c11 = at(0, 1, 1, c) * (1 - t[0]) + at(1, 1, 1, c) * t[0]
    return (c00 * (1 - t[1]) + c10 * t[1]) * (1 - t[2]) + (c01 * (1 - t[1]) + c11 * t[1]) * t[2]
  }
  return { rgb: [lerp(0) / 255, lerp(1) / 255, lerp(2) / 255], outOfGamut: lerp(3) / 255 > 0.5 }
}
