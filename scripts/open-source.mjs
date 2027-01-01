#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { findCredentialShapes } from './bundleSecrets.mjs'

/**
 * The open part of Lattice, for the public repository (47.13).
 *
 *     node scripts/open-source.mjs              # writes it in dist-open, and checks it
 *     node scripts/open-source.mjs --publish    # and puts it in the public repository, from origin/main
 *
 * One rule decides what is open: **what already runs on the computer of whoever
 * opens Lattice**. The page's own code is found by following its imports from
 * `src/entry.ts`, so a file nobody's browser receives stays out by itself, and
 * so does one added tomorrow. To it are added the program's code and what it
 * takes to build the two. The server, the database, the operators' console, the
 * tests, the notes on security and how it is run are not in any list below.
 */
const RELEASES = 'FraOri03/lattice-releases'
const HERE = 'scripts/open-source'
/** Files that go out as another: the operators' console is a blank, and what only it used is then out of reach. */
const REPLACED = `${HERE}/replaced`

/** What the build reaches by another way than an import of the page. */
const ROOTS = [
  'src/entry.ts',
  'src/main.tsx',
  'src/entryPlugin.ts',
  'src/components/portal/prerender.tsx',
  'src/lib/i18n/localePlugin.ts',
  'src/lib/pitch/runtime/vitePlugin.ts',
  'src/lib/pitch/runtime/entry.ts',
  'src/lib/pitch/runtime/worldEntry.ts',
  'src/lib/pitch/runtime/three/entry3d.ts',
  'src/lib/version/release.ts',
  'src/lib/version/buildStamp.ts',
]
/** Whole folders and files, beside `src`. */
const WHOLE = [
  'desktop/',
  'public/',
  'vendor/',
  'comfy/html-slides/',
  'comfy/action-map.json',
  'comfy/pins.json',
  'scripts/bundleSecrets.mjs',
  'scripts/check-bundle-secrets.mjs',
  'scripts/check-desktop.mjs',
  'scripts/desktop.mjs',
  'scripts/desktopLicences.mjs',
  'scripts/installer-art.mjs',
  'scripts/installerBitmaps.mjs',
  'scripts/open-source.mjs',
  'scripts/prerender.mjs',
  'scripts/sign-windows.mjs',
  'docs/accessibility.md',
  'docs/colour-licensing.md',
  'docs/encoder-licensing.md',
  'docs/features.md',
  'docs/file-formats.md',
  'docs/graph-view-licensing.md',
  'docs/hyphenation-licensing.md',
  'docs/limitations.md',
  'docs/pitch-compact-json.md',
  'docs/pitch-motion.md',
  'docs/privacy.md',
  'docs/architecture/creative-core.md',
  'docs/architecture/creative-suite.md',
  'docs/architecture/flux.md',
  'docs/architecture/folio.md',
  'docs/architecture/forge.md',
  'docs/architecture/product-mockups.md',
  'docs/architecture/trace.md',
  '.gitattributes',
  'LICENSE',
  'index.html',
  'package-lock.json',
  'vercel.json',
  'vite.config.ts',
]
/**
 * Of a document that also says how the server is made and what a review found
 * in it, only these sections: one written tomorrow stays out by itself.
 */
export const SECTIONS = {
  'docs/limitations.md': [
    'Accessibility',
    'Performance',
    'Navigation & information architecture',
    'Notes and documents',
    'Board tools',
    'Toolbars',
    'Editing surfaces',
    'Creative suite — Trace, Forge, Folio, Flux',
    'Storage & platform',
    'A local ComfyUI\'s models are checked by name only',
    'A local ComfyUI from a deployed HTTPS build',
    'A local ComfyUI job survives a reload only while ComfyUI remembers it',
    'ComfyUI workflow editor',
    'AI content, licensing and moderation',
  ],
}
const TEST = /\.(test|bench|e2e)\.|\/(__goldens__|__fixtures__|tests?)\/|\.fixture\.|\/vectors\.json$/
/** Pictures, styles and word lists: nothing imports them as a module of TypeScript's. */
const ASSET = /\.(css|svg|json|tex|txt|wgsl|glsl|frag|vert|webp|png|woff2?|ttf|otf|wasm)$/
const TEXT = /\.(tsx?|m?js|json|css|svg|md|html|txt|rs|toml|plist|nsi|nsh|py|tex|xml|ya?ml)$|(^|\/)(LICENSE|\.git\w+)$/

/** Never in the public repository, wherever it came from. The server's shapes of keys are checked apart. */
const NEVER = [
  [/^(api|supabase|e2e|\.github|\.claude|comfy\/scripts)\//, null, 'a folder that stays private'],
  [/\.(env|key|p12|pfx|p8|pem)(\.|$)/, null, 'a file of secrets'],
  [null, /[a-z0-9._%+-]+@(gmail|outlook|hotmail|icloud|libero|yahoo)\.[a-z]+/gi, 'somebody’s address'],
  [null, /[A-Z]:\\+Users\\+(?!you|name|me\b)\w+|\/Users\/(?!you|name|me\b)[a-z]\w+|\/home\/(?!you|name|me\b)[a-z]\w+/g, 'a folder of somebody’s'],
  [null, /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, 'a private key'],
]
/** Said in examples, and nobody's. */
const ALLOWED = [/owner@gmail\.com/i]

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim()
const unix = (path) => path.replaceAll('\\', '/')
const walk = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => unix(relative(folder, join(f.parentPath, f.name))))

/** The paths of the open files: the page's, by its imports, and the lists'. */
export function openFiles(tracked = git('ls-files').split('\n')) {
  const replaced = new Map(walk(REPLACED).map((path) => [resolve(path), readFileSync(join(REPLACED, path), 'utf8')]))
  const { options } = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)) } })
  const host = ts.createCompilerHost(options)
  const read = host.readFile
  host.readFile = (path) => replaced.get(resolve(path)) ?? read(path)
  const source = host.getSourceFile
  host.getSourceFile = (path, ...rest) => {
    const text = replaced.get(resolve(path))
    return text === undefined ? source(path, ...rest) : ts.createSourceFile(path, text, rest[0], true)
  }
  const isFile = new Set(tracked)
  const roots = [...ROOTS, ...tracked.filter((path) => /^src\/.*(\.d\.ts|\.worker\.tsx?)$|^src\/workers\/.*\.ts$/.test(path) && !TEST.test(path))]
  for (const root of ROOTS) if (!isFile.has(root)) throw new Error(`${root} is not there any more: say what took its place in ROOTS`)
  const reached = ts.createProgram(roots, options, host).getSourceFiles().map((file) => unix(relative(process.cwd(), resolve(file.fileName))))
  const open = new Set(reached.filter((path) => isFile.has(path)))
  for (const path of tracked) {
    if (path.startsWith('src/') && ASSET.test(path) && !TEST.test(path)) open.add(path)
    if (WHOLE.some((one) => (one.endsWith('/') ? path.startsWith(one) : path === one)) && !TEST.test(path)) open.add(path)
  }
  for (const one of WHOLE) if (![...open].some((path) => path.startsWith(one))) throw new Error(`${one} is not there any more: take it out of WHOLE`)
  return [...open].sort()
}

/** What comes before the first section, and the sections that are open. */
export function openSections(text, path) {
  const wanted = SECTIONS[path]
  if (!wanted) return text
  const [before, ...sections] = text.split(/^(?=## )/m)
  const titled = new Map(sections.map((one) => [one.slice(3, one.indexOf('\n')).trim(), one]))
  for (const title of wanted) if (!titled.has(title)) throw new Error(`${path} has no section "${title}" any more: say what took its place in SECTIONS`)
  return before + sections.filter((one) => wanted.some((title) => titled.get(title) === one)).join('')
}

/** The address GitHub gives to a heading. */
const anchorOf = (title) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')

/** A link to what is not here becomes its words, and one to the private repository the public one's. */
function document(text, path, has) {
  return text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, words, link) => {
    if (/^https:\/\/github\.com\/FraOri03\/Lattice\b/.test(link)) return words
    if (/^(https?:|mailto:|#)/.test(link)) return whole
    const [file, anchor] = link.split('#')
    const to = posix.normalize(posix.join(posix.dirname(path), file))
    return has(to) && (!anchor || !SECTIONS[to] || SECTIONS[to].some((title) => anchorOf(title) === anchor)) ? whole : words
  })
}

/** package.json as somebody else needs it: what builds and runs, and not our gates. */
function openPackage(text) {
  const all = JSON.parse(text)
  const scripts = { dev: 'vite', typecheck: 'tsc --noEmit', build: 'npm run typecheck && vite build && node scripts/prerender.mjs', preview: 'vite preview', 'desktop:build': all.scripts['desktop:build'], 'desktop:package': all.scripts['desktop:package'] }
  return JSON.stringify({ ...all, scripts, license: 'AGPL-3.0-only', repository: { type: 'git', url: `git+https://github.com/${RELEASES}.git` } }, null, 2) + '\n'
}

export function writeOpen(out = 'dist-open') {
  rmSync(out, { recursive: true, force: true })
  const files = openFiles()
  const folders = new Set(files.flatMap((path) => [path, posix.dirname(path), `${posix.dirname(path)}/`]))
  const put = (path, body) => {
    mkdirSync(dirname(join(out, path)), { recursive: true })
    writeFileSync(join(out, path), body)
  }
  for (const path of files) {
    if (existsSync(join(REPLACED, path))) put(path, readFileSync(join(REPLACED, path)))
    else if (path.endsWith('.md')) put(path, document(openSections(readFileSync(path, 'utf8'), path), path, (to) => folders.has(to)))
    else put(path, readFileSync(path))
  }
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  put('README.md', readFileSync(`${HERE}/README.md`, 'utf8').replaceAll('{{version}}', version))
  put('package.json', openPackage(readFileSync('package.json', 'utf8')))
  put('tsconfig.json', JSON.stringify({ ...JSON.parse(readFileSync('tsconfig.json', 'utf8')), include: ['src', 'vite.config.ts'] }, null, 2) + '\n')
  put('.gitignore', ['node_modules', 'dist', 'dist-desktop', 'dist-mac', 'dist-release', 'desktop/target', 'desktop/gen', '.vite', '*.local', '.env', '.env.*', '.DS_Store', ''].join('\n'))
  // our own services: a copy somebody builds opens alone, and asks nobody
  put('desktop/settings.json', '{}\n')
  return { out, version, count: walk(out).length }
}

/** What must never be there, file by file. Empty when it can go out. */
export function problems(out) {
  const found = []
  const texts = []
  for (const path of walk(out)) {
    const text = TEXT.test(path) ? readFileSync(join(out, path), 'utf8') : ''
    for (const [name, words, what] of NEVER) {
      if (name?.test(path)) found.push(`${path}: ${what}`)
      for (const [hit] of words ? text.matchAll(words) : []) if (!ALLOWED.some((one) => one.test(hit))) found.push(`${path}: ${what} (${hit})`)
    }
    if (text) texts.push({ path, text })
  }
  for (const shape of findCredentialShapes(texts)) found.push(`it looks like a secret: ${JSON.stringify(shape)}`)
  return found
}

/** The public repository becomes exactly this: what is not here any more goes away there too. */
export function publishOpen({ out, version }) {
  const wrong = problems(out)
  if (wrong.length) throw new Error(`not published:\n${wrong.join('\n')}`)
  const copy = mkdtempSync(join(tmpdir(), 'lattice-open-'))
  const there = (...args) => execFileSync('git', ['-C', copy, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim()
  try {
    execFileSync('gh', ['repo', 'clone', RELEASES, copy, '--', '--depth', '1'], { stdio: 'inherit' })
    for (const name of readdirSync(copy)) if (name !== '.git') rmSync(join(copy, name), { recursive: true, force: true })
    cpSync(out, copy, { recursive: true })
    there('add', '--all')
    if (!there('status', '--porcelain')) return there('rev-parse', 'HEAD')
    // the address GitHub gives to everybody, and not one's own: these commits are public
    const { login, id, name } = JSON.parse(execFileSync('gh', ['api', 'user'], { encoding: 'utf8' }))
    there('-c', `user.name=${name ?? login}`, '-c', `user.email=${id}+${login}@users.noreply.github.com`, 'commit', '-q', '-m', `Lattice ${version}`)
    there('push', '-q', 'origin', 'HEAD:main')
    return there('rev-parse', 'HEAD')
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const publish = process.argv.includes('--publish')
  if (publish) {
    git('fetch', '-q', 'origin')
    if (git('status', '--porcelain') || git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) throw new Error('what is published is origin/main as it is')
  }
  const made = writeOpen()
  const wrong = problems(made.out)
  console.log(`${made.count} files of Lattice ${made.version} in ${made.out}`)
  for (const one of wrong) console.error(`  ${one}`)
  if (wrong.length) process.exit(1)
  if (publish) console.log(`https://github.com/${RELEASES}/commit/${publishOpen(made)}`)
}
