import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAccount } from '@/lib/auth/AccountProvider'
import { accountProviders, authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import { useSessionProblem } from '@/lib/auth/useSessionProblem'
import type { ServiceAction, ServiceId } from '@/lib/settings/connections'
import { useConnections } from '@/lib/settings/useConnections'
import { useSetupItems } from '@/lib/onboarding/useSetupItems'
import { useAdminSession } from '@/lib/admin/useAdminSession'
import { initialsOf, MAX_DISPLAY_NAME } from '@/lib/auth/profile'
import { displayAddress } from '@/lib/auth/addressAlias'
import { AvatarError, avatarDataUrlFrom } from '@/lib/auth/avatar'
import { announce } from '@/lib/a11y/announcer'
import { useSyncStore } from '@/lib/sync/syncStore'
import { syncEngine } from '@/lib/sync/SyncEngine'
import { githubProvider } from '@/lib/github/GithubCodeProvider'
import { useCollabStore } from '@/lib/collab/collabStore'
import { NOTIFICATION_EVENTS } from '@/lib/collab/notificationPrefs'
import {
  foreignGrants,
  grantAddresses,
  revokeForeignAccess,
} from '@/lib/collab/revokeSharing'
import { useStore } from '@/store/useStore'
import { TOURED_SURFACES, useOnboardingStore } from '@/store/onboardingStore'
import { onboardingTravels, resetOnboarding } from '@/lib/onboarding/onboardingSync'
import { useUiStore } from '@/store/useUiStore'
import { useI18n, useLocale, useTimeAgo } from '@/lib/i18n'
import { forgetThisDevice } from '@/lib/storage/forgetDevice'
import { vaultSeal } from '@/lib/storage/seal/session'
import { formatBytes } from '@/lib/media'
import { useStorageEstimate } from '@/lib/storage/useStorageEstimate'
import { usageSegments, vaultUsage, type UsageSegmentKey } from '@/lib/storage/vaultUsage'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { toast } from '@/components/ui/Toaster'
import { setThemeAnimated } from '@/lib/theme/animateTheme'
import { resolveTheme } from '@/lib/theme/appearance'
import type {
  ContrastPreference,
  DensityPreference,
  MotionPreference,
  ThemePreference,
  UiScalePreference,
} from '@/lib/theme/appearance'
import { env } from '@/lib/env'
import type { Account, AuthProviderId, Locale, UsageType } from '@/types/model'
import type { SettingsSection } from '@/lib/settings/sections'
import { BuildIdentity } from './BuildIdentity'
import {
  IcCheck,
  IcCloud,
  IcDrive,
  IcAlert,
  IcGithub,
  IcKeyboard,
  IcLock,
  IcLogOut,
  IcMic,
  IcRefresh,
  IcSparkles,
  IcTrash,
  IcUpload,
  IcUser,
  IcUsers,
  IcX,
} from '@/components/Icons'

/**
 * The settings panels (Phase 14.1).
 *
 * 14.1 is the shell, so what lands here is what ProfileMenu already held —
 * identity, the two connected services, sync and language — moved into the
 * section it belongs to rather than copied. Everything else says what will
 * live there and what it waits on: a panel that promises nothing is honest,
 * a panel that shows an empty control is not.
 */

/* ---------------- shared blocks ---------------- */

export function Card({
  title,
  body,
  children,
}: {
  title?: string
  body?: string
  children?: ReactNode
}) {
  return (
    <div className="st-card" data-split={(title && children) ? '' : undefined}>
      {(title || body) && (
        <div className="st-about">
          {title && <div className="st-card-title">{title}</div>}
          {body && <p className="st-card-body">{body}</p>}
        </div>
      )}
      {children && <div className="min-w-0">{children}</div>}
    </div>
  )
}

/**
 * A section that is not built yet. Dashed rather than solid, and it names the
 * phase that fills it — "coming soon" is a promise nobody is holding.
 */
export function Pending({ children }: { children: ReactNode }) {
  return (
    <div className="st-pending">
      {children}
    </div>
  )
}

/**
 * A row of mutually exclusive options. One component so every preference in
 * this screen looks and announces the same way — `aria-pressed` carries the
 * state, and the label is never colour alone.
 */
export function Choice<T extends string>({
  value,
  options,
  onPick,
}: {
  value: T | undefined
  options: { value: T; label: string }[]
  onPick: (value: T, event: React.MouseEvent) => void
}) {
  return (
    <div className="st-choices">
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={value === o.value}
          className="st-choice"
          onClick={(e) => onPick(o.value, e)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function LinkButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      className="st-link"
      onClick={onClick}
    >
      {label}
    </button>
  )
}

/* ---------------- account ---------------- */

/** Avatar with the initials fallback every surface should agree on. */
function Avatar({ account, size }: { account: Account; size: number }) {
  return (
    <span
      className="flex flex-none items-center justify-center overflow-hidden rounded-full border border-bord bg-panel2 font-semibold text-muted"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {account.avatarUrl ? (
        <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        initialsOf(account.name)
      )}
    </span>
  )
}

/**
 * How THIS account signs in (#781, #786). `authKind` is the build's auth
 * client — `'google'` on every deployment with a Google client id — so it
 * cannot tell a Google account from one that signs in with an e-mail code;
 * the account's own providers can.
 */
function signInMethodOf(
  account: Account | null,
  authKind: string,
): 'google' | 'email' | 'local' | null {
  if (!account) return null
  const providers = accountProviders(account)
  if (authKind === 'google' && providers.includes('google')) return 'google'
  if (providers.includes('email')) return 'email'
  return 'local'
}

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="border-b border-bord py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-[11px] text-muted">{label}</span>
        <span className="min-w-0 flex-1 text-[12.5px] break-words">{value}</span>
      </div>
      {hint && <p className="mt-1 text-[10.5px] text-muted">{hint}</p>}
    </div>
  )
}

function AccountPanel() {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const { account, authKind, signIn, signOut } = useAccount()

  if (!account) {
    return (
      <Card title={t.settings.notSignedIn} body={t.settings.notSignedInBody}>
        <button className="btn" onClick={() => void signIn()}>
          <IcUser size={13} /> {t.profile.signIn}
        </button>
      </Card>
    )
  }

  const METHOD: Record<AuthProviderId, string> = {
    google: t.settings.account.methodGoogle,
    github: t.settings.account.methodGithub,
    mock: t.settings.account.methodLocal,
    email: t.settings.account.methodEmail,
  }

  return (
    <>
      <Card>
        <div className="flex items-center gap-3">
          <Avatar account={account} size={64} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[20px] font-extrabold">{account.name}</div>
            <div className="truncate text-[11.5px] text-muted">{displayAddress(account.email)}</div>
            {authKind === 'mock' && (
              <div className="mt-1 inline-block dh-state">
                {t.profile.localOnlyAccount}
              </div>
            )}
          </div>
          <button className="btn" onClick={() => void signOut()}>
            <IcLogOut size={12} /> {t.profile.signOut}
          </button>
        </div>
      </Card>

      <Card>
        <Field
          label={t.settings.account.emailLabel}
          value={displayAddress(account.email) || '—'}
          hint={
            // what the ACCOUNT signed in with, not what the build supports (#786)
            signInMethodOf(account, authKind) === 'google'
              ? t.settings.account.emailFromGoogle
              : signInMethodOf(account, authKind) === 'email'
                ? t.settings.account.emailFromCode
                : t.settings.account.emailLocal
          }
        />
        <Field
          label={t.settings.account.methods}
          value={account.providers.map((p) => METHOD[p]).join(' · ')}
        />
        <Field
          label={t.settings.account.idLabel}
          value={account.id}
          hint={t.settings.account.idHint}
        />
        <Field label={t.settings.account.created} value={timeAgo(account.createdAt)} />
      </Card>

      <SessionProblemCard />

      <FirstRunCard />

      <Pending>{t.settings.pending.accountMore}</Pending>
    </>
  )
}

/**
 * First run (23.8) — what this account has already been shown, and the way
 * back to it.
 *
 * It lives in the account panel rather than in a section of its own because
 * that is what it is about: not this browser, not this theme, but what this
 * *account* has been through. Three things, and the middle one is the reason
 * the issue exists:
 *
 *  - **the ledger.** Every first-run element with its end condition, so
 *    "is onboarding over?" is one question with one answer instead of five
 *    flags nobody can see.
 *  - **whether it travels.** With a server session it follows the account, and
 *    a second device is not onboarded again. Without one it is this browser's
 *    record, and the panel says so in those words rather than implying a
 *    reach the deployment does not have.
 *  - **the reset.** For a genuinely new person on somebody else's machine, and
 *    for anyone who wants a second look. It restores the whole first run —
 *    including the starter-project offer.
 */
function FirstRunCard() {
  const t = useI18n()
  const o = t.onboarding
  const toured = useOnboardingStore((s) => s.toured)
  const tourDismissed = useOnboardingStore((s) => s.tourDismissed)
  const starter = useOnboardingStore((s) => s.starter)
  const setup = useOnboardingStore((s) => s.setup)
  const landing = useOnboardingStore((s) => s.landing)
  const pathStatus = useOnboardingStore((s) => s.pathStatus)
  const openGuide = useUiStore((s) => s.openGuide)
  const setLanding = useOnboardingStore((s) => s.setLanding)

  const tourState = tourDismissed
    ? o.state.dismissed
    : toured.length >= TOURED_SURFACES.length
      ? o.state.done
      : toured.length > 0
        ? o.state.seen
        : o.state.pending
  const starterState =
    starter === 'pending'
      ? o.state.pending
      : starter === 'declined'
        ? o.state.declined
        : starter === 'deleted'
          ? o.state.done
          : o.state.seen
  const setupState =
    setup === 'pending'
      ? o.state.pending
      : setup === 'dismissed'
        ? o.state.dismissed
        : o.state.done

  const pathState =
    pathStatus === 'done'
      ? o.state.done
      : pathStatus === 'skipped'
        ? o.state.skipped
        : o.state.pending

  return (
    <Card title={o.title} body={o.intro}>
      <Field label={o.shown.path} value={pathState} />
      <Field label={o.shown.tour} value={tourState} />
      <Field label={o.shown.starter} value={starterState} />
      <Field label={o.shown.setup} value={setupState} />

      <div className="mt-3 border-t border-bord pt-3">
        <div className="mb-1.5 text-[11px] text-muted">{o.landingTitle}</div>
        <Choice
          value={landing}
          options={[
            { value: 'home' as const, label: o.landing.home },
            { value: 'last-project' as const, label: o.landing.lastProject },
          ]}
          onPick={(value) => setLanding(value)}
        />
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
          {landing === 'home' ? o.landing.homeHint : o.landing.lastProjectHint}
        </p>
        <p className="mt-1 text-[10.5px] leading-relaxed text-muted">{o.landingHint}</p>
      </div>

      <div className="mt-3 border-t border-bord pt-3">
        <button
          className="btn mr-2"
          // the guide sits above Settings (z-70 over z-60), so closing it
          // lands back here
          onClick={() => openGuide('hub')}
        >
          {o.openGuide}
        </button>
        <button
          className="btn"
          onClick={() => {
            void resetOnboarding()
            announce(o.resetDone)
          }}
        >
          <IcRefresh size={12} /> {o.reset}
        </button>
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{o.resetHint}</p>
        {/* what the record can and cannot follow, said rather than implied */}
        <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
          {onboardingTravels() ? o.syncOn : o.syncOff}
        </p>
      </div>
    </Card>
  )
}

/**
 * The server never issued a session, and this is where it says so.
 *
 * Renders nothing in the two cases that are not problems: a live session,
 * and a deployment with no database — the second is a supported
 * configuration and telling a local-first user about it would be noise about
 * a backend they never asked for.
 *
 * The server's own sentence is shown rather than paraphrased. The 503 for a
 * missing `GOOGLE_CLIENT_ID` names the variable an operator has to set, and
 * a friendlier version of it would be a sentence that sounds better and
 * helps less.
 */
function SessionProblemCard() {
  const t = useI18n()
  const { problem, detail } = useSessionProblem()
  const [busy, setBusy] = useState(false)

  if (problem === 'none' || problem === 'no-database') return null

  /**
   * The confirmation is a toast and an announcement, not a line inside this
   * card — because a successful retry UNMOUNTS the card. Putting the good
   * news inside the thing whose disappearance is the good news means nobody
   * ever reads it.
   */
  const retry = async () => {
    setBusy(true)
    const info = await sessionClient.ensureEstablished(() => authService.getAccessToken())
    setBusy(false)
    if (!info) return
    announce(t.settings.account.session.fixed)
    toast.success(t.settings.account.session.fixed)
  }

  return (
    <Card>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <IcAlert size={13} className="flex-none text-warn" />
          <span className="text-[12.5px] font-semibold text-ink">
            {t.settings.account.session.title}
          </span>
        </div>
        <p className="text-[11.5px] text-muted">
          {problem === 'unreachable'
            ? t.settings.account.session.unreachable
            : t.settings.account.session.refused}
        </p>
        {detail && (
          <p className="text-[11px] text-muted">
            {t.settings.account.session.detail(detail)}
          </p>
        )}
        <p className="text-[11px] text-muted">{t.settings.account.session.signOutHint}</p>
        <div>
          <button className="btn" onClick={() => void retry()} disabled={busy}>
            {busy ? t.settings.account.session.retrying : t.settings.account.session.retry}
          </button>
        </div>
      </div>
    </Card>
  )
}

function ProfilePanel() {
  const t = useI18n()
  const { account, updateProfile } = useAccount()
  const openSettings = useStore((s) => s.openSettings)
  const fileRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(account?.name ?? '')
  const [error, setError] = useState<string | null>(null)

  // the field follows the account when it changes elsewhere (a fresh sign-in,
  // another tab) but never fights the user mid-edit
  useEffect(() => setDraft(account?.name ?? ''), [account?.name])

  if (!account) {
    return <Pending>{t.settings.pending.profileSignedOut}</Pending>
  }

  const providerName = account.providerProfile?.name
  const commitName = () => {
    if (draft === account.name) return
    updateProfile({ name: draft })
    announce(t.settings.profile.saved)
  }

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      updateProfile({ avatarUrl: await avatarDataUrlFrom(file) })
      announce(t.settings.profile.saved)
    } catch (err) {
      const reason = err instanceof AvatarError ? err.message : 'undecodable'
      setError(
        t.settings.profile.avatarError[reason as keyof typeof t.settings.profile.avatarError] ??
          t.settings.profile.avatarError.undecodable,
      )
    }
  }

  const usageOptions: { value: UsageType; label: string }[] = [
    { value: 'personal', label: t.settings.profile.usagePersonal },
    { value: 'work', label: t.settings.profile.usageWork },
    { value: 'education', label: t.settings.profile.usageEducation },
  ]

  return (
    <>
      <Card title={t.settings.profile.avatar} body={t.settings.profile.avatarHint}>
        <div className="flex flex-wrap items-center gap-3">
          <Avatar account={account} size={56} />
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <IcUpload size={12} /> {t.settings.profile.upload}
          </button>
          {account.avatarOverridden && (
            <button className="btn" onClick={() => updateProfile({ avatarUrl: null })}>
              {t.settings.profile.remove}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void pickAvatar(e.target.files?.[0])
              e.target.value = '' // picking the same file twice must still fire
            }}
          />
        </div>
        {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}
      </Card>

      <Card title={t.settings.profile.displayName} body={t.settings.profile.displayNameHint}>
        <input
          className="field w-full"
          value={draft}
          maxLength={MAX_DISPLAY_NAME}
          aria-label={t.settings.profile.displayName}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setDraft(account.name)
          }}
        />
        {account.nameOverridden && providerName && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-muted">
            {t.settings.profile.providerSays(providerName)}
            <LinkButton
              label={t.settings.profile.reset}
              onClick={() => {
                updateProfile({ name: '' })
                announce(t.settings.profile.saved)
              }}
            />
          </p>
        )}
      </Card>

      <Card title={t.settings.profile.usage} body={t.settings.profile.usageHint}>
        <Choice<UsageType>
          value={account.usageType}
          onPick={(usageType) => updateProfile({ usageType })}
          options={usageOptions}
        />
      </Card>

      <Card body={t.settings.profile.languageAt}>
        <LinkButton
          label={t.settings.profile.goAppearance}
          onClick={() => openSettings('appearance')}
        />
      </Card>
    </>
  )
}

/* ---------------- appearance ---------------- */

function AppearancePanel() {
  const t = useI18n()
  const a = t.settings.appearance
  const theme = useStore((s) => s.theme)
  const setTheme = useStore((s) => s.setTheme)
  const appearance = useStore((s) => s.appearance)
  const setAppearance = useStore((s) => s.setAppearance)
  const locale = useLocale()
  const setLocale = useStore((s) => s.setLocale)

  /**
   * A theme choice is two things: the preference, and the paint. Both run
   * through the reveal — including "System", which resolves the OS answer
   * here so following the system still looks like a decision, not a flicker.
   */
  const pickTheme = (value: ThemePreference, e: React.MouseEvent) => {
    const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
    const next = resolveTheme(value, systemDark)
    if (next !== theme) {
      setThemeAnimated(next, setTheme, { x: e.clientX, y: e.clientY })
    }
    setAppearance({ theme: value })
  }

  return (
    <>
      <Card title={t.settings.theme} body={a.themeHint}>
        <Choice<ThemePreference>
          value={appearance.theme}
          onPick={pickTheme}
          options={[
            { value: 'system', label: a.system },
            { value: 'light', label: t.settings.themeLight },
            { value: 'dark', label: t.settings.themeDark },
          ]}
        />
      </Card>

      <Card title={a.contrast} body={a.contrastHint}>
        <Choice<ContrastPreference>
          value={appearance.contrast}
          onPick={(contrast) => setAppearance({ contrast })}
          options={[
            { value: 'normal', label: a.contrastNormal },
            { value: 'high', label: a.contrastHigh },
          ]}
        />
      </Card>

      <Card title={a.density} body={a.densityHint}>
        <Choice<DensityPreference>
          value={appearance.density}
          onPick={(density) => setAppearance({ density })}
          options={[
            { value: 'comfortable', label: a.densityComfortable },
            { value: 'compact', label: a.densityCompact },
          ]}
        />
      </Card>

      <Card title={a.size} body={a.sizeHint}>
        <Choice<UiScalePreference>
          value={appearance.uiScale}
          onPick={(uiScale) => setAppearance({ uiScale })}
          options={[
            { value: 'small', label: a.sizeSmall },
            { value: 'default', label: a.sizeDefault },
            { value: 'large', label: a.sizeLarge },
          ]}
        />
      </Card>

      <Card title={a.motion} body={a.motionHint}>
        <Choice<MotionPreference>
          value={appearance.motion}
          onPick={(motion) => setAppearance({ motion })}
          options={[
            { value: 'system', label: a.system },
            { value: 'reduce', label: a.motionReduce },
          ]}
        />
      </Card>

      <Card title={t.profile.language}>
        <Choice<Locale>
          value={locale}
          onPick={(value) => setLocale(value)}
          options={[
            { value: 'en', label: t.profile.english },
            { value: 'it', label: t.profile.italian },
          ]}
        />
      </Card>
    </>
  )
}

/* ---------------- connected apps ---------------- */

/**
 * The AI section's own panel.
 *
 * Lazy for the same reason the AI panel over the workspace is: the settings
 * screen is mounted on every page load, and eight other sections do not need
 * the AI seam's strings, cost tables and job model in order to render.
 */
const AiSettings = lazy(() => import('@/components/ai/AiSettings'))
const ApiKeys = lazy(() => import('@/components/ai/ApiKeys'))

const ProgramPanel = __DESKTOP__ ? lazy(() => import('@/desktop/ProgramPanel')) : null
const EncryptionCard = lazy(() => import('./EncryptionCard'))
const AccessTokens = lazy(() => import('./AccessTokens'))
const KeptByBrowser = lazy(() => import('./KeptByBrowser'))

const SERVICE_ICON: Record<ServiceId, typeof IcDrive> = {
  drive: IcDrive,
  github: IcGithub,
  realtime: IcUsers,
  livekit: IcMic,
  conversion: IcRefresh,
  ai: IcSparkles,
}

/**
 * The three answers the interface has been collapsing into one. Signed in with
 * Google says who you are; a connected folder says where files may go; a
 * running sync says whether they are going there now. Three rows, because a
 * single "connected" badge has been answering for all three.
 */
function IdentityFacts() {
  const t = useI18n()
  const c = t.settings.connections
  const timeAgo = useTimeAgo()
  const { account, authKind } = useAccount()
  const sync = useSyncStore()
  const driveConnected = authKind === 'google' && sync.provider === 'google-drive'
  const method = signInMethodOf(account, authKind)

  const facts: { key: string; label: string; value: string; ok: boolean }[] = [
    {
      key: 'identity',
      label: c.identity,
      // an e-mail account is not a Google one, whatever the build supports (#781)
      value: !account
        ? c.identityNone
        : method === 'google'
          ? c.identityGoogle(displayAddress(account.email))
          : method === 'email'
            ? c.identityEmail(displayAddress(account.email))
            : c.identityLocal,
      ok: !!account,
    },
    {
      key: 'storage',
      label: c.storage,
      value: driveConnected ? c.storageDrive(env.driveAppFolder) : c.storageLocal,
      ok: driveConnected,
    },
    {
      key: 'sync',
      label: c.sync,
      value: !driveConnected
        ? c.syncOff
        : sync.status === 'error'
          ? (sync.error ?? t.profile.status.error)
          : t.profile.lastSync(timeAgo(sync.lastSyncAt), sync.pendingChanges),
      ok: driveConnected && sync.status !== 'error',
    },
  ]

  return (
    <Card title={c.factsTitle} body={c.factsBody}>
      {facts.map((f) => (
        <div key={f.key} className="flex flex-wrap items-baseline gap-x-3 border-b border-bord py-2 last:border-b-0">
          <span className="w-28 flex-none text-[11px] text-muted">{f.label}</span>
          <span className="min-w-0 flex-1 text-[12.5px]">{f.value}</span>
          <span
            className="dh-state" data-tone={f.ok ? 'good' : undefined}
          >
            {f.ok ? <IcCheck size={11} /> : <IcX size={11} />}
            {f.ok ? c.on : c.offLabel}
          </span>
        </div>
      ))}
    </Card>
  )
}

function ConnectionsPanel() {
  const t = useI18n()
  const c = t.settings.connections
  const openSettings = useStore((s) => s.openSettings)
  const setDriveDialogOpen = useUiStore((s) => s.setDriveDialogOpen)
  const setGithubDialogOpen = useUiStore((s) => s.setGithubDialogOpen)
  const [, force] = useState(0)
  const githubUser = githubProvider.getCachedUser()

  // one derivation, shared with the set-up surface (23.7): two readers
  // assembling these inputs by hand is how they end up disagreeing
  const services = useConnections()

  // 23.7: what is not wanted is a decision, and this is where it is made. A
  // service somebody declined stops counting on Home and can be reconsidered.
  const setup = useSetupItems()
  const toggleSkip = useOnboardingStore((s) => s.toggleSetupSkip)
  const closeSettings = useStore((s) => s.closeSettings)
  const setShareDialogOpen = useUiStore((s) => s.setShareDialogOpen)
  const people = setup.find((i) => i.id === 'collaborators')
  const skipButton = (item: (typeof setup)[number] | undefined) =>
    item?.skippable && item.state !== 'connected' && item.state !== 'unconfigured' ? (
      <LinkButton
        label={item.state === 'skipped' ? t.setup.unskip : t.setup.skip}
        onClick={() => toggleSkip(item.id)}
      />
    ) : null

  // the name of a build variable is for whoever builds or runs this
  // installation; to anybody else it is a word they can do nothing with
  const { isAdmin } = useAdminSession()
  const namesVariables = isAdmin || import.meta.env.DEV

  const act = (id: ServiceId, action: ServiceAction) => {
    if (id === 'drive') {
      // disconnecting revokes the Google token as well as dropping it, which
      // is the only revocation this build can actually perform
      if (action === 'disconnect') void authService.disconnectDrive().then(() => force((n) => n + 1))
      else setDriveDialogOpen(true)
      return
    }
    if (id === 'github') {
      if (action === 'disconnect') {
        githubProvider.disconnect()
        force((n) => n + 1)
      } else setGithubDialogOpen(true)
    }
  }

  return (
    <>
      <IdentityFacts />

      <Card title={c.servicesTitle} body={t.setup.floor}>
        {services.map((s) => {
          const item = setup.find((i) => i.id === s.id)
          const Icon = SERVICE_ICON[s.id]
          const connected = s.state === 'connected'
          return (
            <div key={s.id} className="border-b border-bord py-2.5 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">
                  <Icon size={14} />
                </span>
                <span className="text-[12.5px] font-medium">{c.services[s.id]}</span>
                <span
                  className="dh-state" data-tone={connected ? 'good' : undefined}
                >
                  {connected ? <IcCheck size={11} /> : <IcX size={11} />}
                  {item?.state === 'skipped' ? t.setup.stateLabel.skipped : c.states[s.state]}
                </span>
                <span className="flex-1" />
                {skipButton(item)}
                {s.action !== 'none' && (
                  <LinkButton
                    label={s.action === 'disconnect' ? c.disconnect : c.connect}
                    onClick={() => act(s.id, s.action)}
                  />
                )}
              </div>
              {/* what it gets is the part a connection screen usually leaves out */}
              <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                {c.gets[s.id]}
                {s.id === 'github' && githubUser ? ` — ${githubUser.login}` : ''}
              </p>
              {namesVariables && s.state === 'unconfigured' && s.configuredBy && (
                <p className="mt-1 text-[10.5px] text-muted">
                  {c.configuredBy(s.configuredBy)}
                </p>
              )}
              {s.state === 'blocked' && (
                <p className="mt-1 text-[10.5px] text-muted">{c.blocked}</p>
              )}
              {/* The row answers what this DEPLOYMENT talks to. Whose key
                  pays, which engine runs it and what may be done with the
                  result are a section of their own — this points at it rather
                  than unfolding it inside a row. */}
              {s.id === 'ai' && (
                <div className="mt-1">
                  <LinkButton label={t.ai.openAiSettings} onClick={() => openSettings('ai')} />
                </div>
              )}
            </div>
          )
        })}
      </Card>

      {people && (
        <Card title={t.setup.collaborators.title} body={t.setup.collaborators.body}>
          <p className="text-[11.5px] leading-relaxed text-muted">{t.setup.collaborators.needsDelivery}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {people.state !== 'skipped' && (
              <LinkButton
                label={t.setup.collaborators.action}
                onClick={() => {
                  closeSettings()
                  setShareDialogOpen(true)
                }}
              />
            )}
            {skipButton(people)}
          </div>
        </Card>
      )}
    </>
  )
}

/* ---------------- security ---------------- */

/**
 * Everyone who holds access to something in this vault, and the one control
 * that takes it back in bulk.
 *
 * It lists before it revokes, because "who can reach my projects" is a
 * question the Share dialog can only answer one project at a time — and the
 * vaults that need this are precisely the ones with grants in projects the
 * user has not opened in months. The addresses are shown; the button is the
 * second half of the same card, not a separate leap of faith.
 */
/**
 * What Lattice counts (23.10), and the two controls over it.
 *
 * The decision this panel implements is in `docs/privacy.md`, and the reasoning
 * is the artefact: a product whose pitch is that the work stays on the machine
 * cannot bolt a telemetry pipeline onto the first screen a visitor sees and
 * keep the sentence the portal prints two screens earlier. So the counters are
 * local, they are seven integers, and they are listed here rather than
 * described — a visible, clearable list is a stronger privacy position than an
 * absence nobody can inspect.
 *
 * Turning it off stops the increments rather than hiding them, and nothing in
 * the product branches on a counter, so it changes nothing else.
 */
function CountersCard() {
  const t = useI18n().privacy
  const counting = useOnboardingStore((s) => s.counting)
  const counters = useOnboardingStore((s) => s.counters)
  const setCounting = useOnboardingStore((s) => s.setCounting)
  const clearCounters = useOnboardingStore((s) => s.clearCounters)
  const toured = useOnboardingStore((s) => s.toured)

  return (
    <Card title={t.title} body={t.intro}>
      <p className="mb-2 text-[11.5px] leading-relaxed text-muted">{t.localOnly}</p>
      <div className="mb-1 text-[12px] font-semibold text-muted">
        {t.seeIt}
      </div>
      <Field label={t.events.portalSeen} value={String(counters.portalSeen)} />
      <Field label={t.events.signedIn} value={String(counters.signedIn)} />
      <Field label={t.events.starterCreated} value={String(counters.starterCreated)} />
      <Field label={t.events.starterDeleted} value={String(counters.starterDeleted)} />
      <Field label={t.events.surfacesOpened} value={String(toured.length)} />
      <Field label={t.events.tourFinished} value={String(counters.tourFinished)} />
      <Field label={t.events.setupFinished} value={String(counters.setupFinished)} />
      <Field label={t.events.sessions} value={String(counters.sessions)} />
      <p className="mt-2 text-[10.5px] leading-relaxed text-muted">{t.never}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => setCounting(!counting)}>
          {counting ? t.off : t.on}
        </button>
        <button
          className="btn"
          onClick={() => {
            clearCounters()
            announce(t.cleared)
          }}
        >
          {t.clear}
        </button>
        <span className="text-[11px] text-muted">{t.offNote}</span>
      </div>
    </Card>
  )
}

function SharingCard({ account }: { account: Account | null }) {
  const t = useI18n()
  const sec = t.settings.security
  // named as dependencies rather than passed: `foreignGrants` reads the store
  // itself (it also walks records for projects the vault no longer holds), so
  // these two are what makes the count re-derive when membership changes
  const members = useCollabStore((s) => s.members)
  const invites = useCollabStore((s) => s.invites)
  const [running, setRunning] = useState(false)
  const keepEmail = account?.email.trim().toLowerCase() ?? ''

  const grants = useMemo(
    () => (keepEmail ? foreignGrants(keepEmail) : []),
    [keepEmail, members, invites],
  )
  const addresses = grantAddresses(grants)
  const projects = new Set(grants.map((g) => g.projectId)).size

  const run = async () => {
    const ok = await confirmDialog({
      title: sec.sharingConfirmTitle,
      body: sec.sharingConfirmBody(addresses.map(displayAddress).join(', ')),
      confirmLabel: sec.sharingConfirm,
      danger: true,
    })
    if (!ok) return
    setRunning(true)
    try {
      const report = await revokeForeignAccess(keepEmail)
      const headline = sec.sharingDone(report.members, report.invites, report.projects)
      const detail = [
        report.reclaimed.length ? sec.sharingReclaimed(report.reclaimed.length) : '',
        report.refused.length ? sec.sharingRefused(report.refused.length) : '',
      ]
        .filter(Boolean)
        .join(' ')
      // a server that refused is not a success, however much went through
      if (report.refused.length) toast.warning(headline, detail)
      else toast.success(headline, detail || undefined)
      announce(headline)
    } catch (err) {
      toast.error(sec.sharingTitle, err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Card title={sec.sharingTitle} body={sec.sharingBody}>
      <div className="flex flex-col gap-3">
        <span className="text-[12px]">
          {keepEmail ? sec.sharingKept(displayAddress(keepEmail)) : sec.sharingUnavailable}
        </span>
        {keepEmail &&
          (addresses.length ? (
            <>
              <span className="text-[11.5px] text-muted">
                {sec.sharingFound(addresses.length, projects)}
              </span>
              <ul className="flex flex-wrap gap-1.5">
                {addresses.map((address) => (
                  <li
                    key={address}
                    className="rounded-full border border-bord bg-panel2 px-2 py-0.5 text-[11px]"
                  >
                    {displayAddress(address)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <span className="text-[11.5px] text-muted">{sec.sharingNone}</span>
          ))}
        <div>
          <button
            className="btn"
            disabled={!keepEmail || !grants.length || running}
            title={keepEmail ? undefined : sec.sharingUnavailable}
            onClick={() => void run()}
          >
            <IcUsers size={12} /> {sec.sharingRevoke}
          </button>
        </div>
      </div>
    </Card>
  )
}

function SecurityPanel() {
  const t = useI18n()
  const sec = t.settings.security
  const { account, authKind, loginSkipped, signOut, exitGuest } = useAccount()
  const sync = useSyncStore()
  const [forgetting, setForgetting] = useState(false)
  const driveConnected = authKind === 'google' && sync.provider === 'google-drive'

  /**
   * The delete that had never existed (#257): scoping stopped one account
   * READING another's vault and left every byte of it on the machine.
   *
   * Signing out first is not politeness. The wipe closes the IndexedDB
   * connections it is about to delete, and a sync engine still running would
   * reopen them — and then push an empty vault at a Drive that is not empty.
   */
  const forget = async () => {
    const ok = await confirmDialog({
      title: sec.forgetConfirmTitle,
      body: sec.forgetConfirmBody,
      confirmLabel: sec.forgetConfirm,
      danger: true,
    })
    if (!ok) return
    setForgetting(true)
    try {
      syncEngine.stop()
      if (__DESKTOP__) {
        await import('@/desktop/folders').then((folders) => folders.forgetFolders()).catch(console.error)
        await import('@/desktop/ocsFiles').then((files) => files.forgetFiles()).catch(console.error)
      }
      const result = await forgetThisDevice()
      if (result.blocked.length) {
        // the only outcome with a reader still on the page to tell
        toast.warning(sec.forgetTitle, sec.forgetBlocked(result.blocked.length))
        setForgetting(false)
        return
      }
      /**
       * End the session as well, whichever kind it is. Forgetting the device
       * means the machine stops remembering this person, and a signed-in shell
       * over a vault that no longer exists is neither state.
       *
       * No success toast: everything in memory belongs to the deleted vault and
       * the scope resolves once per page load (`vaultScope`), so this reloads —
       * which would take the message with it. The login screen is the evidence.
       */
      if (account) {
        await authService.signOut()
        window.location.reload()
      } else {
        exitGuest() // clears the guest flag, then reloads for the same reason
      }
    } catch (err) {
      setForgetting(false)
      toast.error(sec.forgetTitle, err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <Card title={sec.sessionTitle} body={sec.sessionBody}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-[12px]">
            {account
              ? signInMethodOf(account, authKind) === 'google'
                ? sec.signedInGoogle(displayAddress(account.email))
                : signInMethodOf(account, authKind) === 'email'
                  ? sec.signedInEmail(displayAddress(account.email))
                  : sec.signedInLocal
              : sec.signedOut}
          </span>
          {account && (
            <button className="btn" onClick={() => void signOut()}>
              <IcLogOut size={12} /> {t.profile.signOut}
            </button>
          )}
        </div>
      </Card>

      {/* guest mode used to have no exit at all: one click of "Continue
          without an account" and the login screen never came back (#257) */}
      {!account && loginSkipped && (
        <Card title={sec.guestTitle} body={sec.guestBody}>
          <button className="btn" onClick={exitGuest}>
            <IcLogOut size={12} /> {sec.exitGuest}
          </button>
        </Card>
      )}

      {/* the one revocation this build can really perform */}
      <Card title={sec.revokeTitle} body={sec.revokeBody}>
        <button
          className="btn"
          disabled={!driveConnected}
          title={driveConnected ? undefined : sec.revokeUnavailable}
          onClick={() => void authService.disconnectDrive()}
        >
          <IcLock size={12} /> {sec.revoke}
        </button>
      </Card>

      <Suspense fallback={null}>
        <EncryptionCard />
      </Suspense>

      <SharingCard account={account} />

      <CountersCard />

      <Card title={sec.forgetTitle} body={sec.forgetBody}>
        <button className="btn" disabled={forgetting} onClick={() => void forget()}>
          <IcTrash size={12} /> {sec.forget}
        </button>
      </Card>

      <Card title={sec.protectionTitle}>
        <ul className="flex flex-col gap-2 text-[11.5px] leading-relaxed text-muted">
          <li>{vaultSeal() ? sec.protectionSealed : sec.protectionVault}</li>
          <li>{sec.protectionDrive}</li>
          <li>{sec.protectionServer}</li>
        </ul>
      </Card>

      {/* what a program may present to act for this account (41.7); there is none without one */}
      {account && authKind !== 'mock' && (
        <Suspense fallback={null}>
          <AccessTokens />
        </Suspense>
      )}

      <Pending>{t.settings.pending.security}</Pending>
    </>
  )
}

/* ---------------- storage and sync ---------------- */

/** The vault's three parts, in the order they stack in the bar. */
const SEGMENT_COLOR: Record<UsageSegmentKey, string> = {
  assets: '#2b47ff',
  documents: '#14c88a',
  trash: '#ffc21a',
}

/**
 * A measured reading, with its caveat one click away.
 *
 * Every figure on this panel needs a sentence saying what it did and did not
 * measure — the vault total includes documents the asset sum cannot see, the
 * trash is occupied space rather than reclaimed space, free space is the
 * browser's allowance and not the disk's, the Drive mirror is deliberately
 * the bigger number. Printed under the rows, as they were in the dashboard,
 * those four sentences are a wall of prose in front of five numbers.
 *
 * So the row keeps the number and the button keeps the sentence. `Field`'s
 * `hint` is the pattern this replaces: it renders the caveat unconditionally,
 * which is right for a one-line note and wrong for a paragraph.
 */
function Measure({
  label,
  value,
  why,
  tone,
}: {
  label: string
  value: string
  /** Omitted when the reading needs no caveat; the row keeps its alignment. */
  why?: string
  /** The colour this reading occupies in the composition bar, if any. */
  tone?: string
}) {
  const t = useI18n()
  return (
    <div className="flex min-h-7 items-center gap-2 border-b border-bord py-1.5 last:border-b-0">
      {tone && (
        <span
          aria-hidden
          className="h-2.5 w-2.5 flex-none rounded-full"
          style={{ background: tone }}
        />
      )}
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{label}</span>
      <span className="flex-none text-[12px] font-semibold">{value}</span>
      {why ? (
        <InfoPopover label={t.status.howAria(label)} title={label} tier="above-modal">
          {why}
        </InfoPopover>
      ) : (
        <span aria-hidden className="w-6 flex-none" />
      )}
    </div>
  )
}

/**
 * Storage and sync.
 *
 * Until now this panel was the sync card alone: the dashboard's status bar
 * held every actual figure about the vault, in a 240px column, under a
 * six-line paragraph. That is backwards — a status bar is glanced at and a
 * settings panel is read — so the readings live here and the bar keeps the
 * shape. Both compute them through `vaultUsage`, because two surfaces doing
 * this arithmetic separately is how the bar once came to show a local total
 * under a "Drive" label.
 */
function StoragePanel() {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const { authKind } = useAccount()
  const sync = useSyncStore()
  const setDriveDialogOpen = useUiStore((s) => s.setDriveDialogOpen)
  const driveConnected = authKind === 'google' && sync.provider === 'google-drive'

  const estimate = useStorageEstimate()
  const assets = useStore((s) => s.assets)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const boards = useStore((s) => s.boards)
  const trashedDrawings = useStore((s) => s.trashedDrawings)
  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)

  const usage = vaultUsage(
    { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, trashedDrawings },
    workspaces,
    estimate,
    Date.now(),
  )
  const segments = usageSegments(usage)
  const size = (n: number) => formatBytes(n) || '0 B'
  const sliceLabel: Record<UsageSegmentKey, string> = {
    assets: t.status.assets,
    documents: t.status.documentsAndIndexes,
    trash: t.status.trash,
  }
  const sliceWhy: Record<UsageSegmentKey, string | undefined> = {
    assets: undefined,
    documents: undefined,
    trash: t.status.trashWhy,
  }
  const sliceValue = (key: UsageSegmentKey, bytes: number) => {
    if (key === 'assets') return t.status.vaultLine(size(bytes), usage.assetFiles)
    if (key === 'trash') return t.status.trashLine(size(bytes), usage.trashCount)
    return t.status.vaultLine(size(bytes), usage.docFiles)
  }

  return (
    <>
      <Card title={t.status.thisDevice}>
        {segments ? (
          <>
            {/* aria-hidden: every figure the bar encodes is in the rows under
                it, so announcing both reads the vault out twice */}
            <div aria-hidden className="mb-3 flex h-4 overflow-hidden rounded-full bg-panel2">
              {segments.map((s) => (
                <span
                  key={s.key}
                  style={{
                    width: `${s.percent}%`,
                    minWidth: s.bytes > 0 ? 2 : 0,
                    background: SEGMENT_COLOR[s.key],
                  }}
                />
              ))}
            </div>
            {segments.map((s) => (
              <Measure
                key={s.key}
                tone={SEGMENT_COLOR[s.key]}
                label={sliceLabel[s.key]}
                value={sliceValue(s.key, s.bytes)}
                why={sliceWhy[s.key]}
              />
            ))}
          </>
        ) : (
          <>
            <Measure
              label={t.status.assets}
              value={t.status.vaultLine(size(usage.assetBytes), usage.assetFiles)}
            />
            <Measure label={t.status.documents} value={t.status.documentsLine(usage.docFiles)} />
            <Measure
              label={t.status.trash}
              value={t.status.trashLine(size(usage.trashBytes), usage.trashCount)}
              why={t.status.trashWhy}
            />
          </>
        )}
        <Measure
          label={t.status.localVault}
          value={usage.onDisk === null ? t.status.unmeasured : size(usage.onDisk)}
          why={t.status.vaultWhy}
        />
        <Measure
          label={t.status.freeSpace}
          value={
            usage.freeSpace === null || usage.quota === null
              ? t.status.allowanceUnknown
              : t.status.allowance(size(usage.freeSpace), size(usage.quota))
          }
          why={t.status.freeSpaceWhy}
        />
        <Suspense fallback={null}>
          <KeptByBrowser />
        </Suspense>
      </Card>

      <Card title={t.profile.cloudSync}>
        <div className="flex items-center gap-2 rounded-2xl bg-panel2 px-4 py-3">
          <IcCloud
            size={14}
            className={
              sync.status === 'synced'
                ? 'text-ok'
                : sync.status === 'error'
                  ? 'text-danger'
                  : 'text-muted'
            }
          />
          <div className="min-w-0 flex-1">
            <div className="text-[12px]">{t.profile.status[sync.status]}</div>
            <div className="text-[10.5px] text-muted">
              {sync.status === 'error' && sync.error
                ? sync.error
                : t.profile.lastSync(timeAgo(sync.lastSyncAt), sync.pendingChanges)}
            </div>
          </div>
          {driveConnected ? (
            <button
              className="icon-btn"
              title={t.profile.syncNow}
              aria-label={t.profile.syncNow}
              onClick={() => void syncEngine.syncNow()}
            >
              <IcRefresh size={13} />
            </button>
          ) : (
            <LinkButton label={t.profile.connect} onClick={() => setDriveDialogOpen(true)} />
          )}
        </div>
        {sync.conflicts.length > 0 && (
          <div className="mt-2 rounded-lg border border-[#ffa629]/40 bg-[#ffa629]/10 px-2.5 py-2 text-[11px] text-muted">
            {t.profile.conflicts(sync.conflicts.length)}
          </div>
        )}

        {/* measured on Drive, never derived from the local total — the two
            differ by design and that difference is worth seeing */}
        <div className="mt-3">
          <Measure
            label={t.status.driveMirror}
            value={
              !driveConnected
                ? t.status.notConnected
                : sync.driveUsage
                  ? t.status.vaultLine(size(sync.driveUsage.bytes), sync.driveUsage.files)
                  : t.status.measuring
            }
            why={t.status.driveWhy}
          />
          {driveConnected && sync.driveUsage?.quotaLimit !== undefined && (
            <Measure
              label={t.status.driveAccount}
              value={t.status.quotaLine(
                size(sync.driveUsage.quotaUsage ?? 0),
                size(sync.driveUsage.quotaLimit),
              )}
            />
          )}
        </div>
      </Card>
    </>
  )
}

/* ---------------- notifications ---------------- */

/**
 * A switch. `role="switch"` rather than a checkbox because that is what it is
 * — on or off, applied immediately, with no form to submit.
 */
export function Toggle({
  on,
  label,
  disabled,
  title,
  onToggle,
}: {
  on: boolean
  label: string
  disabled?: boolean
  title?: string
  onToggle: () => void
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-6 w-10 flex-none rounded-full border transition-colors ${
        disabled
          ? 'cursor-not-allowed border-bord bg-panel2 opacity-50'
          : on
            ? 'cursor-pointer border-transparent bg-[var(--active-fill)]'
            : 'cursor-pointer border-transparent bg-[#8b8698]'
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-[left] ${
          on ? 'left-[18px]' : 'left-0.5'
        }`}
      />
    </button>
  )
}

function NotificationsPanel() {
  const t = useI18n()
  const n = t.settings.notifications
  const prefs = useCollabStore((s) => s.notificationPrefs)
  const setPref = useCollabStore((s) => s.setNotificationPref)

  return (
    <>
      <Card body={n.intro}>
        <div className="mt-1">
          {/* the channel header, so a row of two switches is readable */}
          <div className="flex items-center gap-3 border-b border-bord pb-1.5">
            <span className="min-w-0 flex-1 text-[12px] font-semibold text-muted">
              {n.event}
            </span>
            <span className="w-10 flex-none text-center text-[12px] font-semibold text-muted">
              {n.inApp}
            </span>
            <span className="w-10 flex-none text-center text-[12px] font-semibold text-muted">
              {n.email}
            </span>
          </div>

          {NOTIFICATION_EVENTS.map((event) => (
            <div key={event} className="flex items-center gap-3 border-b border-bord py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px]">{n.events[event]}</span>
                <span className="block text-[10.5px] text-muted">{n.eventHints[event]}</span>
              </span>
              <Toggle
                on={prefs.inApp[event]}
                label={`${n.events[event]} — ${n.inApp}`}
                onToggle={() => setPref('inApp', event, !prefs.inApp[event])}
              />
              {/* e-mail is a preference before it is a route: phase 18 gives it
                  somewhere to go, and until then the switch says so instead of
                  storing a consent against an unverified address */}
              <Toggle
                on={prefs.email[event]}
                label={`${n.events[event]} — ${n.email}`}
                disabled
                title={n.emailDisabled}
                onToggle={() => {}}
              />
            </div>
          ))}
        </div>
      </Card>

      <Pending>{n.emailDisabled}</Pending>
      <Pending>{n.noProducer}</Pending>
    </>
  )
}

/* ---------------- developer ---------------- */

function DeveloperPanel() {
  const t = useI18n()
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen)

  return (
    <>
      <Card title={t.settings.build}>
        <BuildIdentity />
      </Card>
      <Card>
        <button className="btn" onClick={() => setShortcutsOpen(true)}>
          <IcKeyboard size={13} /> {t.settings.shortcutsOpen}
        </button>
      </Card>
    </>
  )
}

/* ---------------- the map ---------------- */

export function SettingsPanel({ section }: { section: SettingsSection }) {
  switch (section) {
    case 'account':
      return <AccountPanel />
    case 'appearance':
      return <AppearancePanel />
    case 'connections':
      return <ConnectionsPanel />
    case 'storage':
      return <StoragePanel />
    case 'developer':
      return <DeveloperPanel />
    case 'profile':
      return <ProfilePanel />
    case 'notifications':
      return <NotificationsPanel />
    case 'security':
      return <SecurityPanel />
    case 'ai':
      return (
        <Suspense fallback={null}>
          <AiSettings />
        </Suspense>
      )
    case 'keys':
      return (
        <Suspense fallback={null}>
          <ApiKeys />
        </Suspense>
      )
    case 'program':
      return (
        <Suspense fallback={null}>
          {ProgramPanel && <ProgramPanel />}
        </Suspense>
      )
  }
}
