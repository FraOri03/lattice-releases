import { EASES, sorted, type EaseName } from './animate.js'
import { EFFECTS, effectSpec, paramOf, type Effect, type EffectKind, type TextGraphic } from './look.js'
import { withMotion, type MotionName } from './presets.js'
import { keysOf, propertyOf, withKeys } from './properties.js'
import { fpsOf } from './time.js'
import type { ClipDomain, SequenceDomain } from './types.js'

/**
 * The library of effects made ready (30.8): looks for a colourist, and effects
 * and movements for who animates. Each is a few of the effects there are, with
 * their numbers, and keys where something moves: put on a clip they are its own,
 * to be changed after like any others.
 *
 * Lengths are for a frame 1920 by 1080, and are made as large as the sequence is.
 */

type Values = Readonly<Record<string, number>>
/** `linearWipe.shown` of the effects it brings, or a property of the clip; `points` go from 0 to 1 of the time it takes. */
interface Move {
  of: string
  when: 'in' | 'out' | 'whole'
  points: readonly (readonly [at: number, v: number, ease?: EaseName])[]
  seconds?: number
}
export interface Preset {
  /** A colour grade: a clip has one, and another takes its place. */
  grade?: true
  /** Done before what is on the clip already: a correction comes before the look. */
  first?: true
  effects?: readonly (readonly [kind: EffectKind, values?: Values])[]
  moves?: readonly Move[]
  motion?: readonly MotionName[]
  /** How the letters of a title come and go. */
  letters?: Partial<TextGraphic['move']>
}

const look = (...effects: NonNullable<Preset['effects']>): Preset => ({ grade: true, effects })
const fix = (...effects: NonNullable<Preset['effects']>): Preset => ({ first: true, effects })
const fx = (...effects: NonNullable<Preset['effects']>): Preset => ({ effects })
const into = (of: string, from: number, to: number, seconds = 0.8, ease: EaseName = 'swiftOut'): Move => ({ of, when: 'in', seconds, points: [[0, from, ease], [1, to]] })
const out = (of: string, from: number, to: number, seconds = 0.8, ease: EaseName = 'easeIn'): Move => ({ of, when: 'out', seconds, points: [[0, from, ease], [1, to]] })
/** A curve said whole: what comes out at 0, 25, 50, 75 and 100. */
const curve = (m?: readonly number[], r?: readonly number[], g?: readonly number[], b?: readonly number[]): Values =>
  Object.fromEntries([['m', m], ['r', r], ['g', g], ['b', b]].flatMap(([k, y]) => ((y as readonly number[]) ?? []).map((v, i) => [`${k as string}${i}`, v])))

const GOLD = { dark: 0x3a1c06, midtone: 0xc98a2a, light: 0xfff3c4 }

export const LIBRARY = {
  looks: {
    tealOrange: look(['splitTone', { dark: 0x0f6f80, light: 0xf08a3c, amount: 62 }], ['curves', curve([1, 22, 50, 79, 99])], ['colour', { vibrance: 12 }]),
    blockbuster: look(['logWheels', { shadow: 0x707f8c, midtone: 0x867f78, highlight: 0x8e8270 }], ['colour', { contrast: 14, saturation: 8 }], ['clarity', { amount: 25 }], ['vignette', { amount: 28, size: 62 }]),
    goldenHour: look(['colour', { exposure: 0.25, temperature: 34, highlights: -10, shadows: 10, vibrance: 14 }], ['splitTone', { dark: 0x70405a, light: 0xffb648, amount: 40 }], ['halation', { color: 0xffa050, threshold: 70, intensity: 45, radius: 50 }]),
    sunset: look(['colour', { temperature: 26, tint: 14, saturation: 12 }], ['splitTone', { dark: 0x5a2a80, light: 0xff7a3a, amount: 58 }], ['curves', curve([3, 24, 49, 75, 97])]),
    moonlight: look(['colour', { exposure: -2.6, contrast: 6, temperature: -34, saturation: -42 }], ['splitTone', { dark: 0x123a70, light: 0x8ab8f0, amount: 55 }], ['vignette', { amount: 40, size: 50 }]),
    coldThriller: look(['colour', { temperature: -20, saturation: -26, contrast: 16 }], ['curves', curve([0, 19, 46, 74, 97], undefined, undefined, [6, 29, 53, 77, 98])]),
    nordic: look(['colour', { exposure: 0.2, temperature: -12, saturation: -34, contrast: -6 }], ['film', { density: 12, fade: 34, richness: 6, crosstalk: 14, warmth: -30 }]),
    ice: look(['colour', { temperature: -46, exposure: 0.3, saturation: -12 }], ['splitTone', { dark: 0x204a90, light: 0xd8f4ff, amount: 40 }], ['curves', curve([2, 24, 53, 81, 100])]),
    desert: look(['colour', { temperature: 40, contrast: 12, saturation: -6 }], ['hueMixer', { blueSat: -55, cyanSat: -45, greenHue: -40, yellowSat: 18 }], ['curves', curve([4, 26, 54, 80, 98])]),
    neonNight: look(['colour', { contrast: 18, vibrance: 34 }], ['splitTone', { dark: 0x3a1a9a, light: 0xff4ab0, amount: 60 }], ['halation', { color: 0xff3aa0, threshold: 60, radius: 40, intensity: 70 }]),
    cyberpunk: look(['hueMixer', { yellowHue: -60, greenHue: 70, redHue: -30, blueSat: 30, magentaSat: 35 }], ['splitTone', { dark: 0x0a4a90, light: 0xff5ad0, amount: 66, balance: 10 }], ['colour', { contrast: 16 }]),
    digitalGreen: look(['colour', { tint: -32, saturation: -28, contrast: 18 }], ['curves', curve([0, 18, 47, 77, 98], undefined, [3, 28, 54, 78, 99])]),
    forest: look(['hueMixer', { greenHue: 24, greenSat: 14, greenLum: -22, yellowHue: 30, yellowSat: -16, blueSat: -24 }], ['film', { density: 26, fade: 18, warmth: 14 }]),
    autumn: look(['hueMixer', { greenHue: -88, greenSat: 6, yellowHue: -42, yellowSat: 18, redSat: 14 }], ['colour', { temperature: 16 }], ['film', { density: 24, fade: 10, warmth: 24 }]),
    tropical: look(['hueMixer', { cyanSat: 42, cyanLum: 14, blueSat: 26, blueHue: -18, greenSat: 24 }], ['colour', { exposure: 0.25, vibrance: 26, contrast: 6 }]),
    pastel: look(['curves', curve([13, 35, 57, 79, 97])], ['colour', { saturation: -22, vibrance: 12, exposure: 0.2 }], ['splitTone', { dark: 0x9a80c0, light: 0xffd8c0, amount: 30 }]),
    romance: look(['colour', { temperature: 12, tint: 12, highlights: -12, saturation: -6 }], ['splitTone', { dark: 0x704060, light: 0xffc8b8, amount: 38 }], ['clarity', { amount: -30, radius: 24 }]),
    wasteland: look(['bleach', { amount: 48 }], ['colour', { temperature: 20, tint: -10, saturation: -20, contrast: 12 }], ['grain', { amount: 10 }]),
    candlelight: look(['colour', { exposure: -0.75, temperature: 58, tint: 6, highlights: 10 }], ['curves', curve([0, 19, 46, 77, 100])], ['vignette', { amount: 48, size: 42 }]),
    storm: look(['colour', { exposure: -0.75, saturation: -36, temperature: -16, contrast: 20 }], ['clarity', { amount: 55, radius: 40 }], ['graduated', { color: 0x40506a, exposure: -1.7 }]),
  },
  film: {
    cinemaNegative: look(['film', { density: 34, fade: 12, richness: 36, crosstalk: 24, warmth: 12 }], ['halation', { intensity: 45, threshold: 72, radius: 22 }], ['grain', { amount: 7, size: 1.6 }]),
    warmPrint: look(['film', { density: 48, fade: 6, richness: 44, crosstalk: 18, warmth: 44 }], ['curves', curve(undefined, undefined, undefined, [5, 25, 46, 71, 93])], ['grain', { amount: 6 }]),
    coolPrint: look(['film', { density: 46, fade: 8, richness: 30, crosstalk: 22, warmth: -34 }], ['grain', { amount: 6 }]),
    chrome: look(['film', { density: 62, fade: 0, richness: 74, crosstalk: 4, warmth: 8 }], ['colour', { saturation: 14 }]),
    faded: look(['film', { density: 14, fade: 78, richness: 0, crosstalk: 34, warmth: 20 }], ['colour', { saturation: -18 }], ['grain', { amount: 9 }]),
    instant: look(['curves', curve([12, 31, 54, 77, 94], undefined, undefined, [15, 33, 52, 70, 86])], ['colour', { saturation: -14, tint: -6 }], ['vignette', { amount: 26, size: 64 }]),
    highSpeed: look(['film', { density: 40, fade: 24, richness: 14, crosstalk: 40, warmth: 6 }], ['halation', { intensity: 110, threshold: 62, radius: 26 }], ['grain', { amount: 22, size: 2 }]),
    crossProcess: look(['curves', curve(undefined, [0, 17, 52, 86, 100], [0, 22, 53, 82, 100], [18, 35, 50, 65, 80])], ['colour', { contrast: 10, saturation: 16 }]),
    bleachBypass: look(['bleach', { amount: 86 }], ['grain', { amount: 11 }]),
    threeStrip: look(['channels', { rr: 142, rg: -28, rb: -14, gr: -20, gg: 136, gb: -16, br: -18, bg: -28, bb: 146 }], ['film', { density: 26, fade: 4, richness: 48, crosstalk: 0, warmth: 16 }]),
    expired: look(['curves', curve([10, 30, 52, 76, 96], [10, 30, 55, 80, 99], undefined, [22, 34, 48, 66, 84])], ['colour', { tint: 18 }], ['leak', { intensity: 26, speed: 0.2 }], ['grain', { amount: 18, size: 2.2 }]),
  },
  mono: {
    neutralMono: look(['blackWhite']),
    contrastMono: look(['blackWhite', { red: 40, green: 50, blue: 10 }], ['curves', curve([0, 14, 50, 88, 100])]),
    softMono: look(['blackWhite', { red: 34, green: 54, blue: 12 }], ['curves', curve([9, 32, 56, 79, 95])]),
    darkSky: look(['blackWhite', { red: 128, green: 10, blue: -38 }], ['curves', curve([0, 20, 50, 80, 100])]),
    noir: look(['blackWhite', { red: 44, green: 46, blue: 10 }], ['curves', curve([0, 8, 38, 82, 100])], ['vignette', { amount: 62, size: 42 }], ['grain', { amount: 16, size: 1.8 }]),
    silver: look(['blackWhite'], ['clarity', { amount: 80, radius: 26 }], ['curves', curve([2, 22, 52, 82, 100])]),
    sepia: look(['tritone', { dark: 0x1c1008, midtone: 0x94704a, light: 0xf8ecd4 }]),
    cyanotype: look(['tritone', { dark: 0x04142e, midtone: 0x2a6a9c, light: 0xf0f6f4 }]),
    selenium: look(['tritone', { dark: 0x120c16, midtone: 0x7a7080, light: 0xf6f2f0 }]),
    infrared: look(['channels', { rr: -30, rg: 170, rb: -40, gr: 30, gg: 90, gb: -20, br: 30, bg: 80, bb: -10 }], ['blackWhite', { red: 50, green: 45, blue: 5 }], ['glow', { radius: 40, threshold: 62, intensity: 55 }]),
  },
  correct: {
    fromLog: fix(['curves', curve([0, 7, 42, 86, 100])], ['colour', { saturation: 48 }]),
    brighter: fix(['colour', { exposure: 1.05, highlights: -22, shadows: 14 }]),
    punch: fix(['colour', { contrast: 20, vibrance: 16 }], ['clarity', { amount: 24 }]),
    warmer: fix(['colour', { temperature: 22, tint: 3 }]),
    cooler: fix(['colour', { temperature: -22, tint: -2 }]),
    openShadows: fix(['colour', { shadows: 48, contrast: -4 }]),
    heldHighlights: fix(['colour', { highlights: -80 }]),
    neonTubes: fix(['colour', { tint: 26, temperature: 6 }]),
    deepSky: fix(['qualifier', { color: 0x4a90d8, tolerance: 34, satLow: 12, softness: 34, saturation: 32, exposure: -1.15 }]),
    lushGreens: fix(['qualifier', { color: 0x6aa840, tolerance: 38, satLow: 12, softness: 30, hue: 8, saturation: 26, exposure: -0.25 }]),
    softSkin: fix(['smooth', { radius: 7, threshold: 16, strength: 70 }], ['qualifier', { color: 0xd89a78, tolerance: 16, satLow: 14, satHigh: 72, softness: 26, exposure: 0.25, saturation: -4 }]),
    haze: fix(['levels', { black: 22, white: 244 }], ['clarity', { amount: 62, radius: 60 }]),
    broadcast: fix(['levels', { outBlack: 16, outWhite: 235 }]),
  },
  light: {
    softGlow: fx(['glow', { radius: 60, threshold: 45, intensity: 55 }]),
    dream: fx(['glow', { radius: 90, threshold: 25, intensity: 70 }], ['clarity', { amount: -45, radius: 30 }], ['colour', { exposure: -0.3, saturation: 8 }]),
    halo: fx(['halation', { intensity: 180, threshold: 60, radius: 36 }]),
    anamorphic: fx(['streaks', { intensity: 170 }], ['letterbox', { ratio: 2.39 }]),
    sunRays: fx(['rays', { centreX: 22, centreY: 4, intensity: 190, threshold: 48 }]),
    sunFlare: fx(['flare', { centreX: 78, centreY: 18, size: 60 }], ['colour', { temperature: 10 }]),
    warmLeak: fx(['leak']),
    violetLeak: fx(['leak', { color: 0x7a3aff, second: 0xff3a9a, intensity: 80 }]),
    neon: fx(['glow', { radius: 24, threshold: 48, intensity: 120 }], ['colour', { saturation: 40 }]),
    spotlight: fx(['vignette', { amount: 92, size: 24, softness: 40 }]),
  },
  focus: {
    miniature: fx(['tiltShift', { radius: 26, size: 16, softness: 34, position: 56 }], ['colour', { saturation: 26, contrast: 10 }]),
    bokeh: fx(['lensBlur', { radius: 26, highlights: 80 }]),
    backdrop: fx(['blur', { radius: 32 }], ['colour', { exposure: -1.45 }]),
    softFocus: fx(['blur', { radius: 9, strength: 45 }], ['glow', { radius: 34, threshold: 50, intensity: 30 }]),
    rush: fx(['zoomBlur', { amount: 34, strength: 75 }], ['lens', { amount: 14, fringe: 40 }]),
    carousel: fx(['radialBlur', { amount: 20 }]),
    streak: fx(['directionalBlur', { length: 140 }]),
    crisp: fx(['sharpen', { amount: 90 }], ['clarity', { amount: 28, radius: 14 }]),
  },
  camera: {
    cinemaBars: fx(['letterbox']),
    handheld: fx(['wiggle', { amount: 14, turn: 0.5, speed: 1.2, zoom: 5 }]),
    earthquake: fx(['wiggle', { amount: 60, turn: 2.5, speed: 11, zoom: 14 }], ['split', { amount: 4 }]),
    fisheye: fx(['lens', { amount: 90, fringe: 34 }], ['vignette', { amount: 44, size: 60 }]),
    cheapLens: fx(['lens', { amount: 22, fringe: 90 }], ['vignette', { amount: 36, size: 56 }]),
    underwater: fx(['wave', { height: 9, length: 420, speed: 0.35 }], ['colour', { temperature: -44, tint: -16, contrast: -10 }], ['rays', { centreX: 50, centreY: -10, intensity: 120, color: 0xb8f4ff }]),
    heatHaze: { effects: [['turbulence', { amount: 9, size: 46 }], ['colour', { temperature: 10 }]], moves: [{ of: 'turbulence.evolution', when: 'whole', points: [[0, 0, 'linear'], [1, 12]] }] },
    tinyPlanet: fx(['polar']),
    leaning: fx(['tilt', { tiltY: 28, tiltX: 6, depth: 55 }]),
    fourWay: fx(['mirror', { angle: 0 }], ['mirror', { angle: 90 }]),
    videoWall: fx(['tile', { count: 3, mirrored: 0 }]),
  },
  retro: {
    videotape: fx(['colour', { saturation: -16, contrast: -8, exposure: 0.15 }], ['split', { amount: 5 }], ['glitch', { amount: 16, size: 6, split: 3, chance: 10, speed: 24 }], ['directionalBlur', { length: 7 }], ['scanlines', { amount: 18, size: 3, curve: 0 }], ['grain', { amount: 16, size: 2 }]),
    tube: fx(['scanlines', { amount: 62, size: 5, curve: 34 }], ['glow', { radius: 20, threshold: 40, intensity: 60 }]),
    badSignal: fx(['glitch', { amount: 60, chance: 18, speed: 8 }]),
    brokenSignal: fx(['glitch', { amount: 260, size: 70, split: 22, chance: 55, speed: 14 }], ['posterize', { steps: 9 }]),
    homeMovie: fx(['film', { density: 20, fade: 40, richness: 20, crosstalk: 40, warmth: 60 }], ['flicker', { amount: 14 }], ['dust', { amount: 34, scratches: 26 }], ['grain', { amount: 20, size: 2.4 }], ['wiggle', { amount: 5, turn: 0.1, speed: 9, zoom: 2 }], ['vignette', { amount: 52, size: 50 }]),
    silentFilm: fx(['tritone', { dark: 0x0c0a08, midtone: 0x7c766a, light: 0xf2ece0 }], ['curves', curve([0, 16, 50, 84, 100])], ['flicker', { amount: 34, speed: 12 }], ['dust', { amount: 60, scratches: 60, size: 2.4 }], ['vignette', { amount: 78, size: 44 }]),
    securityCam: fx(['blackWhite', { red: 20, green: 76, blue: 4 }], ['curves', curve([6, 26, 52, 82, 100], undefined, [2, 28, 55, 79, 100])], ['lens', { amount: 34, fringe: 0 }], ['scanlines', { amount: 26, size: 4, curve: 0 }], ['grain', { amount: 24 }]),
    pocketConsole: fx(['pixelate', { size: 10 }], ['blackWhite'], ['posterize', { steps: 4 }], ['tritone', { dark: 0x0f380f, midtone: 0x5c8c2a, light: 0x9bbc0f }]),
    arcade: fx(['pixelate', { size: 8 }], ['posterize', { steps: 6 }], ['colour', { saturation: 34 }]),
    newspaper: fx(['halftone', { size: 9 }]),
    colourPrint: fx(['halftone', { size: 11, colour: 100, angle: 30 }], ['colour', { saturation: 26 }]),
  },
  stylise: {
    comic: fx(['smooth', { radius: 9, threshold: 40 }], ['posterize', { steps: 6 }], ['clarity', { amount: 80, radius: 6 }], ['colour', { saturation: 40, contrast: 10 }]),
    oil: fx(['paint', { radius: 11 }], ['colour', { saturation: 18 }]),
    pencil: fx(['edges', { dark: 0xf6f3ec, light: 0x26262c, amount: 170 }]),
    blueprint: fx(['edges', { dark: 0x0e3a78, light: 0xe8f4ff, amount: 200 }]),
    glowingLines: fx(['edges', { dark: 0x050010, light: 0x38f0ff, amount: 230 }], ['glow', { radius: 22, threshold: 20, intensity: 180 }]),
    popArt: fx(['posterize', { steps: 4 }], ['tritone', { dark: 0x2a0a8a, midtone: 0xff2a78, light: 0xffe63a }]),
    violetDuotone: fx(['tint', { dark: 0x2a0a5e, light: 0xffc2a8 }]),
    limeDuotone: fx(['tint', { dark: 0x0b2a3c, light: 0xd4ff4a }]),
    thermal: fx(['tritone', { dark: 0x140a6a, midtone: 0xe02a5a, light: 0xfff36a }], ['blur', { radius: 3 }]),
    xRay: fx(['invert'], ['blackWhite'], ['tritone', { dark: 0x02060e, midtone: 0x3a6a8c, light: 0xecfaff }]),
    stamp: fx(['threshold', { dark: 0x141416, light: 0xf6f2e8, softness: 3 }]),
    kaleido: { effects: [['kaleidoscope', { sides: 8 }]], moves: [{ of: 'kaleidoscope.angle', when: 'whole', points: [[0, 0, 'linear'], [1, 90]] }] },
    sticker: fx(['stroke', { width: 12 }], ['shadow', { distance: 10, blur: 9, opacity: 45 }]),
    flatShadow: fx(['longShadow']),
  },
  reveal: {
    wipeIn: { effects: [['linearWipe', { softness: 14 }]], moves: [into('linearWipe.shown', 0, 100)] },
    wipeOut: { effects: [['linearWipe', { softness: 14 }]], moves: [out('linearWipe.shown', 100, 0)] },
    clockIn: { effects: [['radialWipe']], moves: [into('radialWipe.shown', 0, 100, 1, 'easeInOut')] },
    blindsIn: { effects: [['blinds']], moves: [into('blinds.shown', 0, 100, 0.8, 'easeInOut')] },
    burnIn: { effects: [['burn']], moves: [into('burn.shown', 0, 100, 1.4, 'easeInOut')] },
    burnOut: { effects: [['burn']], moves: [out('burn.shown', 100, 0, 1.4, 'easeInOut')] },
    focusIn: { effects: [['lensBlur', { radius: 0 }]], moves: [into('lensBlur.radius', 60, 0, 1)], motion: ['fadeIn'] },
    focusOut: { effects: [['lensBlur', { radius: 0 }]], moves: [out('lensBlur.radius', 0, 60, 1)], motion: ['fadeOut'] },
    glitchIn: { effects: [['glitch', { size: 60, split: 14, speed: 20, chance: 0 }]], moves: [into('glitch.chance', 90, 0, 0.7, 'linear'), into('glitch.amount', 500, 0, 0.7, 'linear'), into('glitch.split', 40, 0, 0.7, 'linear')] },
    glitchOut: { effects: [['glitch', { size: 60, split: 0, speed: 20, chance: 0 }]], moves: [out('glitch.chance', 0, 90, 0.7, 'linear'), out('glitch.amount', 0, 500, 0.7, 'linear'), out('glitch.split', 0, 40, 0.7, 'linear')] },
    pixelsIn: { effects: [['pixelate', { size: 1 }]], moves: [into('pixelate.size', 160, 1, 0.9, 'easeOut')] },
    warpIn: { effects: [['zoomBlur', { amount: 0 }], ['colour']], moves: [into('zoomBlur.amount', 100, 0, 0.7), into('colour.exposure', 2.4, 0, 0.7)] },
    twirlIn: { effects: [['swirl', { amount: 0, radius: 140 }]], moves: [into('swirl.amount', 720, 0, 1.1)], motion: ['fadeIn'] },
    flashIn: { effects: [['colour']], moves: [into('colour.exposure', 4, 0, 0.6, 'easeOut')] },
    doorIn: { effects: [['tilt', { tiltY: 0, depth: 70 }]], moves: [into('tilt.tiltY', -88, 0, 0.9)] },
  },
  motion: {
    documentary: { motion: ['slowZoom', 'pan'] },
    slam: { effects: [['zoomBlur', { amount: 0 }]], moves: [into('zoomBlur.amount', 80, 0, 0.4)], motion: ['popIn'] },
    driveBy: { effects: [['directionalBlur', { length: 0 }]], moves: [into('directionalBlur.length', 300, 0, 0.6)], motion: ['fromLeft'] },
    bounceDown: { motion: ['bounceIn'] },
    spinner: { effects: [['radialBlur', { amount: 0 }]], moves: [into('radialBlur.amount', 60, 0, 0.7)], motion: ['spinIn'] },
    hover: { effects: [['shadow', { distance: 34, blur: 27, opacity: 40, angle: 90 }]], motion: ['float'] },
    heartbeat: { effects: [['glow', { radius: 20, threshold: 50, intensity: 40 }]], motion: ['pulse'] },
    showcase: { effects: [['tilt', { depth: 60 }]], moves: [{ of: 'tilt.tiltY', when: 'whole', points: [[0, -16, 'easeInOut'], [0.5, 16, 'easeInOut'], [1, -16]] }, { of: 'tilt.tiltX', when: 'whole', points: [[0, 6, 'easeInOut'], [1, -6]] }] },
    tremble: { motion: ['shake'] },
  },
  text: {
    riseLetters: { letters: { in: 'rise', out: 'fade', unit: 'letter', frames: 14, stagger: 1.5 } },
    dropWords: { letters: { in: 'drop', out: 'fade', unit: 'word', frames: 14, stagger: 5 } },
    growWords: { letters: { in: 'grow', out: 'grow', unit: 'word', frames: 10, stagger: 4 } },
    slideLines: { letters: { in: 'slide', out: 'slide', unit: 'line', frames: 14, stagger: 5 } },
    blurLetters: { letters: { in: 'blur', out: 'blur', unit: 'letter', frames: 16, stagger: 1.5 } },
    waveLetters: { letters: { in: 'wave', out: 'fade', unit: 'letter', frames: 20, stagger: 2 } },
    typed: { letters: { in: 'type', out: 'none', unit: 'letter', frames: 1, stagger: 2 } },
    trailer: { moves: [{ of: 'g.tracking', when: 'whole', points: [[0, 60, 'linear'], [1, 260]] }], letters: { in: 'blur', out: 'fade', unit: 'all', frames: 24, stagger: 0 }, effects: [['glow', { radius: 40, threshold: 30, intensity: 60 }]] },
    neonSign: { effects: [['shadow', { color: 0xff2a90, distance: 0, blur: 11, opacity: 100 }], ['shadow', { color: 0xff2a90, distance: 0, blur: 47, opacity: 100 }], ['flicker', { amount: 26, speed: 14 }]], letters: { in: 'fade', out: 'fade', unit: 'letter', frames: 4, stagger: 3 } },
    goldTitle: fx(['graduated', { color: 0x6a3a08, angle: 90, position: 55, softness: 8, amount: 40, exposure: -1.9 }], ['tritone', GOLD], ['shadow', { distance: 6, blur: 7 }]),
    outlined: fx(['stroke', { width: 10, color: 0x111114 }], ['stroke', { width: 8 }]),
    glitchTitle: { effects: [['glitch', { amount: 70, size: 26, split: 8, chance: 22, speed: 12 }]], letters: { in: 'type', out: 'none', unit: 'letter', frames: 1, stagger: 1 } },
    posterTitle: fx(['longShadow', { length: 320, opacity: 60, fade: 100 }]),
    burningTitle: { effects: [['burn', { size: 90 }], ['glow', { radius: 26, threshold: 20, intensity: 90 }]], moves: [into('burn.shown', 0, 100, 1.5, 'easeInOut')] },
  },
  sound: {
    clearVoice: fx(['lowCut', { freq: 90 }], ['eq', { low: -2, lowFreq: 220, mid: 3, midFreq: 3200, high: 2, highFreq: 9000 }], ['compressor', { threshold: -22, ratio: 3, makeup: 4 }]),
    podcast: fx(['gate', { threshold: -50 }], ['lowCut', { freq: 75 }], ['eq', { low: 3, lowFreq: 130, mid: -2, midFreq: 400, high: 3, highFreq: 8000 }], ['deEsser'], ['compressor', { threshold: -24, ratio: 4, makeup: 6 }]),
    warmVoice: fx(['eq', { low: 4, lowFreq: 160, high: -3, highFreq: 7000 }], ['drive', { amount: 8 }]),
    telephone: fx(['lowCut', { freq: 420 }], ['highCut', { freq: 3200 }], ['drive', { amount: 24 }]),
    oldRadio: fx(['lowCut', { freq: 300 }], ['highCut', { freq: 4200 }], ['eq', { mid: 8, midFreq: 1500, midWidth: 1.4 }], ['drive', { amount: 38 }]),
    megaphone: fx(['lowCut', { freq: 520 }], ['highCut', { freq: 4600 }], ['eq', { mid: 12, midFreq: 1900, midWidth: 2 }], ['drive', { amount: 62 }], ['delay', { mix: 16, time: 120, feedback: 12 }]),
    nextRoom: fx(['highCut', { freq: 520 }], ['reverb', { mix: 28, length: 0.8 }]),
    submerged: fx(['highCut', { freq: 380 }], ['eq', { low: 6, lowFreq: 110 }], ['reverb', { mix: 40, length: 2.6 }]),
    smallRoom: fx(['reverb', { mix: 18, length: 0.5, predelay: 4 }]),
    concertHall: fx(['reverb', { mix: 34, length: 2.6, predelay: 28 }]),
    cathedral: fx(['reverb', { mix: 52, length: 6, predelay: 46 }]),
    slapback: fx(['delay', { mix: 30, time: 110, feedback: 10 }]),
    farEcho: fx(['delay', { mix: 36, time: 520, feedback: 55 }], ['reverb', { mix: 24, length: 3 }]),
    deepBass: fx(['eq', { low: 8, lowFreq: 80 }], ['compressor', { threshold: -16, ratio: 3, makeup: 1 }]),
    air: fx(['eq', { high: 6, highFreq: 11000 }]),
    hissCut: fx(['highCut', { freq: 9000 }], ['gate', { threshold: -52, reduction: 18 }]),
    loud: fx(['compressor', { threshold: -28, ratio: 6, attack: 4, release: 90, makeup: 9 }]),
  },
} as const satisfies Record<string, Record<string, Preset>>

export type PresetGroup = keyof typeof LIBRARY
export type PresetName = { [G in PresetGroup]: keyof (typeof LIBRARY)[G] }[PresetGroup]
export const PRESET_GROUPS = Object.keys(LIBRARY) as readonly PresetGroup[]
export const presetsOf = (group: PresetGroup): PresetName[] => Object.keys(LIBRARY[group]) as PresetName[]

const FLAT = new Map<string, { preset: Preset; group: PresetGroup }>(PRESET_GROUPS.flatMap((group) => Object.entries(LIBRARY[group] as Record<string, Preset>).map(([name, preset]) => [name, { preset, group }] as const)))
export const presetNamed = (name: string): { preset: Preset; group: PresetGroup } | undefined => FLAT.get(name)

/** What a preset can be put on: `text` is a title and nothing else. */
export type Aim = 'video' | 'audio' | 'text'
export const aimOf = (p: Preset): Aim => (p.letters || p.moves?.some((m) => m.of.startsWith('g.')) ? 'text' : p.effects?.length && EFFECTS[p.effects[0][0]].for === 'audio' ? 'audio' : 'video')
export const takes = (d: ClipDomain, aim: Aim, track: 'video' | 'audio'): boolean => (aim === 'audio' ? track === 'audio' : track === 'video' && (aim === 'video' || (d.source.kind === 'graphic' && d.source.graphic.type === 'text')))

type Frame = Pick<SequenceDomain, 'width' | 'height' | 'rate'>
const scaleFor = (s: Pick<SequenceDomain, 'width' | 'height'>): number => Math.min(s.width / 1920, s.height / 1080) || 1

/** Numbers said for a frame 1920 by 1080, for this one; `by` the other way round, to keep them. */
export function sizedValues(kind: EffectKind, values: Values, k: number): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).flatMap(([id, v]) => {
      const p = paramOf(kind, id)
      return p ? [[id, p.unit === 'px' ? Math.min(p.max, Math.max(p.min, Math.round(v * k * 100) / 100)) : v]] : []
    }),
  )
}
export const kept = (e: Effect, s: Pick<SequenceDomain, 'width' | 'height'>): [EffectKind, Record<string, number>] => [e.kind, sizedValues(e.kind, e.values, 1 / scaleFor(s))]

/** A clip with a preset put on it. `name`: what its effects say they came with, when it is a grade. */
export function withPreset(d: ClipDomain, preset: Preset, name: string, s: Frame, id: () => string): ClipDomain {
  const k = scaleFor(s)
  const made = (preset.effects ?? []).map(([kind, values = {}]): Effect => ({ id: id(), kind, on: true, ...(preset.grade ? { look: name } : {}), values: sizedValues(kind, values, k) }))
  const was = preset.grade ? (d.effects ?? []).filter((e) => !e.look) : (d.effects ?? [])
  const front = preset.first ? 0 : preset.grade ? gradeAt(d.effects ?? []) : was.length
  let next: ClipDomain = made.length ? { ...d, effects: [...was.slice(0, front), ...made, ...was.slice(front)] } : d
  if (preset.letters && next.source.kind === 'graphic' && next.source.graphic.type === 'text') {
    const { graphic } = next.source
    next = { ...next, source: { kind: 'graphic', graphic: { ...graphic, move: { ...graphic.move, ...preset.letters } } } }
  }
  for (const m of preset.moves ?? []) {
    const [kind, param] = m.of.split('.')
    const effect = made.find((e) => e.kind === kind)
    const name_ = effect ? `fx.${effect.id}.${param}` : m.of
    const spec = propertyOf(next, name_)
    if (!spec) continue
    const last = d.duration - 1
    const n = m.when === 'whole' ? last : Math.max(1, Math.min(Math.round((m.seconds ?? 0.8) * fpsOf(s.rate)), Math.floor(d.duration / 2)))
    const from = m.when === 'out' ? last - n : 0
    const keys = m.points.map(([at, v, ease]) => ({ at: from + Math.round(at * n), v: Math.min(spec.max, Math.max(spec.min, spec.unit === 'px' ? v * k : v)), ease: EASES[ease ?? 'easeInOut'] }))
    if (new Set(keys.map((q) => q.at)).size === keys.length) next = withKeys(next, name_, sorted([...keysOf(next, name_).filter((q) => q.at < keys[0].at || q.at > keys[keys.length - 1].at), ...keys]))
  }
  for (const m of preset.motion ?? []) next = withMotion(next, m, s, Math.max(2, Math.round(0.6 * fpsOf(s.rate))))
  return next
}

/** Where a grade goes: where the one before it was, or after the corrections at the start and before everything else. */
function gradeAt(list: readonly Effect[]): number {
  const there = list.findIndex((e) => e.look)
  if (there >= 0) return there
  const other = list.findIndex((e) => !['colour', 'grade', 'key'].includes(effectSpec(e.kind).group))
  return other < 0 ? list.length : other
}
