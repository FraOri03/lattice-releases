import { SAFE_NAMES, type SafeName } from '../model/safe'
import { TIME_FORMATS, type TimeFormat } from '../model/time'

/** How this person likes to work, on this device: none of it is the project's. */
export interface FluxPreferences {
  snapping: boolean
  /** A picture and its sound are chosen, trimmed and moved together. */
  linked: boolean
  timeFormat: TimeFormat
  quality: Quality
  loop: boolean
  /** The monitors show a film by its proxy where there is one, at less than full quality. */
  proxies: boolean
  /** One is made of a large film when it comes in. */
  makeProxies: boolean
  /** What is hard to draw is drawn ahead while nothing else is done. */
  renderAhead: boolean
  /** Clips show pictures of themselves on the timeline. */
  thumbnails: boolean
  /** A moment of the sound is heard as the playhead goes over it. */
  scrubSound: boolean
  /** What of the frame is sure to be seen, drawn over it: for the shape it has, or for one place. */
  safe: 'off' | 'auto' | SafeName
}

/** How much of the picture is drawn while it plays: of its sides, not of its area. */
export const QUALITIES = ['full', 'half', 'quarter'] as const
export type Quality = (typeof QUALITIES)[number]
export const PART: Readonly<Record<Quality, number>> = { full: 1, half: 0.5, quarter: 0.25 }

const KEY = 'lattice.creative.flux.preferences'
const DEFAULTS: FluxPreferences = { snapping: true, linked: true, timeFormat: 'timecode', quality: 'half', loop: false, proxies: true, makeProxies: true, renderAhead: true, thumbnails: true, scrubSound: true, safe: 'off' }

export function readPreferences(): FluxPreferences {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Record<keyof FluxPreferences, unknown>>
    return {
      snapping: raw.snapping !== false,
      linked: raw.linked !== false,
      timeFormat: TIME_FORMATS.find((f) => f === raw.timeFormat) ?? DEFAULTS.timeFormat,
      quality: QUALITIES.find((q) => q === raw.quality) ?? DEFAULTS.quality,
      loop: raw.loop === true,
      proxies: raw.proxies !== false,
      makeProxies: raw.makeProxies !== false,
      renderAhead: raw.renderAhead !== false,
      thumbnails: raw.thumbnails !== false,
      scrubSound: raw.scrubSound !== false,
      safe: raw.safe === 'auto' ? 'auto' : (SAFE_NAMES.find((n) => n === raw.safe) ?? 'off'),
    }
  } catch {
    return DEFAULTS
  }
}

/** How tall somebody has made a track's row, in pixels. Like the zoom, it is of whoever looks and not of the project. */
export const [LEAST_ROW, MOST_ROW] = [28, 220]
const HEIGHTS = 'lattice.creative.flux.heights'
/** Of how many tracks it is remembered: the last ones changed. */
const REMEMBERED = 300

export function readHeights(): Readonly<Record<string, number>> {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(HEIGHTS) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).flatMap(([id, h]) => (typeof h === 'number' && h >= LEAST_ROW && h <= MOST_ROW ? [[id, h]] : [])))
  } catch {
    return {}
  }
}

export function writeHeights(heights: Readonly<Record<string, number>>): void {
  try {
    globalThis.localStorage?.setItem(HEIGHTS, JSON.stringify(Object.fromEntries(Object.entries(heights).slice(-REMEMBERED))))
  } catch {
    // they last as long as the page
  }
}

export function writePreferences(p: FluxPreferences): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(p))
  } catch {
    // a browser that keeps nothing: they last as long as the page
  }
}
