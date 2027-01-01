import { useEffect, useRef, useSyncExternalStore } from 'react'
import { iccProfiles } from '@/lib/creative/services/colorManagement'
import { compositeSeparations, coverageStats, plateImage, totalInk } from '@/lib/creative/services/separations'
import { viewMatrix } from '@/lib/creative/shell/viewport'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'
import { renderSeparations } from '@/lib/creative/modes/trace/render/separations'

/**
 * The output preview on the canvas (26.11): the artwork as its plates print —
 * all of them together with overprints mixed, or the plates chosen — drawn
 * over the artboards, with a hatch where the total ink is over the limit.
 *
 * The plates come from the reference rasteriser, once the view has settled,
 * for what is in view — at most `MAX_PIXELS`, coarser when the window is
 * larger. While the view moves, the last plates are drawn where they belong,
 * as the GPU's cached view is (26.1): stale but visible.
 */

const MAX_PIXELS = 900_000
const SETTLE_MS = 160

export function TraceOutputLayer({ editor }: { editor: TraceEditor }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const composed = useRef<{ key: string; image: HTMLCanvasElement } | null>(null)
  const rendered = useRef<string>('')
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )
  const out = editor.output
  const payload = editor.shown

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const v = editor.viewport
    if (canvas.width !== Math.round(v.width) || canvas.height !== Math.round(v.height)) {
      canvas.width = Math.max(1, Math.round(v.width))
      canvas.height = Math.max(1, Math.round(v.height))
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (out.mode === 'off' || !payload) {
      editor.outputFrame = null
      composed.current = null
      rendered.current = ''
      return
    }

    // the plates, for what is in view, once the view rests
    const key = `${payload.revision}:${JSON.stringify(payload.settings.color ?? null)}:${iccProfiles.version}:${editor.palette === undefined ? 0 : 1}:${v.x},${v.y},${v.scale},${v.width},${v.height},${v.rotation ?? 0}`
    if (rendered.current !== key) {
      if (timer.current) clearTimeout(timer.current)
      if (!editor.outputBusy) queueMicrotask(() => editor.setOutputStats(editor.outputStats, true))
      timer.current = setTimeout(() => {
        timer.current = null
        const region = editor.visibleRect()
        const full = v.scale
        const pixels = region.width * full * (region.height * full)
        const ppu = pixels > MAX_PIXELS ? full * Math.sqrt(MAX_PIXELS / pixels) : full
        const result = renderSeparations(payload, region, ppu, { palette: editor.palette, documentId: editor.documentId, engine: editor.colorEngine })
        editor.outputFrame = { result, region, pixelsPerUnit: ppu }
        rendered.current = key
        composed.current = null
        const shown = result.inks.map((ink) => !editor.output.hidden.includes(ink.name))
        const stats = coverageStats(totalInk(result, shown), editor.output.limit)
        editor.setOutputStats({ max: stats.max, overShare: stats.overShare, limit: stats.limit, approximate: result.approximate, reduced: ppu < full * 0.999 }, false)
      }, SETTLE_MS)
    }

    const frame = editor.outputFrame
    if (!frame) return
    const { result, region, pixelsPerUnit } = frame
    const shown = result.inks.map((ink) => !out.hidden.includes(ink.name))
    const look = `${rendered.current}|${out.mode}|${shown.join(',')}|${out.grey}|${out.highlight}|${out.limit}`
    if (composed.current?.key !== look) {
      const engine = editor.colorEngine
      const visible = shown.filter(Boolean).length
      const single = out.mode === 'separations' && visible === 1 ? shown.indexOf(true) : -1
      const pixels = single >= 0 ? plateImage(result, single, engine, out.grey) : compositeSeparations(result, engine, out.mode === 'separations' ? shown : undefined)
      if (out.highlight) {
        // over the limit: a diagonal hatch, a pattern rather than a colour
        const total = totalInk(result, out.mode === 'separations' ? shown : undefined)
        for (let y = 0; y < result.height; y++) {
          for (let x = 0; x < result.width; x++) {
            const i = y * result.width + x
            if (total[i] > out.limit + 0.005 && (x - y + 1024) % 6 < 2) {
              pixels[i * 4] = 32
              pixels[i * 4 + 1] = 32
              pixels[i * 4 + 2] = 32
            }
          }
        }
      }
      const image = document.createElement('canvas')
      image.width = result.width
      image.height = result.height
      image.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer as ArrayBuffer), result.width, result.height), 0, 0)
      composed.current = { key: look, image }
    }
    // document → screen, the plates' pixels → document
    const m = viewMatrix(v)
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5])
    // only the paper prints: the plates are drawn over the artboards
    ctx.beginPath()
    for (const a of sortedArtboards(payload.artboards)) ctx.rect(a.x, a.y, a.width, a.height)
    ctx.clip()
    ctx.imageSmoothingEnabled = pixelsPerUnit < v.scale * 0.999
    ctx.drawImage(composed.current.image, region.x, region.y, result.width / pixelsPerUnit, result.height / pixelsPerUnit)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  })

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${out.mode === 'off' ? 'hidden' : ''}`} />
}
