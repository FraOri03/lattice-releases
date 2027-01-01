import { same } from './parts.js'
import type { PitchBody, PitchComponent } from './model.js'

/**
 * How an agent's change is shown coming in (44.6).
 *
 * The change is in the deck already, saved and shared: this only decides in
 * what order the screen lets it be seen, so that a person can follow what
 * happened instead of finding a slide that is suddenly another. Worked out here
 * from the deck before and after, so the agent spends nothing on it.
 *
 * Several cursors, one for each kind of work on the slide. They are roles of one
 * agent and are labelled so: nobody else is there.
 */

export const ROLES = ['words', 'numbers', 'pictures', 'layout'] as const
export type AgentRole = (typeof ROLES)[number]

export interface Beat {
  id: string
  role: AgentRole
  /** when the cursor is there and the element is seen as it now is, from the start */
  at: number
  /** where the cursor goes, on the stage */
  x: number
  y: number
  /** what is seen until then; null when the element is new */
  was: PitchComponent | null
}

/** From one element to the next, when there is time. */
const PACE_MS = 420
/** Each role starts a little after the one before. */
const LAG_MS = 160
/** A slide never takes longer than this, however much changed on it. */
const LONGEST_MS = 3_600

const ROLE_OF: Partial<Record<PitchComponent['type'], AgentRole>> = {
  text: 'words',
  metric: 'numbers', chart: 'numbers', table: 'numbers',
  image: 'pictures', gallery: 'pictures', video: 'pictures', map: 'pictures', hotspot: 'pictures',
}

/** What changed on a slide, element by element, in the order it is shown. */
export function planShow(before: PitchBody, after: PitchBody, sceneId: string): Beat[] {
  const scene = after.scenes.find((s) => s.id === sceneId)
  if (!scene) return []
  const old = new Map(before.scenes.find((s) => s.id === sceneId)?.components.map((c) => [c.id, c]))
  const lanes = new Map<AgentRole, { c: PitchComponent; was: PitchComponent | null }[]>()
  for (const c of scene.components) {
    const was = old.get(c.id) ?? null
    if (was && same(was, c)) continue
    const role = ROLE_OF[c.type] ?? 'layout'
    lanes.set(role, [...(lanes.get(role) ?? []), { c, was }])
  }
  const working = ROLES.filter((r) => lanes.has(r))
  const longest = Math.max(0, ...working.map((r) => lanes.get(r)!.length))
  const pace = Math.min(PACE_MS, (LONGEST_MS - LAG_MS * working.length) / Math.max(1, longest))
  return working
    .flatMap((role, lane) =>
      // read the way a slide is: down, then across
      [...lanes.get(role)!].sort((a, b) => a.c.y - b.c.y || a.c.x - b.c.x).map(({ c, was }, i): Beat => ({
        id: c.id, role, was,
        at: Math.round(lane * LAG_MS + (i + 1) * pace),
        x: Math.round(c.x + Math.min(c.w / 2, 420)),
        y: Math.round(c.y + c.h / 2),
      })),
    )
    .sort((a, b) => a.at - b.at)
}

/** The slides with something to show, in the order of the deck. */
export const slidesToShow = (before: PitchBody, after: PitchBody): string[] => after.scenes.filter((s) => planShow(before, after, s.id).length).map((s) => s.id)

/** What is not seen yet, by element: how it was, or null when it was not there. */
export type Veil = ReadonlyMap<string, PitchComponent | null>

/** A slide's elements under a veil. */
export const veiled = <T extends { components: PitchComponent[] }>(scene: T, veil: Veil | null): T =>
  veil?.size ? { ...scene, components: scene.components.flatMap((c) => (veil.has(c.id) ? (veil.get(c.id) ?? []) : c)) } : scene
