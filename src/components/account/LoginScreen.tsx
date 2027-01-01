import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAccount } from '@/lib/auth/AccountProvider'
import { requestEmailCode } from '@/lib/auth/emailSignIn'
import { GoogleGlyph } from '@/components/ui/GoogleGlyph'
import { LOCALES, useI18n, useLocale } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { OTP_LENGTH, OTP_TTL_MS } from '@/types/otp'
import type { Locale } from '@/types/model'
import { currentCensus, isEmptyCensus, summariseCensus } from '@/lib/onboarding/guestVault'
import { IcAlert, IcChevronLeft, IcDrive, IcMail, IcUser } from '@/components/Icons'
import { LatticeLogotypeTM, LatticeMark } from '@/components/Brand'
import { desktopCopy } from '@/desktop/desktopMessages'

/**
 * The sign-in surface (23.2).
 *
 * It used to do four jobs in one 420 px card: brand, product pitch, Google,
 * e-mail, and "Continue without an account" as a link underneath. The pitch
 * has moved to the portal (23.1), which leaves this able to be what it should
 * be — **three routes, presented as three routes**, each saying what it gets
 * you before it is chosen.
 *
 * ## The gap this keeps
 *
 * `docs/limitations.md`: *identity is not storage — Google sign-in is identity;
 * Drive `drive.file` is a separate storage consent, and the distinction is
 * under-explained in the UI.* It is the most confusing thing about signing in
 * to Lattice and it is confusing in the way that costs trust: the user grants
 * one Google thing, is then asked for another Google thing, and cannot tell
 * whether they are being asked twice for the same permission or whether
 * something failed. So the card states it, next to the button that causes it,
 * and states what `drive.file` actually means — the narrowest scope Google
 * offers, chosen deliberately, and until now never mentioned anywhere the user
 * could see it.
 *
 * ## What the e-mail form must never become
 *
 * A way to ask "is this address a Lattice user?", one address at a time. The
 * confirmation is the same sentence whether or not the address has an account
 * and whether or not anything was delivered — which is also why the code field
 * appears without waiting to hear that a code was sent. That property predates
 * this rewrite and is preserved by it.
 */
export function LoginScreen({
  onBack,
  forProgram,
}: {
  onBack?: () => void
  /** What it says when the Windows program sent somebody here: an account is what they came for. */
  forProgram?: { title: string; lead: string }
} = {}) {
  const { signIn, skipLogin, status, authKind, error } = useAccount()
  const t = useI18n()
  const s = t.signIn
  const locale = useLocale()
  const setLocale = useStore((st) => st.setLocale)
  const busy = status === 'signing-in'
  const program = __DESKTOP__ ? desktopCopy() : null

  // The vault this page load is looking at is the guest one whenever nobody is
  // signed in, so the census is simply "what is here" (23.3).
  const census = useMemo(() => currentCensus(), [])
  const carrying = !isEmptyCensus(census)

  return (
    <div className="h-full overflow-y-auto bg-bg text-ink">
      <header className="mx-auto flex w-full max-w-lg flex-wrap items-center gap-3 px-5 pt-5">
        {onBack && (
          <button
            className="flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted hover:text-ink"
            onClick={onBack}
          >
            <IcChevronLeft size={13} aria-hidden />
            {s.backToPortal}
          </button>
        )}
        <span className="flex-1" />
        <div className="flex items-center gap-1" role="group" aria-label={t.portal.language}>
          {LOCALES.map((l: Locale) => (
            <button
              key={l}
              onClick={() => setLocale(l)}
              aria-pressed={l === locale}
              className={`min-h-8 cursor-pointer rounded-md px-2 py-1 text-[11.5px] uppercase ${
                l === locale ? 'bg-panel2 font-semibold text-ink' : 'text-muted hover:text-ink'
              }`}
            >
              {l}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto w-full max-w-lg px-5 py-8">
        <div className="anim-rise rounded-2xl border border-bord bg-panel p-6 shadow-xl">
          <div className="anim-fade mb-5 flex items-center gap-3">
            <LatticeMark height={34} className="flex-none" />
            <h1>
              <LatticeLogotypeTM height={15} />
            </h1>
          </div>

          <InvitationContext />

          <h2 className="text-[16px] font-bold tracking-tight">{forProgram?.title ?? s.title}</h2>
          <p className="mt-1.5 mb-5 text-[12px] leading-relaxed text-muted">{forProgram?.lead ?? program?.signInLead ?? s.lead}</p>

          {carrying && (
            <section className="mb-5 rounded-xl border border-accent bg-panel2 p-3.5">
              <p className="text-[12.5px] font-semibold">{t.adoption.carryTitle}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                {t.adoption.carryBody(summariseCensus(census, t))}
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                {t.adoption.carryPrivacy}
              </p>
            </section>
          )}

          <div className="flex flex-col gap-3" role="group" aria-label={s.routesLabel}>
            <Route
              icon={
                authKind === 'google' ? (
                  <GoogleGlyph />
                ) : (
                  // the same warning colour the rest of the app uses for a
                  // capability this build does not have
                  <IcAlert size={14} className="text-warn" />
                )
              }
              title={authKind === 'google' ? s.googleTitle : s.mockTitle}
              gets={authKind === 'google' ? s.googleGets : s.mockGets}
            >
              <button
                className="btn w-full justify-center py-2.5 text-[13px]"
                // the browser may have been closed: pressing again opens it again
                disabled={busy && !program}
                onClick={() => void signIn()}
              >
                {busy
                  ? authKind === 'google'
                    ? s.googleWorking
                    : s.mockWorking
                  : authKind === 'google'
                    ? s.googleTitle
                    : s.mockTitle}
              </button>
              {busy && program && <p className="mt-2 text-[11px] text-muted">{program.signInWaiting}</p>}
              {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}
            </Route>

            <Route icon={<IcMail size={14} />} title={s.emailTitle} gets={s.emailGets}>
              <EmailSignIn />
            </Route>

            {!forProgram && !program && (
              <Route icon={<IcUser size={14} />} title={s.guestTitle} gets={s.guestGets}>
                <button
                  className="w-full cursor-pointer rounded-lg border border-bord py-2.5 text-center text-[13px] hover:border-accent"
                  onClick={skipLogin}
                >
                  {s.guestTitle}
                </button>
                {/* The one real consequence, stated at the choice rather than
                    discovered later — and the sentence that stops this reading
                    as a downgrade, because it is not one. */}
                <p className="mt-2 text-[11px] leading-relaxed text-muted">{s.guestCost}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">{s.guestSupported}</p>
              </Route>
            )}
          </div>

          {program && (
            // the way in with no network and no account, for whoever looks for it
            <button className="mt-4 min-h-8 w-full cursor-pointer text-center text-[12px] text-muted underline hover:text-ink" onClick={skipLogin}>
              {program.signInWithout}
            </button>
          )}

          {!program && (
            <section className="mt-6 border-t border-bord pt-4">
              <h3 className="flex items-center gap-2 text-[12.5px] font-semibold">
                <IcDrive size={13} className="text-accent" aria-hidden />
                {s.identityTitle}
              </h3>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{s.identityBody}</p>
              <p className="mt-2.5 text-[11.5px] font-semibold">{s.driveScopeTitle}</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{s.driveScopeBody}</p>
              <p className="mt-1.5 text-[11px] text-muted">{s.driveLater}</p>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}

/** One of the three ways in: what it is, what it gets you, then the control. */
function Route({
  icon,
  title,
  gets,
  children,
}: {
  icon: ReactNode
  title: string
  gets: string
  children: ReactNode
}) {
  return (
    <section className="rounded-xl border border-bord p-3.5">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold">
        <span className="flex-none text-muted" aria-hidden>
          {icon}
        </span>
        {title}
      </h3>
      <p className="mt-1 mb-2.5 text-[11.5px] leading-relaxed text-muted">{gets}</p>
      {children}
    </section>
  )
}

/**
 * Who invited you, and to what (23.2).
 *
 * An invited person arriving at `#invite=…` used to meet a sign-in card that
 * said nothing about the invitation, and only learned it had been noticed after
 * signing in. The lookup is a **dynamic import**: the invitation service pulls
 * the collaboration layer with it, and a visitor who is not holding a token
 * should not download any of it to read a sign-in screen.
 *
 * The project's *name* is deliberately absent. An invitation carries a project
 * id and not a title, so naming it would mean either a lookup this browser
 * cannot make or a guess — and "a project" is true.
 */
function InvitationContext() {
  const t = useI18n().signIn
  const [who, setWho] = useState<string | null>(null)
  const token = useMemo(
    () => new URLSearchParams(location.hash.slice(1)).get('invite'),
    [],
  )

  useEffect(() => {
    if (!token) return
    let alive = true
    void import('@/lib/collab/InviteService')
      .then(({ inviteService }) => inviteService.findByToken(token))
      .then((found) => {
        if (alive && found.found) setWho(found.invite.invitedByName || t.invitedSomeone)
      })
      .catch(() => {
        // an unreachable server is not a reason to hide the invitation: the
        // generic sentence below is still true and still useful
      })
    return () => {
      alive = false
    }
  }, [token, t.invitedSomeone])

  if (!token) return null
  return (
    <section className="mb-5 rounded-xl border border-accent bg-panel2 p-3.5">
      <p className="text-[12.5px] font-semibold">
        {t.invitedTitle(who ?? t.invitedSomeone, t.invitedProject)}
      </p>
      <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{t.invitedLead}</p>
    </section>
  )
}

/**
 * E-mail sign-in (17.3, #86): address, then a six-digit code.
 *
 * Two things this deliberately never says: whether the address has an account,
 * and whether the code was actually delivered. Both would turn the form into a
 * way to ask "is this person a Lattice user?" one address at a time, so the
 * confirmation is the same sentence either way — which is also why the code
 * field appears without waiting to hear that anything was sent.
 */
function EmailSignIn() {
  const { signInWithCode } = useAccount()
  const t = useI18n().signIn
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [stage, setStage] = useState<'address' | 'code'>('address')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // which language the code message is written in, and nothing else (18.2)
  const locale = useLocale()

  const sendCode = async () => {
    setBusy(true)
    setFailure(null)
    const result = await requestEmailCode(email, locale)
    setBusy(false)
    if (result === 'unavailable') {
      // about the SERVER, not about the address — safe to say plainly
      setFailure(t.emailNotConfigured)
      return
    }
    if (result === 'error') {
      setFailure(t.emailUnreachable)
      return
    }
    setStage('code')
    setNote(t.emailSent(email, OTP_LENGTH, Math.round(OTP_TTL_MS / 60000)))
  }

  const verify = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await signInWithCode(email, code)
    } catch (err) {
      setFailure(err instanceof Error ? err.message : t.emailBadCode)
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        className="w-full cursor-pointer rounded-lg border border-bord py-2.5 text-center text-[13px] hover:border-accent"
        onClick={() => setOpen(true)}
      >
        {t.emailOpen}
      </button>
    )
  }

  return (
    <div>
      <label className="block text-[11px] text-muted" htmlFor="otp-email">
        {t.emailAddress}
      </label>
      <input
        id="otp-email"
        type="email"
        autoComplete="email"
        className="field mt-1 w-full text-[13px]"
        value={email}
        disabled={stage === 'code' || busy}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && email) void sendCode()
        }}
      />

      {stage === 'code' && (
        <>
          <label className="mt-3 block text-[11px] text-muted" htmlFor="otp-code">
            {t.emailCode(OTP_LENGTH)}
          </label>
          <input
            id="otp-code"
            // one-time-code lets a phone offer the code from the mail app
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={OTP_LENGTH}
            className="field mt-1 w-full tracking-[0.3em] text-[13px]"
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && code.length === OTP_LENGTH) void verify()
            }}
          />
        </>
      )}

      {note && <p className="mt-2 text-[11px] leading-relaxed text-muted">{note}</p>}
      {failure && <p className="mt-2 text-[11px] text-danger">{failure}</p>}

      <button
        className="btn mt-3 w-full justify-center py-2 text-[13px]"
        disabled={busy || (stage === 'address' ? !email : code.length !== OTP_LENGTH)}
        onClick={() => void (stage === 'address' ? sendCode() : verify())}
      >
        {busy ? t.emailWorking : stage === 'address' ? t.emailSend : t.emailVerify}
      </button>

      {stage === 'code' && (
        <button
          className="mt-2 w-full cursor-pointer text-center text-[11px] text-muted hover:text-ink"
          disabled={busy}
          onClick={() => {
            setStage('address')
            setCode('')
            setNote(null)
            setFailure(null)
          }}
        >
          {t.emailOther}
        </button>
      )}
    </div>
  )
}
