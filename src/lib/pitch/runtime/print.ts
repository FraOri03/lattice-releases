import { capturePages, type CaptureMode } from '../capture'
import type { PitchBody } from '../model'
import { sceneStateAt } from '../steps'
import type { AssetResolver } from './assets'
import { renderScene } from './render'

/**
 * Printing from the deck itself (43.3).
 *
 * The owner's decks print by laying every slide out as a page under
 * `@media print`. Pitch does the same from the runtime, so an exported file
 * prints right from the browser's own menu, and Lattice's Print button is this
 * very view: each scene in still mode at its captured step, one page each,
 * the page sized to the stage (1920 px = 20 in at 96 px per inch).
 */

export const PRINT_ID = 'pitch-print'

export function buildPrintView(doc: Document, body: PitchBody, resolver: AssetResolver, mode: CaptureMode): HTMLElement {
  doc.getElementById(PRINT_ID)?.remove()
  const container = doc.createElement('div')
  container.id = PRINT_ID
  container.className = 'pitch-print'
  const page = doc.createElement('style')
  page.textContent = `@page{size:${body.stage.w / 96}in ${body.stage.h / 96}in;margin:0}`
  container.append(page)
  const ctx = { doc, body, resolveAsset: (id: string) => resolver.resolve(id), still: true }
  for (const p of capturePages(body, mode)) {
    const sheet = doc.createElement('div')
    sheet.className = 'pitch-page'
    sheet.style.width = `${body.stage.w}px`
    sheet.style.height = `${body.stage.h}px`
    sheet.dataset.scene = p.scene.id
    sheet.dataset.step = String(p.step)
    sheet.append(renderScene(p.scene, sceneStateAt(p.scene, p.step), ctx))
    container.append(sheet)
  }
  doc.body.append(container)
  return container
}

/** Resolve once every picture in the view has loaded or failed. */
export async function settled(container: HTMLElement, timeoutMs = 15_000): Promise<void> {
  // the renderer sets `src` when an asset resolves; give it a turn first
  await new Promise((r) => setTimeout(r, 0))
  const images = [...container.querySelectorAll('img')]
  const loads = images.map((img) =>
    img.complete && img.getAttribute('src')
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true })
          img.addEventListener('error', () => resolve(), { once: true })
        }),
  )
  await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, timeoutMs))])
}
