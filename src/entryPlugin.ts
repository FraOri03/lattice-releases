import type { Plugin } from 'vite'

type Chunk = { fileName: string; imports: string[]; moduleIds: string[] }

export const chunkHas = (chunk: { moduleIds: string[] }, path: string): boolean => chunk.moduleIds.some((id) => id.replaceAll('\\', '/').endsWith(path))

/** The app itself, which `entry.ts` imports: `index` to the budget, as it was when the page named it. */
export const isApp = (chunk: { moduleIds: string[] }): boolean => chunkHas(chunk, '/src/main.tsx')

const BEFORE_THE_APP = ['/src/entry.ts', '/seal/unlock.ts', '/seal/setup.ts']

/**
 * The page asks for the app's files itself (48.4). They are behind an `import()`
 * now, and found there they would start one round trip later, for everybody.
 *
 * It also holds the build to the reason for that `import()`: what opens an
 * encrypted vault may not need the app's own chunk, or the app would start first.
 */
export function entryPlugin(): Plugin {
  return {
    name: 'lattice-entry',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        // the dev server has none, and asks for each module by itself
        if (!bundle) return []
        const chunks = new Map(Object.values(bundle).flatMap((c) => (c.type === 'chunk' ? [[c.fileName, c as Chunk] as const] : [])))
        const all = [...chunks.values()]
        const app = all.find(isApp)
        const reached = (from: Chunk, seen = new Set<Chunk>()): Set<Chunk> => {
          if (seen.has(from)) return seen
          seen.add(from)
          for (const name of from.imports) if (chunks.has(name)) reached(chunks.get(name)!, seen)
          return seen
        }
        const before = BEFORE_THE_APP.map((path) => all.find((c) => chunkHas(c, path)))
        if (!app || before.some((c) => !c || reached(c).has(app))) throw new Error(`the app would start before an encrypted vault is open: something it owns is imported by one of ${BEFORE_THE_APP.join(', ')}`)
        return [...reached(app)]
          .filter((c) => !html.includes(c.fileName))
          .map((c) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${c.fileName}` }, injectTo: 'head' as const }))
      },
    },
  }
}
