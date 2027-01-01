import type { SwatchLinks } from './swatches.js'
import type { RasterBlendMode } from '../../../services/blendModes.js'

/**
 * What can be done to a clip besides where it is (30.7, 30.8, 30.10): effects,
 * masks, transitions, and the pictures Flux draws itself. All of it is data —
 * numbers with a name, a least and a most — so that a panel, a key, an agent
 * and the shader that does it read one description.
 */

/* --------------------------------- effects --------------------------------- */

export interface Param {
  readonly id: string
  readonly min: number
  readonly max: number
  readonly default: number
  readonly step: number
  readonly unit?: '%' | '°' | 'px' | 'dB' | 'Hz' | 's' | 'ms' | ':1'
  /** A colour as one number, 0xRRGGBB; it changes over time by its channels. */
  readonly color?: true
}

const p = (id: string, min: number, max: number, by: number, step = 1, unit?: Param['unit']): Param => ({ id, min, max, default: by, step, ...(unit ? { unit } : {}) })
const c = (id: string, by: number): Param => ({ id, min: 0, max: 0xffffff, default: by, step: 1, color: true })

export interface EffectSpec {
  readonly for: 'video' | 'audio'
  readonly group: 'colour' | 'grade' | 'blur' | 'light' | 'reveal' | 'key' | 'style' | 'distort' | 'time' | 'tone' | 'dynamics' | 'space'
  readonly params: readonly Param[]
}

/** A curve of a colourist's, by what comes out at 0, 25, 50, 75 and 100 of what goes in: all three colours, then each. */
const CURVES = ['m', 'r', 'g', 'b'].flatMap((k) => [0, 1, 2, 3, 4].map((i) => p(`${k}${i}`, 0, 100, i * 25, 0.5, '%')))
export const HUE_NAMES = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'] as const
const HUES = (['Hue', 'Sat', 'Lum'] as const).flatMap((what) => HUE_NAMES.map((hue) => p(`${hue}${what}`, -100, 100, 0)))

/** The corners of a picture, the way round: how far each is taken from where it is. */
export const PINS = ['pinTopLeft', 'pinTopRight', 'pinBottomRight', 'pinBottomLeft'] as const

/** Lengths are in pixels of the sequence, so that an effect is the same at every playback quality. */
export const EFFECTS = {
  colour: { for: 'video', group: 'colour', params: [p('exposure', -10, 10, 0, 0.05), p('contrast', -100, 100, 0, 1, '%'), p('highlights', -100, 100, 0, 1, '%'), p('shadows', -100, 100, 0, 1, '%'), p('temperature', -100, 100, 0), p('tint', -100, 100, 0), p('saturation', -100, 100, 0, 1, '%'), p('vibrance', -100, 100, 0, 1, '%'), p('hue', -180, 180, 0, 1, '°')] },
  wheels: { for: 'video', group: 'colour', params: [c('lift', 0x808080), c('gamma', 0x808080), c('gain', 0x808080), p('amount', 0, 100, 100, 1, '%')] },
  levels: { for: 'video', group: 'colour', params: [p('black', 0, 255, 0), p('white', 0, 255, 255), p('gamma', 0.1, 5, 1, 0.01), p('outBlack', 0, 255, 0), p('outWhite', 0, 255, 255)] },
  tint: { for: 'video', group: 'colour', params: [c('dark', 0x101030), c('light', 0xffffff), p('amount', 0, 100, 100, 1, '%')] },
  fill: { for: 'video', group: 'colour', params: [c('color', 0xffffff), p('amount', 0, 100, 100, 1, '%')] },
  invert: { for: 'video', group: 'colour', params: [p('amount', 0, 100, 100, 1, '%')] },
  blur: { for: 'video', group: 'blur', params: [p('radius', 0, 300, 12, 0.5, 'px')] },
  directionalBlur: { for: 'video', group: 'blur', params: [p('length', 0, 400, 40, 1, 'px'), p('angle', -360, 360, 0, 1, '°')] },
  zoomBlur: { for: 'video', group: 'blur', params: [p('amount', 0, 100, 20, 1, '%')] },
  sharpen: { for: 'video', group: 'blur', params: [p('amount', 0, 300, 60, 1, '%')] },
  glow: { for: 'video', group: 'style', params: [p('radius', 0, 200, 30, 1, 'px'), p('threshold', 0, 100, 60, 1, '%'), p('intensity', 0, 400, 100, 1, '%')] },
  shadow: { for: 'video', group: 'style', params: [c('color', 0x000000), p('opacity', 0, 100, 60, 1, '%'), p('angle', -360, 360, 135, 1, '°'), p('distance', 0, 400, 12, 1, 'px'), p('blur', 0, 200, 16, 1, 'px')] },
  vignette: { for: 'video', group: 'style', params: [p('amount', -100, 100, 50, 1, '%'), p('size', 0, 100, 60, 1, '%'), p('softness', 1, 100, 60, 1, '%')] },
  grain: { for: 'video', group: 'style', params: [p('amount', 0, 100, 15, 1, '%'), p('size', 1, 8, 1.5, 0.1, 'px')] },
  pixelate: { for: 'video', group: 'style', params: [p('size', 1, 200, 16, 1, 'px')] },
  split: { for: 'video', group: 'style', params: [p('amount', 0, 100, 8, 0.5, 'px'), p('angle', -360, 360, 0, 1, '°')] },
  chromaKey: { for: 'video', group: 'key', params: [c('color', 0x00b140), p('tolerance', 0, 100, 30, 1, '%'), p('softness', 0, 100, 12, 1, '%'), p('spill', 0, 100, 60, 1, '%')] },
  lumaKey: { for: 'video', group: 'key', params: [p('low', 0, 100, 10, 1, '%'), p('high', 0, 100, 100, 1, '%'), p('softness', 0, 100, 10, 1, '%')] },
  wave: { for: 'video', group: 'distort', params: [p('height', 0, 200, 12, 1, 'px'), p('length', 10, 2000, 200, 1, 'px'), p('speed', -10, 10, 1, 0.1), p('angle', -360, 360, 0, 1, '°')] },
  turbulence: { for: 'video', group: 'distort', params: [p('amount', 0, 300, 30, 1, 'px'), p('size', 10, 1000, 160, 1, 'px'), p('evolution', -100, 100, 0, 0.05)] },
  bulge: { for: 'video', group: 'distort', params: [p('amount', -100, 100, 30, 1, '%'), p('radius', 1, 100, 60, 1, '%')] },
  mirror: { for: 'video', group: 'distort', params: [p('position', 0, 100, 50, 1, '%'), p('angle', -360, 360, 0, 1, '°')] },
  corners: { for: 'video', group: 'distort', params: [p('radius', 0, 1000, 40, 1, 'px')] },
  curves: { for: 'video', group: 'grade', params: [...CURVES] },
  logWheels: { for: 'video', group: 'grade', params: [c('shadow', 0x808080), c('midtone', 0x808080), c('highlight', 0x808080), c('offset', 0x808080), p('lowRange', 0, 100, 33, 1, '%'), p('highRange', 0, 100, 60, 1, '%')] },
  qualifier: { for: 'video', group: 'grade', params: [c('color', 0x3a78c8), p('tolerance', 0, 180, 25, 1, '°'), p('satLow', 0, 100, 15, 1, '%'), p('satHigh', 0, 100, 100, 1, '%'), p('low', 0, 100, 0, 1, '%'), p('high', 0, 100, 100, 1, '%'), p('softness', 0, 100, 20, 1, '%'), p('hue', -180, 180, 0, 1, '°'), p('saturation', -100, 100, 0, 1, '%'), p('exposure', -10, 10, 0, 0.05), p('temperature', -100, 100, 0), p('outside', 0, 1, 0), p('showMask', 0, 1, 0)] },
  hueMixer: { for: 'video', group: 'grade', params: [...HUES] },
  splitTone: { for: 'video', group: 'grade', params: [c('dark', 0x1f5f8a), c('light', 0xf0a050), p('balance', -100, 100, 0), p('amount', 0, 100, 40, 1, '%')] },
  film: { for: 'video', group: 'grade', params: [p('density', 0, 100, 40, 1, '%'), p('fade', 0, 100, 10, 1, '%'), p('richness', 0, 100, 30, 1, '%'), p('crosstalk', 0, 100, 20, 1, '%'), p('warmth', -100, 100, 15)] },
  bleach: { for: 'video', group: 'grade', params: [p('amount', 0, 100, 60, 1, '%')] },
  clarity: { for: 'video', group: 'grade', params: [p('amount', -100, 100, 35, 1, '%'), p('radius', 1, 200, 30, 1, 'px')] },
  graduated: { for: 'video', group: 'grade', params: [c('color', 0x3a6ea5), p('angle', -360, 360, 90, 1, '°'), p('position', 0, 100, 45, 1, '%'), p('softness', 0, 100, 50, 1, '%'), p('amount', 0, 100, 60, 1, '%'), p('exposure', -10, 10, -0.4, 0.05)] },
  channels: { for: 'video', group: 'colour', params: [p('rr', -200, 200, 100, 1, '%'), p('rg', -200, 200, 0, 1, '%'), p('rb', -200, 200, 0, 1, '%'), p('gr', -200, 200, 0, 1, '%'), p('gg', -200, 200, 100, 1, '%'), p('gb', -200, 200, 0, 1, '%'), p('br', -200, 200, 0, 1, '%'), p('bg', -200, 200, 0, 1, '%'), p('bb', -200, 200, 100, 1, '%')] },
  blackWhite: { for: 'video', group: 'colour', params: [p('red', -200, 300, 30, 1, '%'), p('green', -200, 300, 59, 1, '%'), p('blue', -200, 300, 11, 1, '%')] },
  tritone: { for: 'video', group: 'colour', params: [c('dark', 0x10183a), c('midtone', 0xb0486a), c('light', 0xffe9b8), p('amount', 0, 100, 100, 1, '%')] },
  posterize: { for: 'video', group: 'colour', params: [p('steps', 2, 32, 6)] },
  threshold: { for: 'video', group: 'colour', params: [p('threshold', 0, 100, 50, 1, '%'), p('softness', 0, 100, 4, 1, '%'), c('dark', 0x000000), c('light', 0xffffff)] },
  solarize: { for: 'video', group: 'colour', params: [p('threshold', 0, 100, 50, 1, '%')] },
  radialBlur: { for: 'video', group: 'blur', params: [p('amount', 0, 180, 12, 0.5, '°')] },
  tiltShift: { for: 'video', group: 'blur', params: [p('radius', 0, 200, 24, 1, 'px'), p('position', 0, 100, 50, 1, '%'), p('size', 0, 100, 25, 1, '%'), p('softness', 0, 100, 30, 1, '%'), p('angle', -360, 360, 0, 1, '°')] },
  lensBlur: { for: 'video', group: 'blur', params: [p('radius', 0, 120, 18, 0.5, 'px'), p('highlights', 0, 100, 40, 1, '%')] },
  smooth: { for: 'video', group: 'blur', params: [p('radius', 0, 60, 10, 0.5, 'px'), p('threshold', 0, 100, 20, 1, '%')] },
  halation: { for: 'video', group: 'light', params: [c('color', 0xff4a1c), p('radius', 0, 200, 28, 1, 'px'), p('threshold', 0, 100, 65, 1, '%'), p('intensity', 0, 400, 90, 1, '%')] },
  streaks: { for: 'video', group: 'light', params: [c('color', 0x5fa8ff), p('length', 0, 2000, 500, 1, 'px'), p('threshold', 0, 100, 75, 1, '%'), p('intensity', 0, 400, 120, 1, '%')] },
  rays: { for: 'video', group: 'light', params: [c('color', 0xfff0d0), p('centreX', -50, 150, 50, 1, '%'), p('centreY', -50, 150, 20, 1, '%'), p('length', 0, 100, 60, 1, '%'), p('threshold', 0, 100, 55, 1, '%'), p('intensity', 0, 400, 120, 1, '%')] },
  flare: { for: 'video', group: 'light', params: [c('color', 0xffb870), p('centreX', -50, 150, 75, 1, '%'), p('centreY', -50, 150, 25, 1, '%'), p('size', 1, 200, 45, 1, '%'), p('intensity', 0, 400, 100, 1, '%')] },
  leak: { for: 'video', group: 'light', params: [c('color', 0xff6a20), c('second', 0xff2a6a), p('size', 5, 150, 45, 1, '%'), p('intensity', 0, 200, 70, 1, '%'), p('speed', 0, 10, 0.6, 0.1)] },
  stroke: { for: 'video', group: 'style', params: [c('color', 0xffffff), p('width', 0, 80, 8, 0.5, 'px'), p('opacity', 0, 100, 100, 1, '%')] },
  longShadow: { for: 'video', group: 'style', params: [c('color', 0x000000), p('length', 0, 600, 160, 1, 'px'), p('angle', -360, 360, 45, 1, '°'), p('opacity', 0, 100, 40, 1, '%'), p('fade', 0, 100, 0, 1, '%')] },
  emboss: { for: 'video', group: 'style', params: [p('amount', 0, 300, 100, 1, '%'), p('angle', -360, 360, 45, 1, '°'), p('size', 0.5, 20, 1.5, 0.5, 'px')] },
  edges: { for: 'video', group: 'style', params: [p('amount', 0, 400, 120, 1, '%'), p('size', 0.5, 8, 1, 0.5, 'px'), c('dark', 0x000000), c('light', 0xffffff)] },
  paint: { for: 'video', group: 'style', params: [p('radius', 1, 30, 6, 0.5, 'px')] },
  halftone: { for: 'video', group: 'style', params: [p('size', 2, 100, 10, 1, 'px'), p('angle', -360, 360, 45, 1, '°'), c('dark', 0x101014), c('light', 0xfff8ec), p('colour', 0, 100, 0, 1, '%')] },
  scanlines: { for: 'video', group: 'style', params: [p('amount', 0, 100, 50, 1, '%'), p('size', 1, 20, 4, 0.5, 'px'), p('curve', 0, 100, 25, 1, '%')] },
  glitch: { for: 'video', group: 'style', params: [p('amount', 0, 600, 80, 1, 'px'), p('size', 2, 400, 40, 1, 'px'), p('split', 0, 100, 8, 1, 'px'), p('chance', 0, 100, 35, 1, '%'), p('speed', 0, 60, 10, 0.5)] },
  dust: { for: 'video', group: 'style', params: [p('amount', 0, 100, 30, 1, '%'), p('scratches', 0, 100, 20, 1, '%'), p('size', 0.5, 10, 2, 0.1, 'px')] },
  flicker: { for: 'video', group: 'style', params: [p('amount', 0, 100, 20, 1, '%'), p('speed', 0, 60, 9, 0.5)] },
  letterbox: { for: 'video', group: 'style', params: [p('ratio', 0.3, 4, 2.39, 0.01), c('color', 0x000000)] },
  swirl: { for: 'video', group: 'distort', params: [p('amount', -1440, 1440, 120, 1, '°'), p('radius', 1, 200, 90, 1, '%')] },
  ripple: { for: 'video', group: 'distort', params: [p('height', 0, 200, 10, 1, 'px'), p('length', 10, 1000, 120, 1, 'px'), p('speed', -10, 10, 1, 0.1)] },
  lens: { for: 'video', group: 'distort', params: [p('amount', -100, 100, 30, 1, '%'), p('fringe', 0, 100, 20, 1, '%')] },
  polar: { for: 'video', group: 'distort', params: [p('amount', 0, 100, 100, 1, '%')] },
  kaleidoscope: { for: 'video', group: 'distort', params: [p('sides', 2, 32, 6), p('angle', -360, 360, 0, 1, '°'), p('zoom', 10, 400, 100, 1, '%')] },
  tile: { for: 'video', group: 'distort', params: [p('count', 0.2, 20, 3, 0.1), p('shiftX', -1000, 1000, 0, 1, '%'), p('shiftY', -1000, 1000, 0, 1, '%'), p('mirrored', 0, 1, 1)] },
  tilt: { for: 'video', group: 'distort', params: [p('tiltX', -180, 180, 0, 1, '°'), p('tiltY', -180, 180, 30, 1, '°'), p('depth', 0, 100, 50, 1, '%')] },
  wiggle: { for: 'video', group: 'distort', params: [p('amount', 0, 500, 16, 1, 'px'), p('turn', 0, 45, 0.6, 0.1, '°'), p('speed', 0, 30, 2, 0.1), p('zoom', 0, 100, 4, 1, '%')] },
  cornerPin: { for: 'video', group: 'distort', params: PINS.flatMap((id) => [p(`${id}X`, -4000, 4000, 0, 1, 'px'), p(`${id}Y`, -4000, 4000, 0, 1, 'px')]) },
  crop: { for: 'video', group: 'distort', params: [p('cropLeft', 0, 100, 0, 0.5, '%'), p('cropRight', 0, 100, 0, 0.5, '%'), p('cropTop', 0, 100, 0, 0.5, '%'), p('cropBottom', 0, 100, 0, 0.5, '%'), p('softness', 0, 400, 0, 1, 'px')] },
  echo: { for: 'video', group: 'time', params: [p('echoes', 1, 12, 4), p('echoDelay', 1, 60, 3), p('echoDecay', 0, 100, 60, 1, '%'), p('added', 0, 1, 0)] },
  holdFrames: { for: 'video', group: 'time', params: [p('hold', 1, 60, 2)] },
  linearWipe: { for: 'video', group: 'reveal', params: [p('shown', 0, 100, 50, 1, '%'), p('angle', -360, 360, 0, 1, '°'), p('softness', 0, 100, 10, 1, '%')] },
  radialWipe: { for: 'video', group: 'reveal', params: [p('shown', 0, 100, 50, 1, '%'), p('angle', -360, 360, 0, 1, '°'), p('softness', 0, 100, 2, 1, '%')] },
  blinds: { for: 'video', group: 'reveal', params: [p('shown', 0, 100, 50, 1, '%'), p('size', 4, 1000, 120, 1, 'px'), p('angle', -360, 360, 0, 1, '°'), p('softness', 0, 100, 4, 1, '%')] },
  burn: { for: 'video', group: 'reveal', params: [p('shown', 0, 100, 50, 1, '%'), p('size', 10, 1000, 180, 1, 'px'), p('softness', 0, 100, 6, 1, '%'), p('width', 0, 50, 8, 1, '%'), c('color', 0xff8a2a)] },

  eq: { for: 'audio', group: 'tone', params: [p('low', -24, 24, 0, 0.5, 'dB'), p('lowFreq', 30, 500, 120, 1, 'Hz'), p('mid', -24, 24, 0, 0.5, 'dB'), p('midFreq', 200, 8000, 1000, 10, 'Hz'), p('midWidth', 0.1, 10, 1, 0.1), p('high', -24, 24, 0, 0.5, 'dB'), p('highFreq', 1000, 16000, 6000, 50, 'Hz')] },
  lowCut: { for: 'audio', group: 'tone', params: [p('freq', 10, 2000, 80, 1, 'Hz')] },
  highCut: { for: 'audio', group: 'tone', params: [p('freq', 200, 20000, 12000, 10, 'Hz')] },
  deEsser: { for: 'audio', group: 'dynamics', params: [p('freq', 3000, 12000, 6500, 50, 'Hz'), p('amount', 0, 24, 8, 0.5, 'dB')] },
  compressor: { for: 'audio', group: 'dynamics', params: [p('threshold', -60, 0, -20, 0.5, 'dB'), p('ratio', 1, 20, 3, 0.1, ':1'), p('attack', 0, 200, 10, 1, 'ms'), p('release', 10, 1000, 150, 5, 'ms'), p('makeup', 0, 24, 3, 0.5, 'dB')] },
  gate: { for: 'audio', group: 'dynamics', params: [p('threshold', -90, 0, -45, 1, 'dB'), p('reduction', 0, 80, 24, 1, 'dB'), p('release', 10, 1000, 120, 5, 'ms')] },
  reverb: { for: 'audio', group: 'space', params: [p('mix', 0, 100, 25, 1, '%'), p('length', 0.1, 10, 1.8, 0.1, 's'), p('predelay', 0, 200, 12, 1, 'ms')] },
  delay: { for: 'audio', group: 'space', params: [p('mix', 0, 100, 25, 1, '%'), p('time', 10, 2000, 320, 5, 'ms'), p('feedback', 0, 95, 35, 1, '%')] },
  drive: { for: 'audio', group: 'space', params: [p('amount', 0, 100, 20, 1, '%')] },
} as const satisfies Record<string, EffectSpec>

export type EffectKind = keyof typeof EFFECTS
export const EFFECT_KINDS = Object.keys(EFFECTS) as readonly EffectKind[]
/** Those that are not done to a picture, but choose which ones of the clip's are shown (`evaluate.ts`). */
export type TimeEffect = 'echo' | 'holdFrames'
export const isTimeEffect = (kind: EffectKind): kind is TimeEffect => EFFECTS[kind].group === 'time'
export const effectSpec = (kind: EffectKind): EffectSpec => EFFECTS[kind]
export const effectsFor = (what: 'video' | 'audio'): EffectKind[] => EFFECT_KINDS.filter((k) => EFFECTS[k].for === what)

export interface Effect {
  id: string
  kind: EffectKind
  on: boolean
  /** The ready-made look it came with, and goes with (30.8). */
  look?: string
  /** What is not said is its default. */
  values: Readonly<Record<string, number>>
  /** The project's swatches its colours are of, by the name of the number. */
  swatches?: Readonly<Record<string, string>>
}

/** One that is on or off, said as a number like the others. */
export const isSwitch = (x: Param): boolean => x.min === 0 && x.max === 1 && x.step === 1
/** What every effect of a picture has besides its own: how much of it there is. */
export const STRENGTH: Param = p('strength', 0, 100, 100, 1, '%')
const ALL = new Map<EffectKind, readonly Param[]>(EFFECT_KINDS.map((k) => [k, EFFECTS[k].for === 'video' ? [...EFFECTS[k].params, STRENGTH] : EFFECTS[k].params]))
export const paramsOf = (kind: EffectKind): readonly Param[] => ALL.get(kind)!
export const paramOf = (kind: EffectKind, id: string): Param | undefined => ALL.get(kind)!.find((x) => x.id === id)
export const valueOf = (e: Effect, id: string): number => e.values[id] ?? paramOf(e.kind, id)?.default ?? 0

/* ------------------------------- transitions ------------------------------- */

export const TRANSITIONS = ['dissolve', 'black', 'white', 'wipe', 'iris', 'push', 'slide', 'zoom', 'spin', 'blur', 'whip', 'clock', 'blinds', 'burn', 'glitch', 'flash'] as const
export type TransitionKind = (typeof TRANSITIONS)[number]
export const SIDES = ['left', 'right', 'up', 'down'] as const
export type Side = (typeof SIDES)[number]
/** The ones that go somewhere. */
export const DIRECTED: readonly TransitionKind[] = ['wipe', 'push', 'slide', 'whip', 'blinds']

/**
 * How a clip comes in, over its first frames, or goes out, over its last. Coming
 * in right after another on its track, it is a passage from that one to this: the
 * other goes on under it for as long, on the frames its source has left.
 */
export interface Transition {
  kind: TransitionKind
  duration: number
  /** Which way it goes. */
  side: Side
}

/* ---------------------------------- masks ---------------------------------- */

/** A point of an outline drawn by hand, from the mask's own middle, and its two handles from the point. */
export interface MaskPoint {
  x: number
  y: number
  inX: number
  inY: number
  outX: number
  outY: number
}
export const MOST_POINTS = 200

/** The part of a picture that shows: in pixels of the picture, from its middle. */
export interface Mask {
  shape: 'rect' | 'ellipse' | 'path'
  /** Of a path: at least three, and it is closed. Its size is theirs, and `width` and `height` say nothing. */
  points?: readonly MaskPoint[]
  x: number
  y: number
  width: number
  height: number
  radius: number
  feather: number
  inverted: boolean
}

/** Shown only where the clip over it is, or where it is not; that one is not seen itself. */
export type Matte = 'alpha' | 'inverted'

/* --------------------------------- graphics --------------------------------- */

export const TEXT_MOVES = ['none', 'fade', 'rise', 'drop', 'grow', 'slide', 'type', 'blur', 'wave'] as const
export type TextMove = (typeof TEXT_MOVES)[number]
export const TEXT_UNITS = ['all', 'line', 'word', 'letter'] as const
export type TextUnit = (typeof TEXT_UNITS)[number]

/** Words, drawn at every frame: they stay words, and stay sharp at any size. */
export const TEXT_CASES = ['none', 'upper', 'lower', 'title', 'smallCaps', 'allSmallCaps'] as const
export interface TextSetting {
  case?: (typeof TEXT_CASES)[number]
  /** The face's own features, by tag. */
  features?: Readonly<Record<string, number>>
  scaleX?: number
  language?: string
}
export const TEXT_ROLLS = ['up', 'down', 'left', 'right'] as const
export type TextRoll = (typeof TEXT_ROLLS)[number]

export interface TextGraphic {
  type: 'text'
  text: string
  font: string
  size: number
  weight: number
  italic: boolean
  align: 'left' | 'center' | 'right'
  /** Of the size. */
  leading: number
  /** Thousandths of the size. */
  tracking: number
  color: string
  /** An outline round the letters. */
  stroke: { color: string; width: number } | null
  /** What they are written on. */
  box: { color: string; opacity: number; padding: number; radius: number } | null
  /** Wrapped at so many pixels; 0 lets a line be as long as it is. */
  wrap: number
  /** What the text engine is asked besides. */
  set?: TextSetting
  swatches?: SwatchLinks
  /** The project's style its writing is of. */
  style?: { kind: 'paragraph' | 'character'; id: string }
  /** It crosses the frame, all of it, in the time it lasts: up for credits, to the left for a crawl. */
  roll?: TextRoll
  /** How the letters come in and go out, a part after another. */
  move: { in: TextMove; out: TextMove; unit: TextUnit; frames: number; stagger: number }
}

export const SHAPES = ['rect', 'ellipse', 'polygon', 'star', 'line', 'arrow'] as const
export type ShapeName = (typeof SHAPES)[number]

export interface ShapeGraphic {
  type: 'shape'
  shape: ShapeName
  width: number
  height: number
  radius: number
  /** Of a polygon or a star. */
  sides: number
  fill: string | null
  stroke: { color: string; width: number } | null
  swatches?: SwatchLinks
  /** The part of the outline that is drawn, from 0 to 100. */
  trimStart: number
  trimEnd: number
}

/** One colour, or two and the way from one to the other, over the whole frame. */
export interface SolidGraphic {
  type: 'solid'
  color: string
  to: string | null
  angle: number
  swatches?: SwatchLinks
}

/** No picture of its own: its effects are done to everything under it. */
export interface AdjustmentGraphic {
  type: 'adjustment'
}

/** Nothing to see: other clips are fixed to it and go where it goes. */
export interface NullGraphic {
  type: 'null'
}

export type Graphic = TextGraphic | ShapeGraphic | SolidGraphic | AdjustmentGraphic | NullGraphic
export type GraphicType = Graphic['type']
export const GRAPHIC_TYPES: readonly GraphicType[] = ['text', 'shape', 'solid', 'adjustment', 'null']

export const DEFAULT_FONT = 'Inter, system-ui, sans-serif'
export const DEFAULT_TEXT: TextGraphic = { type: 'text', text: 'Text', font: DEFAULT_FONT, size: 96, weight: 700, italic: false, align: 'center', leading: 1.15, tracking: 0, color: '#ffffff', stroke: null, box: null, wrap: 0, move: { in: 'none', out: 'none', unit: 'letter', frames: 12, stagger: 2 } }
export const DEFAULT_SHAPE: ShapeGraphic = { type: 'shape', shape: 'rect', width: 480, height: 270, radius: 0, sides: 5, fill: '#ff4d8d', stroke: null, trimStart: 0, trimEnd: 100 }
export const DEFAULT_SOLID: SolidGraphic = { type: 'solid', color: '#101014', to: null, angle: 0 }

/** The numbers of a graphic that change over time, with their ends. */
export const GRAPHIC_PARAMS: Readonly<Record<GraphicType, readonly Param[]>> = {
  text: [p('size', 1, 2000, 96, 1, 'px'), p('tracking', -500, 2000, 0)],
  shape: [p('width', 0, 16384, 480, 1, 'px'), p('height', 0, 16384, 270, 1, 'px'), p('radius', 0, 8192, 0, 1, 'px'), p('trimStart', 0, 100, 0, 1, '%'), p('trimEnd', 0, 100, 100, 1, '%')],
  solid: [p('angle', -3600, 3600, 0, 1, '°')],
  adjustment: [],
  null: [],
}

/* ---------------------------------- colours ---------------------------------- */

export const hexOf = (n: number): string => `#${Math.max(0, Math.min(0xffffff, Math.round(n))).toString(16).padStart(6, '0')}`
export const numberOf = (hex: string): number => parseInt(hex.replace('#', ''), 16) || 0
/** Part of the way from one colour to another, channel by channel. */
export function between(a: number, b: number, t: number): number {
  const at = (shift: number) => {
    const [x, y] = [(a >> shift) & 255, (b >> shift) & 255]
    return Math.max(0, Math.min(255, Math.round(x + (y - x) * t))) << shift
  }
  return at(16) | at(8) | at(0)
}

export type { RasterBlendMode }
