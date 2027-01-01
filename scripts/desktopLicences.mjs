import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** What a licence, or the notice beside it, is called in a package. */
const NOTICE = /^(licen[cs]e|copying|notice|copyright|unlicense)/i

const texts = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && NOTICE.test(entry.name) && !/\.(js|ts|json|html)$/i.test(entry.name))
    .map((entry) => readFileSync(join(folder, entry.name), 'utf8').replace(/\r\n/g, '\n').trim())
    .filter(Boolean)

function fromNpm() {
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  return Object.entries(packages)
    .filter(([path, about]) => path && !about.dev && !about.devOptional && existsSync(path))
    .map(([path, about]) => ({ name: path.split('node_modules/').at(-1), version: about.version, licence: about.license, folder: path }))
}

function fromCargo() {
  const about = ['--manifest-path', 'desktop/Cargo.toml', '--locked']
  const options = { encoding: 'utf8', maxBuffer: 1 << 28 }
  // only what ends up in the program: not what builds it, nor what another system would need
  const systems = process.platform === 'darwin' ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : ['x86_64-pc-windows-msvc']
  const tree = (system) => execFileSync('cargo', ['tree', ...about, '--edges', 'normal', '--target', system, '--prefix', 'none', '--format', '{p}'], options)
  const inside = new Set(systems.flatMap((system) => tree(system).split('\n')).map((line) => line.split(' ').slice(0, 2).join(' ').trim()))
  return JSON.parse(execFileSync('cargo', ['metadata', ...about, '--format-version', '1'], options))
    .packages.filter((p) => p.source && inside.has(`${p.name} v${p.version}`))
    .map((p) => ({ name: p.name, version: p.version, licence: p.license, folder: dirname(p.manifest_path) }))
}

/** The licences of Lattice and of everything inside the program, each text once. */
export function licences() {
  const found = [...fromNpm(), ...fromCargo()]
  const byText = new Map()
  for (const { name, version, licence, folder } of found) {
    const own = texts(folder)
    for (const text of own.length ? own : [`(${licence ?? 'no licence stated'}; the package carries no text of it)`]) {
      byText.set(text, (byText.get(text) ?? new Set()).add(`${name} ${version} — ${licence ?? '?'}`))
    }
  }
  const line = '='.repeat(80)
  const parts = [...byText].map(([text, names]) => `${line}\n${[...names].sort().join('\n')}\n${line}\n\n${text}\n`)
  return { count: found.length, text: `Lattice\n\n${readFileSync('LICENSE', 'utf8').trim()}\n\n\nThe software inside it\n\n${parts.join('\n')}` }
}
