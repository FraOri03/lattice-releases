import { useState } from 'react'
import { useI18n, useLocale, useTimeAgo } from '@/lib/i18n'
import type { AiActionId } from '@/lib/ai/actions'
import type { AiHistoryEntry } from '@/lib/ai/history'
import type { Catalog } from '@/lib/i18n/messages'
import {
  byokEndpoint,
  byokKey,
  byokProviderByVendorId,
  byokVendorLabel,
  setByokEndpoint,
  setByokKey,
  type ByokProviderMeta,
} from '@/lib/ai/byok'
import { grantConsent, revokeConsent, type AiConsentSubject } from '@/lib/ai/consent'
import {
  declaredLimit,
  setDeclaredLimit,
  type AiUsageWindow,
} from '@/lib/ai/declaredLimits'
import type { AiUsageProviderId } from '@/lib/ai/usage'
import { formatCostRange, formatMoney, type AiCostEstimate } from '@/lib/ai/cost'
import { aiCostSentence, aiFailureMessage, aiStateLabel } from '@/lib/ai/strings'
import { isTerminal } from '@/lib/ai/jobModel'
import { MAX_INLINE_INPUT_BYTES } from '@/lib/ai/actions'
import { INPUT_RETENTION_GRACE_MS, RESULT_RETENTION_MS } from '@/lib/infra/storagePolicy'
import { deploymentTakesReferences } from '@/lib/ai/registry'
import type { AiActionAvailability } from '@/lib/ai/availability'
import { attributionFor, type AiOutputLicence } from '@/lib/ai/licensing'
import { actionCarriesPrompt, type AiSafetyEnforcement } from '@/lib/ai/safety'
import type { AiJobEntry } from '@/lib/ai/jobsStore'
import { IcAlert, IcCheck, IcCopy, IcExternal, IcLock, IcSparkles, IcX } from '@/components/Icons'

/**
 * The pieces both AI surfaces are made of.
 *
 * The panel in the top bar and Photo mode's set designer ask the user the
 * same three questions — what leaves, what it costs, and do you agree — and
 * before this file they answered them differently or not at all. A second
 * feature copying Photo mode's key field is exactly the outcome 21.3 exists
 * to prevent, so the field, the disclosure and the consent card live here
 * and both surfaces render the same ones.
 */

export const FIELD =
  'w-full rounded-md border border-bord bg-panel2 px-2 py-1 text-xs text-ink outline-none placeholder:text-muted focus:border-accent'

const GREEN = '#14ae5c'
const RED = '#f24822'

const DAY_MS = 24 * 60 * 60 * 1000

/** How a recipient is named on screen, from the stable id consent is filed under. */
export function recipientLabel(t: Catalog, subject: AiConsentSubject): string {
  if (subject.destination === 'deployment') return t.ai.consentRecipient.deployment
  const meta = byokProviderByVendorId(subject.vendor)
  return meta ? byokVendorLabel(meta) : t.ai.consentRecipient['third-party']
}

/**
 * What leaves, where it goes, who pays — the three facts owed before a
 * button is pressed, never after.
 *
 * Two halves of the seam answer it and neither can answer for the other:
 * the action says what a job CARRIES, the provider says where that GOES and
 * whose bill it is. The same upscale sends the same image whether it lands
 * on a rented GPU, on this machine, or nowhere at all.
 */
export function AiDisclosureNote({ availability }: { availability: AiActionAvailability }) {
  const t = useI18n()
  const { disclosure, carries, consent, provider } = availability

  /*
   * The disabled provider's disclosure is `device` / `free`, and rendering it
   * would be a reassurance about an action that cannot run: "it stays here,
   * nothing is billed" reads as *this one runs locally*, which is the
   * opposite of true. What leaves and who pays are answers only a configured
   * backend has, so this says that instead of borrowing the placeholder's.
   */
  if (provider.id === 'disabled') {
    // Switched off by the user (#613): the blocked sentence already says so,
    // and "a backend an administrator configures" would send them to the
    // wrong person about a setting of their own.
    if (availability.blocked === 'off') return null
    // No hosted worker runs it, on any key: the blocked sentence says why, and
    // "the backend an administrator configures" would promise a remedy there is not.
    if (availability.blocked === 'not-hosted') return null
    return <p className="text-[10.5px] leading-relaxed text-muted">{t.ai.nothingRunsIt}</p>
  }

  /*
   * When the destination is this device, the "what leaves" half is skipped
   * rather than rendered and then contradicted. An action still *carries* a
   * prompt in the abstract, but a provider that runs here sends none of it
   * anywhere, and "your prompt leaves this device — it stays here" is a
   * sentence that makes a reader trust neither clause.
   */
  if (disclosure.destination === 'device') {
    return (
      <p className="text-[10.5px] leading-relaxed text-muted">
        {t.ai.destination.device}{' '}
        <span className="text-ink">{t.ai.billing[disclosure.cost]}</span>
      </p>
    )
  }

  /*
   * `deployment` covers two arrangements that are not the same sentence: a
   * GPU this deployment rents, and one rented by the RunPod account the user
   * pasted a key for. The destination is `deployment` in both cases because
   * the bytes really do go to our endpoint first — RunPod is not callable
   * from a browser — but "a GPU this deployment rents" is simply false in the
   * second, and `cost` is what tells them apart.
   */
  const where =
    disclosure.destination === 'third-party'
      ? t.ai.destination['third-party'](consent ? recipientLabel(t, consent) : '')
      : disclosure.cost === 'your-key'
        ? t.ai.destination.deploymentYourKey
        : t.ai.destination.deployment

  /*
   * What the RECIPIENT keeps, and what it trains on (21.8).
   *
   * 21.3's disclosure named a host; for a model vendor that is not enough.
   * A self-hosted ComfyUI keeps nothing anywhere; a vendor API has a
   * retention window and a published position on training, and those are
   * different facts that deserve their own sentence. The generic
   * `t.ai.retention` is the right sentence for a GPU this deployment rents
   * and the wrong one for a third party.
   */
  const vendorId = disclosure.vendor as keyof typeof t.ai.vendorRetention | undefined
  const retention =
    vendorId && vendorId in t.ai.vendorRetention
      ? t.ai.vendorRetention[vendorId]
      : t.ai.retention

  /*
   * Who makes the call (21.12, #267).
   *
   * "It goes to OpenAI" is true and incomplete: it goes there from this
   * deployment's server rather than from this browser, so the server is on
   * the path the data takes. Gemini has no entry here because Photo mode
   * really does call Google directly, and a sentence about a relay that does
   * not happen would be the same kind of inaccuracy in the other direction.
   */
  const relay =
    vendorId && vendorId in t.ai.vendorRelay
      ? t.ai.vendorRelay[vendorId as keyof typeof t.ai.vendorRelay]
      : null

  /*
   * Where a large input is kept, and for how long (27.3.4) — the exception to
   * "not kept once the job ends", said whenever the deployment would store one
   * rather than discovered after it has.
   */
  const stored = availability.storesLargeInputs
    ? t.ai.retentionStored(MAX_INLINE_INPUT_BYTES / (1024 * 1024), INPUT_RETENTION_GRACE_MS / 3_600_000)
    : null
  // And the result, which waits there so a failed collection can be tried again (27.3.5).
  const results = availability.storesResults ? t.ai.retentionResults(RESULT_RETENTION_MS / DAY_MS) : null

  return (
    <p className="text-[10.5px] leading-relaxed text-muted">
      {t.ai.carries[carries]} {where} {retention} {stored} {results} {relay}{' '}
      <span className="text-ink">{t.ai.billing[disclosure.cost]}</span>{' '}
      {/* Whose allowance, before the button rather than after the bill
          (21.7). "Billed to this deployment" says who pays RunPod; this says
          what is rationed, which is the part a user can run out of. */}
      {disclosure.cost === 'deployment' && t.ai.budgetShared}
    </p>
  )
}

/**
 * What the user may do with the result, before they ask for it (21.9).
 *
 * Beside the cost rather than in a settings page, and for the same reason
 * the cost is: a constraint discovered after the work is a constraint
 * discovered too late. "You may not sell this" is a product fact of the same
 * kind as "this will cost about a cent", and it belongs in the same place.
 *
 * The sentence is two clauses because the answer has two halves that fail
 * differently: *where the answer comes from* — models we reviewed, models we
 * have never seen, or a vendor's terms — and *what it is*. A surface that
 * printed only the second would say "commercial use is allowed" with the
 * same confidence about a licence nobody read.
 */
export function AiLicenceNote({ licence }: { licence: AiOutputLicence }) {
  const t = useI18n()
  const vendor = licence.vendor
  return (
    <p className="text-[10.5px] leading-relaxed text-muted">
      {t.ai.licenceBasis[licence.basis]}{' '}
      <span className="text-ink">{t.ai.licenceCommercial[licence.commercialUse]}</span>{' '}
      {licence.restrictionsTravel && t.ai.licenceRestrictionsTravel}{' '}
      {licence.basis === 'vendor-terms' &&
        (vendor ? t.ai.licenceVendorTerms(vendor) : t.ai.licenceVendorTermsUnnamed)}
    </p>
  )
}

/**
 * The credit line, as a button rather than a paragraph nobody can copy.
 *
 * `attributionFor` returns null wherever there is nothing honest to write —
 * a model we did not choose, a vendor we are not party to — and this renders
 * the reason instead of an empty control. A disabled button with no
 * explanation would read as a feature that is broken.
 */
export function AiAttribution({ licence }: { licence: AiOutputLicence }) {
  const t = useI18n()
  const [copied, setCopied] = useState(false)
  const text = attributionFor(licence)

  if (!text) {
    return <p className="text-[10px] leading-relaxed text-muted">{t.ai.licenceAttributionNone}</p>
  }
  return (
    <button
      type="button"
      className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-accent hover:underline"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
          })
          .catch(() => {
            /* a browser that refuses the clipboard still has the licence above */
          })
      }}
    >
      {copied ? <IcCheck size={10} /> : <IcCopy size={10} />}
      {copied ? t.ai.licenceAttributionCopied : t.ai.licenceAttribution}
    </button>
  )
}

/**
 * The content position, said where the action is, not only in a document.
 *
 * Two sentences and never one: what is refused, and how strongly it is
 * enforced *for this backend*. On a local ComfyUI the second sentence is the
 * important one — the gate is advisory on a machine the user administers,
 * and a surface that implied otherwise would be claiming a control it does
 * not have.
 */
export function AiSafetyNote({
  actionId,
  enforcement,
}: {
  actionId: AiActionId
  enforcement: AiSafetyEnforcement
}) {
  const t = useI18n()
  return (
    <p className="text-[10.5px] leading-relaxed text-muted">
      {actionCarriesPrompt(actionId) ? t.ai.safetyEnforcementNote[enforcement] : t.ai.safetyNoPrompt}{' '}
      {t.ai.safetyOutputUnchecked}
    </p>
  )
}

/**
 * The estimate, labelled as one.
 *
 * A range rather than a number, and the word "estimate" beside it, because
 * queue time and cold start are not knowable in advance. What it actually
 * cost appears on the job row once the backend has reported worker seconds
 * — which is the only number in this surface that is a fact.
 */
export function AiCostNote({
  estimate,
  why = true,
}: {
  estimate: AiCostEstimate | null
  /** Off where why it is a range is already said once for every action (37.21). */
  why?: boolean
}) {
  const t = useI18n()
  const locale = useLocale()
  if (!estimate) return <p className="text-[10.5px] text-muted">{t.ai.noGpuCost}</p>
  return (
    <p className="text-[10.5px] leading-relaxed text-muted">
      <span className="rounded-sm bg-panel2 px-1 text-[9.5px] font-semibold tracking-wide text-ink uppercase">
        {t.ai.estimate}
      </span>{' '}
      <span className="text-ink">{t.ai.estimateOf(formatCostRange(locale, estimate))}</span>
      {why && <> {t.ai.estimateWhy}</>}
    </p>
  )
}

/**
 * How much of something is left, as a bar and as words.
 *
 * The board panel's whole first screen is two of these. A user who opens the
 * AI panel in the middle of working is asking one question — *have I got room
 * to run this* — and a bar answers it in the time it takes to glance, which
 * four paragraphs of policy never did.
 *
 * The value is rendered in words beside the bar rather than left to its
 * length, and `aria-valuetext` carries the same string: a fill width is not
 * something a screen reader can announce, and `docs/accessibility.md` already
 * records "state conveyed by colour alone" as a debt this app owes. `low`
 * only echoes a sentence the numbers have already made.
 *
 * `role="meter"` and not `progressbar`: nothing here is progressing towards
 * completion. It is a gauge of a known range, which is exactly the
 * distinction the two roles exist to draw.
 */
export function AiMeter({
  label,
  value,
  fraction,
  caption,
  low = false,
}: {
  label: string
  value: string
  /** 0–1, clamped: a backend that disagrees with itself must not overflow the bar. */
  fraction: number
  caption?: string
  low?: boolean
}) {
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100)
  return (
    <div className="space-y-1">
      <div className="flex items-baseline gap-2">
        <span className="text-[10px] font-semibold tracking-wide text-muted uppercase">
          {label}
        </span>
        <span className="flex-1" />
        <span className="text-[11.5px] font-medium tabular-nums">{value}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={value}
        className="h-1.5 w-full overflow-hidden rounded-full bg-panel2"
      >
        <div
          className="h-full rounded-full transition-[width]"
          style={{ width: `${percent}%`, background: low ? RED : 'var(--accent)' }}
        />
      </div>
      {caption && <p className="text-[10px] leading-relaxed text-muted">{caption}</p>}
    </div>
  )
}

/**
 * One provider's spend: its name, its bar, and the numbers beside it.
 *
 * The track is the same width on every row — the value column is fixed and
 * the bar takes the rest — because these bars exist to be compared with each
 * other, and a track that shrinks to fit a longer number compares nothing.
 *
 * The fill is the vendor's own brand colour, which is the whole point of the
 * row: four engines can bill somebody and a reader should be able to tell
 * which is which without reading. Nothing is carried by that colour alone —
 * the numbers are in words in the column beside it and again in
 * `aria-valuetext` — so it stays decoration, which is what
 * `docs/accessibility.md` requires of it.
 *
 * `enabled` is about whether anything can run on it now, not about whether
 * anything ever did. A key removed after a month of work leaves a row with
 * real spend and no way to add more, and both halves of that are worth
 * showing: the bar keeps its fill and the row goes quiet.
 */
export function AiUsageBar({
  label,
  ariaLabel,
  colour,
  lines,
  valueText,
  fraction,
  enabled,
  note,
}: {
  label: string
  /**
   * What the meter announces itself as, when the visible label is not enough
   * on its own — a row reading "Last 5 hours" needs to say whose five hours.
   */
  ariaLabel?: string
  colour: string
  /** One or two short strings, stacked in the fixed column. */
  lines: readonly string[]
  /** The same numbers as one string, for anything that announces the bar. */
  valueText: string
  /** 0–1, clamped: a share that disagrees with itself must not overflow. */
  fraction: number
  enabled: boolean
  /** Why nothing can run on it. Rendered as a chip beside the name. */
  note?: string
}) {
  const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100)
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-[11px] font-medium ${enabled ? '' : 'text-muted'}`}>{label}</span>
        {note && (
          <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[9.5px] text-muted">
            {note}
          </span>
        )}
      </div>
      <div className="mt-1 flex items-center gap-2">
        <div
          role="meter"
          aria-label={ariaLabel ?? label}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={valueText}
          aria-disabled={enabled ? undefined : true}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2"
        >
          <div
            className="h-full rounded-full transition-[width]"
            style={{ width: `${percent}%`, background: colour }}
          />
        </div>
        <span className="w-[7.5rem] flex-none text-right text-[10px] leading-tight tabular-nums text-muted">
          {lines.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </span>
      </div>
    </div>
  )
}

/**
 * The question, asked before the first upload and never again for the same
 * recipient.
 *
 * Naming the recipient is the whole point: a dialog that says "send data?"
 * without saying where is a dialog that cannot be answered. Declining is a
 * first-class button, not an X in a corner — a consent screen with only one
 * way out is not consent.
 */
export function AiConsentCard({
  subject,
  onGranted,
  onDeclined,
}: {
  subject: AiConsentSubject
  onGranted: () => void
  onDeclined?: () => void
}) {
  const t = useI18n()
  const recipient = recipientLabel(t, subject)
  /*
   * The relay, named in the dialog where the agreement is actually given
   * (21.12, #267). `consentBodyThirdParty` says the data goes to the vendor
   * on the user's own key, which is true of both routes and complete only of
   * the browser-direct one.
   */
  const relay =
    subject.vendor in t.ai.vendorRelay
      ? t.ai.vendorRelay[subject.vendor as keyof typeof t.ai.vendorRelay]
      : null
  return (
    <div className="space-y-2 rounded-lg border border-accent/40 bg-accent/5 p-2.5">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-accent uppercase">
        <IcLock size={13} /> {t.ai.consentTitle(recipient)}
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        {subject.destination === 'deployment'
          ? t.ai.consentBodyDeployment
          : t.ai.consentBodyThirdParty(recipient)}{' '}
        {/* Where the deployment keeps results, how long it keeps them (27.3.5). */}
        {subject.destination === 'deployment' &&
          deploymentTakesReferences() &&
          `${t.ai.consentResultsKept(RESULT_RETENTION_MS / DAY_MS)} `}
        {relay}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className="btn flex-1 !py-1 text-[11px]"
          onClick={() => {
            grantConsent(subject)
            onGranted()
          }}
        >
          {t.ai.consentGrant}
        </button>
        {onDeclined && (
          <button
            type="button"
            className="btn flex-1 !py-1 text-[11px]"
            onClick={onDeclined}
          >
            {t.ai.consentDecline}
          </button>
        )}
      </div>
    </div>
  )
}

/** One granted recipient, with the way to take it back. */
export function AiConsentRow({
  subject,
  grantedAt,
  onRevoked,
}: {
  subject: AiConsentSubject
  grantedAt: number
  onRevoked: () => void
}) {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 border-b border-bord py-1.5 last:border-b-0">
      <span className="min-w-0 flex-1 text-[11.5px]">{recipientLabel(t, subject)}</span>
      <span className="text-[10px] text-muted">{t.ai.consentGranted(timeAgo(grantedAt))}</span>
      <button
        type="button"
        className="cursor-pointer text-[10.5px] text-accent hover:underline"
        onClick={() => {
          revokeConsent(subject)
          onRevoked()
        }}
      >
        {t.ai.consentRevoke}
      </button>
    </div>
  )
}

/**
 * A ceiling the user declares for one provider and one window.
 *
 * The other half of the panel's refusal to invent a limit: `usage.ts` will not
 * draw a bar against a ceiling nobody published, and this is where somebody
 * who knows their own says it. It is never a control — nothing refuses a job
 * because of a number typed here — so the field carries no warning and no
 * confirmation, only a value and a way to take it away again.
 *
 * `type="text"` with `inputMode="decimal"` rather than `type="number"`: a
 * number input rejects the comma an Italian keyboard produces, and silently
 * discarding "4,50" is worse than parsing it.
 */
export function AiLimitField({
  provider,
  window,
  label,
  onChange,
}: {
  provider: AiUsageProviderId
  window: AiUsageWindow
  label: string
  onChange?: () => void
}) {
  const t = useI18n()
  const [value, setValue] = useState(() => {
    const stored = declaredLimit(provider, window)
    return stored === null ? '' : String(stored)
  })

  const write = (next: string) => {
    setValue(next)
    // A comma is a decimal separator everywhere this app is translated into.
    const parsed = Number(next.replace(',', '.').trim())
    const usable = next.trim() !== '' && Number.isFinite(parsed) && parsed > 0
    setDeclaredLimit(provider, window, usable ? parsed : null)
    onChange?.()
  }

  const id = `ai-limit-${provider}-${window}`
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <label className="min-w-0 flex-1 text-[10.5px] text-muted" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={`${FIELD} w-28 flex-none text-right font-mono`}
        value={value}
        inputMode="decimal"
        placeholder={t.ai.limitsPlaceholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => write(e.target.value)}
      />
      {value !== '' && (
        <button
          type="button"
          className="cursor-pointer text-[10.5px] text-accent hover:underline"
          onClick={() => write('')}
        >
          {t.ai.limitsClear}
        </button>
      )}
    </div>
  )
}

/**
 * What a vendor's key means: where it is kept, who is billed, and — for the
 * vendors it applies to — what it is not.
 *
 * The sentences under the key field, and, in Settings → API keys, the keys card's
 * description: one component so the two can never say different things.
 */
export function ByokNotes({ provider }: { provider: ByokProviderMeta }) {
  const t = useI18n()
  // RunPod is the one provider whose key addresses nothing on its own
  const needsEndpoint = provider.endpointBase !== undefined
  return (
    <>
      {needsEndpoint && (
        <>
          <p className="text-[10px] leading-relaxed text-muted">{t.ai.keyEndpointHint}</p>
          <p className="text-[10px] leading-relaxed text-muted">{t.ai.keyRunpodBody}</p>
        </>
      )}
      <p className="text-[10px] leading-relaxed text-muted">
        {t.ai.keysBody} {provider.relayed ? t.ai.keyRelayed : t.ai.keyDirect} {t.ai.keyBilled}
      </p>
      {/*
       * The most common BYOK support case there is, at the input rather than
       * in a docs page (21.8). Somebody who pastes a subscription login sees
       * an authentication failure they have no reason to understand.
       *
       * RunPod sells GPU time rather than a chat subscription, so the
       * sentence has nothing to warn them about and is left off.
       */}
      {!needsEndpoint && (
        <p className="text-[10px] leading-relaxed text-muted">{t.ai.keyNotSubscription}</p>
      )}
    </>
  )
}

/**
 * A key of the user's own, for one vendor.
 *
 * Generalised out of `PhotoAI.tsx`, which had it right for one provider and
 * had it welded to that provider. Three things it must always say, and does:
 * where the key is kept, who is billed for what it runs, and how to take it
 * away again.
 */
export function ByokField({
  provider,
  onChange,
  notes = true,
}: {
  provider: ByokProviderMeta
  onChange?: () => void
  /**
   * Print what this key's storage, billing and limits mean under the field.
   * Settings → API keys turns it off: there the same sentences are the keys card's
   * description, one control away, and the field is left as a field.
   */
  notes?: boolean
}) {
  const t = useI18n()
  const [value, setValue] = useState(() => byokKey(provider.id))
  const [endpoint, setEndpoint] = useState(() => byokEndpoint(provider.id))
  const label = byokVendorLabel(provider)
  /*
   * RunPod is the one provider whose key addresses nothing on its own: the
   * key signs in to an account and the endpoint id names a worker inside it.
   * Driven off the metadata rather than off `provider.id === 'runpod'`, so a
   * second two-part credential needs no change here.
   */
  const needsEndpoint = provider.endpointBase !== undefined
  const complete = value.length > 0 && (!needsEndpoint || endpoint.length > 0)

  const write = (next: string) => {
    setValue(next)
    setByokKey(provider.id, next)
    onChange?.()
  }

  const writeEndpoint = (next: string) => {
    setEndpoint(next)
    setByokEndpoint(provider.id, next)
    onChange?.()
  }

  return (
    <div className="space-y-1.5">
      <label
        className="block text-[10px] font-medium text-muted"
        htmlFor={`byok-${provider.id}`}
      >
        {t.ai.keyLabel(label)}
      </label>
      <input
        id={`byok-${provider.id}`}
        type="password"
        value={value}
        onChange={(e) => write(e.target.value)}
        placeholder={t.ai.keyPlaceholder}
        className={`${FIELD} font-mono`}
        autoComplete="off"
        spellCheck={false}
      />
      {/*
       * The second half of a two-part credential, under the key it belongs
       * to rather than in a row of its own — they are one setting, and a
       * user who fills in half of either has configured nothing.
       *
       * Not a password field: an endpoint id is not a secret on its own, and
       * masking it would only stop somebody checking the value they pasted
       * against the one in their RunPod console, which is exactly the check
       * this field exists to make easy.
       */}
      {needsEndpoint && (
        <>
          <label
            className="block pt-1 text-[10px] font-medium text-muted"
            htmlFor={`byok-${provider.id}-endpoint`}
          >
            {t.ai.keyEndpointLabel}
          </label>
          <input
            id={`byok-${provider.id}-endpoint`}
            value={endpoint}
            onChange={(e) => writeEndpoint(e.target.value)}
            placeholder={t.ai.keyEndpointPlaceholder}
            className={`${FIELD} font-mono`}
            autoComplete="off"
            spellCheck={false}
          />
        </>
      )}
      {notes && <ByokNotes provider={provider} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          className={`flex items-center gap-1 text-[10px] ${complete ? 'text-ink' : 'text-muted'}`}
        >
          {complete ? <IcCheck size={9} /> : <IcX size={9} />}
          {/* Three states, not two: a key with no endpoint is stored and
              still unusable, and saying only "a key is stored" would leave
              the user waiting for a button that never lights up. */}
          {complete
            ? t.ai.keyStored
            : value
              ? t.ai.keyEndpointNone
              : t.ai.keyNone}
        </span>
        <a
          href={provider.keysUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-center gap-1 text-[10.5px] text-accent hover:underline"
        >
          {t.ai.keyGet} <IcExternal size={10} />
        </a>
        {(value || endpoint) && (
          <button
            type="button"
            className="cursor-pointer text-[10.5px] text-accent hover:underline"
            onClick={() => {
              // Both halves, because half a credential left behind is a
              // setting that reads as configured and runs nothing.
              write('')
              writeEndpoint('')
            }}
          >
            {t.ai.keyRemove}
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * One generation, from queued to whatever ended it.
 *
 * Progress is a bar AND a word: `docs/accessibility.md` records "state
 * conveyed by colour alone" as an open debt of this app, and a new surface
 * must not add to it. The cold-start wait says what it is waiting for rather
 * than spinning silently — `cold-start` exists as a state precisely so this
 * row can name it.
 */
export function AiJobRow({
  entry,
  onCancel,
  onDismiss,
  onCollectAgain,
}: {
  entry: AiJobEntry
  onCancel: (jobId: string) => void
  onDismiss: (jobId: string) => void
  /** Bring in a result kept on the deployment that could not be collected yet (27.3.5). */
  onCollectAgain?: (jobId: string) => void
}) {
  const t = useI18n()
  const locale = useLocale()
  const { snapshot } = entry
  const done = isTerminal(snapshot.state)
  const failed = done && snapshot.state !== 'succeeded'
  const action = t.ai.actions[snapshot.actionId]
  const percent = Math.round(Math.min(1, Math.max(0, snapshot.progress)) * 100)

  return (
    <div className="space-y-1.5 border-b border-bord py-2 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <IcSparkles size={12} className="flex-none text-muted" />
        <span className="text-[11.5px] font-medium">{action}</span>
        <span
          className="flex items-center gap-1 rounded-full bg-panel2 px-1.5 py-0.5 text-[10px] font-medium"
          style={{ color: failed ? RED : done ? GREEN : undefined }}
        >
          {failed ? <IcAlert size={9} /> : done ? <IcCheck size={9} /> : null}
          {aiStateLabel(t, snapshot.state)}
        </span>
        <span className="flex-1" />
        {!done && (
          <button
            type="button"
            className="cursor-pointer text-[10.5px] text-accent hover:underline"
            onClick={() => onCancel(snapshot.jobId)}
          >
            {t.ai.cancel}
          </button>
        )}
        {done && onCollectAgain && entry.failure?.reason === 'result-pending' && (
          <button
            type="button"
            className="cursor-pointer text-[10.5px] text-accent hover:underline"
            onClick={() => onCollectAgain(snapshot.jobId)}
          >
            {t.ai.collectAgain}
          </button>
        )}
        {done && (
          <button
            type="button"
            className="cursor-pointer text-[10.5px] text-muted hover:text-ink"
            onClick={() => onDismiss(snapshot.jobId)}
          >
            {t.ai.dismiss}
          </button>
        )}
      </div>

      {!done && (
        <div
          role="progressbar"
          aria-label={t.ai.progressAria(action, percent)}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1 w-full overflow-hidden rounded-full bg-panel2"
        >
          <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      )}

      {snapshot.state === 'cold-start' && (
        <p className="text-[10.5px] text-muted">{snapshot.coldStartCause === 'model-staging' ? t.ai.coldStartStagingHint : t.ai.coldStartHint}</p>
      )}
      {snapshot.queuePosition !== undefined && !done && (
        <p className="text-[10.5px] text-muted">{t.ai.queuePosition(snapshot.queuePosition)}</p>
      )}
      {entry.failure && (
        <p className="text-[10.5px] leading-relaxed" style={{ color: RED }}>
          {aiFailureMessage(t, entry.failure)}
        </p>
      )}
      {/* The id, on the row that failed. A bug report needs something to
          quote, and "the upscale didn't work" is not it (21.11). */}
      {failed && <AiTraceId traceId={snapshot.traceId} />}
      {snapshot.state === 'succeeded' && (
        <p className="text-[10.5px] text-muted">
          {aiCostSentence(t, locale, entry.cost)}
        </p>
      )}
    </div>
  )
}

/**
 * The id a bug report is made of (21.11).
 *
 * A failed generation is worth nothing to whoever has to explain it unless
 * the person who saw it can hand over something to look up. This is that
 * something: one click, one string, and the trace it copies is on every log
 * line, on the ledger row and — where the job produced one — on the asset.
 *
 * Shown in full rather than truncated. An id abbreviated for tidiness is an
 * id that gets retyped wrongly into an issue, and the whole point is that it
 * can be pasted.
 */
export function AiTraceId({ traceId }: { traceId: string }) {
  const t = useI18n()
  const [copied, setCopied] = useState(false)
  if (!traceId) return null

  return (
    <button
      type="button"
      className="flex max-w-full cursor-pointer items-center gap-1 text-[10px] text-muted hover:text-ink"
      title={t.ai.copyTraceHint}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(traceId)
          .then(() => {
            setCopied(true)
            // Long enough to be seen, short enough that the row does not
            // stay stuck in a state that is no longer true.
            setTimeout(() => setCopied(false), 2000)
          })
          .catch(() => {
            /* a browser that refuses the clipboard still shows the id */
          })
      }}
    >
      {copied ? <IcCheck size={9} /> : <IcCopy size={9} />}
      <span className="truncate font-mono">{copied ? t.ai.copied : traceId}</span>
    </button>
  )
}

/**
 * One finished generation, from the record that survived the reload.
 *
 * `AiJobRow` is the live view and this is the historical one, and they are
 * deliberately different shapes: a running job has progress and a cancel
 * button, and a job that ended two days ago has a cost, a backend and an id.
 * Merging them would give the past a cancel button and the present a bill.
 */
export function AiHistoryRow({ entry }: { entry: AiHistoryEntry }) {
  const t = useI18n()
  const locale = useLocale()
  const timeAgo = useTimeAgo()
  const failed = entry.state !== 'succeeded'

  return (
    <div className="space-y-1 border-b border-bord py-1.5 last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-medium">{t.ai.actions[entry.actionId]}</span>
        <span className="text-[10px]" style={{ color: failed ? RED : GREEN }}>
          {aiStateLabel(t, entry.state)}
        </span>
        <span className="flex-1" />
        <span className="text-[10px] text-muted">{timeAgo(entry.endedAt)}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 text-[10px] text-muted">
        {/* Where it ran, because that is who was billed. */}
        <span>{t.ai.provenanceBackendLabel[entry.backend]}</span>
        {/*
         * The cost, and only where there is one to state.
         *
         * A job that FAILED has no cost because it failed, and "the backend
         * reported no worker time" is a sentence about a job that ran —
         * putting it under a failure explains the wrong thing. The failure's
         * own sentence, below, is the explanation that belongs there.
         */}
        {entry.costUsd !== undefined ? (
          <span>
            {t.ai.actualCost(
              formatMoney(locale, entry.costUsd),
              Math.round(entry.gpuSeconds ?? 0),
            )}
          </span>
        ) : (
          !failed && <span>{t.ai.notifyNoWorkerTime}</span>
        )}
      </div>
      {entry.failureReason && (
        <p className="text-[10px] leading-relaxed" style={{ color: RED }}>
          {t.ai.failure[entry.failureReason]}
        </p>
      )}
      <AiTraceId traceId={entry.traceId} />
    </div>
  )
}
