import { checkBrush, DEFAULT_BRUSH, type BrushSettings } from '../brush/brush'
import { CLONE_SLOTS, emptySlot, type CloneSlot } from './cloneMath'
import type { SampleMode } from './source'

/**
 * The retouching tools' state (28.7), as the owner's "Ritocco e clone" panel
 * lays it out: which tool, its brush, what it samples, whether it clones
 * aligned, whether it works on an empty layer (on by default: the
 * professional workflow, #165), the clone sources, the healing's diffusion,
 * and the settings of the patch, red-eye and fill.
 *
 * Kept on this machine between sessions, except the clone sources: a source
 * is a point in one image, and another image opened tomorrow has no such
 * point.
 */

export type HealKind = 'spot' | 'healing' | 'patch' | 'redEye'

export interface RetouchToolState {
  /** The retouching tool chosen last: what the panel shows. */
  tool: 'clone' | 'heal'
  /** Which of the healing tools the Healing tool is. */
  healKind: HealKind
  clone: BrushSettings
  heal: BrushSettings
  sample: SampleMode
  aligned: boolean
  /** Retouch on a separate, empty layer above, sampling from below. */
  emptyLayer: boolean
  slots: CloneSlot[]
  /** The clone source in use, 0..4. */
  slot: number
  /** The source shown under the brush before a stroke. */
  overlay: boolean
  overlayOpacity: number
  /** 1..7: the width of the band where healed texture fades into the surrounding one. */
  diffusion: number
  patchMode: 'source' | 'destination'
  /** Spot healing's source: a nearby match, or synthesised from around (content-aware). */
  spot: 'proximity' | 'content'
  pupil: number
  darken: number
  /** Content-aware fill's sampling area: how far around the selection it takes content from, px. */
  fillBand: number
  fillOutput: 'current' | 'newLayer'
}

function retouchBrush(): BrushSettings {
  const b = structuredClone(DEFAULT_BRUSH)
  const off = { control: 'off' as const, min: 0, jitter: 0 }
  return { ...b, size: 64, tip: { ...b.tip, hardness: 0.2 }, spacing: 0.1, flow: 1, opacity: 1, smoothing: 0, texture: { kind: 'none', scale: 1, depth: 0 }, dynamics: { ...b.dynamics, size: off } }
}

export function defaultRetouchState(): RetouchToolState {
  return {
    tool: 'clone',
    healKind: 'spot',
    clone: retouchBrush(),
    heal: retouchBrush(),
    sample: 'currentAndBelow',
    aligned: true,
    emptyLayer: true,
    slots: Array.from({ length: CLONE_SLOTS }, emptySlot),
    slot: 0,
    overlay: true,
    overlayOpacity: 0.5,
    diffusion: 3,
    patchMode: 'source',
    spot: 'proximity',
    pupil: 0.5,
    darken: 0.5,
    fillBand: 64,
    fillOutput: 'newLayer',
  }
}

const KEY = 'lattice.forge.retouch.v1'
const KINDS: readonly HealKind[] = ['spot', 'healing', 'patch', 'redEye']
const SAMPLES: readonly SampleMode[] = ['current', 'currentAndBelow', 'all']

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)

export function loadRetouchState(): RetouchToolState {
  const d = defaultRetouchState()
  try {
    const raw = storage()?.getItem(KEY)
    if (!raw) return d
    const v = JSON.parse(raw) as Record<string, unknown>
    return {
      ...d,
      tool: v.tool === 'heal' ? 'heal' : 'clone',
      healKind: KINDS.includes(v.healKind as HealKind) ? (v.healKind as HealKind) : d.healKind,
      clone: v.clone ? checkBrush(v.clone) : d.clone,
      heal: v.heal ? checkBrush(v.heal) : d.heal,
      sample: SAMPLES.includes(v.sample as SampleMode) ? (v.sample as SampleMode) : d.sample,
      aligned: typeof v.aligned === 'boolean' ? v.aligned : d.aligned,
      emptyLayer: typeof v.emptyLayer === 'boolean' ? v.emptyLayer : d.emptyLayer,
      overlay: typeof v.overlay === 'boolean' ? v.overlay : d.overlay,
      overlayOpacity: num(v.overlayOpacity, 0, 1, d.overlayOpacity),
      diffusion: Math.round(num(v.diffusion, 1, 7, d.diffusion)),
      patchMode: v.patchMode === 'destination' ? 'destination' : 'source',
      spot: v.spot === 'content' ? 'content' : 'proximity',
      pupil: num(v.pupil, 0, 1, d.pupil),
      darken: num(v.darken, 0, 1, d.darken),
      fillBand: Math.round(num(v.fillBand, 8, 1000, d.fillBand)),
      fillOutput: v.fillOutput === 'current' ? 'current' : 'newLayer',
    }
  } catch {
    return d
  }
}

export function saveRetouchState(state: RetouchToolState): void {
  try {
    // the sources are this image's: not kept
    const { slots: _slots, slot: _slot, ...kept } = state
    storage()?.setItem(KEY, JSON.stringify(kept))
  } catch {
    // remembered for this session only
  }
}
