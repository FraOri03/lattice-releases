import { Mesh, MeshBasicMaterial, type BufferGeometry, type Material } from 'three'
import type { SurfaceRole } from '../catalogue'

/** What a mesh is of the product, for whoever points at it. */
export interface Part {
  role: SurfaceRole | 'support'
}

export function mesh(geometry: BufferGeometry, materials: Material | Material[], role: Part['role'] = 'support'): Mesh {
  const m = new Mesh(geometry, materials)
  m.castShadow = true
  m.receiveShadow = true
  m.userData.role = role
  return m
}

/** A face with the finishes laid on it, or a material alone. */
export type Dress = Material | { material: Material; skins: readonly Material[] }

const absent = new MeshBasicMaterial({ visible: false })
absent.userData.kept = true

/** A solid with its face, its reverse and its edges, each with its finishes: skins of the same shape, over it. */
export function dressed(geometry: BufferGeometry, dress: readonly [Dress, Dress, Dress], role: Part['role'] = 'support'): Mesh {
  const plain = (x: Dress): Material => ('skins' in x ? x.material : x)
  const m = mesh(geometry, dress.map(plain), role)
  dress.forEach((x, i) => {
    if (!('skins' in x)) return
    x.skins.forEach((skin, n) => {
      const over = new Mesh(geometry, dress.map((_, k) => (k === i ? skin : absent)))
      over.renderOrder = 1 + n
      over.raycast = () => {}
      m.add(over)
    })
  })
  return m
}
