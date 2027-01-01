import * as THREE from 'three/webgpu'
import { float, max, positionGeometry, screenUV, select, texture, uniform, vec2, vec4 } from 'three/tsl'

/**
 * The selection outline: a thin line around what is selected, a lighter one
 * around the active object, drawn over the finished frame.
 *
 * The selected meshes are drawn once more, flat, into a small mask (red for
 * selected, green for active); a full-screen shader then finds the mask's edge
 * and paints it. Cheaper than an outline per mesh, exact at any zoom, and it
 * outlines a model of a thousand parts as one shape.
 *
 * On three's WebGPU renderer (28.16.10) each `render` call costs a walk of the
 * scene and, to the canvas, an output pass of its own, so the outline takes two
 * walks where it took four:
 *
 * - **one mask pass**: selected and active objects together, with no depth
 *   test and additive blending, so the red channel is where something selected
 *   covers the screen and the green one where the active object does — what
 *   the two separate passes with a depth clear between them used to give;
 * - **the edge in the main pass**: `mesh` is a full-screen triangle pair in the
 *   scene itself, drawn last and without depth, so the frame goes to the canvas
 *   once.
 */

export const OUTLINE_LAYER = 3
export const ACTIVE_LAYER = 4

const TAPS = 8

export class OutlinePass {
  /** The edge, in the main scene: shown only while there is an outline to draw. */
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>
  private readonly target = new THREE.RenderTarget(1, 1, { depthBuffer: false, generateMipmaps: false })
  private readonly mask: THREE.MeshBasicNodeMaterial
  private readonly clear = new THREE.Color(0, 0, 0)
  private readonly texel = uniform(new THREE.Vector2(1, 1))
  private readonly width = uniform(1.6)
  private readonly selected = uniform(new THREE.Color('#f29d38'))
  private readonly active = uniform(new THREE.Color('#ffd27a'))

  constructor() {
    // the mask: red for a selected object, green for the active one, per object as it is drawn
    const role = uniform(new THREE.Color(1, 0, 0))
    role.onObjectUpdate(({ object }) => {
      const active = !!object?.layers.isEnabled(ACTIVE_LAYER)
      role.value.setRGB(active ? 0 : 1, active ? 1 : 0, 0, THREE.LinearSRGBColorSpace)
    })
    this.mask = new THREE.MeshBasicNodeMaterial({
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
    })
    this.mask.colorNode = role
    this.mask.fog = false

    // the edge: eight taps around each pixel of the mask
    const map = this.target.texture
    const at = screenUV
    const center = texture(map, at)
    let nearSelected = float(0)
    let nearActive = float(0)
    for (let i = 0; i < TAPS; i++) {
      const angle = (i * Math.PI * 2) / TAPS
      const offset = vec2(Math.cos(angle), Math.sin(angle)).mul(this.texel).mul(this.width)
      const around = texture(map, at.add(offset))
      nearSelected = max(nearSelected, around.r)
      nearActive = max(nearActive, around.g)
    }
    // the outline sits just outside the shape; inside a selected shape an active one still shows its edge
    const edgeActive = nearActive.mul(float(1).sub(center.g))
    const edgeSelected = nearSelected.mul(float(1).sub(max(center.r, center.g)))
    const alpha = max(edgeActive, edgeSelected)
    const color = select(edgeActive.greaterThan(0), this.active, this.selected)
    const edge = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false })
    // straight to clip space: the two triangles cover the screen whatever the camera
    edge.vertexNode = vec4(positionGeometry.xy, 0, 1)
    edge.colorNode = vec4(color, alpha)
    edge.alphaTest = 0.01
    edge.fog = false
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), edge)
    this.mesh.name = 'studio3d-outline'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1e6
    this.mesh.visible = false
  }

  setColors(selected: string, active: string): void {
    this.selected.value.set(selected)
    this.active.value.set(active)
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.round(width * pixelRatio))
    const h = Math.max(1, Math.round(height * pixelRatio))
    this.target.setSize(w, h)
    this.texel.value.set(1 / w, 1 / h)
    this.width.value = 1.15 * pixelRatio + 0.4
  }

  /** Draw the mask of what is selected, before the frame that will outline it. */
  renderMask(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const layers = camera.layers.mask
    const background = scene.background
    const environment = scene.environment
    const override = scene.overrideMaterial
    const previousTarget = renderer.getRenderTarget()
    // three types the target as its internal Color4; a Color takes the r, g, b it copies
    const previousClear = renderer.getClearColor(new THREE.Color() as unknown as Parameters<THREE.WebGPURenderer['getClearColor']>[0])
    const previousAlpha = renderer.getClearAlpha()
    const autoClear = renderer.autoClear
    try {
      scene.background = null
      scene.environment = null
      renderer.setRenderTarget(this.target)
      renderer.setClearColor(this.clear, 0)
      renderer.autoClear = true
      camera.layers.set(OUTLINE_LAYER)
      camera.layers.enable(ACTIVE_LAYER)
      scene.overrideMaterial = this.mask
      renderer.render(scene, camera)
    } finally {
      camera.layers.mask = layers
      scene.overrideMaterial = override
      scene.background = background
      scene.environment = environment
      renderer.setRenderTarget(previousTarget)
      renderer.setClearColor(previousClear, previousAlpha)
      renderer.autoClear = autoClear
    }
  }

  dispose(): void {
    this.target.dispose()
    this.mask.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
