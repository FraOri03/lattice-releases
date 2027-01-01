import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * `virtual:pitch-runtime` (43.2): the player compiled to one self-contained
 * script, as a string.
 *
 * An exported deck has to carry its player inside it, and the preview frame
 * runs the very same text. Writing the runtime as ordinary modules and
 * bundling it here keeps one source for both: Vite's own esbuild produces an
 * IIFE with every import inlined, in dev, in the build and under Vitest.
 */

/** the player; and the 3D maps (43.10), carried only by a deck that has one */
const MODULES: Record<string, string> = {
  'virtual:pitch-runtime': 'entry.ts',
  'virtual:pitch-runtime-world': 'worldEntry.ts',
  'virtual:pitch-runtime-3d': 'three/entry3d.ts',
}

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../../..')

export async function compileRuntime(minify = true, entry = 'entry.ts'): Promise<{ code: string; inputs: string[] }> {
  const result = await build({
    entryPoints: [resolve(here, entry)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify,
    write: false,
    metafile: true,
    legalComments: 'none',
    alias: { '@': SRC },
    logLevel: 'silent',
  })
  const code = result.outputFiles[0]?.text ?? ''
  const inputs = Object.keys(result.metafile?.inputs ?? {}).map((p) => resolve(process.cwd(), p))
  return { code, inputs }
}

export function pitchRuntime(): Plugin {
  return {
    name: 'lattice-pitch-runtime',
    resolveId(id) {
      return id in MODULES ? '\0' + id : null
    },
    async load(id) {
      const entry = id.startsWith('\0') ? MODULES[id.slice(1)] : undefined
      if (!entry) return null
      const { code, inputs } = await compileRuntime(true, entry)
      // a change to any runtime source rebuilds the string in dev
      for (const file of inputs) this.addWatchFile(file)
      return `export default ${JSON.stringify(code)}`
    },
  }
}
