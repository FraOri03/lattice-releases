import { Matrix4, Vector3 } from 'three'
import {
  commit,
  editMesh,
  setEditSelection,
  type Change,
  type EditState,
  type ObjectSelection,
  type Params,
  type StudioState,
  type StudioStore,
} from './editor'
import {
  childrenOf,
  defaultCamera,
  defaultLight,
  defaultMaterial,
  descendantsOf,
  effectivelyHidden,
  freeName,
  isAncestor,
  meshObject,
  meshUsers,
  newId,
  objectNames,
  patchMaterial,
  materialUsers,
  materialsOf,
  purgeOrphans,
  baseObject,
  type EmptyDisplay,
  type LightKind,
  type MaterialData,
  type MeshData,
  type Modifier,
  type ModifierType,
  type SceneDoc,
  type SceneObject,
  type Vec3,
} from './model'
import { PRIMITIVES, type PrimitiveKind } from './mesh/primitives'
import { normalizeGraph } from './material/repair'
import type { MaterialGraph } from './material/types'
import {
  applyMatrix,
  deleteSelected,
  duplicate as duplicateGeometry,
  fill,
  flipNormals,
  inset,
  joinMeshes,
  loopCut,
  mergeByDistance,
  mergeSelected,
  recalculateNormals,
  separate,
  smoothVertices,
  subdivide,
  extrude,
  type DeleteKind,
  type MergeAt,
} from './mesh/ops'
import {
  convert,
  edgeLoop,
  edgeRing,
  flush,
  fromEdges,
  fromFaces,
  fromVerts,
  grow,
  invert,
  isEmpty,
  linked,
  selectAll as selectAllElements,
  shrink,
  NOTHING,
  type MeshSelection,
  type SelectMode,
} from './mesh/selection'
import { applyModifier as bakeModifier, newModifier } from './mesh/modifiers'
import { SEAM, setEdgeFlag, setFaceMaterial } from './mesh/attributes'
import { fitUvs, moveUvs, packIslands, smartProject, unwrapSeams, uvIslands } from './mesh/uv'
import { setMap, type MapKind, type TextureMap } from './material/maps'
import { bevelEdges, bevelVertices } from './mesh/bevel'
import { hasHidden, hideSelection, hideUnselected } from './mesh/hide'
import { selectSimilar, shortestPath, type SimilarKind } from './mesh/selectTools'
import { knifeCut, type KnifePoint } from './mesh/knife'
import { bounds, centroid, linkedFaces, vertexCount } from './mesh/topology'
import { decompose, localFromWorld, localMatrix, worldMatrix, worldPosition } from './transform'

/**
 * Everything the 3D Studio can do to its scene, as functions of the store.
 *
 * Each action is one undo step (through `commit`) or, for selection and
 * view state, none. They are what the menus, the keymap, the outliner and the
 * properties all call — the viewport's drags go through `transformSession`.
 */

/* ---------------- helpers ---------------- */

function withObjects(doc: SceneDoc, patch: Record<string, SceneObject>): SceneDoc {
  return { ...doc, objects: { ...doc.objects, ...patch } }
}

function patchObject<T extends SceneObject>(doc: SceneDoc, id: string, patch: Partial<T>): SceneDoc {
  const object = doc.objects[id]
  if (!object) return doc
  return withObjects(doc, { [id]: { ...object, ...patch } as SceneObject })
}

function selectable(doc: SceneDoc, id: string): boolean {
  const object = doc.objects[id]
  return !!object && !object.locked && !effectivelyHidden(doc, id)
}

/** The selected objects, minus those whose ancestor is selected too (they move with it). */
export function topLevelSelection(doc: SceneDoc, ids: readonly string[]): string[] {
  const set = new Set(ids)
  return ids.filter((id) => {
    let parent = doc.objects[id]?.parentId ?? null
    const seen = new Set<string>()
    while (parent && !seen.has(parent)) {
      if (set.has(parent)) return false
      seen.add(parent)
      parent = doc.objects[parent]?.parentId ?? null
    }
    return true
  })
}

function insertObject(doc: SceneDoc, object: SceneObject, after?: string): SceneDoc {
  const order = [...doc.order]
  const at = after ? order.indexOf(after) : -1
  if (at >= 0) order.splice(at + 1, 0, object.id)
  else order.push(object.id)
  return { ...doc, objects: { ...doc.objects, [object.id]: object }, order }
}

function single(id: string): ObjectSelection {
  return { ids: [id], active: id }
}

/** The 3D cursor in an object's own space. */
function cursorLocal(doc: SceneDoc, objectId: string): Vec3 {
  const inverse = worldMatrix(doc, objectId).invert()
  const p = new Vector3(...doc.cursor).applyMatrix4(inverse)
  return [p.x, p.y, p.z]
}

/* ---------------- selection (no history) ---------------- */

export type PickMode = 'set' | 'extend' | 'toggle' | 'subtract'

export function selectObjects(store: StudioStore, ids: readonly string[], how: PickMode = 'set', active?: string | null): void {
  const { doc, selection } = store.getState()
  const picked = ids.filter((id) => selectable(doc, id))
  let next: string[]
  if (how === 'set') next = picked
  else if (how === 'extend') next = [...new Set([...selection.ids, ...picked])]
  else if (how === 'subtract') next = selection.ids.filter((id) => !picked.includes(id))
  else {
    const current = new Set(selection.ids)
    // a toggle on an already selected object that is not active makes it active first (as a click would)
    for (const id of picked) {
      if (current.has(id) && (picked.length > 1 || selection.active === id)) current.delete(id)
      else current.add(id)
    }
    next = [...current]
  }
  let nextActive = active !== undefined ? active : selection.active
  if (how === 'set') nextActive = active !== undefined ? active : picked[picked.length - 1] ?? null
  if (how === 'toggle' && picked.length === 1) nextActive = next.includes(picked[0]) ? picked[0] : selection.active
  if (nextActive && !next.includes(nextActive)) nextActive = next[next.length - 1] ?? null
  store.setState({ selection: { ids: next, active: nextActive } })
}

export function setActive(store: StudioStore, id: string | null): void {
  const { selection, doc } = store.getState()
  if (id && !doc.objects[id]) return
  store.setState({ selection: { ids: id && !selection.ids.includes(id) ? [...selection.ids, id] : selection.ids, active: id } })
}

export function selectAll(store: StudioStore): void {
  const state = store.getState()
  const target = editMesh(state)
  if (target) {
    store.setState({ edit: { ...target.edit, selection: selectAllElements(target.mesh) } })
    return
  }
  const ids = state.doc.order.filter((id) => selectable(state.doc, id))
  store.setState({ selection: { ids, active: state.selection.active && ids.includes(state.selection.active) ? state.selection.active : ids[0] ?? null } })
}

export function deselectAll(store: StudioStore): void {
  const state = store.getState()
  if (state.edit) {
    store.setState({ edit: { ...state.edit, selection: NOTHING } })
    return
  }
  store.setState({ selection: { ids: [], active: state.selection.active } })
}

/** Everything selected, or nothing if everything already is: the A key. */
export function toggleSelectAll(store: StudioStore): void {
  const state = store.getState()
  const target = editMesh(state)
  if (target) {
    if (target.edit.selection.verts.size === vertexCount(target.mesh) - (target.edit.hidden?.verts.size ?? 0)) deselectAll(store)
    else selectAll(store)
    return
  }
  const all = state.doc.order.filter((id) => selectable(state.doc, id))
  if (all.length && all.every((id) => state.selection.ids.includes(id))) deselectAll(store)
  else selectAll(store)
}

export function invertSelection(store: StudioStore): void {
  const state = store.getState()
  const target = editMesh(state)
  if (target) {
    store.setState({ edit: { ...target.edit, selection: invert(target.mesh, target.edit.selection, target.edit.selectMode) } })
    return
  }
  const ids = state.doc.order.filter((id) => selectable(state.doc, id) && !state.selection.ids.includes(id))
  store.setState({ selection: { ids, active: ids[0] ?? null } })
}

/* ---------------- adding ---------------- */

export interface AddPlacement {
  /** Rest the new object on the floor when the cursor is on it. */
  rest?: boolean
}

function placeAtCursor(doc: SceneDoc, lift = 0): Vec3 {
  const [x, y, z] = doc.cursor
  return [x, Math.abs(y) < 1e-9 ? y + lift : y, z]
}

export function addPrimitive(store: StudioStore, kind: PrimitiveKind, params: Params, name: string): string | null {
  const spec = PRIMITIVES[kind]
  const values: Record<string, number> = { ...spec.defaults }
  for (const param of spec.params) {
    const raw = Number(params[param.key] ?? spec.defaults[param.key])
    const clamped = Math.min(param.max, Math.max(param.min, Number.isFinite(raw) ? raw : spec.defaults[param.key]))
    values[param.key] = param.integer ? Math.round(clamped) : clamped
  }
  const mesh = spec.build(values)
  const state = store.getState()
  const last = { operatorId: `add.${kind}`, params: values }
  if (state.mode === 'edit' && state.edit) {
    // in Edit mode the shape joins the mesh being edited, at the cursor, selected
    let added = ''
    commit(store, name, (s) => {
      const target = editMesh(s)
      if (!target) return null
      const at = cursorLocal(s.doc, target.object.id)
      const offset = new Matrix4().makeTranslation(at[0], at[1], at[2])
      const before = vertexCount(target.mesh)
      const joined = joinMeshes([{ mesh: target.mesh, matrix: new Matrix4().elements }, { mesh, matrix: offset.elements }])
      added = target.object.id
      const verts = Array.from({ length: vertexCount(joined) - before }, (_, i) => before + i)
      return {
        doc: { ...s.doc, meshes: { ...s.doc.meshes, [target.object.meshId]: joined } },
        edit: { ...target.edit, selection: flush(joined, fromVerts(joined, verts), target.edit.selectMode) },
      }
    }, last)
    return added || null
  }
  const id = newId('obj')
  const meshId = newId('mesh')
  commit(store, name, (s) => {
    // no material: a new shape is drawn in the neutral default until one is made for it
    const object = meshObject(id, freeName(objectNames(s.doc), name), meshId, null, placeAtCursor(s.doc, spec.restOffset(values)))
    const doc = insertObject({ ...s.doc, meshes: { ...s.doc.meshes, [meshId]: mesh } }, object)
    return { doc, selection: single(id) }
  }, last)
  return id
}

export function addLight(store: StudioStore, kind: LightKind, name: string): string {
  const id = newId('obj')
  commit(store, name, (s) => {
    const object: SceneObject = {
      ...baseObject(id, freeName(objectNames(s.doc), name), placeAtCursor(s.doc, kind === 'sun' ? 5 : 3)),
      // a spot, a sun and an area point down by default, at the floor
      rotation: kind === 'point' ? [0, 0, 0] : [-90, 0, 0],
      type: 'light',
      light: defaultLight(kind),
    }
    return { doc: insertObject(s.doc, object), selection: single(id) }
  }, { operatorId: `add.light.${kind}`, params: {} })
  return id
}

export function addCamera(store: StudioStore, name: string, from?: { position: Vec3; rotation: Vec3; lens?: number }): string {
  const id = newId('obj')
  commit(store, name, (s) => {
    const object: SceneObject = {
      ...baseObject(id, freeName(objectNames(s.doc), name), from?.position ?? placeAtCursor(s.doc, 1.5)),
      rotation: from?.rotation ?? [0, 0, 0],
      type: 'camera',
      camera: { ...defaultCamera(), ...(from?.lens ? { lens: from.lens } : {}) },
    }
    const doc = insertObject(s.doc, object)
    return { doc: s.doc.activeCameraId && s.doc.objects[s.doc.activeCameraId] ? doc : { ...doc, activeCameraId: id }, selection: single(id) }
  }, { operatorId: 'add.camera', params: {} })
  return id
}

export function addEmpty(store: StudioStore, display: EmptyDisplay, name: string): string {
  const id = newId('obj')
  commit(store, name, (s) => {
    const object: SceneObject = { ...baseObject(id, freeName(objectNames(s.doc), name), placeAtCursor(s.doc)), type: 'empty', display, size: 1 }
    return { doc: insertObject(s.doc, object), selection: single(id) }
  }, { operatorId: `add.empty.${display}`, params: {} })
  return id
}

export function addModel(store: StudioStore, assetId: string, name: string): string {
  const id = newId('obj')
  commit(store, name, (s) => {
    const object: SceneObject = {
      ...baseObject(id, freeName(objectNames(s.doc), name || 'Model'), placeAtCursor(s.doc)),
      type: 'model',
      assetId,
      materialId: null,
      castShadow: true,
      receiveShadow: true,
    }
    return { doc: insertObject(s.doc, object), selection: single(id) }
  })
  return id
}

/** A camera where the view is: Ctrl+Alt+Numpad 0, or "New camera from view". */
export function cameraToView(store: StudioStore, cameraId: string, world: Matrix4): boolean {
  return commit(store, 'camera to view', (s) => {
    const camera = s.doc.objects[cameraId]
    if (!camera) return null
    const local = localFromWorld(s.doc, camera.parentId, world)
    return { doc: patchObject(s.doc, cameraId, { position: local.position, rotation: local.rotation }) }
  })
}

/* ---------------- deleting, duplicating, hiding ---------------- */

export function deleteObjects(store: StudioStore, ids?: readonly string[]): number {
  let removed = 0
  commit(store, 'delete', (s) => {
    const targets = new Set((ids ?? s.selection.ids).filter((id) => s.doc.objects[id]))
    if (!targets.size) return null
    let doc = s.doc
    // children of what goes stay where they are in the world, under the nearest survivor
    for (const id of doc.order) {
      const object = doc.objects[id]
      if (!object || targets.has(id) || !object.parentId || !targets.has(object.parentId)) continue
      let parent: string | null = object.parentId
      while (parent && targets.has(parent)) parent = doc.objects[parent]?.parentId ?? null
      const local = localFromWorld(doc, parent, worldMatrix(doc, id))
      doc = patchObject(doc, id, { parentId: parent, ...local })
    }
    const objects = { ...doc.objects }
    for (const id of targets) delete objects[id]
    removed = targets.size
    doc = purgeOrphans({
      ...doc,
      objects,
      order: doc.order.filter((id) => !targets.has(id)),
      activeCameraId: doc.activeCameraId && targets.has(doc.activeCameraId) ? null : doc.activeCameraId,
    })
    return { doc, selection: { ids: [], active: null } }
  })
  return removed
}

/**
 * Copies of the selected objects, beside their originals, selected. A linked
 * duplicate shares the original's mesh; a full one gets its own.
 */
export function duplicateObjects(store: StudioStore, linkedData = false): string[] {
  const created: string[] = []
  commit(store, linkedData ? 'duplicate linked' : 'duplicate', (s) => {
    const sources = s.doc.order.filter((id) => s.selection.ids.includes(id))
    if (!sources.length) return null
    let doc = s.doc
    const map = new Map<string, string>()
    for (const id of sources) map.set(id, newId('obj'))
    let last = sources[sources.length - 1]
    for (const id of sources) {
      const source = doc.objects[id]
      const copyId = map.get(id)!
      const parentId = source.parentId && map.has(source.parentId) ? map.get(source.parentId)! : source.parentId
      let copy: SceneObject = { ...source, id: copyId, parentId, name: freeName(objectNames(doc), source.name) }
      if (copy.type === 'mesh' && !linkedData) {
        const meshId = newId('mesh')
        const mesh = doc.meshes[copy.meshId]
        doc = { ...doc, meshes: { ...doc.meshes, [meshId]: copyMesh(mesh) } }
        copy = { ...copy, meshId, modifiers: copy.modifiers.map((m) => ({ ...m, id: newId('mod') })) }
      }
      doc = insertObject(doc, copy, last)
      last = copyId
      created.push(copyId)
    }
    const active = s.selection.active && map.get(s.selection.active)
    return { doc, selection: { ids: created, active: active ?? created[created.length - 1] } }
  })
  return created
}

export function setHidden(store: StudioStore, ids: readonly string[], hidden: boolean): boolean {
  return commit(store, hidden ? 'hide' : 'reveal', (s) => {
    const targets = ids.filter((id) => s.doc.objects[id] && s.doc.objects[id].hidden !== hidden)
    if (!targets.length) return null
    let doc = s.doc
    for (const id of targets) doc = patchObject(doc, id, { hidden })
    const selection = hidden
      ? { ids: s.selection.ids.filter((id) => !targets.includes(id)), active: s.selection.active && targets.includes(s.selection.active) ? null : s.selection.active }
      : s.selection
    return { doc, selection }
  })
}

export function hideSelected(store: StudioStore, unselected = false): boolean {
  const { doc, selection } = store.getState()
  const ids = unselected ? doc.order.filter((id) => !selection.ids.includes(id) && !doc.objects[id].hidden) : selection.ids
  return setHidden(store, ids, true)
}

/** Show every hidden object, and select what came back. */
export function revealAll(store: StudioStore): boolean {
  const hidden = store.getState().doc.order.filter((id) => store.getState().doc.objects[id].hidden)
  if (!setHidden(store, hidden, false)) return false
  store.setState({ selection: { ids: hidden, active: hidden[hidden.length - 1] ?? null } })
  return true
}

export function setLocked(store: StudioStore, ids: readonly string[], locked: boolean): boolean {
  return commit(store, locked ? 'lock' : 'unlock', (s) => {
    let doc = s.doc
    for (const id of ids) doc = patchObject(doc, id, { locked })
    return {
      doc,
      selection: locked ? { ids: s.selection.ids.filter((id) => !ids.includes(id)), active: s.selection.active && ids.includes(s.selection.active) ? null : s.selection.active } : s.selection,
    }
  })
}

export function renameObject(store: StudioStore, id: string, name: string): boolean {
  const trimmed = name.trim()
  return commit(store, 'rename', (s) => {
    const object = s.doc.objects[id]
    if (!object || !trimmed || object.name === trimmed) return null
    return { doc: patchObject(s.doc, id, { name: freeName(objectNames(s.doc).filter((n) => n !== object.name), trimmed) }) }
  })
}

/* ---------------- hierarchy ---------------- */

/** Parent objects, keeping them where they are in the world. Cycles are refused quietly. */
export function setParent(store: StudioStore, ids: readonly string[], parentId: string | null, keepTransform = true): boolean {
  return commit(store, parentId ? 'parent' : 'clear parent', (s) => {
    let doc = s.doc
    let changed = false
    for (const id of ids) {
      const object = doc.objects[id]
      if (!object || id === parentId || object.parentId === parentId) continue
      if (parentId && (isAncestor(doc, id, parentId) || !doc.objects[parentId])) continue
      const local = keepTransform ? localFromWorld(doc, parentId, worldMatrix(doc, id)) : {}
      doc = patchObject(doc, id, { parentId, ...local })
      changed = true
    }
    return changed ? { doc } : null
  })
}

/** Ctrl+P: the selected objects become children of the active one. */
export function parentToActive(store: StudioStore): boolean {
  const { selection } = store.getState()
  if (!selection.active) return false
  return setParent(store, selection.ids.filter((id) => id !== selection.active), selection.active)
}

/** Move an object in the outliner: before another (or last), under a parent. */
export function moveInOutliner(store: StudioStore, id: string, parentId: string | null, beforeId: string | null): boolean {
  return commit(store, 'reorder', (s) => {
    const object = s.doc.objects[id]
    if (!object) return null
    if (parentId && (parentId === id || isAncestor(s.doc, id, parentId))) return null
    let doc = s.doc
    if (object.parentId !== parentId) {
      doc = patchObject(doc, id, { parentId, ...localFromWorld(doc, parentId, worldMatrix(doc, id)) })
    }
    // the object and its subtree move as a block
    const block = [id, ...descendantsOf(doc, id)]
    const rest = doc.order.filter((other) => !block.includes(other))
    let at = beforeId ? rest.indexOf(beforeId) : -1
    if (at < 0) {
      // after the parent's last descendant, or at the very end
      const siblings = parentId ? [parentId, ...descendantsOf(doc, parentId)].filter((other) => !block.includes(other)) : []
      const tail = siblings.length ? rest.indexOf(siblings[siblings.length - 1]) + 1 : rest.length
      at = tail
    }
    const order = [...rest.slice(0, at), ...block, ...rest.slice(at)]
    if (order.join() === s.doc.order.join() && doc === s.doc) return null
    return { doc: { ...doc, order } }
  })
}

/* ---------------- transforms ---------------- */

export function setTransform(store: StudioStore, id: string, patch: Partial<Pick<SceneObject, 'position' | 'rotation' | 'scale'>>): boolean {
  return commit(store, 'transform', (s) => {
    const object = s.doc.objects[id]
    if (!object) return null
    const next = { ...object, ...patch }
    if (JSON.stringify([next.position, next.rotation, next.scale]) === JSON.stringify([object.position, object.rotation, object.scale])) return null
    return { doc: patchObject(s.doc, id, patch) }
  })
}

/** Alt+G / Alt+R / Alt+S: put location, rotation or scale back to rest. */
export function clearTransform(store: StudioStore, which: 'position' | 'rotation' | 'scale'): boolean {
  return commit(store, `clear ${which}`, (s) => {
    const ids = s.selection.ids.filter((id) => s.doc.objects[id])
    if (!ids.length) return null
    const rest: Vec3 = which === 'scale' ? [1, 1, 1] : [0, 0, 0]
    let doc = s.doc
    for (const id of ids) doc = patchObject(doc, id, { [which]: rest })
    return { doc }
  })
}

/**
 * Ctrl+A: bake location, rotation and/or scale into each selected mesh, so the
 * object's numbers go back to rest and the mesh stays where it is. Children
 * are compensated; a mesh another object also uses is left alone (the other
 * object would move), and so is anything that is not a mesh.
 */
export function applyTransforms(store: StudioStore, which: { location: boolean; rotation: boolean; scale: boolean }): { applied: number; skipped: number } {
  let applied = 0
  let skipped = 0
  commit(store, 'apply transform', (s) => {
    let doc = s.doc
    for (const id of s.selection.ids) {
      const object = doc.objects[id]
      if (!object || object.type !== 'mesh' || meshUsers(doc, object.meshId) > 1) {
        skipped++
        continue
      }
      const kept = {
        position: which.location ? ([0, 0, 0] as Vec3) : object.position,
        rotation: which.rotation ? ([0, 0, 0] as Vec3) : object.rotation,
        scale: which.scale ? ([1, 1, 1] as Vec3) : object.scale,
      }
      // mesh' = kept⁻¹ · local · mesh, so that kept · mesh' = local · mesh
      const bake = localMatrix(kept).invert().multiply(localMatrix(object))
      const mesh = applyMatrix(doc.meshes[object.meshId], bake.elements)
      doc = { ...doc, meshes: { ...doc.meshes, [object.meshId]: mesh } }
      doc = patchObject(doc, id, kept)
      for (const child of childrenOf(doc, id)) {
        const c = doc.objects[child]
        doc = patchObject(doc, child, decompose(bake.clone().multiply(localMatrix(c))))
      }
      applied++
    }
    return applied ? { doc } : null
  })
  return { applied, skipped }
}

export type OriginMode = 'originToGeometry' | 'originToCursor' | 'geometryToOrigin'

/** Move an object's origin (or its geometry to it) without moving the geometry in the world. */
export function setOrigin(store: StudioStore, mode: OriginMode): number {
  let changed = 0
  commit(store, 'set origin', (s) => {
    let doc = s.doc
    for (const id of s.selection.ids) {
      const object = doc.objects[id]
      if (!object || object.type !== 'mesh' || meshUsers(doc, object.meshId) > 1) continue
      const mesh = doc.meshes[object.meshId]
      const box = bounds(mesh)
      if (!box) continue
      let center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2]
      if (mode === 'originToCursor') center = cursorLocal(doc, id)
      const shift = new Matrix4().makeTranslation(-center[0], -center[1], -center[2])
      doc = { ...doc, meshes: { ...doc.meshes, [object.meshId]: applyMatrix(mesh, shift.elements) } }
      if (mode !== 'geometryToOrigin') {
        const local = localMatrix(object).multiply(new Matrix4().makeTranslation(center[0], center[1], center[2]))
        doc = patchObject(doc, id, decompose(local))
        for (const child of childrenOf(doc, id)) {
          doc = patchObject(doc, child, decompose(shift.clone().multiply(localMatrix(doc.objects[child]))))
        }
      }
      changed++
    }
    return changed ? { doc } : null
  })
  return changed
}

/* ---------------- the 3D cursor and snapping ---------------- */

export function setCursor(store: StudioStore, position: Vec3): void {
  const state = store.getState()
  store.setState({ doc: { ...state.doc, cursor: position.map((v) => Number(v.toFixed(5))) as Vec3 }, revision: state.revision + 1 })
}

/** Where the selection is, in the world: the median of selected objects or elements. */
export function selectionCenter(state: Pick<StudioState, 'doc' | 'selection' | 'edit'>): Vec3 | null {
  const target = editMesh(state)
  if (target) {
    if (!target.edit.selection.verts.size) return null
    const local = centroid(target.mesh, target.edit.selection.verts)
    const p = new Vector3(...local).applyMatrix4(worldMatrix(state.doc, target.object.id))
    return [p.x, p.y, p.z]
  }
  const ids = state.selection.ids.filter((id) => state.doc.objects[id])
  if (!ids.length) return null
  const sum: Vec3 = [0, 0, 0]
  for (const id of ids) {
    const p = worldPosition(state.doc, id)
    sum[0] += p[0]
    sum[1] += p[1]
    sum[2] += p[2]
  }
  return [sum[0] / ids.length, sum[1] / ids.length, sum[2] / ids.length]
}

export function cursorToSelected(store: StudioStore): boolean {
  const center = selectionCenter(store.getState())
  if (!center) return false
  setCursor(store, center)
  return true
}

export function cursorToActive(store: StudioStore): boolean {
  const { doc, selection } = store.getState()
  if (!selection.active || !doc.objects[selection.active]) return false
  setCursor(store, worldPosition(doc, selection.active))
  return true
}

/** Move the selection to the cursor: objects by their origins, elements as a group. */
export function selectionToCursor(store: StudioStore): boolean {
  return commit(store, 'selection to cursor', (s) => {
    const target = editMesh(s)
    if (target) {
      if (!target.edit.selection.verts.size) return null
      const at = cursorLocal(s.doc, target.object.id)
      const center = centroid(target.mesh, target.edit.selection.verts)
      const positions = [...target.mesh.positions]
      for (const v of target.edit.selection.verts) {
        positions[v * 3] += at[0] - center[0]
        positions[v * 3 + 1] += at[1] - center[1]
        positions[v * 3 + 2] += at[2] - center[2]
      }
      return { doc: { ...s.doc, meshes: { ...s.doc.meshes, [target.object.meshId]: { ...target.mesh, positions } } } }
    }
    const ids = topLevelSelection(s.doc, s.selection.ids)
    if (!ids.length) return null
    let doc = s.doc
    for (const id of ids) {
      const world = worldMatrix(doc, id)
      world.setPosition(...s.doc.cursor)
      doc = patchObject(doc, id, localFromWorld(doc, doc.objects[id].parentId, world))
    }
    return { doc }
  })
}

/** Round the selected objects' locations to the grid. */
export function selectionToGrid(store: StudioStore, step: number): boolean {
  return commit(store, 'selection to grid', (s) => {
    const ids = topLevelSelection(s.doc, s.selection.ids)
    if (!ids.length || step <= 0) return null
    let doc = s.doc
    for (const id of ids) {
      const world = worldMatrix(doc, id)
      const e = world.elements
      world.setPosition(Math.round(e[12] / step) * step, Math.round(e[13] / step) * step, Math.round(e[14] / step) * step)
      doc = patchObject(doc, id, localFromWorld(doc, doc.objects[id].parentId, world))
    }
    return { doc }
  })
}

/* ---------------- objects: join, shading, data ---------------- */

/** Ctrl+J: the selected meshes become part of the active one. */
export function joinObjects(store: StudioStore): boolean {
  return commit(store, 'join', (s) => {
    const active = s.selection.active ? s.doc.objects[s.selection.active] : undefined
    if (!active || active.type !== 'mesh') return null
    const others = s.selection.ids.filter((id) => id !== active.id && s.doc.objects[id]?.type === 'mesh')
    if (!others.length) return null
    const inverse = worldMatrix(s.doc, active.id).invert()
    // the slots of every part, merged: a material already in the list is the same slot (28.16.5)
    const slots = [...active.slots]
    const slotOf = (material: string | null) => {
      const at = slots.indexOf(material)
      if (at >= 0) return at
      slots.push(material)
      return slots.length - 1
    }
    const parts: { mesh: MeshData; matrix: number[]; slots?: number[] }[] = [{ mesh: s.doc.meshes[active.meshId], matrix: new Matrix4().elements }]
    for (const id of others) {
      const other = s.doc.objects[id]
      if (other.type !== 'mesh') continue
      parts.push({ mesh: s.doc.meshes[other.meshId], matrix: inverse.clone().multiply(worldMatrix(s.doc, id)).elements, slots: other.slots.map(slotOf) })
    }
    const meshId = newId('mesh')
    let doc: SceneDoc = { ...s.doc, meshes: { ...s.doc.meshes, [meshId]: joinMeshes(parts) } }
    doc = patchObject(doc, active.id, { meshId, slots })
    const objects = { ...doc.objects }
    for (const id of others) delete objects[id]
    // the joined objects' children stay where they are
    for (const id of doc.order) {
      const object = objects[id]
      if (object?.parentId && others.includes(object.parentId)) {
        objects[id] = { ...object, parentId: active.id, ...localFromWorld(s.doc, active.id, worldMatrix(s.doc, id)) } as SceneObject
      }
    }
    doc = purgeOrphans({ ...doc, objects, order: doc.order.filter((id) => !others.includes(id)) })
    return { doc, selection: single(active.id) }
  })
}

export function setSmooth(store: StudioStore, smooth: boolean): boolean {
  return commit(store, smooth ? 'shade smooth' : 'shade flat', (s) => {
    const ids = (s.edit ? [s.edit.objectId] : s.selection.ids).filter((id) => s.doc.objects[id]?.type === 'mesh')
    if (!ids.length) return null
    let doc = s.doc
    for (const id of ids) doc = patchObject(doc, id, { smooth })
    return { doc }
  })
}

export function updateObject(store: StudioStore, id: string, patch: Partial<SceneObject>, label = 'edit'): boolean {
  return commit(store, label, (s) => {
    const object = s.doc.objects[id]
    if (!object) return null
    return { doc: patchObject(s.doc, id, patch) }
  })
}

export function updateObjects(store: StudioStore, ids: readonly string[], patch: (object: SceneObject) => Partial<SceneObject> | null, label = 'edit'): boolean {
  return commit(store, label, (s) => {
    let doc = s.doc
    let changed = false
    for (const id of ids) {
      const object = doc.objects[id]
      if (!object) continue
      const next = patch(object)
      if (!next) continue
      doc = patchObject(doc, id, next)
      changed = true
    }
    return changed ? { doc } : null
  })
}

export function setActiveCamera(store: StudioStore, id: string | null): boolean {
  return commit(store, 'active camera', (s) => {
    if (id && s.doc.objects[id]?.type !== 'camera') return null
    if (s.doc.activeCameraId === id) return null
    return { doc: { ...s.doc, activeCameraId: id } }
  })
}

export function updateWorld(store: StudioStore, patch: Partial<SceneDoc['world']>): boolean {
  return commit(store, 'world', (s) => ({ doc: { ...s.doc, world: { ...s.doc.world, ...patch } } }))
}

export function updateOutput(store: StudioStore, patch: Partial<SceneDoc['output']>): boolean {
  return commit(store, 'output', (s) => ({ doc: { ...s.doc, output: { ...s.doc.output, ...patch } } }))
}

/* ---------------- modifiers ---------------- */

function modifiersOf(object: SceneObject | undefined): Modifier[] | null {
  return object && object.type === 'mesh' ? object.modifiers : null
}

export function addModifier(store: StudioStore, type: ModifierType, ids?: readonly string[]): boolean {
  return commit(store, `add ${type}`, (s) => {
    let doc = s.doc
    let changed = false
    for (const id of ids ?? s.selection.ids) {
      const list = modifiersOf(doc.objects[id])
      if (!list) continue
      doc = patchObject(doc, id, { modifiers: [...list, newModifier(type)] })
      changed = true
    }
    return changed ? { doc } : null
  })
}

/** Ctrl+1…5: a subdivision surface at that level (changing the one there already). */
export function setSubdivisionLevel(store: StudioStore, levels: number): boolean {
  return commit(store, 'subdivision', (s) => {
    let doc = s.doc
    let changed = false
    for (const id of s.edit ? [s.edit.objectId] : s.selection.ids) {
      const list = modifiersOf(doc.objects[id])
      if (!list) continue
      const at = list.findIndex((m) => m.type === 'subdivision')
      const next = at >= 0
        ? list.map((m, i) => (i === at && m.type === 'subdivision' ? { ...m, levels, enabled: levels > 0 } : m))
        : [...list, { ...newModifier('subdivision'), levels } as Modifier]
      doc = patchObject(doc, id, { modifiers: next })
      changed = true
    }
    return changed ? { doc } : null
  })
}

export function updateModifier(store: StudioStore, objectId: string, modifierId: string, patch: Partial<Modifier>): boolean {
  return commit(store, 'modifier', (s) => {
    const list = modifiersOf(s.doc.objects[objectId])
    if (!list) return null
    return { doc: patchObject(s.doc, objectId, { modifiers: list.map((m) => (m.id === modifierId ? ({ ...m, ...patch } as Modifier) : m)) }) }
  })
}

export function removeModifier(store: StudioStore, objectId: string, modifierId: string): boolean {
  return commit(store, 'remove modifier', (s) => {
    const list = modifiersOf(s.doc.objects[objectId])
    if (!list) return null
    return { doc: patchObject(s.doc, objectId, { modifiers: list.filter((m) => m.id !== modifierId) }) }
  })
}

export function moveModifier(store: StudioStore, objectId: string, modifierId: string, offset: number): boolean {
  return commit(store, 'move modifier', (s) => {
    const list = modifiersOf(s.doc.objects[objectId])
    if (!list) return null
    const from = list.findIndex((m) => m.id === modifierId)
    const to = from + offset
    if (from < 0 || to < 0 || to >= list.length) return null
    const next = [...list]
    const [item] = next.splice(from, 1)
    next.splice(to, 0, item)
    return { doc: patchObject(s.doc, objectId, { modifiers: next }) }
  })
}

/** Bake one modifier (and those above it, which it is computed on) into the mesh. */
export function applyModifierToMesh(store: StudioStore, objectId: string, modifierId: string): boolean {
  return commit(store, 'apply modifier', (s) => {
    const object = s.doc.objects[objectId]
    if (!object || object.type !== 'mesh') return null
    const at = object.modifiers.findIndex((m) => m.id === modifierId)
    if (at < 0) return null
    let mesh = s.doc.meshes[object.meshId]
    for (let i = 0; i <= at; i++) if (object.modifiers[i].enabled) mesh = bakeModifier(mesh, object.modifiers[i])
    // a mesh shared with another object gets its own copy first
    const meshId = meshUsers(s.doc, object.meshId) > 1 ? newId('mesh') : object.meshId
    let doc: SceneDoc = { ...s.doc, meshes: { ...s.doc.meshes, [meshId]: mesh } }
    doc = patchObject(doc, objectId, { meshId, modifiers: object.modifiers.slice(at + 1) })
    return { doc: purgeOrphans(doc) }
  })
}

/* ---------------- materials ---------------- */

export function newMaterial(store: StudioStore, name: string, assignTo?: readonly string[], from?: MaterialData, slot = 0): string {
  const id = newId('mat')
  commit(store, 'new material', (s) => {
    const material: MaterialData = from ? { ...from, id, name: freeName(Object.values(s.doc.materials).map((m) => m.name), from.name) } : defaultMaterial(id, freeName(Object.values(s.doc.materials).map((m) => m.name), name))
    let doc: SceneDoc = { ...s.doc, materials: { ...s.doc.materials, [id]: material } }
    for (const objectId of assignTo ?? s.selection.ids) doc = withSlot(doc, objectId, slot, id)
    return { doc }
  })
  return id
}

/** An object with a material in a slot (a mesh's) or as its override (a model's, slot 0 only). */
function withSlot(doc: SceneDoc, objectId: string, slot: number, materialId: string | null): SceneDoc {
  const object = doc.objects[objectId]
  if (object?.type === 'mesh') {
    const slots = [...object.slots]
    while (slots.length <= slot) slots.push(null)
    slots[slot] = materialId
    return patchObject(doc, objectId, { slots })
  }
  if (object?.type === 'model' && slot === 0) return patchObject(doc, objectId, { materialId })
  return doc
}

/** A new, empty material slot at the end of a mesh object's list. */
export function addSlot(store: StudioStore, objectId: string): boolean {
  return commit(store, 'add slot', (s) => {
    const object = s.doc.objects[objectId]
    if (object?.type !== 'mesh' || object.slots.length >= 256) return null
    return { doc: patchObject(s.doc, objectId, { slots: [...object.slots, null] }) }
  })
}

/**
 * Remove a mesh object's slot: the faces that used it take the slot before
 * it, and the ones after it move down by one. Refused when the mesh is shared
 * with another object (its faces' slots are that object's too) and a face uses
 * the slot or one after it, and for the last slot left.
 */
export function removeSlot(store: StudioStore, objectId: string, slot: number): boolean {
  return commit(store, 'remove slot', (s) => {
    const object = s.doc.objects[objectId]
    if (object?.type !== 'mesh' || object.slots.length <= 1 || slot < 0 || slot >= object.slots.length) return null
    const mesh = s.doc.meshes[object.meshId]
    if (!mesh) return null
    const touched = mesh.faceMaterials.some((m) => m >= slot)
    if (touched && meshUsers(s.doc, object.meshId) > 1) return null
    const slots = object.slots.filter((_, i) => i !== slot)
    let doc = patchObject(s.doc, objectId, { slots })
    if (touched) {
      const faceMaterials = mesh.faceMaterials.map((m) => (m === slot ? Math.max(0, slot - 1) : m > slot ? m - 1 : m))
      doc = { ...doc, meshes: { ...doc.meshes, [object.meshId]: { ...mesh, faceMaterials } } }
    }
    return { doc }
  })
}

/**
 * Put a material in a slot of the selected objects (slot 0 by default): a
 * mesh's slot, or a model's override. A mesh with fewer slots gets empty ones
 * up to it.
 */
export function assignMaterial(store: StudioStore, materialId: string | null, ids?: readonly string[], slot = 0): boolean {
  return commit(store, 'assign material', (s) => {
    if (materialId && !s.doc.materials[materialId]) return null
    let doc = s.doc
    let changed = false
    for (const id of ids ?? s.selection.ids) {
      const object = doc.objects[id]
      const next = withSlot(doc, id, slot, materialId)
      if (next !== doc && (object?.type !== 'mesh' || object.slots[slot] !== materialId) && (object?.type !== 'model' || object.materialId !== materialId)) {
        doc = next
        changed = true
      }
    }
    return changed ? { doc } : null
  })
}

/** A mesh's own copy (a duplicate that is not linked): every array new, attributes and all. */
function copyMesh(mesh: MeshData): MeshData {
  return {
    positions: [...mesh.positions],
    faces: mesh.faces.map((f) => [...f]),
    edges: mesh.edges.map(([a, b]) => [a, b]),
    uvs: mesh.uvs.map((uv) => [...uv]),
    faceMaterials: [...mesh.faceMaterials],
    edgeFlags: mesh.edgeFlags.map((flags) => [...flags]),
  }
}

/**
 * Change a material: its graph, its flat PBR fields (written into the graph),
 * or its own settings. The flat fields are recomputed from the graph, so the
 * viewport and the exporters, which read only those until #740, see the
 * graph's result (`patchMaterial`). A patch that changes nothing is no step.
 */
export function updateMaterial(store: StudioStore, materialId: string, patch: Partial<MaterialData>): boolean {
  return commit(store, 'material', (s) => {
    const material = s.doc.materials[materialId]
    if (!material) return null
    const next = patchMaterial(material, patch)
    return next === material ? null : { doc: { ...s.doc, materials: { ...s.doc.materials, [materialId]: next } } }
  })
}

/** Replace a material's node graph (what the node editor does), repaired first so it cannot hold a bad link. */
export function setMaterialGraph(store: StudioStore, materialId: string, graph: MaterialGraph): boolean {
  const clean = normalizeGraph(graph)
  if (!clean) return false
  // what the repair did not touch stays the same object: the editor draws again only the nodes that changed
  const keep = <T,>(next: T, given: T | undefined): T => (given !== undefined && JSON.stringify(next) === JSON.stringify(given) ? given : next)
  const nodes: MaterialGraph['nodes'] = {}
  for (const [id, node] of Object.entries(clean.nodes)) nodes[id] = keep(node, graph.nodes[id])
  return updateMaterial(store, materialId, { graph: { ...clean, nodes, links: keep(clean.links, graph.links) } })
}

/** A new material made of a graph (a preset's), worn by some objects or by none. */
export function newMaterialFrom(store: StudioStore, name: string, graph: MaterialGraph, assignTo: readonly string[] = [], slot = 0): string {
  return newMaterial(store, name, assignTo, patchMaterial(defaultMaterial('', name), { graph }), slot)
}

/** Give an object its own copy of a material it shares; null when it does not wear it or wears it alone. */
export function makeMaterialSingleUser(store: StudioStore, materialId: string, objectId: string): string | null {
  const id = newId('mat')
  const done = commit(store, 'material single user', (s) => {
    const material = s.doc.materials[materialId]
    const object = s.doc.objects[objectId]
    if (!material || !object || !materialsOf(object).includes(materialId) || materialUsers(s.doc, materialId) < 2) return null
    const copy = { ...material, id, name: freeName(Object.values(s.doc.materials).map((m) => m.name), material.name) }
    const doc: SceneDoc = { ...s.doc, materials: { ...s.doc.materials, [id]: copy } }
    const own = (m: string | null) => (m === materialId ? id : m)
    return { doc: object.type === 'mesh' ? patchObject(doc, objectId, { slots: object.slots.map(own) }) : patchObject(doc, objectId, { materialId: id }) }
  })
  return done ? id : null
}

/** The active object's materials on every other selected object, shared: changing one changes them all. */
export function linkMaterials(store: StudioStore): boolean {
  return commit(store, 'link materials', (s) => {
    const active = s.selection.active ? s.doc.objects[s.selection.active] : undefined
    if (!active) return null
    const worn = materialsOf(active)
    let doc = s.doc
    for (const id of s.selection.ids) {
      const object = doc.objects[id]
      if (id === active.id || !object || !worn.length) continue
      if (object.type === 'mesh') {
        // a slot past the active object's list keeps what it has: faces may use it
        const slots = [...worn, ...object.slots.slice(worn.length)]
        if (JSON.stringify(slots) !== JSON.stringify(object.slots)) doc = patchObject(doc, id, { slots })
      } else if (object.type === 'model' && object.materialId !== worn[0]) doc = patchObject(doc, id, { materialId: worn[0] })
    }
    return doc === s.doc ? null : { doc }
  })
}

/** Remove every material no object wears: only ever because someone asked. */
export function purgeMaterials(store: StudioStore): boolean {
  return commit(store, 'purge materials', (s) => {
    const used = Object.entries(s.doc.materials).filter(([id]) => materialUsers(s.doc, id) > 0)
    return used.length === Object.keys(s.doc.materials).length ? null : { doc: { ...s.doc, materials: Object.fromEntries(used) } }
  })
}

export function deleteMaterial(store: StudioStore, materialId: string): boolean {
  return commit(store, 'delete material', (s) => {
    if (!s.doc.materials[materialId]) return null
    const materials = { ...s.doc.materials }
    delete materials[materialId]
    let doc: SceneDoc = { ...s.doc, materials }
    for (const id of doc.order) {
      const object = doc.objects[id]
      if (object.type === 'mesh' && object.slots.includes(materialId)) doc = patchObject(doc, id, { slots: object.slots.map((m) => (m === materialId ? null : m)) })
      if (object.type === 'model' && object.materialId === materialId) doc = patchObject(doc, id, { materialId: null })
    }
    return { doc }
  })
}

/* ---------------- Edit mode ---------------- */

const remembered = new WeakMap<StudioStore, Map<string, { count: number; selectMode: SelectMode; selection: MeshSelection }>>()

export function enterEditMode(store: StudioStore): boolean {
  const state = store.getState()
  if (state.readOnly || state.mode === 'edit') return false
  const id = state.selection.active
  const object = id ? state.doc.objects[id] : undefined
  if (!object || object.type !== 'mesh' || effectivelyHidden(state.doc, object.id)) return false
  const mesh = state.doc.meshes[object.meshId]
  const memory = remembered.get(store)?.get(object.meshId)
  const selectMode = memory?.selectMode ?? 'vert'
  const selection = memory && memory.count === vertexCount(mesh) ? memory.selection : selectAllElements(mesh)
  const edit: EditState = { objectId: object.id, selectMode, selection: flush(mesh, selection, selectMode) }
  store.setState({ mode: 'edit', edit, selection: { ids: [object.id], active: object.id }, tool: state.tool === 'cursor' ? 'cursor' : state.tool === 'extrude' || state.tool === 'inset' || state.tool === 'loopcut' ? 'select' : state.tool })
  return true
}

export function exitEditMode(store: StudioStore): void {
  const state = store.getState()
  if (state.mode !== 'edit') return
  const target = editMesh(state)
  if (target) {
    const memory = remembered.get(store) ?? new Map()
    memory.set(target.object.meshId, { count: vertexCount(target.mesh), selectMode: target.edit.selectMode, selection: target.edit.selection })
    remembered.set(store, memory)
  }
  const tool = state.tool === 'extrude' || state.tool === 'inset' || state.tool === 'loopcut' ? 'select' : state.tool
  store.setState({ mode: 'object', edit: null, tool })
}

export function toggleEditMode(store: StudioStore): boolean {
  if (store.getState().mode === 'edit') {
    exitEditMode(store)
    return true
  }
  return enterEditMode(store)
}

export function setSelectMode(store: StudioStore, selectMode: SelectMode): void {
  const target = editMesh(store.getState())
  if (!target || target.edit.selectMode === selectMode) return
  store.setState({ edit: { ...target.edit, selectMode, selection: convert(target.mesh, target.edit.selection, selectMode) } })
}

export type ElementPick = { kind: 'vert'; index: number } | { kind: 'edge'; key: string } | { kind: 'face'; index: number }

/** Click and box selection inside the mesh being edited. */
export function selectElements(store: StudioStore, picks: readonly ElementPick[], how: PickMode): void {
  const target = editMesh(store.getState())
  if (!target) return
  const { mesh, edit } = target
  const mode = edit.selectMode
  const current = edit.selection
  const ofMode = (selection: MeshSelection) => (mode === 'vert' ? selection.verts : mode === 'edge' ? selection.edges : selection.faces) as ReadonlySet<number | string>
  const ids = picks.map((pick) => (pick.kind === 'edge' ? pick.key : pick.index))
  const base = new Set<number | string>(how === 'set' ? [] : ofMode(current))
  for (const id of ids) {
    if (how === 'subtract') base.delete(id)
    else if (how === 'toggle' && picks.length === 1 && base.has(id)) base.delete(id)
    else base.add(id)
  }
  const next = mode === 'vert' ? fromVerts(mesh, base as Set<number>) : mode === 'edge' ? fromEdges(mesh, base as Set<string>) : fromFaces(mesh, base as Set<number>)
  store.setState({ edit: { ...edit, selection: next } })
}

export function selectLoop(store: StudioStore, edge: string, how: PickMode, ring = false): void {
  const target = editMesh(store.getState())
  if (!target) return
  const keys = ring ? edgeRing(target.mesh, edge) : [...edgeLoop(target.mesh, edge)]
  const loopSelection = fromEdges(target.mesh, keys)
  const mode = target.edit.selectMode
  const picks: ElementPick[] = mode === 'face'
    ? [...loopFaces(target.mesh, keys)].map((index) => ({ kind: 'face' as const, index }))
    : mode === 'edge'
      ? keys.map((key) => ({ kind: 'edge' as const, key }))
      : [...loopSelection.verts].map((index) => ({ kind: 'vert' as const, index }))
  selectElements(store, picks, how)
}

/** The faces between consecutive ring edges: what a face-mode loop selects. */
function loopFaces(mesh: MeshData, keys: string[]): Set<number> {
  const set = new Set(keys)
  const out = new Set<number>()
  mesh.faces.forEach((face, f) => {
    let hits = 0
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const b = face[(i + 1) % face.length]
      if (set.has(a < b ? `${a}_${b}` : `${b}_${a}`)) hits++
    }
    if (hits >= 2) out.add(f)
  })
  return out
}

export function selectLinkedElements(store: StudioStore, from?: ElementPick): void {
  const target = editMesh(store.getState())
  if (!target) return
  const { mesh, edit } = target
  let seed = edit.selection
  if (from) {
    seed = from.kind === 'face' ? fromFaces(mesh, [from.index]) : from.kind === 'edge' ? fromEdges(mesh, [from.key]) : fromVerts(mesh, [from.index])
    const add = linked(mesh, seed, 'vert')
    const merged = fromVerts(mesh, [...edit.selection.verts, ...add.verts])
    store.setState({ edit: { ...edit, selection: convert(mesh, merged, edit.selectMode) } })
    return
  }
  if (edit.selectMode === 'face') {
    store.setState({ edit: { ...edit, selection: fromFaces(mesh, linkedFaces(mesh, edit.selection.faces)) } })
    return
  }
  store.setState({ edit: { ...edit, selection: linked(mesh, seed, edit.selectMode) } })
}

export function growSelection(store: StudioStore, more: boolean): void {
  const target = editMesh(store.getState())
  if (!target) return
  const { mesh, edit } = target
  store.setState({ edit: { ...edit, selection: more ? grow(mesh, edit.selection, edit.selectMode) : shrink(mesh, edit.selection, edit.selectMode) } })
}

/** One undo step that changes the edited mesh and its selection. */
function editCommit(
  store: StudioStore,
  label: string,
  run: (mesh: MeshData, edit: EditState, state: StudioState) => { mesh: MeshData; selection: MeshSelection } | null,
  last?: { operatorId: string; params: Params },
): boolean {
  return commit(store, label, (s) => {
    const target = editMesh(s)
    if (!target) return null
    const result = run(target.mesh, target.edit, s)
    if (!result) return null
    const change: Change = {
      doc: { ...s.doc, meshes: { ...s.doc.meshes, [target.object.meshId]: result.mesh } },
      edit: { ...target.edit, selection: flush(result.mesh, result.selection, target.edit.selectMode) },
    }
    return change
  }, last)
}

export function editHasSelection(state: StudioState): boolean {
  const target = editMesh(state)
  return !!target && !isEmpty(target.edit.selection)
}

/** E: extrude in place. The caller starts the move that carries it out. */
export function extrudeSelected(store: StudioStore): { normal: Vec3 | null } | null {
  let normal: Vec3 | null = null
  const done = editCommit(store, 'extrude', (mesh, edit) => {
    if (isEmpty(edit.selection)) return null
    const result = extrude(mesh, edit.selection)
    normal = result.normal
    return result
  })
  return done ? { normal } : null
}

export function insetSelected(store: StudioStore, params: Params): boolean {
  const thickness = Number(params.thickness ?? 0.1)
  const depth = Number(params.depth ?? 0)
  const individual = Boolean(params.individual)
  return editCommit(store, 'inset', (mesh, edit) => {
    if (!edit.selection.faces.size) return null
    return inset(mesh, edit.selection, thickness, depth, individual)
  }, { operatorId: 'mesh.inset', params: { thickness, depth, individual } })
}

export function deleteElements(store: StudioStore, kind: DeleteKind): boolean {
  return editCommit(store, 'delete', (mesh, edit) => {
    if (isEmpty(edit.selection)) return null
    return { mesh: deleteSelected(mesh, edit.selection, kind), selection: NOTHING }
  })
}

export function fillSelected(store: StudioStore): boolean {
  return editCommit(store, 'fill', (mesh, edit) => {
    if (edit.selection.verts.size < 2) return null
    const result = fill(mesh, edit.selection)
    return result.mesh === mesh ? null : result
  })
}

export function mergeElements(store: StudioStore, at: MergeAt): boolean {
  return editCommit(store, 'merge', (mesh, edit, state) => {
    if (edit.selection.verts.size < 2) return null
    const cursor = cursorLocal(state.doc, edit.objectId)
    return mergeSelected(mesh, edit.selection, at, cursor)
  })
}

export function removeDoubles(store: StudioStore, params: Params): number {
  const distance = Math.max(0, Number(params.distance ?? 0.0001))
  let removed = 0
  editCommit(store, 'merge by distance', (mesh, edit) => {
    const result = mergeByDistance(mesh, isEmpty(edit.selection) ? null : edit.selection, distance)
    removed = result.removed
    return removed ? result : null
  }, { operatorId: 'mesh.removeDoubles', params: { distance } })
  return removed
}

export function subdivideSelected(store: StudioStore, params: Params): boolean {
  const cuts = Math.max(1, Math.round(Number(params.cuts ?? 1)))
  return editCommit(store, 'subdivide', (mesh, edit) => {
    if (!edit.selection.edges.size) return null
    return subdivide(mesh, edit.selection, cuts)
  }, { operatorId: 'mesh.subdivide', params: { cuts } })
}

export function loopCutAt(store: StudioStore, params: Params): boolean {
  const edge = String(params.edge ?? '')
  const cuts = Math.max(1, Math.round(Number(params.cuts ?? 1)))
  const factor = Math.min(0.99, Math.max(0.01, Number(params.factor ?? 0.5)))
  return editCommit(store, 'loop cut', (mesh) => {
    if (!edge) return null
    const result = loopCut(mesh, edge, cuts, factor)
    return result.mesh === mesh ? null : result
  }, { operatorId: 'mesh.loopCut', params: { edge, cuts, factor } })
}

export function duplicateElements(store: StudioStore): boolean {
  return editCommit(store, 'duplicate', (mesh, edit) => (isEmpty(edit.selection) ? null : duplicateGeometry(mesh, edit.selection)))
}

export function flipSelected(store: StudioStore): boolean {
  return editCommit(store, 'flip normals', (mesh, edit) => {
    if (!edit.selection.faces.size) return null
    const flipped = flipNormals(mesh, edit.selection.faces)
    return { mesh: flipped, selection: edit.selection }
  })
}

export function recalculateSelected(store: StudioStore, inside = false): boolean {
  return editCommit(store, 'recalculate normals', (mesh, edit) => {
    const only = edit.selection.faces.size ? edit.selection.faces : edit.hidden ? new Set(mesh.faces.map((_, f) => f).filter((f) => !edit.hidden!.faces.has(f))) : undefined
    return { mesh: recalculateNormals(mesh, only, inside), selection: edit.selection }
  })
}

export function smoothSelected(store: StudioStore, params: Params): boolean {
  const factor = Math.min(1, Math.max(0, Number(params.factor ?? 0.5)))
  const iterations = Math.max(1, Math.round(Number(params.iterations ?? 1)))
  return editCommit(store, 'smooth vertices', (mesh, edit) => {
    if (!edit.selection.verts.size) return null
    return { mesh: smoothVertices(mesh, edit.selection, factor, iterations), selection: edit.selection }
  }, { operatorId: 'mesh.smooth', params: { factor, iterations } })
}

/** P: the selected faces become an object of their own (same transform, same material). */
export function separateSelected(store: StudioStore): string | null {
  const id = newId('obj')
  const done = commit(store, 'separate', (s) => {
    const target = editMesh(s)
    if (!target) return null
    const parts = separate(target.mesh, target.edit.selection)
    if (!parts || (!parts.separated.faces.length && !parts.separated.edges.length)) return null
    const meshId = newId('mesh')
    const source = target.object
    const copy: SceneObject = { ...source, id, meshId, name: freeName(objectNames(s.doc), source.name), modifiers: source.modifiers.map((m) => ({ ...m, id: newId('mod') })) }
    let doc: SceneDoc = { ...s.doc, meshes: { ...s.doc.meshes, [source.meshId]: parts.kept, [meshId]: parts.separated } }
    doc = insertObject(doc, copy, source.id)
    return { doc, edit: { ...target.edit, selection: NOTHING } }
  })
  return done ? id : null
}

/* ---------------- UVs, edge flags, face slots (28.16.7) ---------------- */

/** The faces an Edit Mode UV operation acts on: the selected ones, or every face when none is. */
function uvTargets(mesh: MeshData, edit: EditState): number[] {
  const faces = [...edit.selection.faces]
  return faces.length ? faces : mesh.faces.map((_, f) => f).filter((f) => !edit.hidden?.faces.has(f))
}

/** Mark or clear a flag (seam, sharp) on the selected edges. */
export function markEdges(store: StudioStore, flag: number, on: boolean): boolean {
  const label = flag === SEAM ? (on ? 'mark seam' : 'clear seam') : on ? 'mark sharp' : 'clear sharp'
  return editCommit(store, label, (mesh, edit) => {
    if (!edit.selection.edges.size) return null
    const next = setEdgeFlag(mesh, edit.selection.edges, flag, on)
    return next === mesh ? null : { mesh: next, selection: edit.selection }
  })
}

/** Give the selected faces a slot of their object. */
export function assignSlotToFaces(store: StudioStore, slot: number): boolean {
  return editCommit(store, 'assign material', (mesh, edit) => {
    if (!edit.selection.faces.size) return null
    const next = setFaceMaterial(mesh, edit.selection.faces, slot)
    return next === mesh ? null : { mesh: next, selection: edit.selection }
  })
}

/** Select the faces that wear a slot. */
export function selectSlotFaces(store: StudioStore, slot: number): boolean {
  const target = editMesh(store.getState())
  if (!target) return false
  const faces = target.mesh.faceMaterials.flatMap((m, f) => (m === slot ? [f] : []))
  setEditSelection(store, fromFaces(target.mesh, faces), 'face')
  return true
}

export type UnwrapMethod = 'seams' | 'smart'

/** Unwrap the selected faces (all, when none is): along their seams by LSCM, or by Smart UV project. */
export function unwrapSelected(store: StudioStore, method: UnwrapMethod, params: Params = {}): boolean {
  const margin = Number(params.margin ?? 0.01)
  const angle = Number(params.angle ?? 66)
  return editCommit(store, method === 'smart' ? 'smart uv project' : 'unwrap', (mesh, edit) => {
    const faces = uvTargets(mesh, edit)
    if (!faces.length) return null
    return { mesh: method === 'smart' ? smartProject(mesh, faces, angle, margin) : unwrapSeams(mesh, faces, margin), selection: edit.selection }
  }, { operatorId: method === 'smart' ? 'uv.smartProject' : 'uv.unwrap', params: method === 'smart' ? { angle, margin } : { margin } })
}

/** Lay the selected faces' islands out in the unit square. */
export function packSelectedUvs(store: StudioStore, params: Params = {}): boolean {
  const margin = Number(params.margin ?? 0.01)
  return editCommit(store, 'pack islands', (mesh, edit) => {
    const faces = uvTargets(mesh, edit)
    if (!faces.length) return null
    return { mesh: packIslands(mesh, uvIslands(mesh, faces), margin), selection: edit.selection }
  }, { operatorId: 'uv.pack', params: { margin } })
}

/** Move, turn and scale the selected faces' UVs about their centre; fit them to the unit square. */
export function transformSelectedUvs(store: StudioStore, change: { offset?: [number, number]; rotation?: number; scale?: [number, number]; fit?: boolean }, label = 'uv transform'): boolean {
  return editCommit(store, label, (mesh, edit) => {
    const faces = uvTargets(mesh, edit)
    if (!faces.length) return null
    const next = change.fit ? fitUvs(mesh, faces, 0) : moveUvs(mesh, faces, change)
    return next === mesh ? null : { mesh: next, selection: edit.selection }
  })
}

/** Set, change or remove a material's texture map (normal, roughness, metalness, occlusion, emission, alpha). */
export function setMaterialMap(store: StudioStore, materialId: string, kind: MapKind, map: TextureMap | null): boolean {
  const material = store.getState().doc.materials[materialId]
  if (!material) return false
  const graph = setMap(material.graph, kind, map)
  return graph === material.graph ? false : updateMaterial(store, materialId, { graph })
}

/* ---------------- bevel and knife (28.16.8) ---------------- */

/** A tenth of the selection's mean edge length: a bevel that shows, on any scale. */
function defaultWidth(mesh: MeshData, keys: Iterable<string>): number {
  let total = 0
  let count = 0
  for (const key of keys) {
    const [a, b] = key.split('_').map(Number)
    total += Math.hypot(mesh.positions[a * 3] - mesh.positions[b * 3], mesh.positions[a * 3 + 1] - mesh.positions[b * 3 + 1], mesh.positions[a * 3 + 2] - mesh.positions[b * 3 + 2])
    count++
  }
  return count ? Math.round((total / count) * 0.1 * 1000) / 1000 : 0.1
}

/** Ctrl+B: bevel the selected edges; the new faces are selected. Width, segments and profile adjust after. */
export function bevelSelected(store: StudioStore, params: Params = {}): boolean {
  const target = editMesh(store.getState())
  if (!target) return false
  const width = Number(params.width ?? defaultWidth(target.mesh, target.edit.selection.edges))
  const segments = Math.max(1, Math.round(Number(params.segments ?? 1)))
  const profile = Number(params.profile ?? 0.5)
  return editCommit(store, 'bevel', (mesh, edit) => {
    if (!edit.selection.edges.size) return null
    const next = bevelEdges(mesh, edit.selection.edges, { width, segments, profile })
    if (next === mesh) return null
    const created = next.faces.map((_, f) => f).filter((f) => f >= mesh.faces.length)
    return { mesh: next, selection: fromFaces(next, created) }
  }, { operatorId: 'mesh.bevel', params: { width, segments, profile } })
}

/** Ctrl+Shift+B: bevel the selected vertices. */
export function bevelSelectedVertices(store: StudioStore, params: Params = {}): boolean {
  const target = editMesh(store.getState())
  if (!target) return false
  const verts = target.edit.selection.verts
  const around = new Set<string>()
  for (const [a, b] of target.mesh.faces.flatMap((face) => face.map((v, i) => [v, face[(i + 1) % face.length]] as [number, number]))) if (verts.has(a)) around.add(`${Math.min(a, b)}_${Math.max(a, b)}`)
  const width = Number(params.width ?? defaultWidth(target.mesh, around) * 2)
  const segments = Math.max(1, Math.round(Number(params.segments ?? 1)))
  const profile = Number(params.profile ?? 0.5)
  return editCommit(store, 'bevel vertices', (mesh, edit) => {
    if (!edit.selection.verts.size) return null
    const next = bevelVertices(mesh, edit.selection.verts, { width, segments, profile })
    if (next === mesh) return null
    const created = next.faces.map((_, f) => f).filter((f) => f >= mesh.faces.length)
    return { mesh: next, selection: fromFaces(next, created) }
  }, { operatorId: 'mesh.bevelVertices', params: { width, segments, profile } })
}

/** The knife's cut, confirmed: one step; the cut's vertices are selected. Returns how many steps cut nothing. */
export function knifeAt(store: StudioStore, points: readonly KnifePoint[]): number | null {
  let skipped: number | null = null
  editCommit(store, 'knife', (mesh, edit) => {
    const result = knifeCut(mesh, points)
    skipped = result.skipped
    if (result.mesh.faces.length === mesh.faces.length && result.mesh.positions.length === mesh.positions.length) return null
    return { mesh: result.mesh, selection: edit.selectMode === 'face' ? fromVerts(result.mesh, []) : fromVerts(result.mesh, result.verts) }
  })
  return skipped
}

/* ---------------- hiding and selection tools in Edit Mode (28.16.9) ---------------- */

/** H: hide the selected elements; Shift+H: hide the others. One step. */
export function hideElements(store: StudioStore, unselected = false): boolean {
  return commit(store, 'hide', (s) => {
    const target = editMesh(s)
    if (!target || isEmpty(target.edit.selection)) return null
    const { mesh, edit } = target
    const hidden = (unselected ? hideUnselected : hideSelection)(mesh, edit.selection, edit.selectMode, edit.hidden)
    return { edit: { ...edit, hidden, selection: unselected ? edit.selection : NOTHING } }
  })
}

/** Alt+H: everything hidden is shown again, and selected. One step. */
export function revealElements(store: StudioStore): boolean {
  return commit(store, 'reveal', (s) => {
    const target = editMesh(s)
    if (!target || !hasHidden(target.edit.hidden)) return null
    const { mesh, edit } = target
    const { hidden, ...rest } = edit
    const selection = edit.selectMode === 'vert' ? fromVerts(mesh, hidden!.verts) : edit.selectMode === 'edge' ? fromEdges(mesh, hidden!.edges) : fromFaces(mesh, hidden!.faces)
    return { edit: { ...rest, selection } }
  })
}

/** Shift+G: add to the selection what is like it. */
export function selectSimilarElements(store: StudioStore, kind: SimilarKind): void {
  const target = editMesh(store.getState())
  if (!target) return
  const { mesh, edit } = target
  setEditSelection(store, selectSimilar(mesh, edit.selection, edit.selectMode, kind, 0.01, edit.hidden))
}

/** Ctrl+click: add the shortest path between two elements. False when nothing joins them. */
export function selectPath(store: StudioStore, from: ElementPick, to: ElementPick): boolean {
  const target = editMesh(store.getState())
  if (!target || from.kind !== to.kind || from.kind !== target.edit.selectMode) return false
  const { mesh, edit } = target
  const id = (pick: ElementPick) => (pick.kind === 'edge' ? pick.key : pick.index)
  const path = shortestPath(mesh, edit.selectMode, id(from), id(to), edit.hidden)
  if (!path) return false
  const join = <T,>(a: ReadonlySet<T>, b: ReadonlySet<T>) => new Set([...a, ...b])
  const s = edit.selection
  setEditSelection(store, edit.selectMode === 'vert' ? fromVerts(mesh, join(s.verts, path.verts)) : edit.selectMode === 'edge' ? fromEdges(mesh, join(s.edges, path.edges)) : fromFaces(mesh, join(s.faces, path.faces)))
  return true
}
