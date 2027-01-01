import type { BrushSettings, Symmetry } from './brush'
import { checkOptions, checkTool, defaultSettings, DEFAULT_OPTIONS, PAINT_TOOLS, type PaintTool, type ToolOptions } from './tools'

/**
 * The painting tools' state (28.5, widened by 28.6): the brush's, the pencil's,
 * the eraser's and each of the other tools' settings, the presets they came
 * from, the few numbers that are a tool's own, the symmetry they paint with, and
 * which one the panels are showing.
 *
 * Tool state, not the document's — an image does not change because the
 * brush did — and kept on this machine between sessions, as the reference
 * editors keep a tool's last settings. Browser storage can be missing or
 * refuse (a private window, a full quota): then the defaults, and nothing
 * breaks.
 */

export type { PaintTool }

export interface BrushToolState {
  brush: BrushSettings
  pencil: BrushSettings
  eraser: BrushSettings
  mixer: BrushSettings
  blur: BrushSettings
  sharpen: BrushSettings
  smudge: BrushSettings
  dodge: BrushSettings
  burn: BrushSettings
  sponge: BrushSettings
  brushPreset: string
  eraserPreset: string
  /** The preset each of the other tools came from, when it came from one. */
  presets: Partial<Record<PaintTool, string>>
  /** The numbers that are a tool's own: blur strength, dodge range, mixer wetness. */
  options: ToolOptions
  symmetry: Symmetry
  /** Segments of radial symmetry. */
  radial: number
  /** The painting tool the panels edit: the last one chosen. */
  target: PaintTool
}

const KEY = 'lattice.forge.brushes.v1'
const SYMMETRIES: readonly Symmetry[] = ['none', 'vertical', 'horizontal', 'both', 'radial']

export function defaultToolState(): BrushToolState {
  return {
    brush: defaultSettings('brush'),
    pencil: defaultSettings('pencil'),
    eraser: defaultSettings('eraser'),
    mixer: defaultSettings('mixer'),
    blur: defaultSettings('blur'),
    sharpen: defaultSettings('sharpen'),
    smudge: defaultSettings('smudge'),
    dodge: defaultSettings('dodge'),
    burn: defaultSettings('burn'),
    sponge: defaultSettings('sponge'),
    brushPreset: 'softGraphite',
    eraserPreset: 'eraser',
    presets: {},
    options: { ...DEFAULT_OPTIONS },
    symmetry: 'none',
    radial: 6,
    target: 'brush',
  }
}

/** The preset a tool's settings came from, by its id: '' when it came from none. */
export function presetIdOf(state: BrushToolState, tool: PaintTool): string {
  return tool === 'brush' ? state.brushPreset : tool === 'eraser' ? state.eraserPreset : (state.presets[tool] ?? '')
}

/** The state with one tool's preset id changed. */
export function withPresetId(state: BrushToolState, tool: PaintTool, id: string): BrushToolState {
  if (tool === 'brush') return { ...state, brushPreset: id }
  if (tool === 'eraser') return { ...state, eraserPreset: id }
  return { ...state, presets: { ...state.presets, [tool]: id } }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** What this machine remembers, every field checked; the defaults for anything missing or wrong. */
export function loadToolState(): BrushToolState {
  const fallback = defaultToolState()
  try {
    const raw = storage()?.getItem(KEY)
    if (!raw) return fallback
    const v = JSON.parse(raw) as Record<string, unknown>
    const tools = Object.fromEntries(PAINT_TOOLS.map((t) => [t, checkTool(v[t], t)])) as Record<PaintTool, BrushSettings>
    const presets: Partial<Record<PaintTool, string>> = {}
    if (v.presets && typeof v.presets === 'object') for (const t of PAINT_TOOLS) if (typeof (v.presets as Record<string, unknown>)[t] === 'string') presets[t] = (v.presets as Record<string, string>)[t]
    return {
      ...tools,
      brushPreset: typeof v.brushPreset === 'string' ? v.brushPreset : fallback.brushPreset,
      eraserPreset: typeof v.eraserPreset === 'string' ? v.eraserPreset : fallback.eraserPreset,
      presets,
      options: checkOptions(v.options),
      symmetry: SYMMETRIES.includes(v.symmetry as Symmetry) ? (v.symmetry as Symmetry) : 'none',
      radial: typeof v.radial === 'number' && Number.isFinite(v.radial) ? Math.min(32, Math.max(2, Math.round(v.radial))) : 6,
      target: PAINT_TOOLS.includes(v.target as PaintTool) ? (v.target as PaintTool) : 'brush',
    }
  } catch {
    return fallback
  }
}

export function saveToolState(state: BrushToolState): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(state))
  } catch {
    // remembered for this session only
  }
}

