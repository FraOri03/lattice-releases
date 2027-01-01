import { renderToString } from 'react-dom/server'
import { env } from '@/lib/env'
import { loadLocale, LOCALES } from '@/lib/i18n'
import { PRERENDER_ID } from '@/lib/nav/landing'
import { PortalPage } from './Portal'
import { APP_TITLE, headTags, LANDING_META, LANDING_PAGES, sitemap, type LandingPage } from './portalSeo'

/**
 * The landing page as files, for `scripts/prerender.mjs`: built for Node, run
 * once after `vite build`, and never part of the app.
 */

const nothing = () => {}

/** Replace exactly one thing, or stop the build: a page half filled in is worse than none. */
function put(html: string, where: string | RegExp, what: string): string {
  const found = html.split(where).length - 1
  if (found !== 1) throw new Error(`prerender: found ${found} of ${String(where)} in index.html, expected 1`)
  return html.replace(where, () => what)
}

/** `index.html` as Vite built it, with one language of the landing page in it. */
function fill(shell: string, page: LandingPage, stylesheet: string): string {
  const body = renderToString(
    <PortalPage locale={page.locale} scroller={{ current: null }} onSignIn={nothing} onGuest={nothing} />,
  )
  const head = [
    `<title>${LANDING_META[page.locale].title}</title>`,
    '<script src="/landing-boot.js"></script>',
    headTags(page, env.appVersion),
    '<link rel="preload" href="/fonts/Archivo-Variable-latin.woff2" as="font" type="font/woff2" crossorigin />',
    `<link rel="stylesheet" crossorigin href="${stylesheet}">`,
    // over the app's own root, which is empty until the live page takes over
    `<style>#${PRERENDER_ID}{position:fixed;inset:0;z-index:1}[data-landing='off'] #${PRERENDER_ID},[data-landing='wait'] #${PRERENDER_ID}>*{display:none}[data-landing='wait'] #${PRERENDER_ID}{background:#fff}</style>`,
  ].join('\n    ')
  let html = put(shell, '<html lang="en"', `<html lang="${page.locale}"`)
  html = put(html, `<title>${APP_TITLE}</title>`, head)
  return put(html, '<div id="root"></div>', `<div id="root"></div>\n    <div id="${PRERENDER_ID}">${body}</div>`)
}

/** Every file to write, by its path inside the build's output. */
export async function files(shell: string, stylesheet: string): Promise<Record<string, string>> {
  // a page of the app has the words of one language (45.3), and this writes both
  await Promise.all(LOCALES.map(loadLocale))
  return {
    ...Object.fromEntries(
      LANDING_PAGES.map((page) => [`${page.path.slice(1)}index.html`, fill(shell, page, stylesheet)]),
    ),
    'sitemap.xml': sitemap(),
  }
}
