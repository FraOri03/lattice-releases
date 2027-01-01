/**
 * The four creative environments, as data (25.1).
 *
 * Its own module, importing nothing, because two very different consumers need
 * it: the mode registry, which builds registry entries from it, and
 * `src/types/workspace.ts`, which lays out the switcher. A list that lived in
 * either of those would be a list the other one copied — which is exactly the
 * arrangement that let `PlannedSurface`, `PLANNED_ICONS` and a hard-coded
 * phase number drift apart across three files.
 */

export interface CreativeEnvironment {
  id: string
  /** The roadmap phase that builds it. Quoted in the disabled tab's tooltip. */
  phase: number
  domain: 'vector' | 'raster' | 'layout' | 'time'
  /** Icon id in the creative icon registry (25.3). */
  iconId: string
}

/**
 * In the order the switcher shows them. The phases skip 27, which is
 * Infrastructure & Resources since the 2026-10-15 renumbering, not an
 * environment.
 */
export const CREATIVE_ENVIRONMENTS: readonly CreativeEnvironment[] = [
  { id: 'trace', phase: 26, domain: 'vector', iconId: 'mode.trace' },
  { id: 'forge', phase: 28, domain: 'raster', iconId: 'mode.forge' },
  { id: 'folio', phase: 29, domain: 'layout', iconId: 'mode.folio' },
  { id: 'flux', phase: 30, domain: 'time', iconId: 'mode.flux' },
]

export function creativeEnvironment(id: string): CreativeEnvironment | undefined {
  return CREATIVE_ENVIRONMENTS.find((e) => e.id === id)
}
