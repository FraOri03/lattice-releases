import { checkBudget } from '@/lib/creative/perf/budgets'
import { pan, viewMatrix, visibleRect, zoomTo } from '@/lib/creative/shell/viewport'
import { compose, translation } from '@/lib/creative/object/transform'
import { applyTracePatch } from '@/lib/creative/modes/trace/model/patch'
import { objectSelection } from '@/lib/creative/modes/trace/model/selection'
import { layersOf, pathObject } from '@/lib/creative/modes/trace/model/document'
import { basicAppearance } from '@/lib/creative/modes/trace/model/appearance'
import { rectGeometry } from '@/lib/creative/modes/trace/geometry/path'
import { nextOrderIn } from '@/lib/creative/object/tree'
import { srgb } from '@/lib/creative/services/color'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { benchmarkPatch, BENCHMARK_PATHS } from '@/lib/creative/modes/trace/editor/benchmark'
import type { RenderStats, TraceGLRenderer } from '@/lib/creative/modes/trace/render/gl/glRenderer'
import { artboardUnderlay } from '@/lib/creative/modes/trace/render/frame'
import { compileScene } from '@/lib/creative/modes/trace/render/displayList'
import { softRender, toRgba8 } from '@/lib/creative/modes/trace/render/softRaster'

/**
 * Development-only diagnostics for the Trace engine (26.1).
 *
 * Two measurements 26.1 requires and a unit test cannot make, because they
 * need a real GPU:
 *
 *  - **the 25.7 benchmark** — load the 50,000-path scene and time pan and zoom
 *    frames *including the GPU* (`gl.finish()` after each frame, so the
 *    number is the frame and not just the submission);
 *  - **the GPU parity check** — the gap `creative-testing.md` left open and
 *    assigned to 26.1: render the current view on the GPU and through the
 *    deterministic software rasteriser, and count the pixels that differ.
 *
 * Installed on `window.__trace` in a development build only; a production
 * build strips the whole module body behind the `DEV` constant.
 */

const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV

interface CanvasHandle {
  renderer: TraceGLRenderer
  /** `blocking` (the default when forced) draws a whole view within the call; otherwise a slow one is drawn over frames. */
  renderNow(force?: boolean, blocking?: boolean): RenderStats | undefined
}

let canvasHandle: CanvasHandle | null = null

/** The canvas registers its renderer here in a development build. */
export function registerDevCanvas(handle: CanvasHandle | null): void {
  if (DEV) canvasHandle = handle
}

function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]
}

export function installTraceDevHooks(editor: TraceEditor): () => void {
  if (!DEV || typeof window === 'undefined') return () => {}
  /** The object a drag benchmark moves: the selected one, or the first painted in view. */
  const movable = () => {
    const scene = editor.scene
    const payload = editor.payload
    if (!scene || !payload) return null
    const selected = editor.selection.objects.find((id) => payload.tree.objects[id])
    if (selected) return payload.tree.objects[selected]
    const hit = scene.queryRendered(visibleRect(editor.viewport)).find((e) => !e.locked && !e.hidden)
    return hit ? payload.tree.objects[hit.object.id] ?? null : null
  }
  const api = {
    editor,
    /** Insert the benchmark scene into the open drawing. Returns the object count. */
    loadBenchmark(count = BENCHMARK_PATHS): number {
      if (!editor.payload) return 0
      editor.commit(benchmarkPatch(editor.payload, count), 'Benchmark scene')
      editor.fitArtboards()
      return Object.keys(editor.payload?.tree.objects ?? {}).length
    },
    /**
     * Time `frames` frames of a pan or a zoom, GPU included. `settle` renders
     * each frame with the cache forced off, which is the worst case — every
     * frame a full render.
     */
    measure(kind: 'pan' | 'zoom' | 'full' | 'drag' | 'edit' | 'shape' | 'select' | 'selectMany' = 'pan', frames = 60) {
      const handle = canvasHandle
      if (!handle) return null
      const gl = handle.renderer.gl
      const samples: number[] = []
      let last: RenderStats | undefined
      let partial = 0
      // where a frame's time goes: the document changed, the frame drawn (JS), the GPU finishing it
      const phases = { document: [] as number[], render: [] as number[], gpu: [] as number[] }
      // 26.14: a drag (a preview per frame) and an edit (a step per frame) of
      // one object in view — the selected one, or the first painted in view
      const moving = kind === 'drag' || kind === 'edit' ? movable() : null
      if ((kind === 'drag' || kind === 'edit') && !moving) return null
      handle.renderNow()
      gl.finish()
      for (let i = 0; i < frames; i++) {
        const v = editor.viewport
        if (kind === 'pan') editor.viewport = pan(v, 7, 3)
        else if (kind === 'zoom') editor.viewport = zoomTo(v, v.scale * (i % 2 ? 1 / 1.05 : 1.05))
        const started = performance.now()
        if ((kind === 'select' || kind === 'selectMany') && editor.scene) {
          // a click's selection: one object in view, or ten thousand of them, then the frame
          const inView = editor.scene.queryRendered(visibleRect(editor.viewport))
          const ids = kind === 'select' ? [inView[(i * 37) % inView.length]?.object.id] : inView.slice(i % 2, 10_000).map((e) => e.object.id)
          editor.setSelection(objectSelection(ids.filter((id): id is string => !!id)))
        }
        if (kind === 'shape' && editor.payload) {
          // a rectangle being dragged out: a new object in every frame's preview
          const layer = layersOf(editor.payload.tree).at(-1)!
          const view = visibleRect(editor.viewport)
          const shape = pathObject({
            id: 'benchmark-shape',
            parentId: layer.id,
            order: nextOrderIn(editor.payload.tree, layer.id),
            geometry: rectGeometry(view.x + view.width / 3, view.y + view.height / 3, ((i % 20) + 4) * 6 / editor.viewport.scale, ((i % 20) + 4) * 4 / editor.viewport.scale),
            appearance: basicAppearance(srgb(0.9, 0.3, 0.2), srgb(0, 0, 0)),
          })
          editor.setPreview(applyTracePatch(editor.payload, { op: 'insert', objects: [shape] }, { preview: true }))
        }
        if (moving && editor.payload) {
          const transform = compose(translation(((i % 20) + 1) * 2 / editor.viewport.scale, 0), moving.transform)
          const patch = { op: 'setTransform' as const, entries: [{ id: moving.id, transform }] }
          if (kind === 'drag') editor.setPreview(applyTracePatch(editor.payload, patch, { preview: true }))
          else editor.commit(patch, 'Benchmark move')
        }
        const drawn = performance.now()
        last = handle.renderNow(kind === 'full')
        const submitted = performance.now()
        gl.finish()
        const finished = performance.now()
        samples.push(finished - started)
        phases.document.push(drawn - started)
        phases.render.push(submitted - drawn)
        phases.gpu.push(finished - submitted)
        if (last?.partial) partial++
      }
      if (kind === 'drag' || kind === 'shape') editor.setPreview(null)
      if (kind === 'select' || kind === 'selectMany') editor.setSelection(objectSelection([]))
      editor.setViewport(editor.viewport)
      return {
        kind,
        frames,
        objects: Object.keys(editor.payload?.tree.objects ?? {}).length,
        p50: percentile(samples, 0.5),
        p95: percentile(samples, 0.95),
        max: Math.max(...samples),
        budget: checkBudget(kind === 'drag' || kind === 'edit' || kind === 'shape' ? 'pointer-to-mark' : kind === 'select' || kind === 'selectMany' ? 'selection' : 'pan-zoom', samples),
        partialFrames: partial,
        phasesP50: { document: percentile(phases.document, 0.5), render: percentile(phases.render, 0.5), gpu: percentile(phases.gpu, 0.5) },
        last,
      }
    },
    /**
     * A whole view drawn a slice per frame (26.14), as the canvas draws one
     * that is slow to draw: how long each frame took, GPU included, and how
     * many frames the view took.
     */
    refine() {
      const handle = canvasHandle
      if (!handle) return null
      const gl = handle.renderer.gl
      const samples: number[] = []
      let stats: RenderStats | undefined
      let frames = 0
      do {
        const started = performance.now()
        stats = handle.renderNow(frames === 0, false)
        gl.finish()
        samples.push(performance.now() - started)
        frames++
      } while (stats?.refining && frames < 2000)
      return {
        frames,
        p50: percentile(samples, 0.5),
        p95: percentile(samples, 0.95),
        max: Math.max(...samples),
        total: samples.reduce((a, b) => a + b, 0),
        budget: checkBudget('pan-zoom', samples),
      }
    },
    /**
     * A redraw of what changed (26.14) against the whole view drawn again: move
     * one object, let the renderer bring its cached view up to date, read it;
     * draw the same view whole, read it; count the pixels that differ. They
     * should not — the redraw is the same drawing code, held to a rectangle.
     */
    redrawParity(steps = 5) {
      const handle = canvasHandle
      const moving = movable()
      if (!handle || !moving || !editor.payload) return null
      handle.renderNow(true)
      let differing = 0
      let worst = 0
      let partial = 0
      for (let i = 1; i <= steps; i++) {
        const transform = compose(translation((i * 7) / editor.viewport.scale, (i * 3) / editor.viewport.scale), moving.transform)
        editor.setPreview(applyTracePatch(editor.payload, { op: 'setTransform', entries: [{ id: moving.id, transform }] }, { preview: true }))
        const stats = handle.renderNow()
        if (stats?.partial) partial++
        const redrawn = handle.renderer.readPixels()
        handle.renderNow(true)
        const whole = handle.renderer.readPixels()
        for (let k = 0; k < whole.data.length; k++) {
          const d = Math.abs(whole.data[k] - redrawn.data[k])
          if (d > 0) differing++
          worst = Math.max(worst, d)
        }
      }
      editor.setPreview(null)
      handle.renderNow(true)
      return { object: moving.id, steps, partialFrames: partial, differingChannels: differing, worstDifference: worst }
    },
    /**
     * Render the current view on the GPU and in the reference rasteriser, and
     * count differing pixels. Edge pixels differ by the sample pattern (the
     * GPU's multisampling is not a 4×4 grid), so the count is reported at two
     * tolerances: exact, and within 48/255.
     */
    parity(options: { images?: boolean } = {}) {
      const handle = canvasHandle
      const payload = editor.shown
      const scene = editor.shownScene
      if (!handle || !payload || !scene) return null
      handle.renderNow(true)
      const gpu = handle.renderer.readPixels()
      const dpr = window.devicePixelRatio || 1
      const view = compose([dpr, 0, 0, dpr, 0, 0], viewMatrix(editor.viewport))
      const host = handle.renderer.canvas.parentElement
      const bg = host ? getComputedStyle(host).backgroundColor : ''
      const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(bg)
      const background = m ? { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a: 1 } : { r: 1, g: 1, b: 1, a: 1 }
      // only what is in view: the reference rasteriser filters every layer at full size
      const nodes = [...artboardUnderlay(payload), ...compileScene(payload, scene, { cull: visibleRect(editor.viewport), palette: editor.palette, documentId: editor.documentId })]
      const soft = toRgba8(softRender(nodes, view, gpu.width, gpu.height, background))
      let exact = 0
      let loose = 0
      // where the large differences are, in device pixels from the top-left: a place to look
      let box: { x0: number; y0: number; x1: number; y1: number } | null = null
      for (let y = 0; y < gpu.height; y++) {
        const gy = gpu.height - 1 - y // GL reads bottom-up
        for (let x = 0; x < gpu.width; x++) {
          const a = (y * gpu.width + x) * 4
          const b = (gy * gpu.width + x) * 4
          let worst = 0
          for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(soft[a + k] - gpu.data[b + k]))
          if (worst > 0) exact++
          if (worst > 48) {
            loose++
            box = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) } : { x0: x, y0: y, x1: x, y1: y }
          }
        }
      }
      // with `images`, the two renders of the region that differs, to look at
      let images: { gpu: string; reference: string; diff: string } | undefined
      if (options.images && box && typeof document !== 'undefined') {
        const b = box as { x0: number; y0: number; x1: number; y1: number }
        const pad = 12
        const x0 = Math.max(0, b.x0 - pad)
        const y0 = Math.max(0, b.y0 - pad)
        const w = Math.min(gpu.width, b.x1 + pad) - x0
        const h = Math.min(gpu.height, b.y1 + pad) - y0
        const cropFrom = (data: ArrayLike<number>, flip: boolean) => {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const ctx = c.getContext('2d')!
          const img = ctx.createImageData(w, h)
          for (let y = 0; y < h; y++) {
            const sy = flip ? gpu.height - 1 - (y0 + y) : y0 + y
            for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) img.data[(y * w + x) * 4 + k] = data[(sy * gpu.width + x0 + x) * 4 + k]
          }
          ctx.putImageData(img, 0, 0)
          return c.toDataURL()
        }
        // and where they differ by more than 48/255, in red over the reference
        const diff = new Uint8ClampedArray(gpu.width * gpu.height * 4)
        for (let y = 0; y < gpu.height; y++) {
          for (let x = 0; x < gpu.width; x++) {
            const a = (y * gpu.width + x) * 4
            const g = ((gpu.height - 1 - y) * gpu.width + x) * 4
            let worst = 0
            for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(soft[a + k] - gpu.data[g + k]))
            diff[a] = worst > 48 ? 255 : soft[a] * 0.3 + 170
            diff[a + 1] = worst > 48 ? 0 : soft[a + 1] * 0.3 + 170
            diff[a + 2] = worst > 48 ? 0 : soft[a + 2] * 0.3 + 170
            diff[a + 3] = 255
          }
        }
        images = { gpu: cropFrom(gpu.data, true), reference: cropFrom(soft, false), diff: cropFrom(diff, false) }
      }
      return { width: gpu.width, height: gpu.height, differing: exact, differingBeyond48: loose, beyond48Box: box, ...(images ? { images } : {}) }
    },
  }
  ;(window as unknown as { __trace?: typeof api }).__trace = api
  return () => {
    const w = window as unknown as { __trace?: typeof api }
    if (w.__trace === api) delete w.__trace
  }
}
