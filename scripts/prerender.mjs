#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

/**
 * The landing page, written as HTML after `vite build`.
 *
 * `index.html` was an empty `<div>` and a script, so whoever does not run the
 * script — a crawler on its first pass, a link preview — read a page with no
 * words on it. This renders the page's own component in Node, in each language,
 * and leaves `index.html`, `en/index.html`, `it/index.html` and `sitemap.xml` in
 * the output. What goes in them is decided in `src/components/portal/prerender.tsx`.
 *
 *     node scripts/prerender.mjs [outDir]     # after `vite build --outDir outDir`
 *
 * It runs inside `npm run build`, so a page that cannot be rendered is a deploy
 * that does not happen, and the one online stays.
 */

const out = join(process.cwd(), process.argv[2] ?? 'dist')

/** The lazy chunk's stylesheet, found by what is in it: its name has a hash. */
function landingStylesheet() {
  const assets = join(out, 'assets')
  const found = readdirSync(assets).filter(
    (file) => file.endsWith('.css') && readFileSync(join(assets, file), 'utf8').includes('.pt-hero-title'),
  )
  if (found.length !== 1) throw new Error(`prerender: ${found.length} stylesheets have the landing page's rules, expected 1`)
  return `/assets/${found[0]}`
}

// inside the repository, so that `react` resolves from the bundle
mkdirSync('node_modules/.cache', { recursive: true })
const work = mkdtempSync(join(process.cwd(), 'node_modules/.cache/prerender-'))
try {
  await build({
    logLevel: 'error',
    build: {
      ssr: 'src/components/portal/prerender.tsx',
      outDir: work,
      emptyOutDir: false,
      copyPublicDir: false,
      rollupOptions: { output: { entryFileNames: 'prerender.mjs' } },
    },
  })
  const { files } = await import(pathToFileURL(join(work, 'prerender.mjs')).href)
  const shell = readFileSync(join(out, 'index.html'), 'utf8')
  for (const [name, content] of Object.entries(await files(shell, landingStylesheet()))) {
    mkdirSync(dirname(join(out, name)), { recursive: true })
    writeFileSync(join(out, name), content)
    console.log(`prerendered ${name} (${(Buffer.byteLength(content) / 1024).toFixed(1)} kB)`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
// what the page's modules opened (a store's channel, a timer) must not hold the build
process.exit(0)
