import { nid } from '@/lib/id'
import type { PitchBody, PitchScene, PitchSection } from './model'

/**
 * Scenes grouped into sections, as Figma groups frames (after 43). The
 * model had sections since the slide migration (`PitchBody.sections`,
 * `PitchScene.sectionId`) but nothing in the editor made or showed one.
 * A section is a run of scenes next to each other: every edit here keeps
 * its scenes together, and a section left with no scene goes.
 *
 * Dropping a scene in the rail says where it goes:
 * - `before` / `after` another scene: reorder, and take that scene's section;
 * - `onto` another scene: group the two — into the other's section if it has
 *   one, else into a new section named `title`;
 * - `section`: the end of that section;
 * - `end`: the end of the deck, in no section.
 */

export type SceneDrop =
  | { kind: 'before' | 'after' | 'onto'; sceneId: string }
  | { kind: 'section'; sectionId: string }
  | { kind: 'end' }

/** Place `ids` (in deck order) at `index` of what is left without them. */
function place(scenes: PitchScene[], ids: Set<string>, index: (rest: PitchScene[]) => number, patch: (s: PitchScene) => PitchScene): PitchScene[] {
  const moving = scenes.filter((s) => ids.has(s.id)).map(patch)
  const rest = scenes.filter((s) => !ids.has(s.id))
  const at = Math.max(0, Math.min(rest.length, index(rest)))
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)]
}

const withSection = (sectionId: string | undefined) => (s: PitchScene): PitchScene => {
  if (s.sectionId === sectionId) return s
  const { sectionId: _drop, ...rest } = s
  return sectionId ? { ...rest, sectionId } : rest
}

/** Drop sections no scene is in. */
export function pruneSections(body: PitchBody): PitchBody {
  if (!body.sections) return body
  const used = new Set(body.scenes.map((s) => s.sectionId).filter(Boolean))
  const sections = body.sections.filter((s) => used.has(s.id))
  if (sections.length === body.sections.length) return body
  if (!sections.length) {
    const { sections: _gone, ...rest } = body
    return rest
  }
  return { ...body, sections }
}

/** Move one scene where a drop in the rail says. */
export function dropScene(body: PitchBody, sceneId: string, drop: SceneDrop, title: string): PitchBody {
  const scene = body.scenes.find((s) => s.id === sceneId)
  if (!scene) return body
  const ids = new Set([sceneId])
  let sections = body.sections ?? []
  let scenes: PitchScene[]
  if (drop.kind === 'end') {
    scenes = place(body.scenes, ids, (rest) => rest.length, withSection(undefined))
  } else if (drop.kind === 'section') {
    if (!sections.some((s) => s.id === drop.sectionId)) return body
    scenes = place(
      body.scenes,
      ids,
      (rest) => {
        let last = -1
        rest.forEach((s, i) => s.sectionId === drop.sectionId && (last = i))
        return last + 1
      },
      withSection(drop.sectionId),
    )
  } else {
    if (drop.sceneId === sceneId) return body
    const target = body.scenes.find((s) => s.id === drop.sceneId)
    if (!target) return body
    let sectionId = target.sectionId
    if (drop.kind === 'onto' && !sectionId) {
      const made: PitchSection = { id: nid('sec'), title }
      sections = [...sections, made]
      sectionId = made.id
      // the target joins the new section where it stands
      body = { ...body, scenes: body.scenes.map((s) => (s.id === target.id ? withSection(sectionId)(s) : s)) }
    }
    scenes = place(body.scenes, ids, (rest) => rest.findIndex((s) => s.id === target.id) + (drop.kind === 'before' ? 0 : 1), withSection(sectionId))
  }
  return pruneSections({ ...body, scenes, sections })
}

/** A new section holding one scene, where it stands. */
export function sectionFromScene(body: PitchBody, sceneId: string, title: string): { body: PitchBody; sectionId: string | null } {
  const scene = body.scenes.find((s) => s.id === sceneId)
  if (!scene) return { body, sectionId: null }
  const made: PitchSection = { id: nid('sec'), title }
  const next = {
    ...body,
    sections: [...(body.sections ?? []), made],
    scenes: body.scenes.map((s) => (s.id === sceneId ? withSection(made.id)(s) : s)),
  }
  return { body: pruneSections(next), sectionId: made.id }
}

export function renameSection(body: PitchBody, sectionId: string, title: string): PitchBody {
  if (!body.sections?.some((s) => s.id === sectionId && s.title !== title)) return body
  return { ...body, sections: body.sections.map((s) => (s.id === sectionId ? { ...s, title } : s)) }
}

export function toggleSection(body: PitchBody, sectionId: string): PitchBody {
  if (!body.sections) return body
  return {
    ...body,
    sections: body.sections.map((s) => {
      if (s.id !== sectionId) return s
      const { collapsed: _c, ...rest } = s
      return s.collapsed ? rest : { ...rest, collapsed: true }
    }),
  }
}

/** Remove a section, keeping its scenes where they are. */
export function removeSection(body: PitchBody, sectionId: string): PitchBody {
  return pruneSections({ ...body, scenes: body.scenes.map((s) => (s.sectionId === sectionId ? withSection(undefined)(s) : s)) })
}

export interface RailRun {
  section: PitchSection | null
  /** the scenes of the run with their place in the deck */
  scenes: { scene: PitchScene; index: number }[]
}

/** The rail's groups: runs of scenes next to each other in the same section (or in none). */
export function railRuns(body: PitchBody): RailRun[] {
  const byId = new Map((body.sections ?? []).map((s) => [s.id, s]))
  const runs: RailRun[] = []
  body.scenes.forEach((scene, index) => {
    const section = (scene.sectionId && byId.get(scene.sectionId)) || null
    const last = runs[runs.length - 1]
    if (last && last.section?.id === section?.id && (section || !last.section)) last.scenes.push({ scene, index })
    else runs.push({ section, scenes: [{ scene, index }] })
  })
  return runs
}
