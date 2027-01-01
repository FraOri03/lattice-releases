import { useState } from 'react'
import type { Catalog, Locale } from '@/lib/i18n'
import {
  BACKEND_VARIABLES,
  PORTAL_CLAIMS,
} from '@/lib/onboarding/portalClaims'
import { IcCheck, IcChevronDown, IcDownload, IcGithub } from '@/components/Icons'
import { MAC_INSTALLER, REPO, WINDOWS_INSTALLER } from './portalTools'

type PortalCopy = Catalog['portal']

/**
 * One title, shown in the four places the product draws it. Typing changes all
 * four, which is the claim `entities-are-referenced-not-copied` acted out
 * rather than described.
 */
export function RenameSection({ p, locale }: { p: PortalCopy; locale: Locale }) {
  const [typed, setTyped] = useState<string | null>(null)
  const value = typed ?? p.entity.initial
  const name = value.trim() || p.entity.fallback

  return (
    <section id="concept" className="pt-wrap pt-section pt-split">
      <div>
        <h2 className="pt-display pt-h2">{p.entity.title}</h2>
        <p className="pt-lead mt-5">{p.entity.lead}</p>
        <label className="pt-field">
          <span>{p.entity.inputLabel}</span>
          <input value={value} maxLength={32} onChange={(e) => setTyped(e.target.value)} />
        </label>
      </div>

      <div className="pt-echo">
        <figure className="pt-echo-side">
          <div className="pt-mini">
            <div className="pt-mini-row" />
            <div className="pt-mini-row pt-mini-row-on">{name}</div>
            <div className="pt-mini-row" />
            <div className="pt-mini-row" />
          </div>
          <figcaption>{p.entity.sidebar}</figcaption>
        </figure>
        <figure>
          <div className="pt-mini pt-mini-board">
            <div className="pt-mini-card">
              <img src="/portal/art/sole.webp" alt="" width={600} height={750} loading="lazy" />
              <span>{name}</span>
            </div>
          </div>
          <figcaption>{p.entity.board}</figcaption>
        </figure>
        <figure>
          <div className="pt-mini" lang={locale}>
            <div className="pt-mini-doc-title">{name}</div>
            <div className="pt-mini-line" style={{ width: '92%' }} />
            <div className="pt-mini-line" style={{ width: '78%' }} />
            <div className="pt-mini-line" style={{ width: '85%' }} />
            <div className="pt-mini-line" style={{ width: '40%' }} />
          </div>
          <figcaption>{p.entity.doc}</figcaption>
        </figure>
        <figure>
          <div className="pt-mini pt-mini-graph">
            <svg viewBox="0 0 200 90" aria-hidden="true">
              <path d="M100 42 L34 20 M100 42 L170 26 M100 42 L52 76" />
              <circle cx="34" cy="20" r="7" fill="#14c88a" />
              <circle cx="170" cy="26" r="7" fill="#ffc21a" />
              <circle cx="52" cy="76" r="7" fill="#ff77bb" />
              <circle cx="100" cy="42" r="12" fill="#2b47ff" />
            </svg>
            <span>{name}</span>
          </div>
          <figcaption>{p.entity.graph}</figcaption>
        </figure>
      </div>
    </section>
  )
}

/** The size `npm run portal:shots` gives the panel's picture. */
const AI_PANEL = { width: 504, height: 672 }

/** The AI tools: where they run, what they cost, and what they still need. */
export function AiSection({ p, locale }: { p: PortalCopy; locale: Locale }) {
  const { ai } = p
  return (
    <section id="ai" className="pt-wrap pt-section">
      <h2 className="pt-display pt-h1 max-w-[16ch]">{ai.title}</h2>
      <p className="pt-lead mt-6 max-w-[62ch]">{ai.lead}</p>

      <div className="pt-ai">
        <figure>
          <img src={`/portal/${locale}/comfy.webp`} width={1920} height={1200} alt={ai.workflowShot} loading="lazy" decoding="async" />
          <figcaption>{ai.workflowCaption}</figcaption>
        </figure>
        <figure>
          <img src={`/portal/${locale}/ai-panel.webp`} width={AI_PANEL.width} height={AI_PANEL.height} alt={ai.panelShot} loading="lazy" decoding="async" />
          <figcaption>{ai.panelCaption}</figcaption>
        </figure>
      </div>

      <ul className="pt-trio">
        {ai.points.map((item) => (
          <li key={item.title}>
            <h3 className="pt-display">{item.title}</h3>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
      <p className="pt-small max-w-[78ch]">
        <strong>{p.surfaceLimitLabel}.</strong> {ai.limit}
      </p>
    </section>
  )
}

/** Where the work is kept and what leaves the device, in one place. */
export function YourWorkSection({ p }: { p: PortalCopy }) {
  return (
    <section id="local-first" className="pt-band pt-band-sun">
      <div className="pt-wrap pt-section">
        <h2 className="pt-display pt-h1">{p.localFirstTitle}</h2>
        <p className="pt-lead mt-6 max-w-[60ch]">{p.localFirstBody}</p>

        <ul className="pt-trio">
          {p.localFirstPoints.map((item) => (
            <li key={item.title}>
              <h3 className="pt-display">{item.title}</h3>
              <p>{item.body}</p>
            </li>
          ))}
        </ul>
        <p className="pt-small max-w-[70ch]">{p.localFirstCaveat}</p>

        <div className="pt-privacy">
          <div>
            <h3 className="pt-display pt-h3">{p.privacyQuestion}</h3>
            <p className="pt-display pt-h3 pt-answer">{p.privacyAnswer}</p>
          </div>
          <div>
            <ul className="m-0 list-none p-0">
              {p.privacyNos.map((item) => (
                <li key={item.title} className="pt-check">
                  <IcCheck size={18} aria-hidden />
                  <span>
                    <strong>{item.title}.</strong> {item.body}
                  </span>
                </li>
              ))}
            </ul>
            <p className="pt-small">{p.privacyBody}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

/** The program (47.5, 47.13): what it adds, what it cannot do yet, and an installer for each system. */
export function ProgramSection({ p }: { p: PortalCopy }) {
  const w = p.program
  return (
    <section id="program" className="pt-wrap pt-section">
      <div className="pt-split">
        <div>
          <h2 className="pt-display pt-h2">{w.title}</h2>
          <p className="pt-lead mt-5">{w.lead}</p>
        </div>
        <div>
          <div className="flex flex-wrap gap-3">
            <a className="pt-btn pt-btn-primary" href={WINDOWS_INSTALLER}>
              <IcDownload size={18} aria-hidden />
              {w.windows}
            </a>
            <a className="pt-btn pt-btn-primary" href={MAC_INSTALLER}>
              <IcDownload size={18} aria-hidden />
              {w.mac}
            </a>
          </div>
          <p className="pt-small mt-4! max-w-[52ch]">{w.needs}</p>
        </div>
      </div>
      <ul className="pt-trio">
        {w.points.map((item) => (
          <li key={item.title}>
            <h3 className="pt-display">{item.title}</h3>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
      <p className="pt-small max-w-[78ch]">
        <strong>{p.surfaceLimitLabel}.</strong> {w.limit}
      </p>
    </section>
  )
}

const POSTERS = ['eq', 'onde', 'cerchi'] as const
const PEER_COLOURS = ['#2b47ff', '#ff5a3c', '#7a2ee8']

export function TogetherSection({ p }: { p: PortalCopy }) {
  const vars: Array<[string, string]> = [
    [BACKEND_VARIABLES[0], p.collabVars.client],
    [BACKEND_VARIABLES[1], p.collabVars.backend],
    [BACKEND_VARIABLES[2], p.collabVars.livekit],
  ]
  return (
    <section id="collaboration" className="pt-wrap pt-section pt-split">
      <div className="pt-table" aria-hidden="true">
        {POSTERS.map((name) => (
          <img key={name} src={`/portal/art/${name}.webp`} alt="" width={600} height={750} loading="lazy" />
        ))}
        {p.peers.map((peer, i) => (
          <span key={peer} className={`pt-peer pt-peer-${i}`}>
            <svg width="18" height="20" viewBox="0 0 18 20">
              <path d="M1 1 L17 9 L9 11 L5 19 Z" fill={PEER_COLOURS[i]} stroke="#fff" strokeWidth="1.5" />
            </svg>
            <b style={{ background: PEER_COLOURS[i] }}>{peer}</b>
          </span>
        ))}
      </div>
      <div>
        <h2 className="pt-display pt-h2">{p.collabTitle}</h2>
        <p className="pt-lead mt-5">{p.collabBody}</p>
        <p className="pt-small">{p.collabNeeds}</p>
        <details className="pt-details">
          <summary>
            {p.collabDetails}
            <IcChevronDown size={14} aria-hidden />
          </summary>
          <p className="pt-small">{p.collabVarsLead}</p>
          <dl className="pt-vars">
            {vars.map(([name, what]) => (
              <div key={name}>
                <dt>
                  <code>{name}</code>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </section>
  )
}

/**
 * What the product does not do, in the open; the full claim ledger one click
 * below it, rendered from `PORTAL_CLAIMS` so it cannot drift.
 */
export function StatusSection({ p }: { p: PortalCopy }) {
  const features = PORTAL_CLAIMS.filter((c) => c.evidence === 'features')
  const limits = PORTAL_CLAIMS.filter((c) => c.evidence === 'limitations')
  const groups = [
    { label: p.statusShipped, ids: features.filter((c) => c.status === 'shipped') },
    { label: p.statusNeedsBackend, ids: features.filter((c) => c.status === 'needs-backend') },
    { label: p.limitsTitle, ids: limits },
  ]

  return (
    <section id="status" className="pt-band pt-band-mist">
      <div className="pt-wrap pt-section">
        <h2 className="pt-display pt-h2">{p.statusTitle}</h2>

        <div id="limitations" className="pt-split pt-split-top mt-10">
          <div>
            <h3 className="pt-subhead">{p.honestTitle}</h3>
            <a className="pt-textlink" href={`${REPO}/blob/main/docs/limitations.md`} target="_blank" rel="noreferrer">
              {p.honestMore}
            </a>
          </div>
          <ul className="pt-lines">
            {p.honestItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <details className="pt-details">
          <summary>
            {p.statusAll}
            <IcChevronDown size={14} aria-hidden />
          </summary>
          <div className="pt-ledger">
            {groups.map((g) => (
              <div key={g.label}>
                <h3 className="pt-subhead">{g.label}</h3>
                <ul className="pt-lines">
                  {g.ids.map(({ id }) => (
                    <li key={id}>{p.claimLabels[id] ?? id}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </div>
    </section>
  )
}

export function OpenSection({ p }: { p: PortalCopy }) {
  return (
    <section id="source" className="pt-wrap pt-section pt-split pt-split-top">
      <div>
        <h2 className="pt-display pt-h3">{p.priceTitle}</h2>
        <p className="pt-display pt-giant">{p.priceAnswer}</p>
        <p className="pt-small max-w-[52ch]">{p.priceBody}</p>
      </div>
      <div>
        <h2 className="pt-display pt-h3">{p.sourceTitle}</h2>
        <p className="pt-lead mt-4 mb-7">{p.sourceBody}</p>
        <a className="pt-btn pt-btn-line" href={REPO} target="_blank" rel="noreferrer">
          <IcGithub size={16} aria-hidden />
          {p.sourceCta}
        </a>
      </div>
    </section>
  )
}

export function FinalCta({
  p,
  onSignIn,
  onGuest,
}: {
  p: PortalCopy
  onSignIn: () => void
  onGuest: () => void
}) {
  return (
    <section className="pt-band pt-band-coral">
      <div className="pt-wrap pt-section text-center">
        <h2 className="pt-display pt-h1 mx-auto max-w-[14ch]">{p.finalTitle}</h2>
        <p className="pt-lead mx-auto mt-6 max-w-[48ch]">{p.finalLead}</p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <button type="button" className="pt-btn pt-btn-ink" aria-label={p.openFinalAria} data-way-in="guest" onClick={onGuest}>
            {p.openShort}
          </button>
          <button type="button" className="pt-btn pt-btn-line" aria-label={p.signInCardAria} data-way-in="sign-in" onClick={onSignIn}>
            {p.signIn}
          </button>
        </div>
      </div>
    </section>
  )
}
