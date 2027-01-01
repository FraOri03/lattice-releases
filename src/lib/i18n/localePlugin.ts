import type { Plugin } from 'vite'
import { fileURLToPath } from 'node:url'

/**
 * One copy of the catalogue per language (45.3).
 *
 * `virtual:catalog/en` is `messages.ts` read as `messages.ts?locale=en`, and so
 * is every file of words it imports. They are modules of their own to the
 * bundler, so what a copy does not use — the other language — is dropped from
 * it, and the files stay written with the two side by side.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url)).replaceAll('\\', '/')
const VIRTUAL = /^virtual:catalog\/(en|it)$/
const LOCALE = /[?&]locale=(en|it)\b/
/** The files that hold words, and nothing that runs. */
const WORDS = /\/lib\/i18n\/(?:messages|\w+Messages(?:It)?)\.ts$/

export function localePlugin(): Plugin {
  return {
    name: 'lattice-one-locale',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const virtual = VIRTUAL.exec(source)
      if (virtual) return `\0catalog-${virtual[1]}`
      if (source.startsWith(HERE) && LOCALE.test(source)) return { id: source, moduleSideEffects: false }
      const locale = importer && LOCALE.exec(importer)?.[1]
      if (!locale) return null
      const found = await this.resolve(source, importer.replace(/\?.*$/, ''), { ...options, skipSelf: true })
      if (!found || !WORDS.test(found.id)) return found
      return { id: `${found.id}?locale=${locale}`, moduleSideEffects: false }
    },
    load(id) {
      const locale = /^\0catalog-(en|it)$/.exec(id)?.[1]
      return locale ? `export { ${locale} as default } from ${JSON.stringify(`${HERE}messages.ts?locale=${locale}`)}` : null
    },
    /**
     * The words are asked for by a script of their own, beside the app and not
     * after it: which language is a fact of this browser, so the page cannot
     * name the file to preload.
     */
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const chunk = Object.values(bundle ?? {}).find((c) => c.type === 'chunk' && c.name === 'lang')
        return chunk ? [{ tag: 'script', attrs: { type: 'module', async: true, crossorigin: true, src: `/${chunk.fileName}` }, injectTo: 'head' }] : []
      },
    },
  }
}
