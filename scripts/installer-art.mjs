#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

/**
 * The picture both installers wear: the eleven tools and Lattice's mark, a tile
 * each, in the colours and with the icons of the landing page, read off the
 * page itself. Run it when a tool changes its colour or its icon, and commit
 * what it draws (`desktop/installer`).
 *
 *     node scripts/installer-art.mjs
 */
const OUT = 'desktop/installer'
/** Windows' panel, and how much larger it is drawn: each screen's size is made from it (`scripts/installerBitmaps.mjs`). */
export const PANEL = { width: 300, height: 440, drawn: 4 }
/** The Mac's window. Its two icons are put over the blank middle (`desktop/mac/dmg.py`). */
const WINDOW = { width: 660, height: 420 }

mkdirSync(OUT, { recursive: true })
const server = await createServer({ server: { port: 0 }, logLevel: 'warn' })
await server.listen()
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? 'chrome' })
try {
  const landing = await browser.newPage()
  await landing.goto(`${server.resolvedUrls.local[0]}en/`)
  await landing.locator('.pt-tab svg').first().waitFor({ timeout: 60_000 })
  const icons = await landing.locator('.pt-tab svg').evaluateAll((all) => all.map((svg) => svg.outerHTML))
  const { TOOLS } = await server.ssrLoadModule('/src/components/portal/portalTools.tsx')
  if (icons.length !== TOOLS.length) throw new Error(`${icons.length} icons for ${TOOLS.length} tools`)
  const mark = await landing.locator('.pt-footer svg').first().evaluate((svg) => svg.outerHTML)
  const tiles = TOOLS.map(({ field, ink }, i) => ({ field, ink, svg: icons[i] }))
  // in the middle of the panel, where the eye lands
  tiles.splice(7, 0, { field: '#ffffff', ink: '#141218', svg: mark, mark: true })
  const grid = (width, height, icon) =>
    tiles
      .map(({ field, ink, svg, mark }) => `<i style="width:${width}px;height:${height}px;background:${field};color:${ink};--icon:${mark ? icon * 1.25 : icon}px">${svg}</i>`)
      .join('')
  const draw = async (size, scale, html, path) => {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: scale })
    await page.setContent(`<style>
      body { margin: 0; background: #fff; font: 600 15px/1.5 'Segoe UI', sans-serif; color: #141218 }
      i { display: inline-flex; align-items: center; justify-content: center; vertical-align: top }
      div { display: flex; flex-wrap: wrap }
      i svg { width: var(--icon); height: var(--icon) }
      .arrow { position: absolute; left: 290px; top: 128px }
      p { position: absolute; top: 262px; width: 100%; margin: 0; text-align: center }
      p span { color: #55515f; font-weight: 400 }
      .strip { position: absolute; bottom: 0 }
    </style>${html}`)
    await page.screenshot({ path: `${OUT}/${path}` })
    await page.close()
  }
  await draw({ width: PANEL.width, height: PANEL.height }, PANEL.drawn, `<div>${grid(100, 110, 38)}</div>`, 'panel.png')
  const window = `<svg class="arrow" width="80" height="44" viewBox="0 0 80 44" fill="none" stroke="#2b47ff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22h66M54 5l18 17-18 17"/></svg>
    <p>Drag Lattice into Applications<br><span>Trascina Lattice in Applicazioni</span></p>
    <div class="strip">${grid(55, 55, 22)}</div>`
  await draw(WINDOW, 1, window, 'dmg.png')
  await draw(WINDOW, 2, window, 'dmg@2x.png')
} finally {
  await browser.close()
  await server.close()
}
