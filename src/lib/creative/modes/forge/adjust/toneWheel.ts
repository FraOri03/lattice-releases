import type { Balance } from './types'

/**
 * A tone's cast as a place on a colour wheel (2026-12-31), and back.
 *
 * Colour balance stores three shifts, one per channel, −100..100. A wheel shows
 * two of the three things they say: which hue the tone leans to and how far.
 * The third — all three channels moved together, which is lightness — is the
 * slider under the wheel. The two together are the same three numbers, exactly:
 * the wheel is a view of the adjustment that exists, not one more adjustment.
 *
 * The plane is the hexagon's: red to the right, green at 120°, blue at 240°, as
 * a hue circle is read. The rim is where a pure hue's own channel is at 100.
 */

const RIM = 150
const ROOT3 = Math.sqrt(3)

export interface WheelPoint {
  /** −1..1, right. */
  x: number
  /** −1..1, up. */
  y: number
  /** −100..100: the three channels together. */
  level: number
}

export function wheelOf([r, g, b]: Balance): WheelPoint {
  return { x: (r - (g + b) / 2) / RIM, y: ((ROOT3 / 2) * (g - b)) / RIM, level: (r + g + b) / 3 }
}

const whole = (v: number) => Math.round(Math.min(100, Math.max(-100, v))) || 0

export function balanceOf({ x, y, level }: WheelPoint): Balance {
  const d = Math.hypot(x, y)
  const k = d > 1 ? 1 / d : 1
  const X = x * k * RIM
  const Y = y * k * RIM
  return [whole(level + (2 / 3) * X), whole(level - X / 3 + Y / ROOT3), whole(level - X / 3 - Y / ROOT3)]
}

/** The hue a point leans to, in degrees, and how far, 0..100. */
export function castOf({ x, y }: WheelPoint): { hue: number; amount: number } {
  const amount = Math.round(Math.min(1, Math.hypot(x, y)) * 100)
  return { hue: amount ? Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) : 0, amount }
}
