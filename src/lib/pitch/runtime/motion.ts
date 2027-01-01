import type { EmphasisEffect, EntranceEffect, PitchStep } from '../model'
import type { ResolvedComponent } from '../steps'
import { cssEasing } from './ease'

/**
 * The animations a step plays on one component (43.6, after 43), from the
 * state it leaves to the state it reaches. The player runs them; the
 * editor's timeline lays the same ones on the scene's clock and seeks them,
 * so a scrubbed slide moves as the presentation will.
 *
 * A component's change in a step is its bar on the timeline: an entrance, a
 * move (straight or along an arc), an exit, or an emphasis played in place,
 * repeated inside the bar. Each is plain keyframes on the component's box.
 */

/** One animation for one box: its frames, how often they play inside the bar, its curve. */
export interface MotionTrack {
  frames: Keyframe[]
  iterations: number
  easing: string
  /** an emphasis adds to whatever the box already does */
  composite: CompositeOperation
}

interface Enter {
  /** where it comes from, and the same property at rest, so the two interpolate */
  from: { transform?: string; filter?: string; clipPath?: string }
  to: { transform?: string; filter?: string; clipPath?: string }
  /** wipes and the iris reveal without fading */
  fades: boolean
  /** an overshoot on the way in */
  mid?: { offset: number; transform: string }
}

const ENTER: Record<Exclude<EntranceEffect, 'none'>, Enter> = {
  fade: { from: {}, to: {}, fades: true },
  rise: { from: { transform: 'translateY(48px)' }, to: { transform: 'translateY(0px)' }, fades: true },
  drop: { from: { transform: 'translateY(-64px)' }, to: { transform: 'translateY(0px)' }, fades: true },
  'slide-left': { from: { transform: 'translateX(-96px)' }, to: { transform: 'translateX(0px)' }, fades: true },
  'slide-right': { from: { transform: 'translateX(96px)' }, to: { transform: 'translateX(0px)' }, fades: true },
  scale: { from: { transform: 'scale(0.9)' }, to: { transform: 'scale(1)' }, fades: true },
  zoom: { from: { transform: 'scale(0.3)' }, to: { transform: 'scale(1)' }, fades: true },
  pop: { from: { transform: 'scale(0.5)' }, to: { transform: 'scale(1)' }, fades: true, mid: { offset: 0.7, transform: 'scale(1.08)' } },
  blur: { from: { filter: 'blur(18px)', transform: 'scale(1.04)' }, to: { filter: 'blur(0px)', transform: 'scale(1)' }, fades: true },
  flip: { from: { transform: 'perspective(900px) rotateY(-90deg)' }, to: { transform: 'perspective(900px) rotateY(0deg)' }, fades: true },
  spin: { from: { transform: 'rotate(-200deg) scale(0.2)' }, to: { transform: 'rotate(0deg) scale(1)' }, fades: true },
  'wipe-left': { from: { clipPath: 'inset(0% 100% 0% 0%)' }, to: { clipPath: 'inset(0% 0% 0% 0%)' }, fades: false },
  'wipe-right': { from: { clipPath: 'inset(0% 0% 0% 100%)' }, to: { clipPath: 'inset(0% 0% 0% 0%)' }, fades: false },
  'wipe-up': { from: { clipPath: 'inset(100% 0% 0% 0%)' }, to: { clipPath: 'inset(0% 0% 0% 0%)' }, fades: false },
  'wipe-down': { from: { clipPath: 'inset(0% 0% 100% 0%)' }, to: { clipPath: 'inset(0% 0% 0% 0%)' }, fades: false },
  iris: { from: { clipPath: 'circle(0% at 50% 50%)' }, to: { clipPath: 'circle(75% at 50% 50%)' }, fades: false },
}

/** An emphasis, as frames added to the box's own transform (or its opacity, or a glow). */
function emphasisFrames(e: EmphasisEffect, opacity: number, accent: string): { frames: Keyframe[]; composite: CompositeOperation } {
  const t = (...list: (string | [number, string])[]): Keyframe[] =>
    list.map((v) => (Array.isArray(v) ? { offset: v[0], transform: v[1] } : { transform: v }))
  switch (e) {
    case 'pulse':
      return { frames: t('scale(1)', 'scale(1.08)', 'scale(1)'), composite: 'add' }
    case 'heartbeat':
      return { frames: t([0, 'scale(1)'], [0.14, 'scale(1.15)'], [0.28, 'scale(1)'], [0.42, 'scale(1.15)'], [0.7, 'scale(1)'], [1, 'scale(1)']), composite: 'add' }
    case 'shake':
      return { frames: t('translateX(0px)', 'translateX(-14px)', 'translateX(14px)', 'translateX(-12px)', 'translateX(12px)', 'translateX(-6px)', 'translateX(0px)'), composite: 'add' }
    case 'wobble':
      return { frames: t('rotate(0deg)', 'rotate(-7deg)', 'rotate(6deg)', 'rotate(-4deg)', 'rotate(3deg)', 'rotate(0deg)'), composite: 'add' }
    case 'bounce':
      return { frames: t([0, 'translateY(0px)'], [0.3, 'translateY(-44px)'], [0.5, 'translateY(0px)'], [0.68, 'translateY(-18px)'], [0.84, 'translateY(0px)'], [1, 'translateY(0px)']), composite: 'add' }
    case 'swing':
      return { frames: t('rotate(0deg)', 'rotate(14deg)', 'rotate(-10deg)', 'rotate(6deg)', 'rotate(-3deg)', 'rotate(0deg)'), composite: 'add' }
    case 'spin':
      return { frames: t('rotate(0deg)', 'rotate(360deg)'), composite: 'add' }
    case 'jelly':
      return { frames: t('scale(1, 1)', 'scale(1.22, 0.8)', 'scale(0.86, 1.14)', 'scale(1.06, 0.95)', 'scale(0.98, 1.02)', 'scale(1, 1)'), composite: 'add' }
    case 'float':
      return { frames: t('translateY(0px)', 'translateY(-18px)', 'translateY(0px)'), composite: 'add' }
    case 'flash':
      return { frames: [opacity, opacity * 0.15, opacity, opacity * 0.15, opacity].map((o) => ({ opacity: o })), composite: 'replace' }
    case 'glow':
      return {
        frames: [
          { filter: `drop-shadow(0 0 0px ${accent})` },
          { filter: `drop-shadow(0 0 28px ${accent})` },
          { filter: `drop-shadow(0 0 0px ${accent})` },
        ],
        composite: 'replace',
      }
  }
}

const base = (c: ResolvedComponent) => [c.rotation ? `rotate(${c.rotation}deg)` : '', c.scale !== 1 ? `scale(${c.scale})` : ''].join(' ').trim()
/** An effect's transform in front of the component's own, or `none`. */
const over = (extra: string | undefined, c: ResolvedComponent) => [extra ?? '', base(c)].join(' ').trim() || 'none'
const opacity = (c: ResolvedComponent) => (c.hidden ? 0 : (c.opacity ?? 1))
const KEYS: (keyof ResolvedComponent)[] = ['x', 'y', 'w', 'h', 'rotation', 'scale', 'opacity', 'hidden']

/** An effect's filter and clip on a frame; its transform is already there. */
function paint(frame: Keyframe, side: Enter['from']): void {
  if (side.filter) frame.filter = side.filter
  if (side.clipPath) frame.clipPath = side.clipPath
}

/** The frames of a reveal: from the effect's start to the component at rest. */
function enterFrames(now: ResolvedComponent, effect: EntranceEffect): Keyframe[] {
  if (effect === 'none') return [{ opacity: opacity(now) }, { opacity: opacity(now), transform: over(undefined, now) }]
  const e = ENTER[effect] ?? ENTER.fade
  const first: Keyframe = { opacity: e.fades ? 0 : opacity(now), transform: over(e.from.transform, now) }
  const last: Keyframe = { opacity: opacity(now), transform: over(e.to.transform, now) }
  paint(first, e.from)
  paint(last, e.to)
  return e.mid ? [first, { offset: e.mid.offset, opacity: opacity(now), transform: over(e.mid.transform, now) }, last] : [first, last]
}

/** The frames of an exit: the entrance played backwards, ending unseen. */
function exitFrames(was: ResolvedComponent, effect: EntranceEffect): Keyframe[] {
  if (effect === 'none') return [{ opacity: opacity(was) }, { opacity: opacity(was) }]
  const e = ENTER[effect] ?? ENTER.fade
  const first: Keyframe = { opacity: opacity(was), transform: over(e.to.transform, was) }
  const last: Keyframe = { opacity: e.fades ? 0 : opacity(was), transform: over(e.from.transform, was) }
  paint(first, e.to)
  paint(last, e.from)
  return [first, last]
}

/** A move from one state to the next; along an arc, through the points of a curve. */
function moveFrames(was: ResolvedComponent, now: ResolvedComponent, path?: 'arc-up' | 'arc-down'): Keyframe[] {
  const at = (c: ResolvedComponent) => ({ left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px`, opacity: opacity(c), transform: over(undefined, c) })
  const dx = now.x - was.x
  const dy = now.y - was.y
  const far = Math.hypot(dx, dy)
  if (!path || far < 1) return [at(was), at(now)]
  // a quadratic curve whose control point stands off the middle of the line,
  // on the side above it for an arc up (screen y grows downwards)
  let nx = -dy / far
  let ny = dx / far
  if (ny > 0) {
    nx = -nx
    ny = -ny
  }
  const bow = (path === 'arc-up' ? 1 : -1) * far * 0.35
  const cx = was.x + dx / 2 + nx * bow
  const cy = was.y + dy / 2 + ny * bow
  const frames: Keyframe[] = [at(was)]
  for (let i = 1; i < 8; i++) {
    const t = i / 8
    const x = (1 - t) ** 2 * was.x + 2 * (1 - t) * t * cx + t * t * now.x
    const y = (1 - t) ** 2 * was.y + 2 * (1 - t) * t * cy + t * t * now.y
    frames.push({ offset: t, left: `${x}px`, top: `${y}px` })
  }
  frames.push(at(now))
  return frames
}

/**
 * Everything a step plays on one component: nothing when the step leaves it
 * as it was and asks for no emphasis.
 */
export function componentMotion(was: ResolvedComponent, now: ResolvedComponent, step: PitchStep, id: string, accent = '#ff9a3c'): MotionTrack[] {
  const motion = step.patches[id]?.motion
  const easing = cssEasing(motion?.easing ?? step.easing)
  const out: MotionTrack[] = []
  if (was.hidden && !now.hidden) out.push({ frames: enterFrames(now, motion?.enter ?? step.entrance ?? 'fade'), iterations: 1, easing, composite: 'replace' })
  else if (!was.hidden && now.hidden) out.push({ frames: exitFrames(was, motion?.exit ?? 'fade'), iterations: 1, easing, composite: 'replace' })
  else if (KEYS.some((k) => was[k] !== now[k])) out.push({ frames: moveFrames(was, now, motion?.path), iterations: 1, easing, composite: 'replace' })
  if (motion?.emphasis && !now.hidden) {
    const e = emphasisFrames(motion.emphasis, opacity(now), accent)
    if (e) out.push({ frames: e.frames, iterations: Math.max(1, Math.min(12, Math.round(motion.repeat ?? 1))), easing: motion.easing ? easing : 'ease-in-out', composite: e.composite })
  }
  return out
}

/** The frames of the first track alone, as 43.6 had them: what a step does to a box, without an emphasis. */
export function stepFrames(was: ResolvedComponent, now: ResolvedComponent, entrance: EntranceEffect): Keyframe[] | null {
  const tracks = componentMotion(was, now, { id: '', label: '', trigger: 'click', durationMs: 0, easing: 'ease-out', patches: {}, entrance }, '')
  return tracks[0]?.frames ?? null
}
