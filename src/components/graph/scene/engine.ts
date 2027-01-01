import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { GraphForm, GraphLabelMode, LatticeGraphEdge, LatticeGraphNode } from '@/lib/graph/graphTypes'
import type { FormInput, FormLayout, Vec3 } from '@/lib/graph/forms/types'
import { familyColor, familyOf } from '@/lib/graph/forms/families'
import { organismBeads, organismLayout, ORGANISM_RADIUS } from '@/lib/graph/forms/organism'
import { galaxyLayout } from '@/lib/graph/forms/galaxy'
import { timelineLayout, TIMELINE_WIDTH, type TimelineLayout } from '@/lib/graph/forms/timeline'
import { hashSeed, random } from '@/lib/graph/forms/seed'
import { distanceToSegment, easeOutCubic } from '@/lib/graph/graphGeometry'
import { Annotations, MARGIN_MIN_WIDTH, shorten, type Callout, type Caption } from './annotations'
import * as GLSL from './shaders'
import { archPath, spacePath, strandsFor, surfacePath, threadGeometry, type ThreadPath } from './threads'

export type SceneForm = Exclude<GraphForm, 'map'>

export interface SceneTheme {
  readonly mode: 'dark' | 'light'
  readonly bg: string
  readonly ink: string
  readonly muted: string
  readonly bord: string
  readonly accent: string
}

export interface SceneContent extends FormInput {
  readonly form: SceneForm
  readonly theme: SceneTheme
  readonly fixedSize: boolean
  readonly markLabel: (id: string) => string
  readonly tickLabel: (at: number) => string
  /** The line under a name in the margin: what it is and how linked. */
  readonly describe: (node: LatticeGraphNode) => string
  /** Share of items changed in the last thirty days, 0–1: the core's light. */
  readonly recent: number
}

export interface SceneHighlight {
  /** Null when nothing is singled out: everything is lit. */
  readonly near: ReadonlySet<string> | null
  readonly activeId: string | null
  readonly selectedId: string | null
  readonly selectedEdgeId: string | null
  readonly matches: ReadonlySet<string> | null
  readonly labels: GraphLabelMode
}

const FOV = 36
const FLIGHT_MS = 520
const REVEAL_MS = 1500
const LIT_MS = 260
/** Above left and a little in front, in the camera's own space: the light stays put as the form turns. */
const KEY = new THREE.Vector3(-0.5, 0.72, 0.52).normalize()

/** The studio each theme lights its form in. */
const STUDIO = {
  dark: {
    pool: '#2c2c35',
    sky: '#cfd8ff',
    floor: '#6a5a52',
    warm: '#ff7a3c',
    deep: '#2a0f0a',
    hot: '#ff8d4f',
    matter: '#b9b6bf',
    rim: '#efe4d2',
    thread: '#f3d3a6',
    glint: '#fffaf0',
    shadow: '#08080b',
    shadowAlpha: 0.75,
    threadAlpha: 0.42,
    haloAlpha: 0.34,
    /** How dark the side away from the light may go. */
    shade: 0.36,
  },
  light: {
    pool: '#ffffff',
    sky: '#ffffff',
    floor: '#d9cfc8',
    warm: '#ff9a6a',
    deep: '#eeb096',
    hot: '#ff7a48',
    matter: '#efedef',
    rim: '#fff8ec',
    thread: '#a98a52',
    glint: '#fff3d6',
    shadow: '#5b5666',
    shadowAlpha: 0.3,
    threadAlpha: 0.5,
    haloAlpha: 0.2,
    shade: 0.66,
  },
} as const

/** A theme hex as three sRGB floats, skipping three's conversion to linear. */
function rgb(color: string): THREE.Vector3 {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return new THREE.Vector3(0.5, 0.5, 0.5)
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  const n = parseInt(hex, 16)
  return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

/**
 * Draws one form of the graph and answers what is under the pointer.
 *
 * Frames are asked for, not constant: one is drawn when something changed, and
 * they run on only while a flight, the damping or the motion the reader left
 * on needs them. Nothing here knows React or the store.
 */
export class GraphSceneEngine {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 2000)
  private readonly controls: OrbitControls
  private readonly body = new THREE.Group()
  private readonly labels: CanvasRenderingContext2D | null
  private readonly words: Annotations | null
  private readonly uniforms = {
    uTime: { value: 0 },
    uScale: { value: 1 },
    uBreath: { value: 0 },
    uFlow: { value: 0 },
    uFog: { value: new THREE.Vector2(300, 700) },
    uFogMax: { value: 0.6 },
    uBg: { value: new THREE.Vector3() },
    uAccent: { value: new THREE.Vector3() },
    uMatch: { value: rgb('#ffcd29') },
    uKey: { value: KEY },
    uSky: { value: new THREE.Vector3() },
    uFloor: { value: new THREE.Vector3() },
    uWarm: { value: new THREE.Vector3() },
    uPool: { value: new THREE.Vector3() },
    uAspect: { value: 1 },
    uBody: { value: 0 },
    uShade: { value: 0.36 },
    uReveal: { value: 1 },
    uLit: { value: 1 },
    uDimAll: { value: 0 },
  }
  private content: SceneContent | null = null
  private layout: FormLayout | null = null
  private path: ThreadPath = spacePath
  private nodeRadius = new Float32Array(0)
  private nodePoints: THREE.BufferGeometry | null = null
  /** Bead geometries whose beads belong to items, with the owner of each bead. */
  private owned: { geometry: THREE.BufferGeometry; owner: Int32Array }[] = []
  private readonly sweep: THREE.Mesh
  /** When the form began to appear, and when the highlight last changed. Zero: settled. */
  private revealFrom = 0
  private litFrom = 0
  private calm = false
  private keepClear = 0
  private threads: { geometry: THREE.BufferGeometry; edge: Int32Array } | null = null
  private highlight: SceneHighlight = {
    near: null,
    activeId: null,
    selectedId: null,
    selectedEdgeId: null,
    matches: null,
    labels: 'smart',
  }
  private size = { w: 1, h: 1 }
  private motion = false
  private frame = 0
  private last = 0
  private flight: {
    t0: number
    from: THREE.Vector3
    to: THREE.Vector3
    targetFrom: THREE.Vector3
    targetTo: THREE.Vector3
  } | null = null
  private disposed = false

  /**
   * The canvas is made here and not handed in: `dispose` gives its context
   * back, and a canvas whose context is gone never gets another.
   */
  readonly canvas = document.createElement('canvas')

  constructor(
    host: HTMLElement,
    private readonly overlay: HTMLCanvasElement,
  ) {
    const canvas = this.canvas
    canvas.className = 'block h-full w-full touch-none'
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    // the shaders write sRGB themselves
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    host.append(canvas)
    this.labels = overlay.getContext('2d')
    this.words = this.labels && new Annotations(this.labels)
    this.sweep = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: GLSL.SWEEP_VERTEX,
        fragmentShader: GLSL.SWEEP_FRAGMENT,
        depthTest: false,
        depthWrite: false,
      }),
    )
    this.sweep.frustumCulled = false
    this.sweep.renderOrder = -10
    this.scene.add(this.sweep, this.body)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.09
    this.controls.rotateSpeed = 0.7
    this.controls.autoRotateSpeed = 0.45
    this.controls.addEventListener('change', this.invalidate)
    this.controls.addEventListener('start', this.onGrab)
    document.addEventListener('visibilitychange', this.onVisibility)
  }

  /* ---------------- lifecycle ---------------- */

  private onGrab = () => {
    // the reader has taken the camera: the form stops turning under their hand
    this.controls.autoRotate = false
    this.flight = null
  }

  private onVisibility = () => {
    if (!document.hidden) this.invalidate()
  }

  readonly invalidate = (): void => {
    if (this.frame || this.disposed) return
    this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.frame = 0
    if (this.disposed) return
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000)
    this.last = now
    if (this.motion) this.uniforms.uTime.value += dt
    if (this.flight) {
      const f = this.flight
      const e = easeOutCubic((now - f.t0) / FLIGHT_MS)
      this.controls.target.lerpVectors(f.targetFrom, f.targetTo, e)
      // around the target rather than straight through what it is looking at
      const from = f.from.clone().sub(f.targetFrom)
      const to = f.to.clone().sub(f.targetTo)
      const length = from.length() + (to.length() - from.length()) * e
      const dir = from.normalize().lerp(to.normalize(), e)
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0)
      this.camera.position.copy(this.controls.target).addScaledVector(dir.normalize(), length)
      if (e >= 1) this.flight = null
    }
    if (this.revealFrom) {
      const t = (now - this.revealFrom) / REVEAL_MS
      this.uniforms.uReveal.value = Math.max(0, Math.min(1, t))
      if (t >= 1) this.revealFrom = 0
    }
    if (this.litFrom) {
      const t = easeOutCubic((now - this.litFrom) / LIT_MS)
      this.uniforms.uLit.value = t
      const away = this.highlight.near ? 1 : 0
      this.uniforms.uDimAll.value += (away - this.uniforms.uDimAll.value) * t
      if (t >= 1) this.litFrom = 0
    }
    const moved = this.controls.update(dt)
    const gliding = this.draw(dt)
    if (!document.hidden && (this.motion || this.flight || this.revealFrom || this.litFrom || moved || gliding)) this.invalidate()
    else this.last = 0
  }

  resize(w: number, h: number): void {
    if (w < 1 || h < 1) return
    this.size = { w, h }
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    this.overlay.width = Math.floor(w * dpr)
    this.overlay.height = Math.floor(h * dpr)
    this.labels?.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.camera.aspect = w / h
    this.stepAside()
    this.uniforms.uAspect.value = w / h
    this.uniforms.uScale.value = (h * dpr) / (2 * Math.tan((FOV * Math.PI) / 360))
    this.draw(0)
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.controls.dispose()
    this.clear()
    this.sweep.geometry.dispose()
    ;(this.sweep.material as THREE.Material).dispose()
    this.renderer.dispose()
    // a browser keeps only so many contexts: give this one back now
    this.renderer.forceContextLoss()
    this.canvas.remove()
  }

  private clear(): void {
    this.body.traverse((o) => {
      const mesh = o as THREE.Mesh
      mesh.geometry?.dispose()
      if (mesh.material) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose()
    })
    this.body.clear()
    this.owned = []
    this.threads = null
    this.nodePoints = null
  }

  /** The timeline's lanes are named at its left end, where the colour key stands: it
      is drawn a little to the right. The other forms are round and clear it already. */
  private stepAside(): void {
    const { w, h } = this.size
    if (w < 1) return
    const aside = this.content?.form === 'timeline' && this.keepClear > 0 && w > 800
    if (aside) this.camera.setViewOffset(w, h, -96, 0, w, h)
    else this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
  }

  /** How much of the bottom left something else stands on: no name is written there. */
  setKeepClear(px: number): void {
    this.keepClear = px
    this.stepAside()
    this.invalidate()
  }

  /** For a reader who asked for less motion: everything arrives at once and nothing glides. */
  setCalm(on: boolean): void {
    this.calm = on
  }

  /** Breathing, light along the threads, and a slow turn until the camera is taken. */
  setMotion(on: boolean): void {
    this.motion = on
    this.uniforms.uFlow.value = on ? 1 : 0
    this.uniforms.uBreath.value = on && this.content?.form === 'organism' ? 0.6 : 0
    this.controls.autoRotate = on && this.content?.form !== 'timeline'
    this.invalidate()
  }

  /* ---------------- content ---------------- */

  setContent(content: SceneContent): void {
    const reframe = !this.content || this.content.form !== content.form || this.content.seed !== content.seed
    this.clear()
    this.content = content
    const { theme, form } = content
    this.stepAside()
    this.uniforms.uBg.value.copy(rgb(theme.bg))
    this.uniforms.uAccent.value.copy(rgb(theme.accent))
    const studio = STUDIO[theme.mode]
    this.uniforms.uSky.value.copy(rgb(studio.sky))
    this.uniforms.uFloor.value.copy(rgb(studio.floor))
    this.uniforms.uWarm.value.copy(rgb(studio.warm)).multiplyScalar(form === 'organism' ? 0.25 + 0.75 * content.recent : 0)
    this.uniforms.uPool.value.copy(rgb(studio.pool))
    this.uniforms.uShade.value = studio.shade
    this.uniforms.uBody.value = form === 'organism' ? 1 : 0
    const bg = rgb(theme.bg)
    this.renderer.setClearColor(new THREE.Color().setRGB(bg.x, bg.y, bg.z, THREE.LinearSRGBColorSpace), 1)

    this.layout = form === 'organism' ? organismLayout(content) : form === 'galaxy' ? galaxyLayout(content) : timelineLayout(content)
    this.path = form === 'organism' ? surfacePath : form === 'galaxy' ? spacePath : archPath
    if (form === 'organism') this.buildOrganism(content, this.layout)
    if (form === 'galaxy') this.buildDust(content, this.layout)
    if (form === 'organism') this.buildShadow(150, -122, theme.mode)
    if (form === 'timeline') this.buildFloor(this.layout as TimelineLayout, theme)
    this.buildNodes(content, this.layout)
    this.buildThreads(content, this.layout)
    if (form === 'galaxy') this.buildHalos(theme.mode)
    if (reframe) {
      this.words?.reset()
      this.fit(false)
      this.uniforms.uReveal.value = this.calm ? 1 : 0
      this.revealFrom = this.calm ? 0 : performance.now()
    }
    this.setMotion(this.motion)
    this.applyHighlight()
  }

  private addLit(g: THREE.BufferGeometry, n: number): void {
    g.setAttribute('aLit', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1))
    g.setAttribute('aWas', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1))
  }

  private beads(data: {
    position: Float32Array
    color: Float32Array
    size: Float32Array
    shade: Float32Array
    phase: Float32Array
    owner: Int32Array
  }): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    const n = data.size.length
    g.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
    g.setAttribute('aColor', new THREE.BufferAttribute(data.color, 3))
    g.setAttribute('aSize', new THREE.BufferAttribute(data.size, 1))
    g.setAttribute('aShade', new THREE.BufferAttribute(data.shade, 1))
    g.setAttribute('aPhase', new THREE.BufferAttribute(data.phase, 1))
    this.addLit(g, n)
    g.setAttribute('aRing', new THREE.BufferAttribute(new Float32Array(n), 1))
    const points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: GLSL.BEAD_VERTEX,
        fragmentShader: GLSL.BEAD_FRAGMENT,
        alphaToCoverage: true,
      }),
    )
    points.frustumCulled = false
    this.body.add(points)
    this.owned.push({ geometry: g, owner: data.owner })
    return g
  }

  private colorOf(node: LatticeGraphNode): THREE.Vector3 {
    return rgb(familyColor(familyOf(node.kind), this.content!.theme.mode))
  }

  private buildOrganism(content: SceneContent, layout: FormLayout): void {
    const beads = organismBeads(content, layout)
    const studio = STUDIO[content.theme.mode]
    const matter = rgb(studio.matter)
    const rim = rgb(studio.rim)
    const colors = content.nodes.map((n) => this.colorOf(n))
    const color = new Float32Array(beads.count * 3)
    const phase = new Float32Array(beads.count)
    const c = new THREE.Vector3()
    for (let i = 0; i < beads.count; i++) {
      const o = beads.owner[i]
      if (o < 0) c.copy(matter)
      else {
        // a pale rim, then the family's own colour towards the centre
        const t = Math.min(1, beads.pull[i] / 0.3)
        c.copy(rim).lerp(colors[o], t * t * (3 - 2 * t))
        // and deeper still around the item itself, so it sits in a well of its colour
        c.multiplyScalar(1 - 0.28 * Math.max(0, (beads.pull[i] - 0.35) / 0.65))
      }
      color.set([c.x, c.y, c.z], i * 3)
      phase[i] = beads.position[i * 3] * 0.05 + beads.position[i * 3 + 1] * 0.04
    }
    this.beads({
      position: beads.position,
      color,
      size: beads.size,
      shade: beads.depth,
      phase,
      owner: beads.owner,
    })
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(ORGANISM_RADIUS * 0.66, 64, 48),
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: this.uniforms.uTime,
          uBg: this.uniforms.uBg,
          uReveal: this.uniforms.uReveal,
          uDimAll: this.uniforms.uDimAll,
          uKey: this.uniforms.uKey,
          uGlow: { value: content.recent },
          uDeep: { value: rgb(studio.deep) },
          uHot: { value: rgb(studio.hot) },
        },
        vertexShader: GLSL.CORE_VERTEX,
        fragmentShader: GLSL.CORE_FRAGMENT,
      }),
    )
    this.body.add(core)
  }

  /** What grounds the form: a pool of shade under it, seen from above only. */
  private buildShadow(size: number, y: number, mode: SceneTheme['mode']): void {
    const studio = STUDIO[mode]
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 2, size * 2),
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: rgb(studio.shadow) },
          uAlpha: { value: studio.shadowAlpha },
          uReveal: this.uniforms.uReveal,
        },
        vertexShader: GLSL.SHADOW_VERTEX,
        fragmentShader: GLSL.SHADOW_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = y
    mesh.renderOrder = -5
    this.body.add(mesh)
  }

  /** The glow around each star, over the nodes already built. */
  private buildHalos(mode: SceneTheme['mode']): void {
    const from = this.nodePoints
    if (!from) return
    const g = new THREE.BufferGeometry()
    const n = this.nodeRadius.length
    g.setAttribute('position', from.getAttribute('position').clone())
    g.setAttribute('aColor', from.getAttribute('aColor').clone())
    g.setAttribute(
      'aSize',
      new THREE.BufferAttribute(
        this.nodeRadius.map((r) => r * 4.2),
        1,
      ),
    )
    this.addLit(g, n)
    const points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: {
          ...this.uniforms,
          uAlpha: { value: STUDIO[mode].haloAlpha },
        },
        vertexShader: GLSL.HALO_VERTEX,
        fragmentShader: GLSL.HALO_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: mode === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    )
    points.frustumCulled = false
    this.body.add(points)
    this.owned.push({
      geometry: g,
      owner: Int32Array.from({ length: n }, (_, i) => i),
    })
  }

  /** The dust around a star: six grains for each of its links, so a hub is a cloud. */
  private buildDust(content: SceneContent, layout: FormLayout): void {
    const rng = random(hashSeed(content.seed) ^ 0x51ed270b)
    const position: number[] = []
    const color: number[] = []
    const size: number[] = []
    const owner: number[] = []
    content.nodes.forEach((node, i) => {
      const at = layout.positions.get(node.id)
      if (!at) return
      const degree = node.degree ?? 0
      const grains = Math.min(90, degree * 6)
      const reach = 5 + Math.sqrt(degree) * 3.4
      const c = this.colorOf(node)
      for (let g = 0; g < grains; g++) {
        const a = rng() * Math.PI * 2
        const r = reach * (0.45 + 0.75 * Math.sqrt(rng()))
        position.push(at[0] + Math.cos(a) * r, at[1] + (rng() - 0.5) * reach * 0.35, at[2] + Math.sin(a) * r)
        const k = 0.75 + rng() * 0.25
        color.push(c.x * k, c.y * k, c.z * k)
        size.push(0.2 + rng() * 0.3)
        owner.push(i)
      }
    })
    if (!size.length) return
    this.beads({
      position: new Float32Array(position),
      color: new Float32Array(color),
      size: new Float32Array(size),
      shade: new Float32Array(size.length).fill(1),
      phase: new Float32Array(size.length),
      owner: new Int32Array(owner),
    })
  }

  private buildFloor(layout: TimelineLayout, theme: SceneTheme): void {
    const pts: number[] = []
    const half = TIMELINE_WIDTH / 2
    const front = layout.depth / 2 + 9
    const back = -layout.depth / 2 - 9
    for (const lane of layout.lanes) pts.push(-half, 0, lane.z, half, 0, lane.z)
    for (const tick of layout.ticks) pts.push(tick.x, 0, back, tick.x, 0, front)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    const c = rgb(theme.bord)
    const m = new THREE.LineBasicMaterial({
      color: new THREE.Color().setRGB(c.x, c.y, c.z, THREE.LinearSRGBColorSpace),
    })
    this.body.add(new THREE.LineSegments(g, m))
  }

  private buildNodes(content: SceneContent, layout: FormLayout): void {
    const { nodes, form, fixedSize } = content
    const crowd = Math.max(0.45, Math.min(1, 9 / Math.sqrt(Math.max(1, nodes.length))))
    this.nodeRadius = new Float32Array(
      nodes.map((n) => {
        // on the timeline a pile is a count, so every bead in it is the same
        if (form === 'timeline') return 2.3
        const base = form === 'organism' ? 3.4 : 2.6
        return (fixedSize ? base : base * (0.75 + 0.42 * Math.sqrt(Math.min(24, n.degree ?? 0)))) * crowd
      }),
    )
    const position = new Float32Array(nodes.length * 3)
    const color = new Float32Array(nodes.length * 3)
    const size = new Float32Array(nodes.length)
    const phase = new Float32Array(nodes.length)
    nodes.forEach((n, i) => {
      const p = layout.positions.get(n.id)
      if (p) position.set(p, i * 3)
      const c = this.colorOf(n)
      color.set([c.x, c.y, c.z], i * 3)
      size[i] = p ? this.nodeRadius[i] : 0
      phase[i] = position[i * 3] * 0.05 + position[i * 3 + 1] * 0.04
    })
    this.nodePoints = this.beads({
      position,
      color,
      size,
      shade: new Float32Array(nodes.length).fill(1),
      phase,
      owner: Int32Array.from(nodes, (_, i) => (size[i] ? i : -1)),
    })
    // an item this form has no place for draws nothing at all
    const drawn = nodes.flatMap((_, i) => (size[i] ? [i] : []))
    if (drawn.length < nodes.length) this.nodePoints.setIndex(drawn)
  }

  private buildThreads(content: SceneContent, layout: FormLayout): void {
    const { edges, form } = content
    const data = threadGeometry(edges, layout.positions, this.path, {
      strands: form === 'organism' ? strandsFor(edges.length) : 1,
      loose: form === 'organism' ? 4.2 : 0,
      segments: 36,
    })
    if (!data.index.length) return
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
    g.setAttribute('aTangent', new THREE.BufferAttribute(data.tangent, 3))
    g.setAttribute('aSide', new THREE.BufferAttribute(data.side, 1))
    g.setAttribute('aAlong', new THREE.BufferAttribute(data.along, 1))
    g.setAttribute('aPhase', new THREE.BufferAttribute(data.phase, 1))
    this.addLit(g, data.side.length)
    // from the colour of what links to the colour of what is linked
    const byId = new Map(content.nodes.map((n) => [n.id, this.colorOf(n)]))
    const ends = edges.map((e) => [byId.get(e.source)!, byId.get(e.target)!] as const)
    const color = new Float32Array(data.side.length * 3)
    const c = new THREE.Vector3()
    for (let i = 0; i < data.side.length; i++) {
      const [a, b] = ends[data.edge[i]]
      c.copy(a).lerp(b, data.along[i])
      color.set([c.x, c.y, c.z], i * 3)
    }
    g.setAttribute('aColor', new THREE.BufferAttribute(color, 3))
    g.setIndex(new THREE.BufferAttribute(data.index, 1))
    const crowd = Math.max(0.35, Math.min(1, 14 / Math.sqrt(edges.length)))
    const studio = STUDIO[content.theme.mode]
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: {
          ...this.uniforms,
          uWidth: { value: (form === 'organism' ? 0.34 : 0.3) * crowd },
          uMinWidth: { value: 0.6 },
          uAlpha: { value: studio.threadAlpha },
          uColor: { value: rgb(studio.thread) },
          uGlint: { value: rgb(studio.glint) },
        },
        vertexShader: GLSL.THREAD_VERTEX,
        fragmentShader: GLSL.THREAD_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    mesh.frustumCulled = false
    this.body.add(mesh)
    this.threads = { geometry: g, edge: data.edge }
  }

  /* ---------------- highlight ---------------- */

  setHighlight(h: SceneHighlight): void {
    this.highlight = h
    this.applyHighlight()
  }

  private applyHighlight(): void {
    const content = this.content
    if (!content) return
    const { near, activeId, selectedId, selectedEdgeId, matches } = this.highlight
    const settled = this.uniforms.uLit.value
    // each starts from where it is now, half-way through another change included
    const ease = (geometry: THREE.BufferGeometry, to: (i: number) => number) => {
      const now = geometry.getAttribute('aLit') as THREE.BufferAttribute
      const was = geometry.getAttribute('aWas') as THREE.BufferAttribute
      for (let i = 0; i < now.count; i++) {
        was.setX(i, was.getX(i) + (now.getX(i) - was.getX(i)) * settled)
        now.setX(i, to(i))
      }
      was.needsUpdate = now.needsUpdate = true
    }
    const lit = content.nodes.map((n) => (!near || near.has(n.id) ? (n.id === activeId ? 2 : 1) : 0))
    for (const { geometry, owner } of this.owned) {
      ease(geometry, (i) => (owner[i] < 0 ? (near ? 0 : 1) : lit[owner[i]]))
    }
    if (this.nodePoints) {
      const ring = this.nodePoints.getAttribute('aRing') as THREE.BufferAttribute
      content.nodes.forEach((n, i) => ring.setX(i, n.id === selectedId ? 1 : matches?.has(n.id) ? 2 : 0))
      ring.needsUpdate = true
    }
    if (this.threads) {
      const { geometry, edge } = this.threads
      const state = content.edges.map((e) => {
        if (e.id === selectedEdgeId) return 2
        if (!near) return selectedEdgeId ? 0 : 1
        return e.source === activeId || e.target === activeId ? 2 : 0
      })
      ease(geometry, (i) => state[edge[i]])
    }
    this.uniforms.uLit.value = this.calm ? 1 : 0
    this.litFrom = this.calm ? 0 : performance.now()
    if (this.calm) this.uniforms.uDimAll.value = near ? 1 : 0
    this.invalidate()
  }

  /* ---------------- camera ---------------- */

  private home(): {
    position: THREE.Vector3
    target: THREE.Vector3
    distance: number
  } {
    const radius = this.layout?.radius ?? 130
    const form = this.content?.form
    const half = (FOV * Math.PI) / 360
    const across = Math.atan(Math.tan(half) * Math.min(1, this.camera.aspect))
    const distance = (radius / Math.sin(across)) * (form === 'timeline' ? 0.86 : form === 'galaxy' ? 0.82 : 1)
    const target = new THREE.Vector3(0, form === 'timeline' ? 14 : 0, 0)
    const dir =
      form === 'timeline'
        ? new THREE.Vector3(-0.32, 0.55, 1)
        : form === 'galaxy'
          ? new THREE.Vector3(0.2, 0.55, 1)
          : new THREE.Vector3(0.35, 0.34, 1)
    return {
      position: target.clone().addScaledVector(dir.normalize(), distance),
      target,
      distance,
    }
  }

  fit(animate = true): void {
    const { position, target, distance } = this.home()
    this.controls.minDistance = distance * 0.18
    this.controls.maxDistance = distance * 2.6
    const radius = this.layout?.radius ?? 130
    this.uniforms.uFog.value.set(distance - radius * 0.25, distance + radius * 1.15)
    this.uniforms.uFogMax.value = this.content?.form === 'galaxy' ? 0.55 : 0.28
    this.fly(position, target, animate)
  }

  private fly(position: THREE.Vector3, target: THREE.Vector3, animate: boolean): void {
    if (!animate) {
      this.flight = null
      this.camera.position.copy(position)
      this.controls.target.copy(target)
      this.controls.update()
      this.invalidate()
      return
    }
    this.flight = {
      t0: performance.now(),
      from: this.camera.position.clone(),
      to: position,
      targetFrom: this.controls.target.clone(),
      targetTo: target,
    }
    this.invalidate()
  }

  zoomBy(factor: number): void {
    const v = this.camera.position.clone().sub(this.controls.target)
    const d = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, v.length() / factor))
    this.camera.position.copy(this.controls.target).addScaledVector(v.normalize(), d)
    this.invalidate()
  }

  centerOn(id: string, animate = true): void {
    const p = this.layout?.positions.get(id)
    if (!p) return
    this.controls.autoRotate = false
    const at = new THREE.Vector3(...p)
    const { distance } = this.home()
    if (this.content?.form === 'organism') {
      this.fly(
        at
          .clone()
          .normalize()
          .multiplyScalar(distance * 0.72),
        new THREE.Vector3(),
        animate,
      )
      return
    }
    const view = this.camera.position.clone().sub(this.controls.target).normalize()
    this.fly(at.clone().addScaledVector(view, distance * 0.5), at, animate)
  }

  /* ---------------- projection & hit testing ---------------- */

  private project(p: Vec3): { x: number; y: number; z: number } | null {
    const v = new THREE.Vector3(...p).project(this.camera)
    if (v.z > 1) return null
    return {
      x: ((v.x + 1) / 2) * this.size.w,
      y: ((1 - v.y) / 2) * this.size.h,
      z: v.z,
    }
  }

  /** On the near side of the body; the other forms hide nothing. */
  private faces(p: Vec3, margin = 0): boolean {
    if (this.content?.form !== 'organism') return true
    const cam = this.camera.position
    const l = Math.hypot(...p) || 1
    const d = cam.length() || 1
    return (p[0] * cam.x + p[1] * cam.y + p[2] * cam.z) / (l * d) > (ORGANISM_RADIUS / d) * 0.85 + margin
  }

  private pixels(radius: number, z: Vec3): number {
    const d = this.camera.position.distanceTo(new THREE.Vector3(...z))
    return (radius * this.size.h) / (2 * Math.tan((FOV * Math.PI) / 360) * d)
  }

  nodeAt(x: number, y: number): LatticeGraphNode | null {
    if (!this.content || !this.layout) return null
    let best: LatticeGraphNode | null = null
    let score = Infinity
    this.content.nodes.forEach((node, i) => {
      const p = this.layout!.positions.get(node.id)
      if (!p || !this.faces(p)) return
      const s = this.project(p)
      if (!s) return
      const reach = Math.max(9, this.pixels(this.nodeRadius[i], p) + 4)
      const d = Math.hypot(s.x - x, s.y - y)
      // the closest to the pointer, and of two under it the nearer one
      if (d <= reach && d / reach + s.z < score) {
        score = d / reach + s.z
        best = node
      }
    })
    return best
  }

  edgeAt(x: number, y: number, threshold = 6): LatticeGraphEdge | null {
    if (!this.content || !this.layout) return null
    let best: LatticeGraphEdge | null = null
    let near = threshold
    for (const e of this.content.edges) {
      const a = this.layout.positions.get(e.source)
      const b = this.layout.positions.get(e.target)
      if (!a || !b) continue
      let prev: { x: number; y: number } | null = null
      for (let i = 0; i <= 10; i++) {
        const p = this.path(a, b, i / 10)
        const s = this.faces(p) ? this.project(p) : null
        if (s && prev) {
          const d = distanceToSegment({ x, y }, prev, s)
          if (d < near) {
            near = d
            best = e
          }
        }
        prev = s
      }
    }
    return best
  }

  /* ---------------- drawing ---------------- */

  /** One frame. True while the words around it are still moving to their places. */
  private draw(dt: number): boolean {
    if (!this.content) return false
    this.renderer.render(this.scene, this.camera)
    return this.drawWords(dt)
  }

  private drawWords(dt: number): boolean {
    const { labels: ctx, words, content, layout } = this
    if (!ctx || !words || !content || !layout) return false
    const { w, h } = this.size
    ctx.clearRect(0, 0, w, h)
    // the words come once there is something to name
    if (this.uniforms.uReveal.value < 0.6) return true
    const { theme, form } = content
    const { near, activeId, selectedId, matches, labels } = this.highlight
    const items =
      labels === 'none'
        ? []
        : content.nodes
            .map((node, i) => ({
              node,
              i,
              score:
                (node.id === selectedId ? 1000 : 0) +
                (node.id === activeId ? 800 : 0) +
                (matches?.has(node.id) ? 600 : 0) +
                (near?.has(node.id) ? 300 : 0) +
                Math.min(200, node.degree ?? 0),
            }))
            .filter(({ node, score }) => (labels === 'selected' ? score >= 300 : near ? near.has(node.id) || score >= 600 : true))
            .sort((a, b) => b.score - a.score || (a.node.id < b.node.id ? -1 : 1))

    const inMargin = form === 'organism' && labels !== 'all' && w >= MARGIN_MIN_WIDTH
    if (inMargin) {
      const rows = Math.max(2, Math.min(near ? 7 : 5, Math.floor((h - 118) / 36)))
      const taken = { '-1': 0, '1': 0 }
      const centre = this.project([0, 0, 0])
      if (!centre) return false
      const list: Callout[] = []
      for (const { node, i } of items) {
        if (taken['-1'] >= rows && taken['1'] >= rows) break
        const p = layout.positions.get(node.id)
        // a newcomer has to be well in view; one already named may turn further away
        if (!p || !this.faces(p, words.has(node.id) ? 0.04 : 0.16)) continue
        const s = this.project(p)
        if (!s || s.x < 0 || s.x > w || s.y < 0 || s.y > h) continue
        const side = s.x < centre.x ? '-1' : '1'
        if (taken[side] >= rows) continue
        taken[side]++
        list.push({
          id: node.id,
          title: shorten(node.label, 20),
          note: shorten(content.describe(node), 28),
          color: familyColor(familyOf(node.kind), theme.mode),
          x: s.x,
          y: s.y,
          r: this.pixels(this.nodeRadius[i], p),
        })
      }
      return words.callouts(
        list,
        {
          w,
          h,
          keepClear: this.keepClear,
          cx: centre.x,
          reach: this.pixels(ORGANISM_RADIUS * 1.32, [0, 0, 0]),
        },
        theme,
        dt,
        this.calm,
      )
    }

    const captions: Caption[] = []
    const place = ({ node, i }: (typeof items)[number]) => {
      const p = layout.positions.get(node.id)
      if (!p || !this.faces(p)) return
      const s = this.project(p)
      if (!s || s.x < 0 || s.x > w || s.y < 0 || s.y > h) return
      captions.push({
        text: shorten(node.label, 28),
        x: s.x,
        y: s.y + this.pixels(this.nodeRadius[i], p) + 12,
        mark: false,
      })
    }
    // what the reader singled out first, then the form's own words, then the rest
    const first = items.filter((c) => c.score >= 300)
    first.forEach(place)
    for (const mark of layout.marks) {
      const name = content.markLabel(mark.id)
      const s = name && this.faces(mark.at) ? this.project(mark.at) : null
      if (s) captions.push({ text: name, x: s.x, y: s.y, mark: true })
    }
    if (form === 'timeline') {
      const t = layout as TimelineLayout
      for (const tick of t.ticks) {
        const s = this.project([tick.x, 0, t.depth / 2 + 16])
        if (s)
          captions.push({
            text: content.tickLabel(tick.at),
            x: s.x,
            y: s.y,
            mark: true,
          })
      }
    }
    const fixed = captions.length
    items.slice(first.length).forEach(place)
    words.captions(captions, fixed + (labels === 'all' ? 260 : form === 'timeline' ? 6 : 10), theme)
    return false
  }
}
