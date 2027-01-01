import { builtInPreset, checkBrush, DEFAULT_BRUSH, type BrushSettings } from './brush'

/**
 * The painting tools (28.6) — every one of them the 28.5 stroke engine with a
 * different thing done at each stamp, never a stroke system of its own:
 *
 * | tool | what a stamp does to the layer under it |
 * |---|---|
 * | brush | lays down the colour, with the engine's whole model |
 * | pencil | the same, hard-edged: a pixel is in the stroke or it is not |
 * | eraser | takes alpha away |
 * | mixer | lays down colour from a reservoir that picks up what is under it |
 * | blur, sharpen | moves the pixels towards (or away from) their blurred selves |
 * | smudge | drags what was under the last stamp along with it |
 * | dodge, burn | lightens, darkens — in stops, weighted by shadows, midtones or highlights |
 * | sponge | saturates or desaturates |
 *
 * Each has its own settings, remembered like the brush's (`toolState.ts`), and
 * the few numbers that are the tool's own — a blur's strength, a dodge's range —
 * are `ToolOptions`.
 */

export type PaintTool = 'brush' | 'pencil' | 'eraser' | 'mixer' | 'blur' | 'sharpen' | 'smudge' | 'dodge' | 'burn' | 'sponge'

export const PAINT_TOOLS: readonly PaintTool[] = ['brush', 'pencil', 'eraser', 'mixer', 'blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge']

/** The tools that change what is on the layer instead of laying colour on it: they need pixels to change. */
export const MODIFYING_TOOLS: readonly PaintTool[] = ['blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge', 'mixer']

export type ToneRange = 'shadows' | 'midtones' | 'highlights'
export const TONE_RANGES: readonly ToneRange[] = ['shadows', 'midtones', 'highlights']

export interface ToolOptions {
  /** Blur and sharpen: how far the pixels move, 0..1. Smudge: how much of what it carries it keeps from stamp to stamp. */
  strength: number
  /** Dodge and burn: which tones they work on. */
  range: ToneRange
  /** Dodge and burn: 0..1, up to two stops at full weight. */
  exposure: number
  /** Sponge: more colour, or less. */
  sponge: 'saturate' | 'desaturate'
  /** Mixer: how readily the brush picks up what is under it, 0..1. */
  wetness: number
  /** Mixer: how much of its own colour it is topped up with, 0..1. */
  load: number
  /** Mixer: how much of what is under it is mixed into what it lays down, 0..1. */
  mix: number
}

export const DEFAULT_OPTIONS: ToolOptions = { strength: 0.5, range: 'midtones', exposure: 0.5, sponge: 'desaturate', wetness: 0.3, load: 0.5, mix: 0.5 }

const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d)

export function checkOptions(raw: unknown): ToolOptions {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    strength: unit(r.strength, DEFAULT_OPTIONS.strength),
    range: TONE_RANGES.includes(r.range as ToneRange) ? (r.range as ToneRange) : DEFAULT_OPTIONS.range,
    exposure: unit(r.exposure, DEFAULT_OPTIONS.exposure),
    sponge: r.sponge === 'saturate' ? 'saturate' : 'desaturate',
    wetness: unit(r.wetness, DEFAULT_OPTIONS.wetness),
    load: unit(r.load, DEFAULT_OPTIONS.load),
    mix: unit(r.mix, DEFAULT_OPTIONS.mix),
  }
}

/** A tool's own brush when nothing is remembered: a tip fit for what it does. */
export function defaultSettings(tool: PaintTool): BrushSettings {
  const soft = (change: Partial<BrushSettings>, hardness = 0.3): BrushSettings => {
    const b = structuredClone(DEFAULT_BRUSH)
    return { ...b, size: 40, tip: { ...b.tip, hardness }, spacing: 0.08, flow: 0.5, smoothing: 0, dynamics: { ...b.dynamics, size: { control: 'off', min: 0, jitter: 0 } }, ...change }
  }
  switch (tool) {
    case 'brush':
      return structuredClone((builtInPreset('softGraphite') as NonNullable<ReturnType<typeof builtInPreset>>).settings)
    case 'eraser':
      return structuredClone((builtInPreset('eraser') as NonNullable<ReturnType<typeof builtInPreset>>).settings)
    case 'pencil':
      return soft({ size: 4, flow: 1, spacing: 0.1, smoothing: 0.1 }, 1)
    case 'mixer':
      return soft({ size: 48, flow: 0.8 }, 0.4)
    case 'blur':
    case 'sharpen':
      return soft({ size: 50, flow: 0.6 }, 0.4)
    case 'smudge':
      return soft({ size: 40, flow: 0.9, spacing: 0.05 }, 0.5)
    case 'dodge':
    case 'burn':
      return soft({ size: 60, flow: 0.4 }, 0.2)
    case 'sponge':
      return soft({ size: 60, flow: 0.4 }, 0.3)
  }
}

export function checkTool(raw: unknown, tool: PaintTool): BrushSettings {
  return raw ? checkBrush(raw) : defaultSettings(tool)
}
