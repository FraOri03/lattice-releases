/**
 * What an opacity mask's artwork means as opacity (26.7), for both renderers.
 *
 * The artwork is rendered on its own; each pixel's **luminance** — Rec. 709
 * weights on the sRGB values, as CSS and SVG luminance masks use — is how much
 * of the masked group shows there. Where the artwork paints nothing, what is
 * read depends on **clip**: a clipping mask reads black there (hidden), an
 * unclipped one white (shown). Premultiplied colour over black is the colour
 * itself; over white it is the colour plus what the artwork leaves uncovered.
 * **Invert** swaps light and dark.
 *
 * The GPU's mask program (`MASK_GLSL`) is the same arithmetic, kept beside it.
 */

export const LUMA_R = 0.2126
export const LUMA_G = 0.7152
export const LUMA_B = 0.0722

/** The opacity a mask gives from one premultiplied pixel of its artwork. */
export function maskOpacity(r: number, g: number, b: number, a: number, invert: boolean, clip: boolean): number {
  const l = LUMA_R * r + LUMA_G * g + LUMA_B * b + (clip ? 0 : 1 - a)
  const v = l < 0 ? 0 : l > 1 ? 1 : l
  return invert ? 1 - v : v
}

export const MASK_GLSL = `
float maskOpacity(vec4 m, bool invert, bool clip) {
  float l = dot(m.rgb, vec3(${LUMA_R}, ${LUMA_G}, ${LUMA_B})) + (clip ? 0.0 : 1.0 - m.a);
  float v = clamp(l, 0.0, 1.0);
  return invert ? 1.0 - v : v;
}
`
