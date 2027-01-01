#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildNumber } from '../src/lib/version/buildStamp.ts'
import { licences } from './desktopLicences.mjs'
import { installerBitmaps } from './installerBitmaps.mjs'
import { problems, publishOpen, writeOpen } from './open-source.mjs'
import { signatureOf, windowsSigning } from './sign-windows.mjs'

/**
 * The program for Windows and for macOS (docs/desktop.md).
 *
 *     npm run desktop:build     the program alone, for the system this runs on
 *     npm run desktop:package   its installer too: signed, with what an update needs, in dist-release/ on Windows;
 *                               on a Mac what `desktop:release` signs, in dist-mac/
 *     npm run desktop:release   both from origin/main, and out to everybody. The Mac's is made on GitHub's
 *                               (.github/workflows/desktop-mac.yml), or on another: `-- --mac <its dist-mac>`
 *                               Both have to be signed by who makes them; `-- --unsigned` lets one out that is not
 */

/** Public, and only programs in it: this repository is private, so nobody could download from here. */
const RELEASES = 'FraOri03/lattice-releases'
/** Outside the repository on purpose. Lost, installed copies can never be updated again. */
const KEY = join(homedir(), '.lattice', 'desktop-updates.key')
/** The names the site's addresses lead to (`vercel.json`): they never change. */
const LATEST = 'latest.json'
const INSTALLER = 'Lattice-setup.exe'
const MAC_INSTALLER = 'Lattice.dmg'
/** What a Mac says about what it made. */
const MADE = 'made.json'
const MAC_WORKFLOW = 'desktop-mac.yml'

const mac = process.platform === 'darwin'
/** Apple's certificate in the Keychain, "Developer ID Application: …", and the key Apple's check is asked with. */
const MAC_IDENTITY = process.env.APPLE_SIGNING_IDENTITY || null
const NOTARY = ['APPLE_API_KEY_PATH', 'APPLE_API_KEY', 'APPLE_API_ISSUER'].map((name) => process.env[name])
/** What lays out the Mac's disk image, by itself and at one version. */
const DMGBUILD = 'dmgbuild==2.0.0'
/** One program for every Mac: Apple's own chips and Intel's. Both only for what is handed out: one takes half the time. */
const UNIVERSAL = 'universal-apple-darwin'
const THIS_MAC = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`

const run = (command, args, env = process.env) => {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit', env })
  if (error || status) throw error ?? new Error(`${command} ${args.slice(0, 3).join(' ')} ended with ${status}`)
}
const tauri = (args, env) => run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...args], env)
const said = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
const git = (...args) => said('git', ...args)
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const only = (folder, end) => {
  const found = readdirSync(folder).filter((name) => name.endsWith(end))
  if (found.length !== 1) throw new Error(`${folder} has ${found.length} files ending in ${end}, not one`)
  return join(folder, found[0])
}

/** Tauri's settings with others laid over them, a field at a time. */
const over = (base, more) =>
  base && more && typeof base === 'object' && typeof more === 'object' && !Array.isArray(more)
    ? { ...base, ...Object.fromEntries(Object.entries(more).map(([key, value]) => [key, over(base[key], value)])) }
    : more

/**
 * The Mac's installer: a window where Lattice is dragged onto Applications. Signed
 * as the program is, and shown to Apple, whose yes is then written in both: that
 * is what opens it on somebody's Mac with no more than one question.
 */
function diskImage(app, folder) {
  const python = join(folder, 'dmgbuild', 'bin', 'python3')
  if (!existsSync(python)) {
    run('python3', ['-m', 'venv', join(folder, 'dmgbuild')])
    run(python, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', DMGBUILD])
  }
  const image = join(folder, 'Lattice.dmg')
  rmSync(image, { force: true })
  run(python, ['-m', 'dmgbuild', '--settings', 'desktop/mac/dmg.py', '-D', `app=${resolve(app)}`, 'Lattice', image])
  if (!MAC_IDENTITY) return { image, signed: false }
  run('codesign', ['--sign', MAC_IDENTITY, '--timestamp', image])
  const [path, key, issuer] = NOTARY
  if (!path || !key || !issuer) return { image, signed: false }
  run('xcrun', ['notarytool', 'submit', image, '--key', path, '--key-id', key, '--issuer', issuer, '--wait', '--timeout', '20m'])
  // what is inside the image was checked with it, so the program an update brings has its answer too
  for (const one of [image, app]) run('xcrun', ['stapler', 'staple', one])
  run('spctl', ['--assess', '--type', 'execute', '--verbose', app])
  return { image, signed: true }
}

/**
 * The page, then the program around it, stamped with one number. `config` is laid over tauri.conf.json.
 *
 * The page asks the site's server, so it is built with the site's own settings
 * (`desktop/settings.json`): which services there are, all of it public and in the
 * site's scripts too. `settings` puts a test's in their place.
 */
export function build({ number = buildNumber(), page = true, bundle = false, config = null, features = null, signing = null, target = 'desktop/target', site = null, settings = json('desktop/settings.json') } = {}) {
  const env = { ...process.env, LATTICE_DESKTOP_BUILD: String(number), GITHUB_SHA: git('rev-parse', 'HEAD'), VITE_APP_ENV: 'production', CARGO_TARGET_DIR: resolve(target), ...settings }
  // Rust writes where each source file was into the program: the name of whoever builds it is nobody's business
  env.CARGO_ENCODED_RUSTFLAGS = `--remap-path-prefix=${homedir()}=home`
  // GitHub hands over a secret that is not there as '', and Tauri would show Apple the program all the same
  if (!MAC_IDENTITY || NOTARY.some((one) => !one)) for (const one of ['APPLE_API_KEY_PATH', 'APPLE_API_KEY', 'APPLE_API_ISSUER']) delete env[one]
  // lattice-apps.com, unless a test brings its own
  delete env.LATTICE_DESKTOP_SITE
  delete env.VITE_SITE_URL
  if (site) env.LATTICE_DESKTOP_SITE = env.VITE_SITE_URL = site
  if (page) {
    run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', 'dist-desktop', '--logLevel', 'warn'], env)
    const { count, text } = licences()
    writeFileSync('dist-desktop/licences.txt', text)
    run(process.execPath, ['scripts/check-bundle-secrets.mjs', 'dist-desktop'])
    run(process.execPath, ['scripts/check-desktop.mjs', 'dist-desktop'])
    console.log(`the licences of ${count} packages`)
  }
  const system = mac ? [bundle ? UNIVERSAL : THIS_MAC] : []
  const made = join(target, ...system, 'release')
  const bundles = join(made, 'bundle')
  rmSync(bundles, { recursive: true, force: true })
  if (bundle && !mac) installerBitmaps()
  const identity = mac && bundle && MAC_IDENTITY ? { bundle: { macOS: { signingIdentity: MAC_IDENTITY } } } : null
  const laid = [signing && { bundle: { windows: signing } }, identity].reduce((all, one) => (one ? over(all ?? {}, one) : all), config)
  const wanted = [...system.flatMap((one) => ['--target', one]), bundle ? `--bundles=${mac ? 'app' : 'nsis'}` : '--no-bundle']
  tauri(['build', '--ci', ...wanted, ...(features ? ['--features', features] : []), ...(laid ? ['--config', JSON.stringify(laid)] : [])], env)
  const program = join(made, `${config?.mainBinaryName ?? 'Lattice'}${mac ? '' : '.exe'}`)
  if (readFileSync(program).includes(homedir())) throw new Error(`${program} says who built it: ${homedir()} is written in it`)
  if (!bundle) return { number, program, installer: null }
  if (!mac) return { number, program, installer: only(join(bundles, 'nsis'), '.exe') }
  const app = only(join(bundles, 'macos'), '.app')
  const { image, signed } = diskImage(app, resolve(target))
  return { number, program, installer: image, app, signed }
}

/** Why Windows would warn whoever downloads these, or nothing. */
export function unsigned(...files) {
  return files.flatMap((file) => {
    const { status, timed } = signatureOf(file)
    return status === 'Valid' && timed ? [] : [`${file}: ${status === 'Valid' ? 'signed without the time, so only until the certificate ends' : status}`]
  })
}

const versionNow = () => json('package.json').version

/** What a Mac hands over: the installer, and the program packed as an update takes it. Not signed: the key is on one PC. */
function packMac({ installer, app, number, signed, out }) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const version = versionNow()
  const name = `Lattice-${version}-${number}`
  copyFileSync(installer, join(out, `${name}.dmg`))
  // without this, `tar` adds a file of the Mac's own beside each, and the signature of the program breaks
  run('tar', ['-czf', join(out, `${name}.app.tar.gz`), '-C', join(app, '..'), 'Lattice.app'], { ...process.env, COPYFILE_DISABLE: '1' })
  writeFileSync(join(out, MADE), JSON.stringify({ version, number, commit: git('rev-parse', 'HEAD'), signed }, null, 2))
}

/** What a Mac handed over, if it is of this very commit. */
export function readMac(folder, { commit, version }) {
  const made = json(join(folder, MADE))
  if (made.commit !== commit || made.version !== version) {
    throw new Error(`the Mac's is ${made.version} of ${made.commit?.slice(0, 8)}, and this is ${version} of ${commit.slice(0, 8)}`)
  }
  return { number: made.number, signed: made.signed === true, installer: only(folder, '.dmg'), update: only(folder, '.app.tar.gz') }
}

/** The installers under their two names, the updates' signatures, and what the program reads to know there is one. */
export function pack({ installer, macs = null, number, out, key = KEY, from, version = versionNow() }) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const signedAs = `${version}+${number}`
  const platforms = {}
  const files = []
  const put = (path, name) => {
    copyFileSync(path, join(out, name))
    files.push(name)
  }
  const sign = (name, ...systems) => {
    tauri(['signer', 'sign', '--private-key-path', key, '--password', '', '--app-version', signedAs, join(out, name)])
    const signature = readFileSync(join(out, `${name}.sig`), 'utf8')
    rmSync(join(out, `${name}.sig`))
    for (const system of systems) platforms[system] = { signature, url: `${from}/${name}` }
  }
  const name = `Lattice-${version}-${number}-setup.exe`
  put(installer, name)
  put(installer, INSTALLER)
  sign(name, 'windows-x86_64')
  if (macs) {
    const update = `Lattice-${version}-${number}.app.tar.gz`
    put(macs.installer, MAC_INSTALLER)
    put(macs.update, update)
    sign(update, 'darwin-aarch64', 'darwin-x86_64')
  }
  const news = json('desktop/news.json')
  const told = news.version === version ? { en: news.en, it: news.it } : null
  if (!told) console.log(`desktop/news.json speaks of ${news.version}: this one goes out without a word on what changed`)
  writeFileSync(join(out, LATEST), JSON.stringify({ version: signedAs, pub_date: new Date().toISOString(), news: told, platforms }, null, 2))
  files.push(LATEST)
  return { name, version, told, files }
}

/** Have GitHub's Mac make its half, while this PC makes the other. What comes back waits for it. */
function askForMac(commit, number) {
  const title = `Lattice for macOS ${number}`
  run('gh', ['workflow', 'run', MAC_WORKFLOW, '--ref', 'main', '-f', `commit=${commit}`, '-f', `number=${number}`])
  return () => {
    const runs = () => JSON.parse(said('gh', 'run', 'list', '--workflow', MAC_WORKFLOW, '--limit', '20', '--json', 'databaseId,displayTitle'))
    const id = runs().find((one) => one.displayTitle === title)?.databaseId
    if (!id) throw new Error(`GitHub has no run called "${title}"`)
    run('gh', ['run', 'watch', String(id), '--exit-status', '--interval', '20'])
    rmSync('dist-mac', { recursive: true, force: true })
    run('gh', ['run', 'download', String(id), '--name', 'mac', '--dir', 'dist-mac'])
    return 'dist-mac'
  }
}

/** One version, one number, both systems: it goes out whole or not at all. */
function release(given, { signedOnly }) {
  if (process.platform !== 'win32') throw new Error('a release is made from Windows, which cannot be made elsewhere')
  git('fetch', '-q', 'origin')
  const commit = git('rev-parse', 'HEAD')
  if (git('status', '--porcelain') || commit !== git('rev-parse', 'origin/main')) {
    throw new Error('a release is made from origin/main as it is: check it out, with nothing changed')
  }
  const version = versionNow()
  if (given && !existsSync(join(given, MADE))) throw new Error(`${given} is not what a Mac makes: it has no ${MADE}`)
  const signing = windowsSigning()
  if (!signing && signedOnly) throw new Error('no certificate to sign the Windows one with (docs/desktop.md, Signing): `node scripts/sign-windows.mjs` says which there are')
  // before the long part: what cannot be public is found now, and not with half a release out
  const open = writeOpen()
  const wrong = problems(open.out)
  if (wrong.length) throw new Error(`the open part cannot go out:\n${wrong.join('\n')}`)
  const number = given ? readMac(given, { commit, version }).number : buildNumber()
  const fromMac = given ? () => given : askForMac(commit, number)
  const { installer } = build({ number, bundle: true, signing })
  // what is in it was signed with it: Tauri leaves only the copy beside it bare
  const bare = signedOnly ? unsigned(installer) : []
  if (bare.length) throw new Error(`Windows does not trust these:\n${bare.join('\n')}`)
  const macs = readMac(fromMac(), { commit, version })
  if (macs.number !== number) throw new Error(`the Mac's number is ${macs.number}, and this one's ${number}`)
  if (signedOnly && !macs.signed) throw new Error("the Mac's is not signed by Apple's certificate, or Apple has not checked it (docs/desktop.md, Signing)")

  const tag = `v${version}-${number}`
  const out = resolve('dist-release')
  const { told, files } = pack({ installer, macs, number, out, from: `https://github.com/${RELEASES}/releases/download/${tag}` })
  const notes = join(out, 'notes.md')
  writeFileSync(notes, told ? told.en.map((line) => `- ${line}`).join('\n') : `Lattice ${version}`)
  // the code of this very version goes first, and the version is tied to it
  const commitOpen = publishOpen(open)
  run('gh', ['release', 'create', tag, ...files.map((name) => join(out, name)), '--repo', RELEASES, '--title', `Lattice ${version}`, '--notes-file', notes, '--target', commitOpen, '--latest'])
}

function main(what, ...args) {
  if (what === 'build') return void build()
  if (what === 'release') {
    const at = args.indexOf('--mac')
    return release(at < 0 ? null : resolve(args[at + 1] ?? ''), { signedOnly: !args.includes('--unsigned') })
  }
  if (what !== 'package') throw new Error('build, package or release?')
  // the number a release gave to both, when it was a release that asked
  const signing = mac ? null : windowsSigning()
  const { number, installer, app, signed } = build({ bundle: true, signing, number: Number(process.env.LATTICE_NUMBER) || buildNumber() })
  if (mac) return packMac({ installer, app, number, signed, out: resolve('dist-mac') })
  const tag = `v${versionNow()}-${number}`
  const out = resolve('dist-release')
  console.log(join(out, pack({ installer, number, out, from: `https://github.com/${RELEASES}/releases/download/${tag}` }).name))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2], ...process.argv.slice(3))
