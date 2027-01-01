import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { STEP_UP_TTL_MS } from '@/types/session'
import { noteStepUp } from '@/lib/admin/adminActivity'
import { useI18n } from '@/lib/i18n'
import { useModal } from '@/lib/ui/focusTrap'
import { announce } from '@/lib/a11y/announcer'
import { askAdmin, type AdminReply } from '@/lib/admin/adminClient'
import { useAdminSession } from '@/lib/admin/useAdminSession'

/**
 * Asking for the second proof without losing the action (Phase 31.6, #358).
 *
 * The server requires step-up on the ROUTE, which is the property that makes
 * the whole thing worth building: a UI that forgets to ask fails rather than
 * succeeds. That leaves this side with one job — when a request comes back
 * needing a confirmation, prompt for the code and **replay the same
 * request**, so the operator does not have to reconstruct what they were
 * doing.
 *
 * ## Why a provider rather than a hook per screen
 *
 * Every destructive screen in 31.7, 31.8 and 31.9 needs the identical
 * behaviour, and a copy in each is three chances to handle the refusal
 * differently — including the way that looks fine and is not: prompting,
 * confirming, and then quietly not retrying.
 *
 * {@link useAdminAction} hands a caller one function. It answers exactly
 * what `askAdmin` answers, and the prompt in between is invisible to it.
 */

type Runner = <T>(body: Record<string, unknown>) => Promise<AdminReply<T>>

const StepUpContext = createContext<Runner | null>(null)
/** Ask for the proof before anything needs it (39.3's "New operator verification"). */
const VerifyNowContext = createContext<(() => void) | null>(null)

/** The request waiting for a proof, and the promise the caller is holding. */
interface Pending {
  body: Record<string, unknown>
  resolve: (reply: AdminReply<unknown>) => void
}

export function StepUpGate({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const pendingRef = useRef<Pending | null>(null)
  pendingRef.current = pending

  const run = useCallback(async <T,>(body: Record<string, unknown>) => {
    const reply = await askAdmin<T>(body)
    if (reply.ok || reply.refused || !reply.needsStepUp) return reply

    /**
     * Held, not dropped. The promise this returns stays unresolved until the
     * operator either confirms — in which case it resolves with the retried
     * request's answer — or cancels, in which case it resolves with the
     * original refusal. Either way the caller gets one answer for one call.
     */
    return new Promise<AdminReply<T>>((resolve) => {
      setPending({
        body,
        resolve: resolve as (reply: AdminReply<unknown>) => void,
      })
    })
  }, [])

  const settle = useCallback((reply: AdminReply<unknown>) => {
    pendingRef.current?.resolve(reply)
    setPending(null)
  }, [])

  /**
   * The dialog with a harmless read behind it: the trail's newest entry,
   * replayed once the proof holds, so verifying ahead of a change is the same
   * flow — and the same audit — as verifying because of one.
   */
  const verifyNow = useCallback(() => {
    if (pendingRef.current) return
    setPending({ body: { action: 'audit', limit: 1 }, resolve: () => {} })
  }, [])

  return (
    <StepUpContext.Provider value={run as Runner}>
      <VerifyNowContext.Provider value={verifyNow}>
        {children}
        {pending && <StepUpDialog pending={pending} onSettle={settle} />}
      </VerifyNowContext.Provider>
    </StepUpContext.Provider>
  )
}

/** Open the verification now; null outside a gate. */
export function useVerifyNow(): (() => void) | null {
  return useContext(VerifyNowContext)
}

/**
 * Run an admin action, transparently confirming it when the server asks.
 *
 * Outside a {@link StepUpGate} this falls back to `askAdmin`, so a screen
 * rendered on its own still works and simply cannot prompt — the server
 * refuses, which is the correct outcome rather than a silent success.
 */
export function useAdminAction(): Runner {
  return useContext(StepUpContext) ?? (askAdmin as Runner)
}

function StepUpDialog({
  pending,
  onSettle,
}: {
  pending: Pending
  onSettle: (reply: AdminReply<unknown>) => void
}) {
  const t = useI18n()
  const { address } = useAdminSession()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sentOnce, setSentOnce] = useState(false)
  const field = useRef<HTMLInputElement>(null)

  /**
   * The code is requested on open, not on a second click. The operator has
   * already decided to do the thing; making them ask for the code as well is
   * a step that exists only because the dialog was easier to write that way.
   */
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const reply = await askAdmin<{ sent: boolean }>({ action: 'step-up' })
      if (cancelled) return
      setSentOnce(true)
      if (!reply.ok && !reply.refused) setError(t.admin.stepUp.unavailable)
      field.current?.focus()
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const resend = useCallback(async () => {
    setBusy(true)
    setError('')
    const reply = await askAdmin<{ sent: boolean }>({ action: 'step-up' })
    setBusy(false)
    if (!reply.ok && !reply.refused) setError(t.admin.stepUp.unavailable)
  }, [t])

  const confirm = useCallback(async () => {
    if (busy || !code.trim()) return
    setBusy(true)
    setError('')
    const proof = await askAdmin<{ proved: boolean }>({
      action: 'step-up-verify',
      code: code.trim(),
    })
    if (!proof.ok) {
      setBusy(false)
      setError(proof.refused ? t.admin.stepUp.unavailable : t.admin.stepUp.bad)
      setCode('')
      return
    }
    // the proof is on the session now, so the ORIGINAL request is replayed
    // exactly as it was first sent
    noteStepUp(Date.now() + STEP_UP_TTL_MS)
    const retried = await askAdmin(pending.body)
    setBusy(false)
    announce(t.admin.stepUp.done)
    onSettle(retried)
  }, [busy, code, pending, onSettle, t])

  // cancelling resolves the caller's promise with the refusal it
  // already had: one call, one answer, no dangling promise
  const cancel = () => onSettle({ ok: false, refused: false, needsStepUp: true, error: t.admin.stepUp.title })
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open: true, surface: panel, initial: field, onClose: cancel })

  const minutes = Math.round(STEP_UP_TTL_MS / 60_000)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      {/* 39.3: the owner's *Admin/Operator verification* — the title, the
          address the code went to, the code, how long both last */}
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={t.admin.stepUp.title}
        className="flex w-full max-w-[560px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6"
      >
        <h2 className="text-[26px] leading-[34px] font-semibold text-ink">{t.admin.stepUp.title}</h2>
        <p className="text-[13px] leading-5 text-muted">{t.admin.stepUp.body(address)}</p>
        <div className="flex items-center gap-3 text-[13px] leading-5">
          <span className="text-muted">{t.admin.stepUp.operator}</span>
          <span className="flex-1" />
          <span className="truncate font-medium text-ink">{address}</span>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[13px] leading-5 text-muted">{t.admin.stepUp.code}</span>
          <input
            ref={field}
            className="field h-10 text-center font-mono text-[18px] tracking-[0.4em]"
            value={code}
            inputMode="numeric"
            autoComplete="one-time-code"
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void confirm()
            }}
          />
        </label>

        <p className="text-[11px] leading-4 text-muted">{t.admin.stepUp.minutes(minutes)}</p>

        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            className="btn"
            type="button"
            onClick={() => void resend()}
            disabled={busy || !sentOnce}
          >
            {busy ? t.admin.stepUp.sending : t.admin.stepUp.resend}
          </button>
          <div className="flex gap-2">
            <button
              className="btn"
              type="button"
              onClick={cancel}
            >
              {t.admin.stepUp.cancel}
            </button>
            <button
              className="btn border-transparent bg-[var(--tool-active)] text-[var(--on-tool-active)] disabled:opacity-50"
              type="button"
              onClick={() => void confirm()}
              disabled={busy || !code.trim()}
            >
              {busy ? t.admin.stepUp.confirming : t.admin.stepUp.confirm}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
