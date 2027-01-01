import { lazy, Suspense, useEffect, useRef } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useModal } from '@/lib/ui/focusTrap'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import { SETTINGS_SECTIONS, type SettingsSection } from '@/lib/settings/sections'
import { desktopCopy } from '@/desktop/desktopMessages'
import { SettingsPanel } from './panels'
import {
  IcCloud,
  IcCode,
  IcEdit,
  IcKey,
  IcLink,
  IcMessage,
  IcSettings,
  IcShield,
  IcSparkles,
  IcSun,
  IcUser,
  IcX,
} from '@/components/Icons'

/**
 * Settings (Phase 14.1) — a screen with lateral navigation, not one long
 * modal, and not a third surface either: it opens OVER whichever surface you
 * were on and `?s=<section>` rides alongside the surface params, so closing it
 * puts you back exactly where you were and a link can point at the panel that
 * fixes the problem instead of at "settings, go find it".
 *
 * ProfileMenu is absorbed here rather than duplicated: identity, the connected
 * services, sync and language live in the section each belongs to, and the
 * menu keeps only the identity header and the way in.
 */

/**
 * The Lattice AI guide beside the AI and the key sections. Lazy for the reason
 * the sections themselves are: this screen mounts on every page load and the
 * guide is drawn for two of its sections.
 */
const AiGuide = lazy(() => import('@/components/ai/AiGuide'))

const ICON: Record<SettingsSection, typeof IcUser> = {
  account: IcUser,
  profile: IcEdit,
  appearance: IcSun,
  notifications: IcMessage,
  security: IcShield,
  connections: IcLink,
  ai: IcSparkles,
  keys: IcKey,
  storage: IcCloud,
  program: IcSettings,
  developer: IcCode,
}

export function SettingsScreen() {
  const section = useStore((s) => s.settingsSection)
  const openSettings = useStore((s) => s.openSettings)
  const closeSettings = useStore((s) => s.closeSettings)
  const t = useI18n()
  const tier = useViewportTier()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const isOpen = section !== null
  const program = __DESKTOP__ ? desktopCopy() : null
  const label = (s: SettingsSection) => (s === 'program' ? (program?.section ?? '') : t.settings.sections[s])

  // Focus enters on the heading, stays inside while settings are open — Tab
  // walked on into the page underneath — and goes back to what opened them.
  // Escape closes them, unless a dialog opened above has the key.
  useModal({ open: isOpen, surface, initial: headingRef, onClose: closeSettings })

  // on a narrow window the sections are a strip that scrolls: keep the open one in it
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    navRef.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }, [section, tier])

  // Switching panel does NOT move focus (that would evict a keyboard user from
  // the navigation they are still using), so the change is announced instead.
  useEffect(() => {
    if (section) announce(label(section))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section])

  if (!section) return null

  const sideways = tier === 'full' || tier === 'compact'

  return (
    <div
      ref={surface}
      data-look="page"
      className="st anim-fade fixed inset-0 z-[60] flex flex-col bg-bg"
      role="dialog"
      aria-modal="true"
      aria-label={t.settings.title}
    >
      <button className="icon-btn st-close" aria-label={t.settings.close} title={t.settings.close} onClick={closeSettings}>
        <IcX size={16} />
      </button>

      <div className={`flex min-h-0 flex-1 ${sideways ? 'flex-row' : 'flex-col'}`}>
        <nav
          ref={navRef}
          aria-label={t.settings.navLabel}
          className={
            sideways
              ? 'dh-nav flex w-64 flex-none flex-col gap-0.5 overflow-y-auto px-3 pt-6 pb-4'
              : 'dh-nav flex flex-none gap-1 overflow-x-auto py-2.5 pr-14 pl-3'
          }
        >
          {sideways && <p className="st-name">{t.settings.title}</p>}
          {SETTINGS_SECTIONS.map((key) => {
            const Icon = ICON[key]
            const active = key === section
            return (
              <button
                key={key}
                aria-current={active ? 'page' : undefined}
                onClick={() => openSettings(key)}
                className={`dh-place ${sideways ? '' : 'st-tab'}`}
              >
                <Icon size={16} />
                {label(key)}
              </button>
            )
          })}
        </nav>

        {/* a second column of reading, only where there is room for one */}
        {(section === 'ai' || section === 'keys') && sideways && (
          <Suspense fallback={null}>
            <AiGuide section={section} />
          </Suspense>
        )}

        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="st-main">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="dh-title outline-none"
            >
              {label(section)}
            </h2>
            <p className="dh-lead mb-8">{section === 'program' ? program?.intro : t.settings.intro[section]}</p>
            <SettingsPanel section={section} />
          </div>
        </div>
      </div>
    </div>
  )
}
