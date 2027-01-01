import * as THREE from 'three/webgpu'
import { abs, distance, float, fract, fwidth, max, min, mix, positionWorld, select, smoothstep, uniform, vec2, vec4 } from 'three/tsl'

/**
 * The floor grid, drawn by a shader rather than as lines: it has no edge, its
 * lines stay one pixel wide and anti-aliased at any distance, its spacing
 * steps by tens as the view zooms (the finer level fading in and out rather
 * than popping), and it fades towards the horizon.
 *
 * On an orthographic front, side or top view it lies in the plane of the view,
 * so a front view gets a grid to draw against too. The two world axes in that
 * plane are drawn in their colours: X red, Y green, Z blue.
 *
 * The shader is TSL (28.16.10): one node graph that three.js writes as WGSL on
 * WebGPU and as GLSL on its WebGL 2 fallback. Every number is a uniform, so
 * following the view never recompiles it.
 */

export type GridPlane = 'xz' | 'xy' | 'zy'

type Scalar = ReturnType<typeof float>
type Pair = ReturnType<typeof vec2>

/** 1 on a grid line at this spacing, fading over one pixel to 0 between them. */
function lines(coord: Pair, step: Scalar | ReturnType<typeof uniform<number>>): Scalar {
  const c = coord.div(step)
  const width = fwidth(c)
  const g = abs(fract(c.sub(0.5)).sub(0.5)).div(max(width, vec2(1e-6)))
  return float(1).sub(min(min(g.x, g.y), 1))
}

/** 1 on the line where this coordinate is zero, a pixel and a half wide. */
function axisLine(value: Scalar): Scalar {
  const w = fwidth(value)
  return float(1).sub(min(abs(value).div(max(w.mul(1.5), 1e-6)), 1))
}

export class InfiniteGrid {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>
  private plane: GridPlane = 'xz'
  private readonly u = {
    step: uniform(1),
    blend: uniform(0),
    color: uniform(new THREE.Color('#5a5a5f')),
    major: uniform(new THREE.Color('#77777d')),
    axisU: uniform(new THREE.Color('#d0464f')),
    axisV: uniform(new THREE.Color('#3f7fe0')),
    opacity: uniform(1),
    fadeNear: uniform(20),
    fadeFar: uniform(80),
    camera: uniform(new THREE.Vector3()),
    /** 0 = xz, 1 = xy, 2 = zy */
    plane: uniform(0),
    /** 1 draws the two axes, 0 does not */
    axes: uniform(1),
  }

  constructor() {
    const u = this.u
    const world = positionWorld
    const coord = select(u.plane.lessThan(0.5), world.xz, select(u.plane.lessThan(1.5), world.xy, world.zy))
    const fine = lines(coord, u.step).mul(float(1).sub(u.blend))
    const coarse = lines(coord, u.step.mul(10))
    const major = lines(coord, u.step.mul(100))
    // a zero-weight mix leaves the colour as it is: the axes need no branch
    const au = axisLine(coord.y).mul(u.axes)
    const av = axisLine(coord.x).mul(u.axes)
    const color = mix(mix(mix(u.color, u.major, max(coarse.mul(u.blend), major)), u.axisU, au), u.axisV, av)
    const lineAlpha = max(max(fine.mul(0.45), coarse.mul(0.7)), major.mul(0.85))
    const alpha = max(max(lineAlpha, au.mul(0.95)), av.mul(0.95))
      .mul(float(1).sub(smoothstep(u.fadeNear, u.fadeFar, distance(world, u.camera))))
      .mul(u.opacity)

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
    material.colorNode = vec4(color, alpha)
    material.alphaTest = 0.004
    material.fog = false
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = -1
    this.mesh.name = 'studio3d-grid'
    this.setPlane('xz')
  }

  setColors(line: string, major: string): void {
    this.u.color.value.set(line)
    this.u.major.value.set(major)
  }

  setPlane(plane: GridPlane): void {
    this.plane = plane
    const u = this.u
    this.mesh.rotation.set(plane === 'xz' ? -Math.PI / 2 : 0, plane === 'zy' ? Math.PI / 2 : 0, 0)
    u.plane.value = plane === 'xz' ? 0 : plane === 'xy' ? 1 : 2
    // the axis along the plane's first coordinate (where the second is 0), then the other
    const red = '#d0464f'
    const green = '#6aa84f'
    const blue = '#3f7fe0'
    u.axisU.value.set(plane === 'zy' ? blue : red)
    u.axisV.value.set(plane === 'xz' ? blue : green)
  }

  /**
   * Fit to the view: the spacing from how much of the world a pixel covers,
   * the extent from how far the camera sees, the fade from where it looks.
   */
  update(camera: THREE.Camera, target: THREE.Vector3, unitsPerPixel: number, orthographic: boolean, axes: boolean): void {
    const u = this.u
    // aim for fine lines about 12 pixels apart
    const ideal = Math.max(unitsPerPixel * 12, 1e-4)
    const exponent = Math.log10(ideal)
    const base = Math.pow(10, Math.floor(exponent))
    u.step.value = base
    u.blend.value = exponent - Math.floor(exponent)
    u.axes.value = axes ? 1 : 0
    const eye = u.camera.value
    camera.getWorldPosition(eye)
    const reach = unitsPerPixel * 4000
    if (orthographic) {
      u.fadeNear.value = 1e9
      u.fadeFar.value = 2e9
    } else {
      const height = Math.abs(this.plane === 'xz' ? eye.y : this.plane === 'xy' ? eye.z : eye.x)
      const span = Math.max(height, eye.distanceTo(target)) * 6 + 10
      u.fadeNear.value = span * 0.25
      u.fadeFar.value = span
    }
    const size = Math.max(reach, orthographic ? reach : u.fadeFar.value * 2.2)
    this.mesh.scale.set(size, size, 1)
    // centred under the view, snapped to the coarse spacing so nothing swims
    const snap = base * 100
    const center = orthographic ? target : eye
    this.mesh.position.set(
      this.plane === 'zy' ? 0 : Math.round(center.x / snap) * snap,
      this.plane === 'xz' ? 0 : Math.round(center.y / snap) * snap,
      this.plane === 'xy' ? 0 : Math.round(center.z / snap) * snap,
    )
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
