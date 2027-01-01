import { PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Object3D } from 'three'

/**
 * What a 3D map needs around its scene (43.10): a renderer on a canvas over
 * the flat drawing, a camera that follows the box's size, labels as HTML so
 * they read like the deck's own text, frames only when something moved, and
 * the GPU given back once the scene leaves the page.
 */

export interface Tag {
  node: HTMLElement
  at: Vector3
  /** the label hides when this says so (a globe's far side, a marker not yet revealed) */
  visible: () => boolean
}

export interface Stage {
  dispose: () => void
  scene: Scene
  camera: PerspectiveCamera
  /** draw on the next frame */
  dirty: () => void
  /** run `fn` every frame until it returns false */
  animate: (fn: (now: number) => boolean) => void
  tags: Tag[]
  addTag: (text: string, at: Vector3, visible?: () => boolean) => Tag
  track: (o: Object3D) => void
}

export function createStage(host: HTMLElement): Stage | null {
  const doc = host.ownerDocument
  const win = doc.defaultView
  if (!win) return null
  const canvas = doc.createElement('canvas')
  canvas.className = 'pmap-canvas'
  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false })
  } catch {
    return null
  }
  renderer.setPixelRatio(Math.min(2, win.devicePixelRatio || 1))
  renderer.setClearColor(0x000000, 0)
  const tagLayer = doc.createElement('div')
  tagLayer.className = 'pmap-tags'
  host.append(canvas, tagLayer)

  const scene = new Scene()
  const camera = new PerspectiveCamera(35, 16 / 9, 0.01, 100)
  const tags: Tag[] = []
  const owned: Object3D[] = []
  let frame = 0
  let need = true
  const motions: ((now: number) => boolean)[] = []
  const projected = new Vector3()

  const size = () => {
    // the box's own size: the player scales the stage with a transform
    const w = host.offsetWidth || 1
    const h = host.offsetHeight || 1
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    need = true
  }

  const draw = (now: number) => {
    const moved = motions.length > 0
    for (let i = motions.length - 1; i >= 0; i--) if (!motions[i](now)) motions.splice(i, 1)
    if (need || motions.length || moved) {
      need = false
      renderer.render(scene, camera)
      const w = host.offsetWidth
      const h = host.offsetHeight
      for (const t of tags) {
        projected.copy(t.at).project(camera)
        const show = t.visible() && projected.z < 1
        t.node.style.display = show ? '' : 'none'
        if (show) t.node.style.transform = `translate(${((projected.x + 1) / 2) * w + 14}px, ${((1 - projected.y) / 2) * h}px) translateY(-50%)`
      }
    }
    frame = motions.length ? win.requestAnimationFrame(draw) : 0
  }
  let disposed = false
  const dirty = () => {
    if (disposed) return
    need = true
    if (!frame) frame = win.requestAnimationFrame(draw)
  }

  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => { size(); dirty() }) : null
  ro?.observe(host)
  size()

  // the scene left the page: give the context back rather than wait for the collector
  const watch = win.setInterval(() => {
    if (!host.isConnected) dispose()
  }, 1000)
  const dispose = () => {
    if (disposed) return
    disposed = true
    win.clearInterval(watch)
    if (frame) win.cancelAnimationFrame(frame)
    ro?.disconnect()
    for (const o of owned) o.traverse((n) => {
      const m = n as Object3D & { geometry?: { dispose(): void }; material?: { dispose(): void; map?: { dispose(): void } | null } }
      m.geometry?.dispose()
      m.material?.map?.dispose()
      m.material?.dispose()
    })
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
    tagLayer.remove()
  }

  return {
    dispose,
    scene,
    camera,
    dirty,
    animate: (fn) => {
      motions.push(fn)
      dirty()
    },
    tags,
    addTag: (text, at, visible = () => true) => {
      const node = doc.createElement('span')
      node.className = 'pmap-tag'
      node.style.transform = 'none'
      node.style.left = '0'
      node.style.top = '0'
      node.textContent = text
      tagLayer.append(node)
      const tag = { node, at, visible }
      tags.push(tag)
      return tag
    },
    track: (o) => {
      owned.push(o)
      scene.add(o)
    },
  }
}

export const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)

/** Tween numbers on the stage's clock; `ms` 0 lands at once. */
export function tween(stage: Stage, from: number[], to: number[], ms: number, apply: (v: number[]) => void): void {
  if (ms <= 0) {
    apply(to)
    stage.dirty()
    return
  }
  const t0 = performance.now()
  stage.animate((now) => {
    const t = Math.min(1, (now - t0) / ms)
    const e = ease(t)
    apply(from.map((f, i) => f + (to[i] - f) * e))
    return t < 1
  })
}
