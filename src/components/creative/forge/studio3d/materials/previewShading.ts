import { hexToLinear, linearToSrgb } from '@/lib/studio3d/material'

/**
 * The material preview's picture (28.16.13, "Studio / Sfera" in the frames):
 * a sphere or a cube in a small photo studio, shaded per pixel from the
 * material's flat PBR parameters — the reduction the viewport and the
 * exporters read. A key light from the upper left, a fill from the right, a
 * soft room reflected in it; glass shows the backdrop bent through it,
 * tinted; a metal reflects in its own colour. Not the render engine and not
 * the viewport: a swatch that answers "what does this material look like" as
 * the values move, with no GPU context of its own.
 */

export interface PreviewParams {
  color: string
  metalness: number
  roughness: number
  transmission: number
  ior: number
  opacity: number
  emissive: string
  emissiveStrength: number
  clearcoat: number
}

type V3 = [number, number, number]

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** The studio's backdrop, top to bottom, linear: the frames' #373238 → #282324 → #1b1b21. */
const BACK_TOP = hexToLinear('#373238')
const BACK_MID = hexToLinear('#282324')
const BACK_LOW = hexToLinear('#1b1b21')

export function backdrop(v: number): V3 {
  const t = clamp01(v)
  return t < 0.58
    ? [mix(BACK_TOP[0], BACK_MID[0], t / 0.58), mix(BACK_TOP[1], BACK_MID[1], t / 0.58), mix(BACK_TOP[2], BACK_MID[2], t / 0.58)]
    : [mix(BACK_MID[0], BACK_LOW[0], (t - 0.58) / 0.42), mix(BACK_MID[1], BACK_LOW[1], (t - 0.58) / 0.42), mix(BACK_MID[2], BACK_LOW[2], (t - 0.58) / 0.42)]
}

const KEY = norm([-0.55, 0.62, 0.56])
const FILL = norm([0.75, 0.1, 0.65])
const RIM = norm([0.2, 0.35, -0.9])

/** The room a surface reflects: dark floor, a warm wall, a softbox up and to the left. */
function environment(d: V3, roughness: number): V3 {
  const up = clamp01(d[1] * 0.5 + 0.5)
  const base: V3 = [mix(0.012, 0.05, up), mix(0.011, 0.043, up), mix(0.013, 0.045, up)]
  const box = Math.max(0, dot(d, KEY))
  const sharp = mix(220, 6, Math.sqrt(clamp01(roughness)))
  const soft = Math.pow(box, sharp) * mix(5.5, 0.9, clamp01(roughness))
  const side = Math.pow(Math.max(0, dot(d, FILL)), sharp * 0.6) * mix(1.4, 0.3, clamp01(roughness))
  return [base[0] + soft + side * 0.9, base[1] + soft * 0.97 + side * 0.9, base[2] + soft * 0.92 + side]
}

/** Shade one point of the surface: normal, the backdrop seen behind it, and how thick the object is there. */
function shade(n: V3, p: PreviewParams, behind: V3, thickness: number): V3 {
  const base = hexToLinear(p.color) as V3
  const m = clamp01(p.metalness)
  const r = Math.max(0.02, clamp01(p.roughness))
  const t = clamp01(p.transmission) * (1 - m)
  const view: V3 = [0, 0, 1]
  const nv = Math.max(0, dot(n, view))
  const f0: V3 = [mix(0.04, base[0], m), mix(0.04, base[1], m), mix(0.04, base[2], m)]
  const fres = Math.pow(1 - nv, 5)
  const F: V3 = [f0[0] + (1 - f0[0]) * fres, f0[1] + (1 - f0[1]) * fres, f0[2] + (1 - f0[2]) * fres]

  // diffuse: what is neither metal nor glass
  const lights: [V3, number][] = [
    [KEY, 2.6],
    [FILL, 0.55],
    [RIM, 0.9],
  ]
  let diffuse = 0.06
  let spec = 0
  const shininess = Math.max(2, 2 / (r * r * r * r + 1e-4) - 2)
  for (const [l, intensity] of lights) {
    const nl = Math.max(0, dot(n, l))
    diffuse += nl * intensity * 0.32
    const h = norm([l[0] + view[0], l[1] + view[1], l[2] + view[2]])
    spec += Math.pow(Math.max(0, dot(n, h)), shininess) * intensity * ((shininess + 8) / (8 * Math.PI)) * nl
  }
  const kd = (1 - m) * (1 - t)
  const reflected: V3 = norm([2 * nv * n[0] - view[0], 2 * nv * n[1] - view[1], 2 * nv * n[2] - view[2]])
  const env = environment(reflected, r)

  // glass: the studio's light focused through the body, tinted more where it is thick, bright at the rim
  const absorb: V3 = [Math.pow(base[0], 0.45 + thickness * 0.85), Math.pow(base[1], 0.45 + thickness * 0.85), Math.pow(base[2], 0.45 + thickness * 0.85)]
  const focus = Math.exp(-((n[0] + 0.24) ** 2 + (n[1] - 0.06) ** 2) / 0.2)
  const rim = Math.pow(1 - thickness, 2.4)
  const light = 0.2 + 1.9 * focus + 1.3 * rim
  const glow = hexToLinear(p.emissive)
  const emit = Math.max(0, p.emissiveStrength)
  const out: V3 = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    const through = (behind[i] * 0.6 + light) * absorb[i]
    out[i] =
      base[i] * diffuse * kd +
      through * t * (1 - F[i]) +
      env[i] * F[i] * mix(1, 0.35, r) +
      spec * F[i] * (m > 0.5 ? base[i] * 1.2 : 1) * mix(1, 0.25, r) +
      p.clearcoat * env[i] * 0.04 * (1 + fres * 8) +
      glow[i] * emit
  }
  return out
}

/** Filmic-ish curve then sRGB: the frames' bright highlights without clipping the body. */
function toDisplay(c: number): number {
  const x = Math.max(0, c)
  const mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)
  return Math.round(clamp01(linearToSrgb(clamp01(mapped))) * 255)
}

/**
 * The sphere, `size` pixels across, as RGBA with transparent corners. `alpha`
 * below 1 lets the backdrop through, the way an opacity under 1 does.
 */
export function renderSphere(p: PreviewParams, size: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4)
  const radius = size / 2
  const ior = Math.max(1, p.ior)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5 - radius) / radius
      const y = (radius - (py + 0.5)) / radius
      const rr = x * x + y * y
      const i = (py * size + px) * 4
      if (rr > 1) continue
      const z = Math.sqrt(1 - rr)
      const n: V3 = [x, y, z]
      // the backdrop seen through the sphere, bent by its IOR and flipped as a lens flips it
      const bend = (1 - 1 / ior) * 1.6
      const v = 0.5 + (-y * bend * 0.55 + y * 0.3) * 0.5
      const behind = backdrop(v)
      const c = shade(n, p, behind, z)
      const edge = clamp01((1 - Math.sqrt(rr)) * radius * 1.2)
      const opacity = clamp01(p.opacity)
      const front = backdrop(0.5 - y * 0.5)
      out[i] = toDisplay(mix(front[0], c[0], opacity))
      out[i + 1] = toDisplay(mix(front[1], c[1], opacity))
      out[i + 2] = toDisplay(mix(front[2], c[2], opacity))
      out[i + 3] = Math.round(255 * edge)
    }
  }
  return out
}

/**
 * The cube, three faces seen from above and to the left: each face shaded as
 * one normal, with the same lights and room as the sphere.
 */
export function cubeFaces(p: PreviewParams): { top: string; left: string; right: string } {
  const css = (c: V3) => `rgb(${toDisplay(c[0])}, ${toDisplay(c[1])}, ${toDisplay(c[2])})`
  const face = (n: V3, v: number) => css(shade(norm(n), p, backdrop(v), 0.6))
  return { top: face([0, 1, 0.35], 0.3), left: face([-0.75, 0, 0.66], 0.55), right: face([0.75, 0, 0.66], 0.6) }
}
