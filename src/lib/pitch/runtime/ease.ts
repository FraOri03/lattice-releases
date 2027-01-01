/**
 * A step's curve, as a function and as CSS (after 43).
 *
 * The browser animates boxes with the CSS form; what it cannot animate — a
 * number counting, a chart's bars, a picture's zoom inside its frame — the
 * player and the timeline's scrub pose by hand, `t` of the way along the same
 * curve, so both move alike. The four curves CSS has no word for (an
 * overshoot, a spring, a bounce, an elastic snap) are drawn for the browser as
 * a `linear()` through their own points.
 */

type Curve = (t: number) => number

/** cubic-bezier(x1, y1, x2, y2) as a function of time, solved for x. */
function bezier(x1: number, y1: number, x2: number, y2: number): Curve {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let lo = 0
    let hi = 1
    let s = t
    for (let i = 0; i < 24; i++) {
      s = (lo + hi) / 2
      if (at(x1, x2, s) < t) lo = s
      else hi = s
    }
    return at(y1, y2, s)
  }
}

const backOut: Curve = (t) => {
  const c = 1.70158
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2
}
const spring: Curve = (t) => (t >= 1 ? 1 : 1 - Math.exp(-6 * t) * Math.cos(t * Math.PI * 4.5))
const bounce: Curve = (t) => {
  const n = 7.5625
  const d = 2.75
  if (t < 1 / d) return n * t * t
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
  return n * (t -= 2.625 / d) * t + 0.984375
}
const elastic: Curve = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 2 ** (-10 * t) * Math.sin(((t * 10 - 0.75) * 2 * Math.PI) / 3) + 1)

const DRAWN: Record<string, Curve> = { 'back-out': backOut, spring, bounce, elastic }

/** A close cubic for a browser without `linear()`. */
const NEAR: Record<string, string> = {
  'back-out': 'cubic-bezier(.34,1.56,.64,1)',
  spring: 'cubic-bezier(.5,1.6,.4,.85)',
  bounce: 'cubic-bezier(.3,1.3,.6,1)',
  elastic: 'cubic-bezier(.5,1.9,.35,.8)',
}

const NAMED: Record<string, Curve> = {
  linear: (t) => t,
  ease: bezier(0.25, 0.1, 0.25, 1),
  'ease-in': bezier(0.42, 0, 1, 1),
  'ease-out': bezier(0, 0, 0.58, 1),
  'ease-in-out': bezier(0.42, 0, 0.58, 1),
}

/** The curve as a function of 0..1; an unknown word is ease-out. */
export function easeFn(easing: string | undefined): Curve {
  const e = easing ?? 'ease-out'
  const drawn = DRAWN[e] ?? NAMED[e]
  if (drawn) return drawn
  const m = /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(e)
  if (m) {
    const [a, b, c, d] = m.slice(1).map(Number)
    if ([a, b, c, d].every(Number.isFinite)) return bezier(a, b, c, d)
  }
  return NAMED['ease-out']
}

let linearOk: boolean | undefined

/** The curve as the browser's `easing`: CSS's own words pass through, the drawn ones become a `linear()`. */
export function cssEasing(easing: string | undefined): string {
  const e = easing ?? 'ease-out'
  const drawn = DRAWN[e]
  if (!drawn) return e
  linearOk ??= typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timing-function', 'linear(0, 1)')
  if (!linearOk) return NEAR[e]
  const points: string[] = []
  for (let i = 0; i <= 40; i++) points.push(String(Math.round(drawn(i / 40) * 1000) / 1000))
  return `linear(${points.join(', ')})`
}
