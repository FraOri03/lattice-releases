import { EASES, sorted, type Ease } from './animate.js'
import { DEFAULT_SHAPE, DEFAULT_SOLID, DEFAULT_TEXT, type Graphic, type TextGraphic } from './look.js'
import { keysOf, restingValue, withKeys } from './properties.js'
import type { ClipDomain, SequenceDomain } from './types.js'

/** Movements and graphics made ready (30.6, 30.10): each is keys and values like any others, to be changed after. */

type Point = readonly [at: number, v: number, ease?: Ease]
export type MotionSetup = (d: ClipDomain, s: Pick<SequenceDomain, 'width' | 'height'>, frames: number) => ClipDomain

/** Put keys in among the ones there are: the last word is the new one's. */
function keyed(d: ClipDomain, name: string, points: readonly Point[]): ClipDomain {
  const first = Math.min(...points.map(([at]) => at))
  const last = Math.max(...points.map(([at]) => at))
  const others = keysOf(d, name).filter((k) => k.at < first || k.at > last)
  return withKeys(d, name, sorted([...others, ...points.map(([at, v, ease]) => ({ at: Math.round(at), v, ease: ease ?? EASES.swiftOut }))]))
}
const now = restingValue

const from = (side: readonly [number, number]): MotionSetup => (d, s, n) => {
  let out = d
  if (side[0]) out = keyed(out, 'x', [[0, now(d, 'x') + side[0] * s.width], [n, now(d, 'x')]])
  if (side[1]) out = keyed(out, 'y', [[0, now(d, 'y') + side[1] * s.height], [n, now(d, 'y')]])
  return out
}
const off = (side: readonly [number, number]): MotionSetup => (d, s, n) => {
  const [a, b] = [d.duration - 1 - n, d.duration - 1]
  let out = d
  if (side[0]) out = keyed(out, 'x', [[a, now(d, 'x'), EASES.easeIn], [b, now(d, 'x') + side[0] * s.width]])
  if (side[1]) out = keyed(out, 'y', [[a, now(d, 'y'), EASES.easeIn], [b, now(d, 'y') + side[1] * s.height]])
  return out
}

/** `n`: how many frames a movement in or out takes. */
export const MOTIONS = {
  fadeIn: (d, _s, n) => keyed(d, 'opacity', [[0, 0, EASES.easeOut], [n, now(d, 'opacity')]]),
  fadeOut: (d, _s, n) => keyed(d, 'opacity', [[d.duration - 1 - n, now(d, 'opacity'), EASES.easeIn], [d.duration - 1, 0]]),
  fromLeft: from([-1, 0]),
  fromRight: from([1, 0]),
  fromTop: from([0, -1]),
  fromBottom: from([0, 1]),
  toLeft: off([-1, 0]),
  toRight: off([1, 0]),
  popIn: (d, _s, n) => keyed(keyed(d, 'scale', [[0, 0, EASES.overshoot], [n, now(d, 'scale')]]), 'opacity', [[0, 0, 'linear'], [n / 3, now(d, 'opacity')]]),
  popOut: (d, _s, n) => keyed(d, 'scale', [[d.duration - 1 - n, now(d, 'scale'), EASES.anticipate], [d.duration - 1, 0]]),
  bounceIn: (d, s, n) => keyed(d, 'y', [[0, now(d, 'y') - s.height, 'bounce'], [n * 1.6, now(d, 'y')]]),
  spinIn: (d, _s, n) => keyed(keyed(d, 'rotation', [[0, now(d, 'rotation') - 180], [n, now(d, 'rotation')]]), 'scale', [[0, 0], [n, now(d, 'scale')]]),
  slowZoom: (d) => keyed(d, 'scale', [[0, now(d, 'scale'), 'linear'], [d.duration - 1, now(d, 'scale') * 1.15]]),
  slowZoomOut: (d) => keyed(d, 'scale', [[0, now(d, 'scale') * 1.15, 'linear'], [d.duration - 1, now(d, 'scale')]]),
  pan: (d, s) => keyed(d, 'x', [[0, now(d, 'x') - s.width * 0.04, 'linear'], [d.duration - 1, now(d, 'x') + s.width * 0.04]]),
  float: (d, s, n) => cycle(d, 'y', now(d, 'y'), s.height * 0.012, n * 3),
  pulse: (d, _s, n) => cycle(d, 'scale', now(d, 'scale'), now(d, 'scale') * 0.05, n * 1.5),
  shake: (d, s, n) => {
    // the same every time: a film drawn twice is one film
    const every = Math.max(2, Math.round(n / 6))
    const steps = Math.min(400, Math.floor((d.duration - 1) / every))
    const at = (i: number, k: number) => Math.sin(i * 12.9898 * k) * s.width * 0.006
    const of = (name: string, k: number) => Array.from({ length: steps + 1 }, (_, i): Point => [i * every, now(d, name) + (i === steps ? 0 : at(i, k)), 'linear'])
    return keyed(keyed(d, 'x', of('x', 1)), 'y', of('y', 2.7))
  },
} satisfies Record<string, MotionSetup>

/** To and fro about where it is, for as long as the clip lasts. */
function cycle(d: ClipDomain, name: string, at: number, by: number, half: number): ClipDomain {
  const n = Math.max(2, Math.round(half))
  const count = Math.min(1000, Math.ceil(d.duration / n))
  return keyed(d, name, Array.from({ length: count + 1 }, (_, i): Point => [i * n, at + (i % 2 ? by : -by), EASES.easeInOut]))
}

export type MotionName = keyof typeof MOTIONS
export const MOTION_NAMES = Object.keys(MOTIONS) as readonly MotionName[]
export const withMotion = (d: ClipDomain, name: MotionName, s: Pick<SequenceDomain, 'width' | 'height'>, frames: number): ClipDomain => (MOTIONS[name] as MotionSetup)(d, s, Math.max(1, Math.min(frames, Math.floor(d.duration / 2))))

/* --------------------------------- graphics --------------------------------- */

const text = (more: Partial<TextGraphic>): TextGraphic => ({ ...DEFAULT_TEXT, ...more })

/** `y`: where it goes, as a part of the frame's height from the middle; sizes are for a frame 1080 high. */
export interface GraphicSetup {
  graphic: Graphic
  x?: number
  y?: number
}

export const GRAPHICS = {
  title: { graphic: text({ size: 120, move: { in: 'rise', out: 'fade', unit: 'letter', frames: 14, stagger: 1.5 } }) },
  subtitle: { graphic: text({ size: 54, weight: 500, move: { in: 'fade', out: 'fade', unit: 'all', frames: 10, stagger: 0 } }), y: 0.12 },
  lowerThird: { graphic: text({ size: 48, weight: 600, align: 'left', box: { color: '#101014', opacity: 0.85, padding: 24, radius: 8 }, move: { in: 'slide', out: 'fade', unit: 'word', frames: 12, stagger: 3 } }), x: -0.22, y: 0.32 },
  caption: { graphic: text({ size: 46, weight: 600, wrap: 1400, stroke: { color: '#000000', width: 3 } }), y: 0.4 },
  kinetic: { graphic: text({ size: 160, weight: 900, tracking: -20, move: { in: 'grow', out: 'fade', unit: 'word', frames: 10, stagger: 5 } }) },
  credits: { graphic: text({ size: 52, weight: 500, leading: 1.6, roll: 'up' }) },
  crawl: { graphic: text({ size: 48, weight: 600, box: { color: '#101014', opacity: 0.85, padding: 18, radius: 0 }, roll: 'left' }), y: 0.42 },
  typewriter: { graphic: text({ size: 72, weight: 500, font: 'ui-monospace, Consolas, monospace', move: { in: 'type', out: 'none', unit: 'letter', frames: 1, stagger: 2 } }) },
  rectangle: { graphic: DEFAULT_SHAPE },
  circle: { graphic: { ...DEFAULT_SHAPE, shape: 'ellipse', width: 320, height: 320 } },
  polygon: { graphic: { ...DEFAULT_SHAPE, shape: 'polygon', width: 320, height: 320 } },
  star: { graphic: { ...DEFAULT_SHAPE, shape: 'star', width: 360, height: 360 } },
  line: { graphic: { ...DEFAULT_SHAPE, shape: 'line', width: 700, height: 8, fill: null, stroke: { color: '#ffffff', width: 8 } } },
  arrow: { graphic: { ...DEFAULT_SHAPE, shape: 'arrow', width: 500, height: 8, fill: null, stroke: { color: '#ffffff', width: 10 } } },
  solid: { graphic: DEFAULT_SOLID },
  gradient: { graphic: { ...DEFAULT_SOLID, color: '#3b1d8f', to: '#ff4d8d', angle: 45 } },
  adjustment: { graphic: { type: 'adjustment' } },
  null: { graphic: { type: 'null' } },
} satisfies Record<string, GraphicSetup>
export type GraphicName = keyof typeof GRAPHICS
export const GRAPHIC_NAMES = Object.keys(GRAPHICS) as readonly GraphicName[]

/** One made ready, as large as this sequence needs it. */
export function graphicFor(name: GraphicName, s: Pick<SequenceDomain, 'width' | 'height'>): { graphic: Graphic; x: number; y: number } {
  const { graphic, x = 0, y = 0 } = GRAPHICS[name] as GraphicSetup
  const k = Math.min(s.width / 1920, s.height / 1080) || 1
  const at = { x: Math.round(x * s.width), y: Math.round(y * s.height) }
  const of = (n: number) => Math.round(n * k * 100) / 100
  const pen = (p: { color: string; width: number } | null) => p && { ...p, width: of(p.width) }
  if (graphic.type === 'text') return { ...at, graphic: { ...graphic, size: of(graphic.size), wrap: of(graphic.wrap), stroke: pen(graphic.stroke), box: graphic.box && { ...graphic.box, padding: of(graphic.box.padding), radius: of(graphic.box.radius) } } }
  if (graphic.type === 'shape') return { ...at, graphic: { ...graphic, width: of(graphic.width), height: of(graphic.height), stroke: pen(graphic.stroke) } }
  return { ...at, graphic }
}
