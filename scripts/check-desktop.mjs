#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * `npm run check:desktop` — the built site has nothing of the Windows program's
 * (47.6): no reading of the PC, and no way to ask for one. Everything in
 * `src/desktop` asks through one header, so finding it is finding a leak.
 *
 * Neither the site nor the program has the handles development puts on
 * `window` for tests to hold: `node scripts/check-desktop.mjs dist-desktop`
 * reads the program's page for those alone.
 */
const DIST = process.argv[2] ?? 'dist'
const HANDLES = /\b__(?:lattice|latticeDebug|trace|forge|studio3d|folio|flux)\b/
const [, mark] = /const OURS = \{ '([^']+)'/.exec(readFileSync('src/desktop/program.ts', 'utf8')) ?? []
if (!mark || !existsSync(DIST)) {
  console.error(mark ? `check:desktop: no build in ${DIST}/. Run npm run build first.` : 'check:desktop: src/desktop/program.ts names no header to look for.')
  process.exit(1)
}
const scripts = readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(js|mjs|html)$/.test(name))
const read = (name) => readFileSync(join(DIST, name), 'utf8')
const leaks = DIST === 'dist' ? scripts.filter((name) => read(name).includes(mark)) : []
const handles = scripts.filter((name) => HANDLES.test(read(name)))
if (leaks.length || handles.length || !scripts.length) {
  if (leaks.length) console.error(`✗ check:desktop: the site carries what only the Windows program may have:\n  ${leaks.join('\n  ')}`)
  if (handles.length) console.error(`✗ check:desktop: ${DIST}/ carries what only development may have:\n  ${handles.join('\n  ')}`)
  if (!scripts.length) console.error(`✗ check:desktop: ${DIST}/ has no scripts`)
  process.exit(1)
}
console.log(DIST === 'dist' ? `check:desktop — ${scripts.length} files of the site, none with the Windows program's own parts or development's.` : `check:desktop — ${scripts.length} files of the program's page, none with development's parts.`)
