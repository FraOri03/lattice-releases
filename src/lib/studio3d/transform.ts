import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneDoc, SceneObject, Vec3 } from './model'

/**
 * Object transforms: an object's matrix relative to its parent, in the world,
 * and the way back from a world matrix to the numbers an object stores. Every
 * transform in the scene — the gizmo, G/R/S, parenting that keeps an object
 * where it is, "apply scale" — goes through these.
 */

export function localMatrix(object: Pick<SceneObject, 'position' | 'rotation' | 'scale'>, target = new Matrix4()): Matrix4 {
  const q = new Quaternion().setFromEuler(
    new Euler(MathUtils.degToRad(object.rotation[0]), MathUtils.degToRad(object.rotation[1]), MathUtils.degToRad(object.rotation[2]), 'XYZ'),
  )
  return target.compose(new Vector3(...object.position), q, new Vector3(...object.scale))
}

export function worldMatrix(doc: SceneDoc, id: string): Matrix4 {
  const chain: SceneObject[] = []
  const seen = new Set<string>()
  let current: SceneObject | undefined = doc.objects[id]
  while (current && !seen.has(current.id)) {
    chain.unshift(current)
    seen.add(current.id)
    current = current.parentId ? doc.objects[current.parentId] : undefined
  }
  const out = new Matrix4()
  for (const object of chain) out.multiply(localMatrix(object))
  return out
}

export function parentMatrix(doc: SceneDoc, id: string): Matrix4 {
  const parent = doc.objects[id]?.parentId
  return parent && doc.objects[parent] ? worldMatrix(doc, parent) : new Matrix4()
}

const round = (value: number) => (Math.abs(value) < 1e-10 ? 0 : Number(value.toFixed(6)))

/** The stored numbers for a local matrix. Rotation in degrees, tidied of float dust. */
export function decompose(matrix: Matrix4): { position: Vec3; rotation: Vec3; scale: Vec3 } {
  const position = new Vector3()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  matrix.decompose(position, quaternion, scale)
  const euler = new Euler().setFromQuaternion(quaternion, 'XYZ')
  return {
    position: [round(position.x), round(position.y), round(position.z)],
    rotation: [round(MathUtils.radToDeg(euler.x)), round(MathUtils.radToDeg(euler.y)), round(MathUtils.radToDeg(euler.z))],
    scale: [round(scale.x), round(scale.y), round(scale.z)],
  }
}

/** The local numbers that put an object at a world matrix under a given parent. */
export function localFromWorld(doc: SceneDoc, parentId: string | null, world: Matrix4) {
  const parent = parentId && doc.objects[parentId] ? worldMatrix(doc, parentId) : new Matrix4()
  return decompose(parent.invert().multiply(world))
}

export function worldPosition(doc: SceneDoc, id: string): Vec3 {
  const e = worldMatrix(doc, id).elements
  return [e[12], e[13], e[14]]
}

/** Keep the euler a person typed close to the one before (no 180° flips mid-drag). */
export function continuousEuler(previous: Vec3, next: Vec3): Vec3 {
  return next.map((value, i) => {
    let v = value
    while (v - previous[i] > 180) v -= 360
    while (v - previous[i] < -180) v += 360
    return round(v)
  }) as Vec3
}

/**
 * The rotation (Euler XYZ, degrees) that points an object's −Z — where a
 * camera looks and a light shines — from `from` at `to`, with Y up.
 */
export function lookAtRotation(from: Vec3, to: Vec3): Vec3 {
  const m = new Matrix4().lookAt(new Vector3(...from), new Vector3(...to), new Vector3(0, 1, 0))
  const e = new Euler().setFromRotationMatrix(m, 'XYZ')
  return [round(MathUtils.radToDeg(e.x)), round(MathUtils.radToDeg(e.y)), round(MathUtils.radToDeg(e.z))]
}
