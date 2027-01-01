#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { auditBundle, parseEnvDeclarations } from './bundleSecrets.mjs'

/**
 * `npm run check:secrets` — fail the build if anything secret reached the
 * client bundle (Phase 17.4, #87).
 *
 * Runs in CI after `npm run build`, where the environment holds the real
 * values and the strongest of the three checks can actually fire. Locally
 * it still runs the name and shape checks, which need no secrets at all.
 *
 * The detection lives in `bundleSecrets.mjs` and is unit-tested; this file
 * only decides what to read and what to print.
 */

/** Another build to read, for the Windows program's page: `dist-desktop`. */
const DIST = process.argv[2] ?? 'dist'

/** Text formats a secret could survive into. Images and fonts cannot hold one. */
const TEXT_FILE = /\.(js|mjs|cjs|css|html|json|map|txt|svg|webmanifest)$/i

function collectFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) collectFiles(full, out)
    else if (TEXT_FILE.test(entry)) {
      out.push({ path: relative('.', full), text: readFileSync(full, 'utf8') })
    }
  }
  return out
}

/**
 * Every place a variable can be declared.
 *
 * `.env.local` matters most and is the easiest to overlook: it is where a
 * developer actually adds a variable, it is gitignored so no reviewer ever
 * sees it, and it is NOT in `process.env` when this script runs. A check
 * that read only the shell would miss the mistake exactly where it is most
 * likely to be made — which is how the first version of this file passed a
 * build that was deliberately leaking.
 */
const ENV_FILES = ['.env.example', '.env', '.env.local', '.env.production']

function eachDeclaration(file, visit) {
  if (!existsSync(file)) return
  // the parsing itself lives in `bundleSecrets.mjs` so it is unit-tested:
  // this file used to hold a regex that read nothing from a CRLF env file and
  // was the one part of the gate no test touched (34.2, #405)
  for (const { name, value } of parseEnvDeclarations(readFileSync(file, 'utf8'))) {
    visit(name, value)
  }
}

function declaredNames() {
  const names = new Set(Object.keys(process.env))
  for (const file of ENV_FILES) eachDeclaration(file, (name) => names.add(name))
  return [...names]
}

/**
 * Values from the shell and from local env files, so the value check works
 * on a developer's machine and not only in CI. `.env.example` is skipped:
 * it holds placeholders, never real values.
 */
function declaredValues() {
  const values = { ...process.env }
  for (const file of ENV_FILES) {
    if (file === '.env.example') continue
    eachDeclaration(file, (name, value) => {
      if (value && values[name] === undefined) values[name] = value
    })
  }
  return values
}

if (!existsSync(DIST)) {
  console.error(`✗ ${DIST}/ not found — run "npm run build" first.`)
  process.exit(1)
}

const files = collectFiles(DIST)
const findings = auditBundle({
  env: declaredValues(),
  files,
  envNames: declaredNames(),
})

if (findings.length === 0) {
  console.log(
    `✓ no secrets in the client bundle (${files.length} files scanned in ${DIST}/)`,
  )
  // 34.2's other half: a gate silent about its scope gets quoted past it. The
  // value check is the strongest of the three and it can only fire on values
  // this process can see, which locally is the env files and the shell.
  console.log(
    `  scope: ${ENV_FILES.join(', ')} and this shell's environment, against the built\n` +
      '  dist/. A value held only by the deploy platform is checked where the build\n' +
      '  runs, not here, and no scan sees a secret assembled at runtime.',
  )
  process.exit(0)
}

console.error(`\n✗ ${findings.length} secret finding(s) in the client bundle:\n`)
for (const f of findings) {
  console.error(`  [${f.kind}] ${f.name}`)
  console.error(`      ${f.detail}`)
  console.error(`      in ${f.file}\n`)
}
console.error(
  'Every VITE_-prefixed variable is compiled into the bundle at build time.\n' +
    'A server-side secret must NOT carry that prefix — see docs/deploy-and-secrets.md.\n',
)
process.exit(1)
