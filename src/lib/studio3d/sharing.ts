import { carryOver, changedKeys, type Records } from '@/lib/creative/services/sharedRecords'
import { SharedDocument } from '@/lib/creative/services/sharedDocument'
import type { HistoryEntry, Snapshot, StudioState, StudioStore } from './editor'
import { liveScene } from './liveScenes'
import type { MeshData, SceneDoc } from './model'
import { meshBlobs, meshContentIdOf } from './sceneDocument'
import { buildScene, flattenScene, meshesIn, meshFile, SCENE_RECORDS } from './shared'
import { normalizeMesh } from './persist'

/**
 * The scene shown, shared (45.1): the studio's side of `SharedDocument`.
 *
 * The studio's history holds whole scenes, so what somebody else does is done to
 * every one of them too: an undo then takes back this person's step and nothing
 * of theirs. Returns the release.
 */
export function shareScene(projectId: string, sceneId: string, store: StudioStore): () => void {
  const meshes = new Map<string, MeshData>()
  const known = (doc: SceneDoc) => {
    for (const mesh of Object.values(doc.meshes)) meshes.set(meshContentIdOf(mesh), mesh)
  }
  const mesh = (id: string) => meshes.get(id)
  known(store.getState().doc)
  let taking = false
  const shared = new SharedDocument<SceneDoc>(
    {
      projectId,
      documentId: sceneId,
      name: SCENE_RECORDS,
      // a drag is not a scene yet
      current: () => (store.getState().previewBase ? null : store.getState().doc),
      flatten: (doc) => {
        known(doc)
        return flattenScene(doc)
      },
      build: (records, before, changed) => buildScene(records, before, mesh, changed),
      take(doc, from, to) {
        taking = true
        try {
          store.setState(taken(store.getState(), doc, from, to, mesh))
        } finally {
          taking = false
        }
      },
      contentOf: meshesIn,
      async has(id) {
        const found = meshes.get(id) ?? (await meshBlobs.get(id))
        if (found) meshes.set(id, found)
        return !!found
      },
      async local(id) {
        const here = meshes.get(id)
        return here ? new Blob([JSON.stringify(here)], { type: 'application/json' }) : meshFile(id)
      },
      async keep(id, blob) {
        const made = normalizeMesh(JSON.parse(await blob.text()))
        if (!made) throw new Error(`mesh ${id} does not read`)
        await meshBlobs.put(id, made)
        meshes.set(id, made)
      },
    },
    liveScene(sceneId)?.shared ?? store.getState().doc,
  )
  void shared.start().catch(() => undefined)
  const off = store.subscribe((s, prev) => {
    if (!taking && (s.doc !== prev.doc || (prev.previewBase && !s.previewBase))) shared.changed()
  })
  return () => {
    off()
    const live = liveScene(sceneId)
    if (live) live.shared = store.getState().doc
    shared.release()
  }
}

/** The studio's state with somebody else's change in it, and in each step of its history. */
export function taken(state: StudioState, doc: SceneDoc, from: Records, to: Records, mesh: (id: string) => MeshData | undefined): Partial<StudioState> {
  const changed = new Set(changedKeys(from, to))
  const carry = (s: SceneDoc): SceneDoc => buildScene(carryOver(flattenScene(s), from, to), s, mesh, changed) ?? s
  const fit = <T extends Snapshot>(s: T, now: SceneDoc): T => {
    const edited = s.edit ? now.objects[s.edit.objectId] : null
    const was = s.edit ? s.doc.objects[s.edit.objectId] : null
    // a selection of vertices is their numbers: of a mesh somebody reshaped it means others
    const held = edited?.type === 'mesh' && was?.type === 'mesh' && now.meshes[edited.meshId] === s.doc.meshes[was.meshId]
    const ids = s.selection.ids.filter((id) => now.objects[id])
    return {
      ...s,
      doc: now,
      selection: ids.length === s.selection.ids.length ? s.selection : { ids, active: ids.includes(s.selection.active ?? '') ? s.selection.active : (ids[ids.length - 1] ?? null) },
      ...(s.edit && !held ? { mode: 'object', edit: null } : {}),
    }
  }
  const steps = (list: HistoryEntry[]) => list.map((e) => fit(e, carry(e.doc)))
  const { selection, mode, edit } = fit({ doc: state.doc, selection: state.selection, mode: state.mode, edit: state.edit }, doc)
  return { doc, selection, mode, edit, past: steps(state.past), future: steps(state.future), revision: state.revision + 1 }
}
