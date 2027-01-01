import * as THREE from 'three/webgpu'
import { attribute, uniform } from 'three/tsl'

/**
 * Picking by colour: everything that can be picked is drawn once into an
 * off-screen buffer, each thing in a colour that is its number, and the
 * pixels under the pointer (or inside a dragged box) are read back.
 *
 * Exact where a ray test is not — a model of many meshes, a thin camera
 * frustum, the face under the pointer inside a dense mesh — and one read
 * answers a whole box at once. It is also how Edit mode tells which vertices
 * are hidden behind the surface: a vertex is visible when one of its own faces
 * (or nothing at all) is drawn around its pixel.
 *
 * On three's WebGPU renderer (28.16.10) two things differ from WebGL:
 *
 * - **Reading back is asynchronous** — WebGPU has no synchronous readback —
 *   so every read returns a promise.
 * - **One material per kind, for every pick.** An object's number is a
 *   per-object uniform set as the object is drawn (`onObjectUpdate`), so the
 *   shaders are built once for the life of the viewport, not once per click.
 *
 * WebGPU copies a texture to a buffer in rows of a multiple of 256 bytes, so
 * the buffer is 64 pixels wide per step, the view drawn in its left part (the
 * camera widened to it), and whole rows are read. WebGL stores rows bottom-up
 * and WebGPU top-down; {@link decodeIds} turns either into rows from the top.
 */

export const NOTHING = 0
/** Drawn in front of the edited mesh by another object: hides what is behind it. */
export const OCCLUDER = 0xffffff

/** A number as the colour that stands for it (exact in an 8-bit buffer). */
export function idColor(id: number): THREE.Color {
  return new THREE.Color().setRGB(((id >> 16) & 255) / 255, ((id >> 8) & 255) / 255, (id & 255) / 255, THREE.LinearSRGBColorSpace)
}

/**
 * Ids out of the bytes read back: `rows` rows of `stride` RGBA pixels, of
 * which `width` from column `x0` are wanted. `bottomUp` when the first row in
 * the bytes is the lowest one on screen (WebGL). Rows come out from the top.
 */
export function decodeIds(pixels: ArrayLike<number>, stride: number, rows: number, x0: number, width: number, bottomUp: boolean): Uint32Array {
  const ids = new Uint32Array(width * rows)
  for (let row = 0; row < rows; row++) {
    const source = bottomUp ? rows - 1 - row : row
    for (let col = 0; col < width; col++) {
      const i = (source * stride + x0 + col) * 4
      ids[row * width + col] = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
    }
  }
  return ids
}

export interface PickBuffer {
  width: number
  height: number
  /** Ids, row by row from the top. */
  ids: Uint32Array
  at(x: number, y: number): number
}

/** A buffer of ids covering the rectangle (x0, y0, width, height) of the view. */
export function pickBuffer(ids: Uint32Array, x0: number, y0: number, width: number, height: number): PickBuffer {
  return {
    width,
    height,
    ids,
    at(x: number, y: number) {
      const cx = Math.floor(x) - x0
      const cy = Math.floor(y) - y0
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) return NOTHING
      return ids[cy * width + cx]
    },
  }
}

/** The colour of a thing being picked: its own number, set as it is drawn. */
function idMaterial(side: THREE.Side): THREE.MeshBasicNodeMaterial {
  const color = uniform(new THREE.Color())
  color.onObjectUpdate(({ object }) => {
    const id = object?.userData.pickColor as THREE.Color | undefined
    if (id) color.value.copy(id)
  })
  const material = new THREE.MeshBasicNodeMaterial({ side })
  material.colorNode = color
  material.fog = false
  return material
}

/** Faces that carry their own numbers, per vertex. */
function perVertexMaterial(side: THREE.Side): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ side })
  material.colorNode = attribute('pickColor', 'vec3')
  material.fog = false
  return material
}

export class Picker {
  private readonly target = new THREE.RenderTarget(64, 1, { depthBuffer: true, samples: 0, generateMipmaps: false })
  readonly scene = new THREE.Scene()
  private readonly solid = { front: idMaterial(THREE.FrontSide), double: idMaterial(THREE.DoubleSide) }
  private readonly perVertex = { front: perVertexMaterial(THREE.FrontSide), double: perVertexMaterial(THREE.DoubleSide) }
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly black = new THREE.Color(0, 0, 0)

  /** Start a fresh pick scene. */
  reset(): void {
    for (const child of [...this.scene.children]) this.scene.remove(child)
    for (const geometry of this.geometries.splice(0)) geometry.dispose()
  }

  private place(mesh: THREE.Mesh, matrixWorld: THREE.Matrix4): void {
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(matrixWorld)
    mesh.matrixWorld.copy(matrixWorld)
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }

  /** Draw a geometry, at a world matrix, in one id. Its geometry is borrowed, not owned. */
  addSolid(geometry: THREE.BufferGeometry, matrixWorld: THREE.Matrix4, id: number, options: { doubleSided?: boolean } = {}): void {
    const mesh = new THREE.Mesh(geometry, options.doubleSided ? this.solid.double : this.solid.front)
    mesh.userData.pickColor = idColor(id)
    this.place(mesh, matrixWorld)
  }

  /** A mesh whose triangles carry their own ids (Edit mode's faces). Owns the geometry it is given. */
  addPerTriangle(positions: Float32Array, triangleIds: ArrayLike<number>, matrixWorld: THREE.Matrix4, doubleSided: boolean): void {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const colors = new Float32Array(positions.length)
    for (let t = 0; t < triangleIds.length; t++) {
      const c = idColor(triangleIds[t])
      for (let k = 0; k < 3; k++) {
        colors[(t * 3 + k) * 3] = c.r
        colors[(t * 3 + k) * 3 + 1] = c.g
        colors[(t * 3 + k) * 3 + 2] = c.b
      }
    }
    geometry.setAttribute('pickColor', new THREE.BufferAttribute(colors, 3))
    this.geometries.push(geometry)
    this.place(new THREE.Mesh(geometry, doubleSided ? this.perVertex.double : this.perVertex.front), matrixWorld)
  }

  /**
   * Render the pick scene at the viewport's size (CSS pixels) and read back a
   * rectangle of it (CSS pixels from the top left).
   */
  async read(renderer: THREE.WebGPURenderer, camera: THREE.Camera, width: number, height: number, rect: { x: number; y: number; w: number; h: number }): Promise<PickBuffer> {
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    const stride = Math.ceil(w / 64) * 64
    if (this.target.width !== stride || this.target.height !== h) this.target.setSize(stride, h)
    const x0 = Math.max(0, Math.min(w - 1, Math.floor(rect.x)))
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(rect.y)))
    const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(rect.x + rect.w)))
    const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(rect.y + rect.h)))
    const rw = x1 - x0
    const rh = y1 - y0
    const bottomUp = (renderer.backend as { isWebGLBackend?: boolean }).isWebGLBackend === true
    const previousTarget = renderer.getRenderTarget()
    // three types the target as its internal Color4; a Color takes the r, g, b it copies
    const previousClear = renderer.getClearColor(new THREE.Color() as unknown as Parameters<THREE.WebGPURenderer['getClearColor']>[0])
    const previousAlpha = renderer.getClearAlpha()
    // The buffer is wider than the view (rows of 64 pixels). three applies a
    // target's viewport only when it differs from the canvas, which this one
    // can equal, so the view is widened instead: the camera sees the view in
    // the buffer's first `w` columns, pixel for pixel, and more beyond them.
    const projective = camera as THREE.PerspectiveCamera | THREE.OrthographicCamera
    const widen = stride !== w && typeof projective.setViewOffset === 'function'
    if (widen) projective.setViewOffset(w, h, 0, 0, stride, h)
    try {
      renderer.setRenderTarget(this.target)
      renderer.setClearColor(this.black, 1)
      renderer.clear(true, true, true)
      renderer.render(this.scene, camera)
    } finally {
      if (widen) projective.clearViewOffset()
      renderer.setRenderTarget(previousTarget)
      renderer.setClearColor(previousClear, previousAlpha)
    }
    // whole rows, from the top on WebGPU and from the bottom on WebGL
    const pixels = (await renderer.readRenderTargetPixelsAsync(this.target, 0, bottomUp ? h - y1 : y0, stride, rh)) as Uint8Array
    return pickBuffer(decodeIds(pixels, stride, rh, x0, rw, bottomUp), x0, y0, rw, rh)
  }

  dispose(): void {
    this.reset()
    this.target.dispose()
    for (const material of [this.solid.front, this.solid.double, this.perVertex.front, this.perVertex.double]) material.dispose()
  }
}

/** The id nearest to a point within a buffer (spiralling out), or NOTHING. */
export function nearestId(buffer: PickBuffer, x: number, y: number, radius: number, accept: (id: number) => boolean = (id) => id !== NOTHING): number {
  let best = NOTHING
  let bestDistance = Infinity
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d = dx * dx + dy * dy
      if (d > radius * radius || d >= bestDistance) continue
      const id = buffer.at(x + dx, y + dy)
      if (accept(id)) {
        best = id
        bestDistance = d
      }
    }
  }
  return best
}
