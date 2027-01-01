import * as THREE from 'three/webgpu'
import * as TSL from 'three/tsl'
import { inputDef, nodeDef, outputDef, type SocketDef } from '@/lib/studio3d/material/catalogue'
import { outputNode } from '@/lib/studio3d/material/graph'
import { hexToLinear, isHexColor } from '@/lib/studio3d/material/sockets'
import { sampleCurves } from '@/lib/studio3d/material/evaluate'
import { graphStructure, isNeutral, type GraphStructure } from '@/lib/studio3d/material/structure'
import type { CurveSet, GraphNode, MaterialGraph, RampStop, SocketRef, SocketType, Vec3 } from '@/lib/studio3d/material/types'
import { blackbodyNode, blendNode, brick, dimensional, each, fractalNoise, fresnelDielectric, gradient, hash33, hsvToRgb, inverseRotateEuler, luminance, mapping, MATH_NODES, rgbToHsv, rotateAxis, rotateEuler, safeDiv, t, unit, VECTOR_NODES, voronoiCell, type N } from './materialNodes'

/**
 * A material graph as a shader (28.16.12, #740).
 *
 * `compileGraph` turns the nodes that reach the material output into TSL, as
 * the inputs of a `MeshPhysicalNodeMaterial`. The result is a *program*: it
 * depends only on the graph's structure (`graphStructure`), never on its
 * numbers. Every number and colour is a uniform that reads, as an object is
 * drawn, the values of the material it is drawn with — so one program serves
 * every material of that structure, and dragging a slider only writes a value
 * (`setValues`).
 *
 * Conventions: colours are linear, coordinates are the scene's units, normals
 * travel in world space and become view-space where three takes them.
 * Displacement runs the same nodes in the vertex stage, where what only a
 * pixel knows (a derivative, which side is seen) reads as its neutral value.
 *
 * A node that cannot be compiled is an issue on that node (`issues`): it
 * gives its neutral value and the rest of the material stands.
 */

const { attribute, cameraPosition, cameraViewMatrix, cameraWorldMatrix, dFdx, dFdy, frontFacing, modelWorldMatrix, modelWorldMatrixInverse, normalLocal, normalMap, normalWorld, positionGeometry, positionLocal, positionView, positionWorld, screenUV, texture, uniform, uv } = TSL as unknown as Record<string, N>
const { abs, clamp, cos, cross, dot, float, floor, fract, length, max, min, mix, mod, normalize, pow, select, sign, sin, smoothstep, vec2, vec3 } = t

export type IssueCode = 'image' | 'failed'
export interface MaterialIssue {
  node: string
  code: IssueCode
  detail?: string
}

/** A uniform's value: a float, or three or four channels. */
type Value = number | THREE.Vector3 | THREE.Vector4
type Values = Record<string, Value>

/** One uniform of a program: which node (by number) it comes from and how it is read. */
interface Slot {
  key: string
  index: number
  read(node: GraphNode): Value
}

export interface TextureOptions {
  srgb: boolean
  wrap: 'repeat' | 'extend' | 'clip' | 'mirror'
  nearest: boolean
}

export interface CompileEnvironment {
  /** An image of the project as a texture: at once, its pixels when they are in. */
  texture(assetId: string, options: TextureOptions): THREE.Texture
}

/** What the surface is made of: the material's node inputs, and the features they switch on. */
export interface MaterialProgram {
  key: string
  nodes: Record<string, N>
  slots: Slot[]
  transparent: boolean
  issues: { index: number; code: IssueCode; detail?: string }[]
}

/* ---------------- values ---------------- */

/** The values of each material drawn, by the key it carries (which survives a material's `clone`). */
const valuesByMaterial = new Map<string, Values>()

export function setValues(materialKey: string, program: MaterialProgram, graph: MaterialGraph): void {
  const { order } = graphStructure(graph)
  const values: Values = {}
  for (const slot of program.slots) values[slot.key] = slot.read(graph.nodes[order[slot.index]])
  valuesByMaterial.set(materialKey, values)
}

export function dropValues(materialKey: string): void {
  valuesByMaterial.delete(materialKey)
}

export function valuesOf(materialKey: string): Values | undefined {
  return valuesByMaterial.get(materialKey)
}

/** The issues of a program, as issues of the graph's own nodes. */
export function issuesOf(program: MaterialProgram, graph: MaterialGraph): MaterialIssue[] {
  const { order } = graphStructure(graph)
  return program.issues.map(({ index, code, detail }) => ({ node: order[index], code, ...(detail ? { detail } : {}) }))
}

/** A material that draws a program with the values kept under a key. */
export function programMaterial(program: MaterialProgram, materialKey: string): THREE.MeshPhysicalNodeMaterial {
  const material = new THREE.MeshPhysicalNodeMaterial()
  Object.assign(material, program.nodes)
  material.userData.studioMaterial = materialKey
  material.transparent = program.transparent
  material.depthWrite = !program.transparent
  return material
}

/* ---------------- the surface ---------------- */

/** A surface while it is put together; a parameter left out is at its neutral value. */
interface Surface {
  color: N
  metalness: N
  roughness: N
  ior: N
  emissive?: N
  opacity?: N
  normal?: N
  occlusion?: N
  transmission?: N
  thickness?: N
  attenuationColor?: N
  attenuationDistance?: N
  clearcoat?: N
  clearcoatRoughness?: N
  clearcoatNormal?: N
  sheen?: N
  sheenRoughness?: N
  iridescence?: N
  iridescenceIOR?: N
  iridescenceThickness?: N
  anisotropy?: N
}

const NEUTRAL: Record<keyof Surface, () => N> = {
  color: () => vec3(0.604),
  metalness: () => float(0),
  roughness: () => float(0.5),
  ior: () => float(1.45),
  emissive: () => vec3(0),
  opacity: () => float(1),
  normal: () => normalWorld,
  occlusion: () => float(1),
  transmission: () => float(0),
  thickness: () => float(0.4),
  attenuationColor: () => vec3(1),
  attenuationDistance: () => float(1e9),
  clearcoat: () => float(0),
  clearcoatRoughness: () => float(0),
  clearcoatNormal: () => normalWorld,
  sheen: () => vec3(0),
  sheenRoughness: () => float(1),
  iridescence: () => float(0),
  iridescenceIOR: () => float(1.3),
  iridescenceThickness: () => float(400),
  anisotropy: () => vec2(0),
}

function mixSurfaces(a: Surface, b: Surface, f: N): Surface {
  const out: Partial<Surface> = {}
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Surface>) {
    const x = a[key]
    const y = b[key]
    if (x === undefined && y === undefined) continue
    const mixed = mix(x ?? NEUTRAL[key](), y ?? NEUTRAL[key](), f)
    out[key] = key === 'normal' || key === 'clearcoatNormal' ? normalize(mixed) : mixed
  }
  return out as Surface
}

const plain = (color: N, roughness: N, metalness: N = float(0), ior: N = float(1.45)): Surface => ({ color, metalness, roughness, ior })

/* ---------------- the compiler ---------------- */

type Stage = 'fragment' | 'vertex'

class Compiler {
  readonly slots: Slot[] = []
  readonly issues: MaterialProgram['issues'] = []
  private readonly index = new Map<string, number>()
  private readonly uniforms = new Map<string, N>()
  private readonly memo = new Map<string, N>()
  private readonly building = new Set<string>()
  private stage: Stage = 'fragment'

  constructor(private readonly graph: MaterialGraph, private readonly structure: GraphStructure, private readonly env: CompileEnvironment) {
    structure.order.forEach((id, n) => this.index.set(id, n))
  }

  program(): MaterialProgram {
    const output = outputNode(this.graph)
    const ref = output && this.structure.source(output.id, 'surface')
    const surface = (ref && this.surface(ref)) || plain(NEUTRAL.color(), NEUTRAL.roughness())
    const volume = output && this.structure.source(output.id, 'volume')
    if (volume && surface.transmission) this.volume(surface, volume)
    const worldToView = (n: N) => normalize(cameraViewMatrix.mul(TSL.vec4(n, 0)).xyz)
    const nodes: Record<string, N> = {
      colorNode: surface.color,
      metalnessNode: clamp(surface.metalness, 0, 1),
      roughnessNode: clamp(surface.roughness, 0, 1),
      iorNode: max(surface.ior, 1),
    }
    if (surface.emissive) nodes.emissiveNode = surface.emissive
    if (surface.opacity) nodes.opacityNode = clamp(surface.opacity, 0, 1)
    if (surface.normal) nodes.normalNode = worldToView(surface.normal)
    if (surface.occlusion) nodes.aoNode = clamp(surface.occlusion, 0, 1)
    if (surface.transmission) {
      nodes.transmissionNode = clamp(surface.transmission, 0, 1)
      nodes.thicknessNode = surface.thickness ?? NEUTRAL.thickness()
      nodes.attenuationColorNode = surface.attenuationColor ?? NEUTRAL.attenuationColor()
      nodes.attenuationDistanceNode = surface.attenuationDistance ?? NEUTRAL.attenuationDistance()
    }
    if (surface.clearcoat) {
      nodes.clearcoatNode = clamp(surface.clearcoat, 0, 1)
      nodes.clearcoatRoughnessNode = surface.clearcoatRoughness ?? float(0)
      nodes.clearcoatNormalNode = surface.clearcoatNormal ? worldToView(surface.clearcoatNormal) : worldToView(normalWorld)
    }
    if (surface.sheen) {
      nodes.sheenNode = surface.sheen
      nodes.sheenRoughnessNode = clamp(surface.sheenRoughness ?? float(1), 0.07, 1)
    }
    if (surface.iridescence) {
      nodes.iridescenceNode = surface.iridescence
      nodes.iridescenceIORNode = surface.iridescenceIOR ?? float(1.3)
      nodes.iridescenceThicknessNode = surface.iridescenceThickness ?? float(400)
    }
    if (surface.anisotropy) nodes.anisotropyNode = surface.anisotropy
    const displacement = output && this.structure.source(output.id, 'displacement')
    if (displacement) {
      this.stage = 'vertex'
      nodes.positionNode = positionLocal.add(this.input(output, 'displacement'))
      this.stage = 'fragment'
    }
    return { key: this.structure.key, nodes, slots: this.slots, transparent: !!surface.opacity, issues: this.issues }
  }

  /* ---------------- inputs and uniforms ---------------- */

  private value(node: GraphNode, name: string, read: (node: GraphNode) => Value): N {
    const index = this.index.get(node.id)!
    const key = `${index}.${name}`
    let u = this.uniforms.get(key)
    if (!u) {
      this.slots.push({ key, index, read })
      u = uniform(read(node))
      // the value of the material this object is drawn with
      u.onObjectUpdate(({ material }: { material?: THREE.Material }) => {
        const owner = material?.userData.studioMaterial as string | undefined
        return owner !== undefined ? valuesByMaterial.get(owner)?.[key] : undefined
      })
      this.uniforms.set(key, u)
    }
    return u
  }

  private number(node: GraphNode, id: string): N {
    return this.value(node, id, (n) => (typeof n.values[id] === 'number' ? (n.values[id] as number) : 0))
  }

  private linked(node: GraphNode, socket: string): boolean {
    return !!this.structure.source(node.id, socket)
  }

  /** Whether an input that switches a feature on does. */
  private active(node: GraphNode, socket: string): boolean {
    return this.linked(node, socket) || !isNeutral(node, socket)
  }

  /** An input, as its socket's type: what is linked, converted; its coordinate; or its stored value as a uniform. */
  private input(node: GraphNode, socket: string): N {
    const def = inputDef(node.type, socket)!
    const from = this.structure.source(node.id, socket)
    if (from) {
      const type = outputDef(this.graph.nodes[from.node].type, from.socket)?.type ?? 'float'
      return convert(this.output(from), type, def.type)
    }
    if (def.implicit) return this.coordinate(def.implicit)
    return this.value(node, socket, (n) => storedValue(n, def))
  }

  private coordinate(which: 'uv' | 'generated' | 'object' | 'normal'): N {
    if (which === 'uv') return vec3(uv(), 0)
    if (which === 'object') return positionGeometry
    if (which === 'normal') return this.stage === 'vertex' ? this.worldOf(normalLocal) : normalWorld
    return this.generated()
  }

  private worldOf(direction: N): N {
    return normalize(modelWorldMatrix.mul(TSL.vec4(direction, 0)).xyz)
  }

  /** 0…1 across the object's box, whatever its size. */
  private generated(): N {
    return this.once('generated', () => {
      const low = uniform(new THREE.Vector3())
      low.onObjectUpdate(({ object }: { object?: THREE.Mesh }, self: { value: THREE.Vector3 }) => {
        const box = boxOf(object)
        return box ? self.value.copy(box.min) : undefined
      })
      const size = uniform(new THREE.Vector3(1, 1, 1))
      size.onObjectUpdate(({ object }: { object?: THREE.Mesh }, self: { value: THREE.Vector3 }) => {
        const box = boxOf(object)
        if (!box) return undefined
        box.getSize(self.value)
        return self.value.max(TINY)
      })
      return positionGeometry.sub(low).div(size)
    })
  }

  private once(name: string, build: () => N): N {
    const key = `${this.stage}:${name}`
    let node = this.memo.get(key)
    if (!node) this.memo.set(key, (node = build()))
    return node
  }

  /* ---------------- outputs ---------------- */

  private output(ref: SocketRef): N {
    const node = this.graph.nodes[ref.node]
    const type = outputDef(node.type, ref.socket)?.type ?? 'float'
    return this.once(`${ref.node}.${ref.socket}`, () => {
      if (this.building.has(ref.node)) return neutral(type)
      this.building.add(ref.node)
      try {
        return this.data(node, ref.socket) ?? neutral(type)
      } catch (error) {
        this.issue(node, 'failed', error instanceof Error ? error.message : String(error))
        return neutral(type)
      } finally {
        this.building.delete(ref.node)
      }
    })
  }

  private issue(node: GraphNode, code: IssueCode, detail?: string): void {
    const index = this.index.get(node.id)!
    if (!this.issues.some((i) => i.index === index && i.code === code)) this.issues.push({ index, code, ...(detail ? { detail } : {}) })
  }

  /* ---------------- shaders ---------------- */

  private surface(ref: SocketRef, depth = 0): Surface | null {
    const node = this.graph.nodes[ref.node]
    if (!node || depth > 64) return null
    const i = (socket: string) => this.input(node, socket)
    const withNormal = (surface: Surface): Surface => (this.linked(node, 'normal') ? { ...surface, normal: i('normal') } : surface)
    switch (node.type) {
      case 'pbr': {
        const s: Surface = withNormal(plain(i('baseColor'), i('roughness'), i('metallic'), i('ior')))
        if (this.active(node, 'alpha')) s.opacity = i('alpha')
        if (this.active(node, 'occlusion')) s.occlusion = i('occlusion')
        if (this.active(node, 'emissionStrength')) s.emissive = i('emissionColor').mul(i('emissionStrength'))
        if (this.active(node, 'anisotropy')) s.anisotropy = direction(i('anisotropyRotation')).mul(i('anisotropy'))
        if (this.active(node, 'sheen')) {
          s.sheen = i('sheenColor').mul(i('sheen'))
          s.sheenRoughness = i('sheenRoughness')
        }
        if (this.active(node, 'clearcoat')) {
          s.clearcoat = i('clearcoat')
          s.clearcoatRoughness = i('clearcoatRoughness')
          if (this.linked(node, 'clearcoatNormal')) s.clearcoatNormal = i('clearcoatNormal')
        }
        if (this.active(node, 'transmission')) {
          s.transmission = i('transmission')
          // a solid body needs some thickness to bend light: 0 reads as a hand's
          s.thickness = select(i('thickness').greaterThan(0), i('thickness'), float(0.4))
          s.attenuationColor = i('attenuationColor')
          s.attenuationDistance = select(i('attenuationDistance').greaterThan(0), i('attenuationDistance'), float(1e9))
        }
        if (this.active(node, 'iridescence')) {
          s.iridescence = i('iridescence')
          s.iridescenceIOR = i('iridescenceIor')
          // three's range is sampled by a map; without one it is its upper end
          s.iridescenceThickness = max(i('iridescenceThicknessMax'), i('iridescenceThicknessMin'))
        }
        return s
      }
      case 'glass':
        return withNormal({ ...plain(i('tint'), i('roughness'), float(0), i('ior')), transmission: float(1), thickness: float(0.4) })
      case 'diffuse':
        return withNormal(plain(i('baseColor'), i('roughness')))
      case 'metal': {
        const s = withNormal(plain(i('tint'), i('roughness'), float(1)))
        return this.active(node, 'anisotropy') ? { ...s, anisotropy: vec2(i('anisotropy'), 0) } : s
      }
      case 'emission':
        return { ...plain(vec3(0), float(1)), emissive: i('color').mul(i('strength')) }
      case 'transparent':
        return { ...plain(i('tint'), float(1)), opacity: float(0) }
      case 'mixShader':
      case 'addShader': {
        const side = (socket: string) => {
          const from = this.structure.source(node.id, socket)
          return from ? this.surface(from, depth + 1) : null
        }
        const a = side('a')
        const b = side('b')
        if (!a || !b) return a ?? b
        if (node.type === 'mixShader') return mixSurfaces(a, b, clamp(i('fac'), 0, 1))
        const s = mixSurfaces(a, b, float(0.5))
        if (a.emissive || b.emissive) s.emissive = (a.emissive ?? vec3(0)).add(b.emissive ?? vec3(0))
        return s
      }
      default:
        return null
    }
  }

  /** A volume inside a surface light goes through: its colour absorbed over its density. */
  private volume(surface: Surface, ref: SocketRef): void {
    const node = this.graph.nodes[ref.node]
    if (node?.type !== 'volume') return
    surface.attenuationColor = this.input(node, 'color')
    surface.attenuationDistance = float(1).div(max(this.input(node, 'density'), 1e-4))
    surface.thickness = float(1)
  }

  /* ---------------- data nodes ---------------- */

  private data(node: GraphNode, socket: string): N | undefined {
    const v = node.values
    const i = (id: string) => this.input(node, id)
    const option = (id: string) => (typeof v[id] === 'string' ? (v[id] as string) : '')
    const flag = (id: string) => v[id] === true
    const pixel = this.stage === 'fragment'
    const maybe = (on: boolean, x: N) => (on ? clamp(x, 0, 1) : x)
    switch (node.type) {
      /* inputs */
      case 'textureCoordinate':
        switch (socket) {
          case 'generated': return this.generated()
          case 'normal': return normalLocal
          case 'uv': return vec3(uv(), 0)
          case 'object': return positionGeometry
          case 'world': return positionWorld
          case 'camera': return positionView
          case 'window': return pixel ? vec3(screenUV.x, float(1).sub(screenUV.y), 0) : vec3(0)
          default: return this.incoming().negate().reflect(this.coordinate('normal'))
        }
      case 'uvMap':
        return vec3(uv(), 0)
      case 'geometry':
        switch (socket) {
          case 'position': return positionWorld
          case 'normal': return this.coordinate('normal')
          case 'tangent': {
            const side = cross(vec3(0, 1, 0), this.coordinate('normal'))
            return select(length(side).greaterThan(1e-4), normalize(side), vec3(1, 0, 0))
          }
          case 'trueNormal': return pixel ? normalize(cross(dFdx(positionWorld), dFdy(positionWorld))) : this.coordinate('normal')
          case 'incoming': return this.incoming()
          default: return pixel ? select(frontFacing, float(0), float(1)) : float(0)
        }
      case 'objectInfo':
        switch (socket) {
          case 'location': return modelWorldMatrix.mul(TSL.vec4(0, 0, 0, 1)).xyz
          case 'color': return vec3(1)
          case 'alpha': return float(1)
          case 'random': {
            const u = uniform(0)
            u.onObjectUpdate(({ object }: { object?: THREE.Object3D }) => randomOf(object))
            return u
          }
          default: return float(0)
        }
      case 'cameraData':
        if (socket === 'viewVector') return normalize(positionView)
        return socket === 'viewZDepth' ? positionView.z.negate() : length(positionView)
      case 'fresnel': {
        const eta = max(i('ior'), 1e-5)
        const facing = pixel ? select(frontFacing, eta, float(1).div(eta)) : eta
        return fresnelDielectric(dot(this.incoming(), i('normal')), facing)
      }
      case 'layerWeight': {
        const cosine = abs(dot(this.incoming(), i('normal')))
        const blend = i('blend')
        if (socket === 'fresnel') return fresnelDielectric(cosine, float(1).div(max(float(1).sub(blend), 1e-5)))
        const b = clamp(blend, 0, 0.99999)
        const exponent = select(b.lessThan(0.5), b.mul(2), float(0.5).div(float(1).sub(b)))
        return float(1).sub(pow(max(cosine, 1e-5), exponent))
      }
      case 'value':
        return this.number(node, 'value')
      case 'rgb':
        return this.value(node, 'color', (n) => colorValue(n.values.color))
      case 'attribute': {
        const name = option('attributeName') || 'color'
        const data = name === 'uv' ? vec3(uv(), 0) : attribute(name, 'vec3')
        if (socket === 'value') return luminance(data)
        return socket === 'alpha' ? float(1) : data
      }

      /* textures */
      case 'imageTexture':
        return this.image(node, socket)
      case 'triplanarTexture': {
        const asset = option('image')
        if (!asset) {
          this.issue(node, 'image')
          return undefined
        }
        const map = this.env.texture(asset, { srgb: true, wrap: 'repeat', nearest: false })
        const world = option('space') === 'world'
        const point = this.linked(node, 'vector') ? i('vector') : world ? positionWorld : positionGeometry
        const normal = this.linked(node, 'normal') ? i('normal') : world ? this.coordinate('normal') : normalLocal
        return this.box(map, point, normal, i('blend')).xyz
      }
      case 'noiseTexture': {
        const p0 = dimensional(option('dimensions'), i('vector'), i('w')).mul(i('scale'))
        const noise = (q: N) => fractalNoise(q, i('detail'), i('roughness'), i('lacunarity'))
        const p = this.active(node, 'distortion') ? p0.add(vec3(fractalNoise(p0.add(13.5), 0, 0.5, 2), fractalNoise(p0.add(43.2), 0, 0.5, 2), fractalNoise(p0.add(71.9), 0, 0.5, 2)).mul(i('distortion'))) : p0
        const range = (x: N) => (flag('normalize') ? clamp(x.mul(0.5).add(0.5), 0, 1) : x)
        const fac = range(noise(p))
        return socket === 'fac' ? fac : vec3(fac, range(noise(p.add(vec3(17.3, 5.1, 31.7)))), range(noise(p.add(vec3(53.9, 27.4, 9.6)))))
      }
      case 'voronoiTexture': {
        const dims = option('dimensions')
        const p = dimensional(dims, i('vector'), i('w')).mul(i('scale'))
        const cell = (q: N) => voronoiCell(option('feature'), option('metric'), dims, q, i('randomness'), i('exponent'))
        const nearest = this.once(`${node.id}:cell`, () => cell(p).toVar())
        if (socket === 'color') return hash33(nearest.xyz.add(0.5))
        if (socket === 'position') {
          const flat = dims === '1d' ? vec3(1, 0, 0) : dims === '2d' ? vec3(1, 1, 0) : vec3(1)
          return each(safeDiv, nearest.xyz.add(hash33(nearest.xyz).mul(i('randomness')).mul(flat)), vec3(i('scale')))
        }
        let distance = nearest.w
        if (this.active(node, 'detail')) {
          // up to three finer octaves over the first, each fading in as the detail reaches it
          let amplitude: N = i('roughness')
          let frequency: N = i('lacunarity')
          let total: N = float(1)
          for (let octave = 1; octave <= 3; octave++) {
            const weight = clamp(i('detail').sub(octave - 1), 0, 1).mul(amplitude)
            distance = distance.add(cell(p.mul(frequency)).w.mul(weight))
            total = total.add(weight)
            amplitude = amplitude.mul(i('roughness'))
            frequency = frequency.mul(i('lacunarity'))
          }
          distance = distance.div(total)
        }
        return flag('normalize') ? clamp(distance, 0, 1) : distance
      }
      case 'gradientTexture': {
        const fac = clamp(gradient(option('gradient'), i('vector')), 0, 1)
        return socket === 'fac' ? fac : vec3(fac)
      }
      case 'checkerTexture': {
        const cell = floor(i('vector').mul(i('scale')).add(1e-5))
        const fac = mod(cell.x.add(cell.y).add(cell.z), 2).lessThan(0.5)
        const f = select(fac, float(1), float(0))
        return socket === 'fac' ? f : mix(i('color2'), i('color1'), f)
      }
      case 'brickTexture': {
        const result = brick({
          point: i('vector').mul(i('scale')),
          color1: i('color1'),
          color2: i('color2'),
          mortar: i('mortar'),
          mortarSize: i('mortarSize'),
          mortarSmooth: i('mortarSmooth'),
          bias: i('bias'),
          brickWidth: i('brickWidth'),
          rowHeight: i('rowHeight'),
          offset: this.number(node, 'offset'),
          offsetFrequency: this.number(node, 'offsetFrequency'),
          squash: this.number(node, 'squash'),
          squashFrequency: this.number(node, 'squashFrequency'),
        })
        return socket === 'fac' ? result.fac : result.color
      }
      case 'waveTexture': {
        const p = i('vector').mul(i('scale'))
        const along = option('direction')
        let n: N
        if (option('waveType') === 'rings') {
          const q = along === 'x' ? p.mul(vec3(0, 1, 1)) : along === 'y' ? p.mul(vec3(1, 0, 1)) : along === 'z' ? p.mul(vec3(1, 1, 0)) : p
          n = length(q).mul(20)
        } else n = along === 'x' ? p.x.mul(20) : along === 'y' ? p.y.mul(20) : along === 'z' ? p.z.mul(20) : p.x.add(p.y).add(p.z).mul(10)
        n = n.add(i('phaseOffset'))
        if (this.active(node, 'distortion')) n = n.add(fractalNoise(p.mul(i('detailScale')), i('detail'), i('detailRoughness'), 2).mul(i('distortion')))
        const turns = n.div(Math.PI * 2)
        const profile = option('profile')
        const fac = profile === 'saw' ? fract(turns) : profile === 'triangle' ? abs(turns.sub(floor(turns.add(0.5)))).mul(2) : sin(n.sub(Math.PI / 2)).mul(0.5).add(0.5)
        return socket === 'fac' ? fac : vec3(fac)
      }
      case 'whiteNoiseTexture': {
        const dims = option('dimensions')
        const random = hash33(fract(dimensional(dims, i('vector'), i('w')).mul(vec3(0.7317, 0.9133, 0.5791))).mul(4373.11))
        return socket === 'value' ? random.x : random
      }

      /* colour */
      case 'mixColor':
        return maybe(flag('clampResult'), blendNode(option('blend'), maybe(flag('clampFactor'), i('fac')), i('a'), i('b')))
      case 'hueSaturation': {
        const color = i('color')
        const hsv = rgbToHsv(color)
        const shifted = hsvToRgb(vec3(fract(hsv.x.add(i('hue')).add(0.5)), clamp(hsv.y.mul(i('saturation')), 0, 1), hsv.z.mul(i('value'))))
        return mix(color, shifted, i('fac'))
      }
      case 'brightContrast':
        return max(i('color').mul(i('contrast').add(1)).add(i('bright').sub(i('contrast').mul(0.5))), vec3(0))
      case 'gamma':
        return each((x) => select(x.greaterThan(0), pow(max(x, 1e-9), i('gamma')), x), i('color'))
      case 'invert':
        return mix(i('color'), vec3(1).sub(i('color')), i('fac'))
      case 'rgbCurves':
        return mix(i('color'), this.curves(node, i('color')), i('fac'))
      case 'colorRamp': {
        const ramp = this.once(`${node.id}:ramp`, () => this.ramp(node, i('fac')))
        return socket === 'alpha' ? ramp.w : ramp.xyz
      }

      /* vector */
      case 'mapping':
        // an unlinked vector is the surface's own UV, as every mapping node's is
        return mapping(option('mappingType'), this.linked(node, 'vector') ? i('vector') : vec3(uv(), 0), i('location'), i('rotation'), i('scale'))
      case 'normalMap': {
        const space = option('space')
        const strength = i('strength')
        const color = i('color')
        if (!pixel) return this.coordinate('normal')
        if (space === 'tangent') return normalize(cameraWorldMatrix.mul(TSL.vec4(normalMap(color, vec2(strength)), 0)).xyz)
        const n = color.mul(2).sub(1)
        return normalize(mix(normalWorld, space === 'object' ? this.worldOf(n) : n, min(strength, 1)))
      }
      case 'bump':
        return pixel ? this.bump(i('height').mul(i('distance')).mul(flag('invert') ? -1 : 1), i('strength'), i('normal')) : i('normal')
      case 'displacement': {
        const amount = i('height').sub(i('midlevel')).mul(i('scale'))
        // along the normal, in the object's own space (a scale in world space undoes the object's)
        const along = this.linked(node, 'normal') ? normalize(modelWorldMatrixInverse.mul(TSL.vec4(i('normal'), 0)).xyz) : normalLocal
        if (option('space') === 'object') return along.mul(amount)
        return along.mul(amount).div(max(length(modelWorldMatrix.mul(TSL.vec4(along, 0)).xyz), 1e-5))
      }
      case 'vectorMath': {
        const result = VECTOR_NODES[option('operation')]?.(i('a'), i('b'), i('c'), i('scale'))
        return result && (socket === 'value' ? result.value ?? float(0) : result.vector ?? vec3(0))
      }
      case 'vectorRotate': {
        const center = i('center')
        const p = i('vector').sub(center)
        const type = option('rotationType')
        const turned = (() => {
          if (type === 'euler') return flag('invert') ? inverseRotateEuler(p, i('rotation')) : rotateEuler(p, i('rotation'))
          const axis = type === 'x' ? vec3(1, 0, 0) : type === 'y' ? vec3(0, 1, 0) : type === 'z' ? vec3(0, 0, 1) : i('axis')
          return rotateAxis(p, axis, flag('invert') ? i('angle').negate() : i('angle'))
        })()
        return turned.add(center)
      }
      case 'vectorTransform': {
        const from = option('from')
        const to = option('to')
        if (from === to) return i('vector')
        const w = option('transformType') === 'point' ? 1 : 0
        const through = (matrix: N, x: N) => matrix.mul(TSL.vec4(x, w)).xyz
        const world = from === 'world' ? i('vector') : through(from === 'object' ? modelWorldMatrix : cameraWorldMatrix, i('vector'))
        const out = to === 'world' ? world : through(to === 'object' ? modelWorldMatrixInverse : cameraViewMatrix, world)
        return option('transformType') === 'normal' ? unit(out) : out
      }
      case 'mixVector':
      case 'mixFloat':
        return mix(i('a'), i('b'), maybe(flag('clampFactor'), i('fac')))

      /* converters */
      case 'math': {
        const op = MATH_NODES[option('operation')]
        return op && maybe(flag('clamp'), op(i('a'), i('b'), i('c')))
      }
      case 'mapRange': {
        const [toMin, toMax] = [i('toMin'), i('toMax')]
        const mode = option('interpolation')
        let f = safeDiv(i('value').sub(i('fromMin')), i('fromMax').sub(i('fromMin')))
        if (mode === 'stepped') f = safeDiv(floor(f.mul(i('steps').add(1))), max(i('steps'), 0))
        else if (mode === 'smoothstep') f = smoothstep(0, 1, f)
        else if (mode === 'smootherstep') {
          const x = clamp(f, 0, 1)
          f = x.mul(x).mul(x).mul(x.mul(x.mul(6).sub(15)).add(10))
        }
        const result = toMin.add(f.mul(toMax.sub(toMin)))
        return flag('clamp') && (mode === 'linear' || mode === 'stepped') ? clamp(result, min(toMin, toMax), max(toMin, toMax)) : result
      }
      case 'clamp': {
        const [lo, hi] = [i('min'), i('max')]
        return option('clampType') === 'range' ? min(max(i('value'), min(lo, hi)), max(lo, hi)) : min(max(i('value'), lo), hi)
      }
      case 'compare': {
        const [a, b] = [i('a'), i('b')]
        const near = abs(a.sub(b)).lessThanEqual(max(i('epsilon'), 0))
        const holds: Record<string, N> = {
          greaterThan: a.greaterThan(b),
          greaterEqual: a.greaterThanEqual(b).or(near),
          lessThan: a.lessThan(b),
          lessEqual: a.lessThanEqual(b).or(near),
          equal: near,
          notEqual: near.not(),
        }
        const test = holds[option('operation')]
        return test && select(test, float(1), float(0))
      }
      case 'separateXyz': return i('vector')[socket]
      case 'separateRgb': return i('color')[socket === 'r' ? 'x' : socket === 'g' ? 'y' : 'z']
      case 'separateHsv': return rgbToHsv(i('color'))[socket === 'h' ? 'x' : socket === 's' ? 'y' : 'z']
      case 'combineXyz': return vec3(i('x'), i('y'), i('z'))
      case 'combineRgb': return vec3(i('r'), i('g'), i('b'))
      case 'combineHsv': return hsvToRgb(vec3(fract(i('h')), i('s'), i('v')))
      case 'rgbToBw': return luminance(i('color'))
      case 'blackbody': return blackbodyNode(i('temperature'))
      default:
        return undefined
    }
  }

  /** From the surface to the eye. */
  private incoming(): N {
    return normalize(cameraPosition.sub(positionWorld))
  }

  /** A normal tilted by a height's slope across the screen (Mikkelsen), in world space. */
  private bump(height: N, strength: N, normal: N): N {
    const dx = dFdx(positionWorld)
    const dy = dFdy(positionWorld)
    const r1 = cross(dy, normal)
    const r2 = cross(normal, dx)
    const det = dot(dx, r1)
    const slope = r1.mul(dFdx(height)).add(r2.mul(dFdy(height))).mul(sign(det))
    return normalize(mix(normal, normalize(normal.mul(abs(det)).sub(slope)), strength))
  }

  private image(node: GraphNode, socket: string): N | undefined {
    const asset = node.values.image
    if (typeof asset !== 'string' || !asset) {
      this.issue(node, 'image')
      return undefined
    }
    const wrap = node.values.extension as TextureOptions['wrap']
    const map = this.env.texture(asset, { srgb: node.values.colorSpace !== 'nonColor', wrap, nearest: node.values.interpolation === 'closest' })
    const rgba = this.once(`${node.id}:texel`, () => {
      if (node.values.projection === 'box') {
        const point = this.linked(node, 'vector') ? this.input(node, 'vector') : positionGeometry
        return this.box(map, point, normalLocal, this.number(node, 'blend')).toVar()
      }
      const at = this.input(node, 'vector').xy
      const texel = texture(map, at)
      if (wrap !== 'clip') return texel.toVar()
      const inside = at.x.greaterThanEqual(0).and(at.x.lessThanEqual(1)).and(at.y.greaterThanEqual(0)).and(at.y.lessThanEqual(1))
      return select(inside, texel, TSL.vec4(0, 0, 0, 0) as N).toVar()
    })
    return socket === 'alpha' ? rgba.w : rgba.xyz
  }

  /** An image from the three axes, on the sides `boxUv` lays it; `blend` softens where they meet. */
  private box(map: THREE.Texture, p: N, normal: N, blend: N): N {
    const n = abs(normal)
    const side = (x: N) => select(x.greaterThanEqual(0), float(1), float(-1))
    const sharp = pow(max(n, vec3(1e-4)), vec3(mix(float(48), float(1), clamp(blend, 0, 1))))
    const weight = sharp.div(sharp.x.add(sharp.y).add(sharp.z))
    const sx = texture(map, vec2(p.z.mul(side(normal.x)).negate(), p.y))
    const sy = texture(map, vec2(p.x, p.z.mul(side(normal.y)).negate()))
    const sz = texture(map, vec2(p.x.mul(side(normal.z)), p.y))
    return sx.mul(weight.x).add(sy.mul(weight.y)).add(sz.mul(weight.z))
  }

  /** A ramp: each stop's colour and alpha, and where it is, as uniforms; a weight for each step between two. */
  private ramp(node: GraphNode, at: N): N {
    const count = (node.values.ramp as RampStop[] | undefined)?.length ?? 0
    if (!count) return TSL.vec4(0, 0, 0, 1)
    const stop = (k: number) =>
      this.value(node, `ramp.${k}`, (n) => {
        const s = (n.values.ramp as RampStop[])[k]
        const c = hexToLinear(s.color)
        return new THREE.Vector4(c[0], c[1], c[2], s.alpha)
      })
    const place = (k: number) => this.value(node, `at.${k}`, (n) => (n.values.ramp as RampStop[])[k].position)
    const x = clamp(at, 0, 1)
    let out: N = stop(0)
    for (let k = 0; k + 1 < count; k++) {
      const f = clamp(x.sub(place(k)).div(max(place(k + 1).sub(place(k)), 1e-5)), 0, 1)
      const mode = node.values.interpolation
      const w = mode === 'constant' ? select(x.greaterThanEqual(place(k + 1)), float(1), float(0)) : mode === 'ease' ? f.mul(f).mul(float(3).sub(f.mul(2))) : f
      out = mix(out, stop(k + 1), w)
    }
    return out.toVar()
  }

  /** RGB curves, as 17 samples of the three composed curves joined by straight lines. */
  private curves(node: GraphNode, color: N): N {
    const STEPS = 16
    const sample = (k: number) =>
      this.value(node, `curve.${k}`, (n) => {
        const x = k / STEPS
        const [r, g, b] = sampleCurves(n.values.curves as CurveSet, [x, x, x])
        return new THREE.Vector3(r, g, b)
      })
    let out: N = sample(0)
    for (let k = 0; k < STEPS; k++) out = out.add(sample(k + 1).sub(sample(k)).mul(clamp(color.mul(STEPS).sub(k), 0, 1)))
    return out
  }
}

function boxOf(object: THREE.Mesh | undefined): THREE.Box3 | null {
  const geometry = object?.geometry
  if (geometry && !geometry.boundingBox) geometry.computeBoundingBox()
  return geometry?.boundingBox ?? null
}

const TINY = new THREE.Vector3(1e-5, 1e-5, 1e-5)

const direction = (angle: N): N => vec2(cos(angle), sin(angle))

function neutral(type: SocketType): N {
  return type === 'float' ? float(0) : vec3(0)
}

/** A value along a link, as the socket it goes into takes it. */
function convert(node: N, from: SocketType, to: SocketType): N {
  if (from === to || from === 'shader' || to === 'shader') return node
  if (from === 'float') return vec3(node)
  if (to === 'float') return from === 'color' ? luminance(node) : node.x.add(node.y).add(node.z).div(3)
  return node
}

function colorValue(value: unknown): THREE.Vector3 {
  return new THREE.Vector3(...hexToLinear(isHexColor(value) ? value : '#000000'))
}

function storedValue(node: GraphNode, def: SocketDef): Value {
  const value = node.values[def.id] ?? def.default
  if (def.type === 'float') return typeof value === 'number' ? value : 0
  if (def.type === 'color') return colorValue(value)
  return Array.isArray(value) ? new THREE.Vector3(...(value as Vec3)) : new THREE.Vector3()
}

/** 0…1, always the same for one object of the scene. */
function randomOf(object: THREE.Object3D | undefined): number {
  let id = ''
  for (let o: THREE.Object3D | null | undefined = object; o; o = o.parent) if (o.userData.studioId) {
    id = String(o.userData.studioId)
    break
  }
  let h = 2166136261
  for (let k = 0; k < id.length; k++) h = Math.imul(h ^ id.charCodeAt(k), 16777619)
  return ((h >>> 0) % 100003) / 100003
}

/** The program of a graph's structure. Pure but for the textures it asks the environment for. */
export function compileGraph(graph: MaterialGraph, env: CompileEnvironment): MaterialProgram {
  return new Compiler(graph, graphStructure(graph), env).program()
}

/** Whether the compiler knows a node type: every type of the catalogue (tested). */
export function isCompilable(type: string): boolean {
  return !!nodeDef(type)
}
