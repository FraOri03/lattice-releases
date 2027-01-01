import * as THREE from 'three/webgpu'
import { attribute, float, select, uniform, uv } from 'three/tsl'
import type { MeshData } from '@/lib/studio3d/model'
import type { MeshSelection, SelectMode } from '@/lib/studio3d/mesh/selection'
import { allEdges, edgeKey, triangulateFace } from '@/lib/studio3d/mesh/topology'

/**
 * What Edit mode draws over the mesh: its vertices as dots, its edges as
 * lines, its selected faces tinted, and in face mode a dot at each face's
 * centre. Selected elements in the selection colour, the rest dark.
 *
 * Built in the edited object's own space, under its transform node, and
 * rebuilt when the mesh or the selection changes (references, not contents).
 *
 * WebGPU draws a point one pixel wide whatever its size (28.16.10), so a dot is
 * a small square, one instance per vertex, that three's points material turns
 * to face the screen at a size in pixels; the shader cuts it round.
 */

export interface OverlayColors {
  vertex: THREE.Color
  edge: THREE.Color
  selected: THREE.Color
  active: THREE.Color
  face: THREE.Color
}

/** Dots at a size in device pixels (`size`), one per position, each in its colour. */
function dotMaterial(size: ReturnType<typeof uniform<number>>): THREE.PointsNodeMaterial {
  const material = new THREE.PointsNodeMaterial({ sizeAttenuation: false })
  material.sizeNode = size
  material.positionNode = attribute('dotPosition', 'vec3')
  material.colorNode = attribute('dotColor', 'vec3')
  // round: the corners of the square are cut away
  material.opacityNode = select(uv().sub(0.5).length().lessThan(0.5), float(1), float(0))
  material.alphaTest = 0.5
  material.fog = false
  return material
}

function dotGeometry(positions: Float32Array, colors: Float32Array): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(1, 1)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.setAttribute('position', quad.getAttribute('position'))
  geometry.setAttribute('uv', quad.getAttribute('uv'))
  geometry.setAttribute('dotPosition', new THREE.InstancedBufferAttribute(positions, 3))
  geometry.setAttribute('dotColor', new THREE.InstancedBufferAttribute(colors, 3))
  geometry.instanceCount = positions.length / 3
  return geometry
}

/** Past any clipping plane: where a hidden element's dot is put. */
const AWAY = 1e9
const VERTEX_DOT = 7
const FACE_DOT = 5

export class EditOverlay {
  readonly group = new THREE.Group()
  private points: THREE.Mesh | null = null
  private edges: THREE.LineSegments | null = null
  private faces: THREE.Mesh | null = null
  private faceDots: THREE.Mesh | null = null
  private mesh: MeshData | null = null
  private selection: MeshSelection | null = null
  private mode: SelectMode | null = null
  private xray = false
  private hidden: MeshSelection | undefined
  private readonly vertexSize = uniform(VERTEX_DOT)
  private readonly faceSize = uniform(FACE_DOT)
  private readonly pointMaterial = dotMaterial(this.vertexSize)
  private readonly faceDotMaterial = dotMaterial(this.faceSize)
  private readonly lineMaterial = new THREE.LineBasicMaterial({ vertexColors: true })
  private readonly faceMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide })

  constructor(private colors: OverlayColors) {
    this.group.name = 'studio3d-edit-overlay'
    this.group.renderOrder = 2
    this.setPixelRatio(1)
  }

  /** A dot's size is in device pixels on the GPU: kept to the same CSS size. */
  setPixelRatio(ratio: number): void {
    this.vertexSize.value = VERTEX_DOT * ratio
    this.faceSize.value = FACE_DOT * ratio
  }

  setColors(colors: OverlayColors): void {
    this.colors = colors
    this.faceMaterial.color.copy(colors.face)
    this.mesh = null
  }

  /** Redraw for this mesh and selection; nothing happens when neither changed. */
  update(mesh: MeshData, selection: MeshSelection, mode: SelectMode, xray: boolean, hidden?: MeshSelection): void {
    if (mesh === this.mesh && selection === this.selection && mode === this.mode && xray === this.xray && hidden === this.hidden) return
    // only the vertices moved (a drag in Edit Mode): the same drawing, its positions rewritten (28.16.6)
    if (this.mesh && mesh.faces === this.mesh.faces && mesh.edges === this.mesh.edges && selection === this.selection && mode === this.mode && xray === this.xray && hidden === this.hidden && this.edgeList) {
      this.mesh = mesh
      this.move(mesh)
      return
    }
    this.mesh = mesh
    this.hidden = hidden
    this.selection = selection
    this.mode = mode
    this.xray = xray
    for (const material of [this.pointMaterial, this.faceDotMaterial, this.lineMaterial]) {
      material.depthTest = !xray
      material.transparent = xray
      material.needsUpdate = true
    }
    this.faceMaterial.depthTest = !xray
    this.rebuild()
  }

  private rebuild(): void {
    this.clear()
    const mesh = this.mesh!
    const selection = this.selection!
    const mode = this.mode!
    const { vertex: vertexColor, edge: edgeColor, selected } = this.colors
    const p = mesh.positions
    const count = p.length / 3

    // edges, always
    const edgeList = allEdges(mesh)
    this.edgeList = edgeList
    const linePositions = new Float32Array(edgeList.length * 6)
    const lineColors = new Float32Array(edgeList.length * 6)
    edgeList.forEach(([a, b], i) => {
      linePositions.set([p[a * 3], p[a * 3 + 1], p[a * 3 + 2], p[b * 3], p[b * 3 + 1], p[b * 3 + 2]], i * 6)
      const on = selection.edges.size > 0 && selection.edges.has(edgeKey(a, b))
      if (mode === 'vert' && !on) {
        // in vertex mode an edge shades from a selected end to an unselected one
        const ca = selection.verts.has(a) ? selected : edgeColor
        const cb = selection.verts.has(b) ? selected : edgeColor
        lineColors.set([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b], i * 6)
      } else {
        const c = on ? selected : edgeColor
        lineColors.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6)
      }
    })
    const lineGeometry = new THREE.BufferGeometry()
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3))
    lineGeometry.setAttribute('color', new THREE.BufferAttribute(lineColors, 3))
    this.edges = new THREE.LineSegments(lineGeometry, this.lineMaterial)
    this.edges.renderOrder = 2
    this.edges.frustumCulled = false
    this.group.add(this.edges)

    // selected faces, tinted
    if (selection.faces.size) {
      const tris: number[] = []
      for (const f of selection.faces) {
        const face = mesh.faces[f]
        if (!face) continue
        for (const v of triangulateFace(mesh, face)) tris.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])
      }
      const faceGeometry = new THREE.BufferGeometry()
      faceGeometry.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3))
      this.faces = new THREE.Mesh(faceGeometry, this.faceMaterial)
      this.faces.renderOrder = 1
      this.faces.frustumCulled = false
      this.group.add(this.faces)
    }

    if (mode === 'vert') {
      const positions = new Float32Array(p)
      this.setAside(positions)
      const colors = new Float32Array(count * 3)
      for (let v = 0; v < count; v++) {
        const c = selection.verts.has(v) ? selected : vertexColor
        colors.set([c.r, c.g, c.b], v * 3)
      }
      this.points = new THREE.Mesh(dotGeometry(positions, colors), this.pointMaterial)
      this.points.renderOrder = 3
      this.points.frustumCulled = false
      this.group.add(this.points)
    }

    if (mode === 'face') {
      const positions = new Float32Array(mesh.faces.length * 3)
      const colors = new Float32Array(mesh.faces.length * 3)
      mesh.faces.forEach((face, f) => {
        let x = 0
        let y = 0
        let z = 0
        for (const v of face) {
          x += p[v * 3]
          y += p[v * 3 + 1]
          z += p[v * 3 + 2]
        }
        positions.set(face.length ? [x / face.length, y / face.length, z / face.length] : [AWAY, AWAY, AWAY], f * 3)
        const c = selection.faces.has(f) ? selected : vertexColor
        colors.set([c.r, c.g, c.b], f * 3)
      })
      this.faceDots = new THREE.Mesh(dotGeometry(positions, colors), this.faceDotMaterial)
      this.faceDots.renderOrder = 3
      this.faceDots.frustumCulled = false
      this.group.add(this.faceDots)
    }
  }

  /** The edges drawn, in the order the line buffer holds them. */
  private edgeList: [number, number][] | null = null

  /** Rewrite the positions of what is drawn: the lines, the dots, the tinted faces. */
  private move(mesh: MeshData): void {
    const p = mesh.positions
    const edges = this.edgeList!
    if (this.edges) {
      const attribute = this.edges.geometry.getAttribute('position') as THREE.BufferAttribute
      const out = attribute.array as Float32Array
      for (let i = 0; i < edges.length; i++) {
        const a = edges[i][0] * 3
        const b = edges[i][1] * 3
        out[i * 6] = p[a]
        out[i * 6 + 1] = p[a + 1]
        out[i * 6 + 2] = p[a + 2]
        out[i * 6 + 3] = p[b]
        out[i * 6 + 4] = p[b + 1]
        out[i * 6 + 5] = p[b + 2]
      }
      attribute.needsUpdate = true
    }
    if (this.points) {
      const attribute = this.points.geometry.getAttribute('dotPosition') as THREE.BufferAttribute
      ;(attribute.array as Float32Array).set(p)
      this.setAside(attribute.array as Float32Array)
      attribute.needsUpdate = true
    }
    if (this.faceDots) {
      const attribute = this.faceDots.geometry.getAttribute('dotPosition') as THREE.BufferAttribute
      const out = attribute.array as Float32Array
      mesh.faces.forEach((face, f) => {
        let x = 0
        let y = 0
        let z = 0
        for (const v of face) {
          x += p[v * 3]
          y += p[v * 3 + 1]
          z += p[v * 3 + 2]
        }
        out[f * 3] = face.length ? x / face.length : AWAY
        out[f * 3 + 1] = face.length ? y / face.length : AWAY
        out[f * 3 + 2] = face.length ? z / face.length : AWAY
      })
      attribute.needsUpdate = true
    }
    if (this.faces && this.selection) {
      const tris: number[] = []
      for (const f of this.selection.faces) {
        const face = mesh.faces[f]
        if (!face) continue
        for (const v of triangulateFace(mesh, face)) tris.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])
      }
      this.faces.geometry.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3))
    }
  }

  /** A hidden vertex's dot goes far out of view. */
  private setAside(positions: Float32Array): void {
    for (const v of this.hidden?.verts ?? []) positions.fill(AWAY, v * 3, v * 3 + 3)
  }

  private clear(): void {
    for (const object of [this.points, this.edges, this.faces, this.faceDots]) {
      if (!object) continue
      this.group.remove(object)
      object.geometry.dispose()
    }
    this.points = this.edges = this.faces = this.faceDots = null
  }

  /** Forget what was drawn, so the next update draws afresh. */
  reset(): void {
    this.clear()
    this.mesh = null
    this.selection = null
    this.mode = null
  }

  dispose(): void {
    this.clear()
    this.pointMaterial.dispose()
    this.faceDotMaterial.dispose()
    this.lineMaterial.dispose()
    this.faceMaterial.dispose()
  }
}
