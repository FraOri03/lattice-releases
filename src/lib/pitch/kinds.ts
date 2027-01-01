/**
 * The closed lists behind Pitch's motion, data, frame and control types (after 43).
 * They live apart from model.ts because the first load reads the model (board
 * cards, collaboration) and a constant exported there ships with it even when
 * only the editor reads it. model.ts derives its types from these.
 */
import type { PitchComponentType } from './model.js'

/** A device a picture can sit in. */
export const DEVICE_FRAMES = ['phone', 'tablet', 'laptop', 'browser', 'desktop'] as const

/** How a chart draws its numbers. */
export const CHART_KINDS = ['bar', 'hbar', 'stacked', 'line', 'area', 'donut', 'pie', 'radar', 'waffle'] as const

/** The meter a metric can draw under its value. */
export const METER_KINDS = ['ring', 'bar', 'gauge'] as const

/** How a control shows its options. */
export const CONTROL_STYLES = ['segmented', 'toggle', 'slider', 'cards', 'quiz'] as const

/** A movement played in place, on the component's bar. */
export const EMPHASES = ['pulse', 'heartbeat', 'shake', 'wobble', 'bounce', 'swing', 'spin', 'jelly', 'float', 'flash', 'glow'] as const

/** CSS's curves, then an overshoot, a spring, a bounce and an elastic snap. */
export const EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'back-out', 'spring', 'bounce', 'elastic'] as const

/** How an entering component arrives when the step plays; played backwards, how one leaves. */
export const ENTRANCES = [
  'fade', 'rise', 'drop', 'slide-left', 'slide-right', 'scale', 'zoom', 'pop', 'blur', 'flip', 'spin',
  'wipe-left', 'wipe-right', 'wipe-up', 'wipe-down', 'iris', 'none',
] as const

/** How a scene replaces the one before it. */
export const SCENE_TRANSITIONS = ['none', 'fade', 'dissolve', 'slide', 'cover', 'scale', 'zoom', 'flip', 'wipe', 'iris'] as const

/**
 * The fields a step's `props` may set on a component of each type, by their
 * own names (after 43): a chart's numbers, a metric's value, the picture a
 * gallery shows, the open panel or note, a picture's zoom. A map's camera
 * stop and markers keep their own path (43.10).
 */
export const STEP_FIELDS: Partial<Record<PitchComponentType, readonly string[]>> = {
  chart: ['data', 'highlight', 'title'],
  metric: ['value'],
  gallery: ['index'],
  panels: ['open'],
  hotspot: ['shown'],
  image: ['zoom', 'focal'],
}
