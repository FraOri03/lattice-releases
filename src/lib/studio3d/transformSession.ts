import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Orientation, Pivot, StudioState } from './editor'
import { editMesh } from './editor'
import type { MeshData, SceneDoc, Vec3 } from './model'
import { topLevelSelection } from './actions'
import { continuousEuler, decompose, parentMatrix, worldMatrix } from './transform'

/**
 * One move, rotation or scale of the selection, from the moment it starts to
 * the moment it is confirmed — what G, R and S drive with the pointer and
 * typed numbers, and what the gizmo drives by its handles.
 *
 * The session records where everything started; each step computes the scene
 * afresh from that start and a single transform, so nothing accumulates
 * rounding, a typed number replaces the pointer's value exactly, and cancel is
 * simply "the start".
 */

export type TransformKind = 'translate' | 'rotate' | 'scale'

export interface TransformValue {
  kind: TransformKind
  /** World-space offset. */
  translate?: Vector3
  /** Snapped to a face (28.16.9): each object turned so its up (Y) is `normal`, about `base`, before the move. */
  align?: { normal: Vector3; base: Vector3 }
  /** World-space axis (unit) and angle in radians. */
  axis?: Vector3
  angle?: number
  /** Factors along the session's three axes. */
  scale?: Vector3
}

interface ObjectStart {
  id: string
  startWorld: Matrix4
  parentInverse: Matrix4
  start: { position: Vec3; rotation: Vec3; scale: Vec3 }
}

interface VertexStart {
  objectId: string
  meshId: string
  mesh: MeshData
  indices: number[]
  /** World positions at the start, per index above. */
  points: Vector3[]
  /** 1 for the selection; between 0 and 1 for what proportional editing drags along. */
  weights: number[]
  world: Matrix4
  worldInverse: Matrix4
}

export interface TransformSession {
  pivot: Vector3
  /** The session's axes as columns: identity for global, the active object's rotation for local. */
  basis: Matrix4
  individual: boolean
  objects: ObjectStart[] | null
  vertices: VertexStart | null
}

const smoothstep = (t: number) => t * t * (3 - 2 * t)

export function startSession(
  state: Pick<StudioState, 'doc' | 'selection' | 'edit' | 'mode'>,
  options: { pivot: Pivot; orientation: Orientation; proportional?: number | null },
): TransformSession | null {
  const { doc } = state
  const target = editMesh(state)
  if (target) {
    const selected = [...target.edit.selection.verts]
    if (!selected.length) return null
    const world = worldMatrix(doc, target.object.id)
    const worldPoint = (v: number) => new Vector3(target.mesh.positions[v * 3], target.mesh.positions[v * 3 + 1], target.mesh.positions[v * 3 + 2]).applyMatrix4(world)
    const indices = [...selected]
    const weights = selected.map(() => 1)
    const radius = options.proportional ?? 0
    if (radius > 0) {
      // every other vertex within reach, by its distance to the nearest selected one (along the surface's edges is the next step)
      const chosen = new Set(selected)
      const selectedPoints = selected.map(worldPoint)
      const count = target.mesh.positions.length / 3
      for (let v = 0; v < count; v++) {
        if (chosen.has(v) || target.edit.hidden?.verts.has(v)) continue
        const p = worldPoint(v)
        let nearest = Infinity
        for (const q of selectedPoints) nearest = Math.min(nearest, p.distanceTo(q))
        if (nearest < radius) {
          indices.push(v)
          weights.push(smoothstep(1 - nearest / radius))
        }
      }
    }
    const points = indices.map(worldPoint)
    const center = new Vector3()
    for (let i = 0; i < selected.length; i++) center.add(points[i])
    center.divideScalar(selected.length)
    const pivot = options.pivot === 'cursor' ? new Vector3(...doc.cursor) : center
    return {
      pivot,
      basis: options.orientation === 'local' ? rotationOf(world) : new Matrix4(),
      individual: false,
      objects: null,
      vertices: { objectId: target.object.id, meshId: target.object.meshId, mesh: target.mesh, indices, points, weights, world, worldInverse: world.clone().invert() },
    }
  }
  const ids = topLevelSelection(doc, state.selection.ids.filter((id) => doc.objects[id] && !doc.objects[id].locked))
  if (!ids.length) return null
  const objects: ObjectStart[] = ids.map((id) => {
    const object = doc.objects[id]
    return {
      id,
      startWorld: worldMatrix(doc, id),
      parentInverse: parentMatrix(doc, id).invert(),
      start: { position: object.position, rotation: object.rotation, scale: object.scale },
    }
  })
  const origins = objects.map((o) => new Vector3().setFromMatrixPosition(o.startWorld))
  let pivot: Vector3
  if (options.pivot === 'cursor') pivot = new Vector3(...doc.cursor)
  else if (options.pivot === 'active' && state.selection.active && doc.objects[state.selection.active]) {
    pivot = new Vector3().setFromMatrixPosition(worldMatrix(doc, state.selection.active))
  } else {
    pivot = origins.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(origins.length)
  }
  const active = state.selection.active && ids.includes(state.selection.active) ? state.selection.active : ids[0]
  return {
    pivot,
    basis: options.orientation === 'local' ? rotationOf(worldMatrix(doc, active)) : new Matrix4(),
    individual: options.pivot === 'individual',
    objects,
    vertices: null,
  }
}

function rotationOf(matrix: Matrix4): Matrix4 {
  const q = new Quaternion()
  matrix.decompose(new Vector3(), q, new Vector3())
  return new Matrix4().makeRotationFromQuaternion(q)
}

/** The world matrix of a transform value about a point. */
export function valueMatrix(session: TransformSession, value: TransformValue, pivot = session.pivot): Matrix4 {
  if (value.kind === 'translate') {
    const t = value.translate ?? new Vector3()
    return new Matrix4().makeTranslation(t.x, t.y, t.z)
  }
  let linear: Matrix4
  if (value.kind === 'rotate') {
    linear = new Matrix4().makeRotationAxis(value.axis ?? new Vector3(0, 1, 0), value.angle ?? 0)
  } else {
    const s = value.scale ?? new Vector3(1, 1, 1)
    linear = session.basis.clone().multiply(new Matrix4().makeScale(s.x, s.y, s.z)).multiply(session.basis.clone().invert())
  }
  return new Matrix4()
    .makeTranslation(pivot.x, pivot.y, pivot.z)
    .multiply(linear)
    .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
}

/** The scene with the session's selection transformed by `value`, from where it started. */
export function applySession(doc: SceneDoc, session: TransformSession, value: TransformValue): SceneDoc {
  if (session.vertices) {
    const v = session.vertices
    const matrix = valueMatrix(session, value)
    const positions = [...v.mesh.positions]
    const moved = new Vector3()
    for (let i = 0; i < v.indices.length; i++) {
      const start = v.points[i]
      moved.copy(start).applyMatrix4(matrix)
      if (v.weights[i] < 1) moved.lerpVectors(start, moved, v.weights[i])
      moved.applyMatrix4(v.worldInverse)
      const index = v.indices[i]
      positions[index * 3] = moved.x
      positions[index * 3 + 1] = moved.y
      positions[index * 3 + 2] = moved.z
    }
    return { ...doc, meshes: { ...doc.meshes, [v.meshId]: { ...v.mesh, positions } } }
  }
  const objects = { ...doc.objects }
  for (const start of session.objects ?? []) {
    const object = objects[start.id]
    if (!object) continue
    const origin = new Vector3().setFromMatrixPosition(start.startWorld)
    const pivot = session.individual ? origin : session.pivot
    if (value.kind === 'scale' && exactScale(session, start, value)) {
      // scaling along the object's own axes: the numbers multiply, nothing shears
      const s = value.scale ?? new Vector3(1, 1, 1)
      const local = localScaleFactors(session, start, s)
      const world = valueMatrix(session, value, pivot)
      const position = origin.clone().applyMatrix4(world).applyMatrix4(start.parentInverse)
      objects[start.id] = {
        ...object,
        position: [round(position.x), round(position.y), round(position.z)],
        scale: [round(start.start.scale[0] * local.x), round(start.start.scale[1] * local.y), round(start.start.scale[2] * local.z)],
      }
      continue
    }
    if (value.kind === 'translate' && value.align) {
      const { normal, base } = value.align
      const up = new Vector3().setFromMatrixColumn(start.startWorld, 1).normalize()
      const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(up, normal))
      const world = valueMatrix(session, value)
        .multiply(new Matrix4().makeTranslation(base.x, base.y, base.z))
        .multiply(turn)
        .multiply(new Matrix4().makeTranslation(-base.x, -base.y, -base.z))
        .multiply(start.startWorld)
      const local = decompose(start.parentInverse.clone().multiply(world))
      objects[start.id] = { ...object, position: local.position, rotation: continuousEuler(start.start.rotation, local.rotation), scale: start.start.scale }
      continue
    }
    const world = valueMatrix(session, value, pivot).multiply(start.startWorld)
    const local = decompose(start.parentInverse.clone().multiply(world))
    objects[start.id] = {
      ...object,
      position: local.position,
      rotation: value.kind === 'translate' ? start.start.rotation : continuousEuler(start.start.rotation, local.rotation),
      scale: value.kind === 'translate' || value.kind === 'rotate' ? start.start.scale : local.scale,
    }
  }
  return { ...doc, objects }
}

const round = (value: number) => (Math.abs(value) < 1e-10 ? 0 : Number(value.toFixed(6)))

/** Uniform, or along axes that are the object's own: a scale the stored numbers can hold exactly. */
function exactScale(session: TransformSession, start: ObjectStart, value: TransformValue): boolean {
  const s = value.scale ?? new Vector3(1, 1, 1)
  if (Math.abs(s.x - s.y) < 1e-9 && Math.abs(s.y - s.z) < 1e-9) return true
  const objectRotation = rotationOf(start.startWorld)
  const relative = session.basis.clone().invert().multiply(objectRotation).elements
  // the object's axes must line up with the session's, one to one
  for (let column = 0; column < 3; column++) {
    let ones = 0
    for (let row = 0; row < 3; row++) {
      const value = Math.abs(relative[column * 4 + row])
      if (Math.abs(value - 1) < 1e-6) ones++
      else if (value > 1e-6) return false
    }
    if (ones !== 1) return false
  }
  return true
}

/** The session's factors, re-expressed along the object's own axes. */
function localScaleFactors(session: TransformSession, start: ObjectStart, s: Vector3): Vector3 {
  const objectRotation = rotationOf(start.startWorld)
  const relative = session.basis.clone().invert().multiply(objectRotation).elements
  const factors = [s.x, s.y, s.z]
  const out = [1, 1, 1]
  for (let column = 0; column < 3; column++) {
    for (let row = 0; row < 3; row++) {
      if (Math.abs(Math.abs(relative[column * 4 + row]) - 1) < 1e-6) out[column] = factors[row]
    }
  }
  if (Math.abs(s.x - s.y) < 1e-9 && Math.abs(s.y - s.z) < 1e-9) return new Vector3(s.x, s.x, s.x)
  return new Vector3(out[0], out[1], out[2])
}

/** The session's axis k (0 x, 1 y, 2 z) as a world direction. */
export function sessionAxis(session: TransformSession, k: 0 | 1 | 2): Vector3 {
  return new Vector3().setFromMatrixColumn(session.basis, k).normalize()
}

export function snap(value: number, step: number): number {
  return step > 0 ? Math.round(value / step) * step : value
}

/**
 * Which point of what moves lands on a snap target (28.16.9): the pivot, a
 * point given as the active element's, or the moving vertex nearest the
 * target (an object without a mesh moves by its origin) — all where they were
 * when the move began.
 */
export function snapBasePoint(doc: SceneDoc, session: TransformSession, target: Vector3, base: 'closest' | 'center' | 'active', active?: Vector3 | null): Vector3 {
  if (base === 'center') return session.pivot.clone()
  if (base === 'active') return (active ?? session.pivot).clone()
  let best = session.pivot
  let nearest = Infinity
  const consider = (p: Vector3) => {
    const d = p.distanceToSquared(target)
    if (d < nearest) {
      nearest = d
      best = p.clone()
    }
  }
  session.vertices?.points.forEach((p, i) => {
    if (session.vertices!.weights[i] === 1) consider(p)
  })
  const p = new Vector3()
  for (const start of session.objects ?? []) {
    const object = doc.objects[start.id]
    const positions = object?.type === 'mesh' ? doc.meshes[object.meshId]?.positions : undefined
    if (!positions?.length) consider(p.setFromMatrixPosition(start.startWorld))
    else for (let i = 0; i < positions.length; i += 3) consider(p.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(start.startWorld))
  }
  return best.clone()
}
