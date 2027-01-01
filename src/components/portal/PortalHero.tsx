import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { Catalog, Locale } from '@/lib/i18n'
import { SHEET_FUNCTION_COUNT } from '@/lib/onboarding/sheetFunctionCount'
import { motionIsReduced } from './portalMotion'
import { MAC_INSTALLER, TOOLS, WINDOWS_INSTALLER, type ToolKey } from './portalTools'
import { IcDownload } from '@/components/Icons'

type PortalCopy = Catalog['portal']

/** How long one tool stays on stage while nobody is touching it. */
const DWELL_MS = 6000

export function Hero({
  p,
  onSignIn,
  onGuest,
}: {
  p: PortalCopy
  onSignIn: () => void
  onGuest: () => void
}) {
  return (
    <section className="pt-wrap pt-hero">
      <h1 className="pt-display pt-hero-title">{p.heroTitle}</h1>
      <div className="pt-hero-side">
        <p className="pt-lead">{p.heroLead}</p>
        <div className="flex flex-none flex-col gap-3">
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="pt-btn pt-btn-primary"
              aria-label={p.tryItAria}
              data-way-in="guest"
              onClick={onGuest}
            >
              {p.tryIt}
            </button>
            <button type="button" className="pt-btn pt-btn-line" data-way-in="sign-in" onClick={onSignIn}>
              {p.signIn}
            </button>
          </div>
          <p className="pt-small">{p.heroFoot}</p>
          <div className="flex flex-wrap gap-3">
            <a className="pt-btn pt-btn-line pt-btn-small" href={WINDOWS_INSTALLER}>
              <IcDownload size={16} aria-hidden />
              {p.program.windows}
            </a>
            <a className="pt-btn pt-btn-line pt-btn-small" href={MAC_INSTALLER}>
              <IcDownload size={16} aria-hidden />
              {p.program.mac}
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The eleven tools, shown as they are: a real screenshot each, on the colour
 * that tool takes. It pages through them by itself until a visitor picks one,
 * can be stopped, and does not move at all for someone who asked for less
 * motion.
 *
 * All eleven descriptions and all eleven screenshots are in the page at once, with ten
 * hidden: what is only written when a tab is pressed is something a search
 * engine never reads, because it presses nothing.
 */
export function ToolStage({ p, locale }: { p: PortalCopy; locale: Locale }) {
  const [active, setActive] = useState<ToolKey>('board')
  const [playing, setPlaying] = useState(() => !motionIsReduced())
  const [held, setHeld] = useState(false)
  /** A screenshot is fetched when first shown (a hidden lazy image never is), then kept for the cross-fade. */
  const [seen, setSeen] = useState<ToolKey[]>(['board'])
  const tabs = useRef<Array<HTMLButtonElement | null>>([])

  const at = TOOLS.findIndex((t) => t.key === active)
  const tool = TOOLS[at]
  const bodyOf = (key: ToolKey) =>
    key === 'sheet' ? p.surfaces.sheet.body(SHEET_FUNCTION_COUNT) : (p.surfaces[key].body as string)

  const show = (key: ToolKey) => {
    setActive(key)
    setSeen((list) => (list.includes(key) ? list : [...list, key]))
  }
  /** A choice made by hand ends the tour: the page does not take it back. */
  const choose = (key: ToolKey) => {
    setPlaying(false)
    show(key)
  }

  const running = playing && !held

  useEffect(() => {
    if (!running) return
    const timer = window.setTimeout(() => show(TOOLS[(at + 1) % TOOLS.length].key), DWELL_MS)
    return () => window.clearTimeout(timer)
  }, [running, at])

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const jump = event.key === 'Home' ? 0 : event.key === 'End' ? TOOLS.length - 1 : null
    if (!step && jump === null) return
    event.preventDefault()
    const next = jump ?? (at + step + TOOLS.length) % TOOLS.length
    choose(TOOLS[next].key)
    tabs.current[next]?.focus()
  }

  return (
    <section id="surfaces" className="pt-stage-outer" aria-labelledby="pt-surfaces-title">
      <div
        className="pt-stage"
        style={{ '--field': tool.field, '--on-field': tool.ink } as CSSProperties}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        <div className="pt-wrap">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 id="pt-surfaces-title" className="pt-stage-title">
              {p.surfacesTitle}
            </h2>
            <button
              type="button"
              className="pt-chip"
              onClick={() => setPlaying((v) => !v)}
              aria-pressed={!playing}
            >
              <span aria-hidden className={playing ? 'pt-glyph-pause' : 'pt-glyph-play'} />
              {playing ? p.pauseTour : p.playTour}
            </button>
          </div>

          <div
            role="tablist"
            aria-label={p.surfacesPick}
            onKeyDown={onTabKey}
            className="pt-tabs"
          >
            {TOOLS.map(({ key, Icon }, i) => (
              <button
                key={key}
                ref={(el) => {
                  tabs.current[i] = el
                }}
                type="button"
                role="tab"
                id={`pt-tab-${key}`}
                aria-selected={key === active}
                aria-controls={`pt-panel-${key}`}
                tabIndex={key === active ? 0 : -1}
                className="pt-tab"
                onClick={() => choose(key)}
              >
                <span aria-hidden className="flex">
                  <Icon size={16} />
                </span>
                {p.surfaces[key].name}
                {key === active && playing && (
                  <span
                    aria-hidden
                    className="pt-tab-timer"
                    style={{
                      animationDuration: `${DWELL_MS}ms`,
                      animationPlayState: held ? 'paused' : 'running',
                    }}
                  />
                )}
              </button>
            ))}
          </div>

          <div className="pt-shot">
            {TOOLS.map(({ key }) => (
              <img
                key={key}
                src={`/portal/${locale}/${key}.webp`}
                width={1920}
                height={1200}
                alt={p.surfaces[key].shot}
                hidden={!seen.includes(key)}
                aria-hidden={key === active ? undefined : true}
                data-on={key === active}
                loading="lazy"
                decoding="async"
              />
            ))}
          </div>

          {TOOLS.map(({ key }) => (
            <div
              key={key}
              role="tabpanel"
              id={`pt-panel-${key}`}
              aria-labelledby={`pt-tab-${key}`}
              hidden={key !== active}
            >
              <div className="pt-caption">
                <h3 className="pt-display pt-caption-tag">{p.surfaces[key].tag}</h3>
                <div>
                  <p className="pt-caption-body">{bodyOf(key)}</p>
                  <p className="pt-caption-limit">
                    <strong>{p.surfaceLimitLabel}</strong>
                    <span>{p.surfaces[key].limit}</span>
                  </p>
                </div>
              </div>
            </div>
          ))}

          <p className="pt-stage-note">{p.surfacesShots}</p>
        </div>
      </div>
    </section>
  )
}
