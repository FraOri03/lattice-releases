import { memo, useEffect, useRef } from 'react'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { masterPageItems, pageItems } from '@/lib/creative/modes/folio/model/masters'
import type { PlacedPage } from '@/lib/creative/modes/folio/model/spreads'
import { engineFor } from '@/lib/creative/services/colorManagement'
import { cssOf, drawPage, pageContent, pictureAt, type PageContent } from '@/lib/creative/modes/folio/render/page'

/** Pages waiting for their picture: one is drawn at a time, when nothing else is going on. */
const waiting = new Map<HTMLCanvasElement, () => void>()
let timer: ReturnType<typeof setTimeout> | null = null

function next(): void {
  timer = null
  const [canvas] = waiting.keys()
  if (!canvas) return
  const draw = waiting.get(canvas)!
  waiting.delete(canvas)
  draw()
  if (waiting.size) timer = setTimeout(next, 8)
}

function soon(canvas: HTMLCanvasElement, draw: () => void): void {
  waiting.set(canvas, draw)
  timer ??= setTimeout(next, 60)
}

/** A page as it will be printed, `height` pixels tall. A master's page shows the items it puts on others. */
export const PageThumb = memo(function PageThumb({ editor, placed, height, version, master }: { editor: FolioEditor; placed: PlacedPage; height: number; version: number | string; master?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const last = useRef<readonly unknown[]>([])
  const width = Math.round((height * placed.width) / placed.height)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    soon(canvas, () => {
      const p = editor.shown
      if (!p) return
      // a master's items, and the pages while a master is what the canvas lays out, are drawn without their text
      const flat = master ? masterPageItems(p, master, placed.page, placed.side) : editor.scope.kind === 'master' ? pageItems(p, placed.page, placed.side) : null
      const dpr = window.devicePixelRatio || 1
      const k = (height * dpr) / placed.height
      const flatItems = flat?.filter((i) => !i.frame.flags.hidden).map((item) => ({ item, text: null, picture: pictureAt(item, k) }))
      const content: PageContent = flatItems ? { placed, box: placed, from: [placed.width, placed.height, ...flatItems.map((i) => i.item.frame)], css: cssOf(engineFor(editor.layout.color)), engine: engineFor(editor.layout.color), items: flatItems, pictures: flatItems.map((i) => i.picture?.width ?? 0) } : pageContent(editor.layout, placed, k)
      // a picture that arrived is drawn; one since let go of is still in the drawing
      const from = [...content.from, content.pictures.some((w) => w > 0) ? content.pictures.filter((w) => w > 0).length : 0]
      if (from.length === last.current.length && from.every((x, i) => x === last.current[i])) return
      last.current = from
      canvas.width = width * dpr
      canvas.height = height * dpr
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(k, 0, 0, k, 0, 0)
      drawPage(ctx, content)
    })
    return () => void waiting.delete(canvas)
  }, [editor, placed, height, width, version, master])
  return <canvas ref={ref} aria-hidden className="flex-none border border-bord bg-white" style={{ width, height }} />
})
