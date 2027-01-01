import { timingOf, type PitchScene } from './model'
import { sceneStateAt, type ResolvedComponent } from './steps'
import { componentMotion } from './runtime/motion'
import { liveOf } from './runtime/dom'
import { easeFn } from './runtime/ease'
import { stepAt, type StepSpan } from './timeline'

/**
 * The scene at any moment of its clock, for the timeline's playhead (after
 * 43): the editor draws the scene as it enters, then this lays every step's
 * keyframes — the player's own (`stepFrames`), with each component's timing —
 * on the scene's clock as paused animations, and a seek sets their time. A
 * scrubbed or played slide therefore moves as the presentation will.
 *
 * A map's camera has no keyframes to seek: it stands where its flight would
 * be — `t` of the way along its bar, on the player's own curve — so scrubbing
 * a tour shows it fly (`pitchPose`; a drawing without one lands on a stop).
 * So does everything else the browser cannot animate (after 43): a metric
 * counting, a chart's numbers, a gallery's picture sliding in, a card
 * turning, a picture's zoom — posed on the step's curve, as the player does.
 */

export interface Scrub {
  seek(ms: number): void
  dispose(): void
}

/** The entry state to draw first: what is hidden waits at no opacity, so a reveal can fade it in. */
export function entryState(scene: PitchScene): ResolvedComponent[] {
  return sceneStateAt(scene, 0).map((c) => (c.hidden ? { ...c, hidden: false, opacity: 0 } : c))
}

export function scrubScene(scene: PitchScene, spans: StepSpan[], boxOf: (id: string) => HTMLElement | null, accent = '#ff9a3c'): Scrub {
  const states = scene.steps.map((_, k) => sceneStateAt(scene, k))
  const anims: Animation[] = []
  for (let i = 1; i < scene.steps.length; i++) {
    const s = scene.steps[i]
    const span = spans[i]
    if (!span) continue
    const before = new Map(states[i - 1].map((c) => [c.id, c]))
    for (const c of states[i]) {
      const was = before.get(c.id)
      const box = was && boxOf(c.id)
      if (!was || !box || typeof box.animate !== 'function') continue
      const t = timingOf(s, c.id)
      for (const track of componentMotion(was, c, s, c.id, accent)) {
        // `forwards` only: a later step's animation must not hold its first frame before it starts
        const a = box.animate(track.frames, {
          duration: Math.max(1, t.durationMs / track.iterations),
          iterations: track.iterations,
          delay: span.start + t.delayMs,
          easing: track.easing,
          fill: 'forwards',
          composite: track.composite,
        })
        a.pause()
        anims.push(a)
      }
    }
  }
  const ids = states[0].map((c) => c.id)
  const kinds = new Map(states[0].map((c) => [c.id, c.type]))
  const posed = new Map<string, string>()
  const camera = (ms: number) => {
    const k = stepAt(spans, ms)
    const s = scene.steps[k]
    for (const id of ids) {
      const node = liveOf(boxOf(id))
      if (!node || (!node.pitchPose && !node.pitchUpdate)) continue
      const to = states[k].find((x) => x.id === id)
      if (!to) continue
      const from = k > 0 && s.patches[id] ? states[k - 1].find((x) => x.id === id) : undefined
      // the player flies a map on its bar's timing (`player.ts`), and poses the rest on the step's curve
      const raw = from ? progress(ms - (spans[k]?.start ?? 0), timingOf(s, id)) : 1
      const t = kinds.get(id) === 'map' || raw <= 0 || raw >= 1 ? raw : easeFn(s.patches[id]?.motion?.easing ?? s.easing)(raw)
      const key = `${k}|${t}`
      if (posed.get(id) === key) continue
      posed.set(id, key)
      if (from && node.pitchPose) node.pitchPose(from, to, t)
      else node.pitchUpdate?.(t < 1 && from ? from : to, false)
    }
  }
  return {
    seek(ms) {
      for (const a of anims) a.currentTime = ms
      camera(ms)
    },
    dispose() {
      for (const a of anims) a.cancel()
    },
  }
}

/** How far along its bar a move is, `at` ms into its step: 0 before the bar, 1 after it. */
export function progress(at: number, t: { delayMs: number; durationMs: number }): number {
  if (at <= t.delayMs) return 0
  if (t.durationMs <= 0 || at >= t.delayMs + t.durationMs) return 1
  return (at - t.delayMs) / t.durationMs
}
