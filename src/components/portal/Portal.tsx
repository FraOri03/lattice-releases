import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { LOCALES, messages, useLocale, type Catalog, type Locale } from '@/lib/i18n'
import { localeOfPath } from '@/lib/i18n/localePreference'
import { useStore } from '@/store/useStore'
import { useOnboardingStore } from '@/store/onboardingStore'
import { env } from '@/lib/env'
import { LatticeLogotypeTM, LatticeMark } from '@/components/Brand'
import { Hero, ToolStage } from './PortalHero'
import {
  AiSection,
  FinalCta,
  OpenSection,
  RenameSection,
  StatusSection,
  TogetherSection,
  ProgramSection,
  YourWorkSection,
} from './PortalSections'
import { landingPath, leaveLanding, replacePrerender } from './portalAddress'
import { useScrolled } from './portalMotion'
import { APP_TITLE, LANDING_META } from './portalSeo'
import { MAC_INSTALLER, REPO, WINDOWS_INSTALLER } from './portalTools'
import './portal.css'

type PortalCopy = Catalog['portal']

/**
 * The portal (23.1) — what Lattice is, for somebody who has never seen it.
 *
 * The page is written for people who make things: it opens light, shows the
 * product with real screenshots of a demo project, and takes its colour from
 * that project's posters.
 *
 * The honesty rules it is held to are unchanged and are asserted in
 * `Portal.test.tsx` and `portalClaims.test.ts`: the alpha note is the first
 * thing inside `main`, every tool states what it does not do, the planned
 * environments are named only under the heading that says they are not built,
 * and the status list is `PORTAL_CLAIMS` rendered.
 *
 * No third-party request is made: the display face is served from this origin,
 * and the page says so.
 *
 * The page is `PortalPage`, which reads no store: `scripts/prerender.mjs` renders
 * the same component to HTML in each language. This is the live half, which takes
 * the place of that static copy when the app arrives.
 */
export function Portal({
  onSignIn,
  onGuest,
}: {
  onSignIn: () => void
  onGuest: () => void
}) {
  const [asked] = useState(() => localeOfPath(location.pathname))
  const [settled, setSettled] = useState(false)
  const chosen = useLocale()
  // `/it/` is Italian whatever this browser chose before; from then on the store says
  const locale = settled || !asked ? chosen : asked
  const scroller = useRef<HTMLDivElement>(null)
  const signIn = () => {
    leaveLanding()
    onSignIn()
  }

  useLayoutEffect(() => {
    if (asked) useStore.getState().setLocale(asked)
    setSettled(true)
  }, [asked])

  // before the paint: the same page, at the same place, now with its buttons working
  useLayoutEffect(() => {
    const left = replacePrerender()
    if (!left) return
    scroller.current?.scrollTo?.({ top: left.scrollTop, behavior: 'instant' })
    if (left.pressed === 'guest') onGuest()
    if (left.pressed === 'sign-in') signIn()
    // once: the static copy is there on a first load and never again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    document.title = LANDING_META[locale].title
    return () => {
      document.title = APP_TITLE
    }
  }, [locale])

  // one of the seven local counters (23.10). It never leaves this device, and
  // `docs/privacy.md` is the decision it implements.
  useEffect(() => {
    useOnboardingStore.getState().count('portalSeen')
  }, [])

  return <PortalPage locale={locale} scroller={scroller} onSignIn={signIn} onGuest={onGuest} />
}

/** The page itself, in the language it is given. */
export function PortalPage({
  locale,
  scroller,
  onSignIn,
  onGuest,
}: {
  locale: Locale
  scroller: RefObject<HTMLDivElement | null>
  onSignIn: () => void
  onGuest: () => void
}) {
  const p = messages[locale].portal

  return (
    <div
      ref={scroller}
      data-portal
      className="h-full overflow-x-hidden overflow-y-auto motion-safe:scroll-smooth"
    >
      <a href="#portal-main" className="pt-skip sr-only focus:not-sr-only">
        {p.skipToContent}
      </a>

      <Masthead p={p} locale={locale} scroller={scroller} onSignIn={onSignIn} onGuest={onGuest} />

      <main id="portal-main">
        {/* First inside `main`, and not dismissible (23.1). */}
        <aside role="note" className="pt-alpha">
          <div className="pt-wrap">
            <span className="pt-alpha-badge">{p.alphaBadge}</span>
            <strong>{p.alphaTitle}</strong>
            <span>{p.alphaBody}</span>
            <a href="#limitations">{p.alphaLimits}</a>
          </div>
        </aside>

        <Hero p={p} onSignIn={onSignIn} onGuest={onGuest} />
        <ToolStage p={p} locale={locale} />
        <AiSection p={p} locale={locale} />
        <RenameSection p={p} locale={locale} />
        <YourWorkSection p={p} />
        <ProgramSection p={p} />
        <TogetherSection p={p} />
        <StatusSection p={p} />
        <OpenSection p={p} />
        <FinalCta p={p} onSignIn={onSignIn} onGuest={onGuest} />
      </main>

      <PortalFooter p={p} />
    </div>
  )
}

function Masthead({
  p,
  locale,
  scroller,
  onSignIn,
  onGuest,
}: {
  p: PortalCopy
  locale: Locale
  scroller: { current: HTMLElement | null }
  onSignIn: () => void
  onGuest: () => void
}) {
  const scrolled = useScrolled(scroller)

  const links: Array<[string, string]> = [
    ['surfaces', p.nav.surfaces],
    ['ai', p.nav.ai],
    ['concept', p.nav.concept],
    ['local-first', p.nav.localFirst],
    ['status', p.nav.status],
    ['source', p.nav.source],
  ]

  return (
    <nav aria-label={p.nav.label} className="pt-nav" data-scrolled={scrolled}>
      <div className="pt-wrap flex items-center gap-3 sm:gap-6">
        <span className="flex flex-none items-center gap-2.5">
          <LatticeMark height={28} gradient className="flex-none" />
          <LatticeLogotypeTM height={13} />
        </span>

        <div className="hidden flex-1 items-center justify-center gap-1 lg:flex">
          {links.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="pt-navlink">
              {label}
            </a>
          ))}
        </div>

        <div className="flex flex-1 items-center justify-end gap-2 lg:flex-none">
          <LocaleSwitch label={p.language} locale={locale} />
          <button
            type="button"
            className="pt-navlink hidden sm:block"
            title={p.signInAria}
            data-way-in="sign-in"
            onClick={onSignIn}
          >
            {p.signIn}
          </button>
          <button
            type="button"
            className="pt-btn pt-btn-ink pt-btn-small"
            aria-label={p.openNavAria}
            data-way-in="guest"
            onClick={onGuest}
          >
            {p.openShort}
          </button>
        </div>
      </div>
    </nav>
  )
}

function PortalFooter({ p }: { p: PortalCopy }) {
  const docs: Array<[string, string]> = [
    [`${REPO}/blob/main/docs/features.md`, p.docsFeatures],
    [`${REPO}/blob/main/docs/limitations.md`, p.docsLimits],
    [REPO, p.docsRepo],
  ]
  return (
    <footer className="pt-footer">
      <div className="pt-wrap flex flex-wrap items-center justify-between gap-5">
        <span className="flex items-center gap-2.5">
          <LatticeMark height={22} gradient className="flex-none" />
          <LatticeLogotypeTM height={11} />
        </span>
        <nav aria-label={p.docsTitle} className="flex flex-wrap gap-x-6 gap-y-2">
          {docs.map(([href, label]) => (
            <a key={label} href={href} target="_blank" rel="noreferrer">
              {label}
            </a>
          ))}
          <a href={WINDOWS_INSTALLER}>{p.program.windows}</a>
          <a href={MAC_INSTALLER}>{p.program.mac}</a>
        </nav>
        <span className="flex flex-wrap gap-4">
          <span>{p.footerTag}</span>
          <span>{p.footerVersion(env.appVersion, env.appStage)}</span>
        </span>
      </div>
    </footer>
  )
}

/**
 * The language switch a visitor with no account needs (23.9 §4).
 *
 * Two links rather than two buttons: each language is a page with an address of
 * its own, which is what lets somebody share it and a search engine find it. The
 * page at the other end records the choice outside the vault, so it survives the
 * sign-in that finally gives this person one.
 */
function LocaleSwitch({ label, locale }: { label: string; locale: Locale }) {
  return (
    <div className="pt-locales" role="group" aria-label={label}>
      {LOCALES.map((l) => (
        <a key={l} href={landingPath(l)} hrefLang={l} aria-current={l === locale ? 'true' : undefined}>
          {l}
        </a>
      ))}
    </div>
  )
}
