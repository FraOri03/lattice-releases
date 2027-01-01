/**
 * WCAG contrast, computed rather than eyeballed (22.6).
 *
 * The focus ring failed **1.4.11 Non-text Contrast** at 2.99:1 in the light
 * theme — under the 3:1 the standard requires, by one hundredth. A near
 * miss is the worst kind: it looks fine, so nobody fixes it, and it fails
 * an audit on a number. The only way that stops recurring is for the number
 * to be checked by something that does not have eyes.
 *
 * Pure, dependency-free, and used by `focusRing.test.ts` over every
 * surface the ring can be drawn on.
 */

export interface Rgb {
  r: number
  g: number
  b: number
}

/** `#rgb`, `#rrggbb`, or `rgb(r g b / a)` — the forms this codebase uses. */
export function parseColor(value: string): Rgb {
  const text = value.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((c) => c + c)
            .join('')
        : hex[1]
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
    }
  }
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text)
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }
  }
  throw new Error(`Cannot parse colour: ${value}`)
}

/** Relative luminance, per WCAG 2.x. */
export function luminance(color: string | Rgb): number {
  const { r, g, b } = typeof color === 'string' ? parseColor(color) : color
  const channel = (raw: number): number => {
    const c = raw / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** The contrast ratio between two colours: 1 (identical) to 21 (black/white). */
export function contrastRatio(a: string | Rgb, b: string | Rgb): number {
  const la = luminance(a)
  const lb = luminance(b)
  const [light, dark] = la >= lb ? [la, lb] : [lb, la]
  return (light + 0.05) / (dark + 0.05)
}

/**
 * Composite a translucent colour over an opaque one.
 *
 * A ring drawn at less than full opacity is measured against what it
 * actually looks like, not against the value in the stylesheet.
 */
export function over(foreground: Rgb, alpha: number, background: string | Rgb): Rgb {
  const bg = typeof background === 'string' ? parseColor(background) : background
  const mix = (f: number, b: number) => Math.round(f * alpha + b * (1 - alpha))
  return {
    r: mix(foreground.r, bg.r),
    g: mix(foreground.g, bg.g),
    b: mix(foreground.b, bg.b),
  }
}

/** Rounded the way an audit reports it, so a test failure names the number. */
export function ratio(a: string | Rgb, b: string | Rgb): number {
  return Math.round(contrastRatio(a, b) * 100) / 100
}
