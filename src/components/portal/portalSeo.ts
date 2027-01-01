import { messages, LOCALES, type Locale } from '@/lib/i18n'
import { SHEET_FUNCTION_COUNT } from '@/lib/onboarding/sheetFunctionCount'
import { landingPath } from './portalAddress'
import { MAC_INSTALLER, REPO, WINDOWS_INSTALLER } from './portalTools'

/**
 * What the landing page tells a search engine and a link preview.
 *
 * Three addresses carry the page: `/en/` and `/it/` in the language they name,
 * and `/`, which follows the browser's language and is therefore the `x-default`.
 * Each is its own canonical, and all three list each other, which `hreflang`
 * needs to be believed. `scripts/prerender.mjs` writes these into the HTML.
 *
 * Imported by the landing page's own chunk and by the build, never by the app.
 */

/** Absolute, because a canonical, a sitemap and a preview image have to be. */
export const SITE = 'https://lattice-apps.com'

/** The tab's title anywhere but on the landing page. */
export const APP_TITLE = 'Lattice'

export const LANDING_META: Record<Locale, { title: string; description: string; imageAlt: string }> = {
  en: {
    title: 'Lattice - Open Source Creative Workspace',
    description:
      'Bring moodboards, documents, presentations, vector design and image editing into one local-first creative workspace. Free, open source and browser-based.',
    imageAlt: 'Lattice: from moodboard to handoff, in one project',
  },
  it: {
    title: 'Lattice - Workspace creativo gratuito e open source',
    description:
      'Crea moodboard, documenti, presentazioni e grafica vettoriale in un unico spazio creativo. Gratuito, open source e utilizzabile direttamente dal browser.',
    imageAlt: 'Lattice: dal moodboard alla consegna, in un solo progetto',
  },
}

export interface LandingPage {
  /** Its address, which is also the directory its `index.html` goes in. */
  path: string
  locale: Locale
}

export const LANDING_PAGES: readonly LandingPage[] = [
  { path: '/', locale: 'en' },
  ...LOCALES.map((locale) => ({ path: landingPath(locale), locale })),
]

const ALTERNATES: ReadonlyArray<[string, string]> = [
  ...LOCALES.map((locale): [string, string] => [locale, SITE + landingPath(locale)]),
  ['x-default', `${SITE}/`],
]

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** What Lattice is, as schema.org says it. Nothing here that the page does not say too. */
export function structuredData({ path, locale }: LandingPage, version: string): object {
  const p = messages[locale].portal
  const meta = LANDING_META[locale]
  const organization = `${SITE}/#organization`
  const website = `${SITE}/#website`
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organization,
        name: 'Lattice',
        url: `${SITE}/`,
        logo: `${SITE}/brand/lattice-mark.png`,
        sameAs: [REPO],
      },
      {
        '@type': 'WebSite',
        '@id': website,
        name: 'Lattice',
        url: `${SITE}/`,
        inLanguage: [...LOCALES],
        publisher: { '@id': organization },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${SITE}/#app`,
        name: 'Lattice',
        url: SITE + path,
        description: meta.description,
        inLanguage: locale,
        applicationCategory: 'DesignApplication',
        operatingSystem: 'Web browser, Windows 11, macOS 14',
        downloadUrl: [SITE + WINDOWS_INSTALLER, SITE + MAC_INSTALLER],
        softwareVersion: version,
        license: 'https://www.gnu.org/licenses/agpl-3.0.html',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        featureList: Object.values(p.surfaces).map((surface) => {
          const body = typeof surface.body === 'function' ? surface.body(SHEET_FUNCTION_COUNT) : surface.body
          return `${surface.name}: ${body}`
        }),
        screenshot: `${SITE}/portal/${locale}/board.webp`,
        publisher: { '@id': organization },
        isPartOf: { '@id': website },
      },
    ],
  }
}

/** Everything that goes in the page's `<head>` besides what `index.html` already has. */
export function headTags(page: LandingPage, version: string): string {
  const { path, locale } = page
  const meta = LANDING_META[locale]
  const url = SITE + path
  const image = `${SITE}/portal/${locale}/social.png`
  const property = (name: string, content: string) => `<meta property="${name}" content="${escape(content)}" />`
  const named = (name: string, content: string) => `<meta name="${name}" content="${escape(content)}" />`
  // a `<` inside the JSON could close the element it is in
  const json = JSON.stringify(structuredData(page, version)).replace(/</g, `${String.fromCharCode(92)}u003c`)
  return [
    named('description', meta.description),
    `<link rel="canonical" href="${url}" />`,
    ...ALTERNATES.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}" />`),
    property('og:type', 'website'),
    property('og:site_name', 'Lattice'),
    property('og:title', meta.title),
    property('og:description', meta.description),
    property('og:url', url),
    property('og:locale', locale === 'it' ? 'it_IT' : 'en_US'),
    property('og:locale:alternate', locale === 'it' ? 'en_US' : 'it_IT'),
    property('og:image', image),
    property('og:image:width', '1200'),
    property('og:image:height', '630'),
    property('og:image:alt', meta.imageAlt),
    named('twitter:card', 'summary_large_image'),
    `<script type="application/ld+json">${json}</script>`,
  ].join('\n    ')
}

export function sitemap(): string {
  const links = ALTERNATES.map(
    ([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}" />`,
  ).join('\n')
  const urls = LANDING_PAGES.map(({ path }) => `  <url>\n    <loc>${SITE}${path}</loc>\n${links}\n  </url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`
}
