import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { usePhotoStore } from '@/store/photoStore'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole, usePeers } from '@/lib/collab/useCollab'
import { peerJobs } from '@/lib/ai/sharedJob'
import { useOnline } from '@/lib/net/useOnline'
import { useI18n, useLocale } from '@/lib/i18n'
import { aiPanelCopy } from '@/lib/i18n/aiPanelMessages'
import { AI_ACTION_IDS } from '@/lib/ai/actions'
import { aiAvailability } from '@/lib/ai/availability'
import { useLocalHealth } from '@/lib/ai/comfy/useLocalHealth'
import { useAiCapabilities } from '@/lib/ai/useAiCapabilities'
import { useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import { formatCostRange, formatMoney, gpuSecondsForMoney } from '@/lib/ai/cost'
import { aiHistory } from '@/lib/ai/history'
import { aiUsageTotals, type AiUsageRow, type AiUsageTotals } from '@/lib/ai/usage'
import { hasHostedAiBackend } from '@/lib/env'
import { hasRunPodCredential } from '@/lib/ai/byok'
import { activeEntries, useAiJobs } from '@/lib/ai/jobsStore'
import { fetchAiAllowance } from '@/lib/ai/RunPodAiProvider'
import type { AiEstimateResponse } from '@/lib/ai/protocol'
import { McpLinkSection } from './McpLinkSection'
import { AiJobRow, AiMeter, AiUsageBar } from './parts'
import { IcChevronDown, IcSettings, IcSparkles, IcX } from '@/components/Icons'

/** The Windows program starts the ComfyUI of the PC itself, and this panel is a reason to (47.10). */
const ComfyHere = __DESKTOP__ ? lazy(() => import('@/desktop/ComfyHere')) : null

/**
 * The AI surface over the workspace: where the credits went, how much room is
 * left, what is running, and what each action would cost.
 *
 * Default-exported and reached only through `React.lazy` from
 * [`AiTab`](./AiTab.tsx) — this module is where the whole `lib/ai` seam
 * enters the graph, and it must not enter it on a page load that never opens
 * the panel.
 *
 * ## Why it is numbers and not sentences
 *
 * It used to carry the entire seam: every disclosure, every licence, the key
 * fields, the consent log and a paragraph of policy under each of twelve
 * actions. All of it true, and all of it in front of the one question
 * somebody opens a panel mid-work to ask — *what have I got left, and where
 * is it going*. So the panel answers that in bars: one per engine that can
 * bill somebody, in that vendor's own colour, with the spend beside it; then
 * the server's allowance, where a server is metering one.
 *
 * Everything that is read once and then configured — the engine, the keys,
 * the disclosures, the licences, the consent log, the history — is Settings →
 * AI ([`AiSettings`](./AiSettings.tsx)), one click away in the header.
 * Nothing was deleted in the move: what a job carries, where it goes, who is
 * billed and what may be done with the result are stated in full there, and
 * again beside the button at the moment of use, which is where a disclosure
 * was always owed. This panel launches nothing except the set designer.
 *
 * A section with nothing in it renders nothing at all. A heading followed by
 * a sentence explaining that there is no content under it is the shape this
 * panel had, and it is how a surface gets long without saying anything. The
 * price list gets the same treatment for the opposite reason — it always has
 * twelve rows of content and is wanted about as often — so it sits under the
 * bars, folded, with a count on its row.
 */
export default function AiPanel({ onClose }: { onClose: () => void }) {
  const t = useI18n()
  const locale = useLocale()
  const words = aiPanelCopy[locale]
  const online = useOnline()
  // `useOptionalAccount`, not `useAccount`: the identity only DECORATES this
  // surface — it decides which sentence the hosted backend gets — and a panel
  // that cannot render without the provider is a panel that cannot be tested
  // or reused. Anything that acts on the account still uses `useAccount`.
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const entries = useAiJobs((s) => s.entries)
  const cancel = useAiJobs((s) => s.cancel)
  const dismiss = useAiJobs((s) => s.dismiss)
  const collectAgain = useAiJobs((s) => s.collectAgain)
  const setViewMode = useStore((s) => s.setViewMode)
  const openSettings = useStore((s) => s.openSettings)
  const projectId = useStore((s) => s.activeProjectId)
  const actionsOpen = useUiStore((s) => s.aiActionsOpen)
  const setActionsOpen = useUiStore((s) => s.setAiActionsOpen)
  const heading = useRef<HTMLHeadingElement>(null)

  // focus lands inside the panel when it opens; AiTab puts it back on close
  useEffect(() => heading.current?.focus(), [])

  /*
   * The role, so the surface predicts what the endpoint will decide (21.7).
   *
   * A prediction, never an enforcement: `/api/ai/submit` reads the role from
   * the ACL and refuses again regardless. What it buys is a control that is
   * visibly unavailable with a reason, instead of a button that fails after
   * the user has committed to it.
   */
  const role = useMyRole()
  /*
   * The probe that fills the cache every "local" answer below is read from.
   *
   * `aiAvailability` resolves the local engine synchronously, out of a cache
   * with a short life, because a render cannot await a request to somebody's
   * own machine. Nothing else on this surface fills that cache: without this
   * line a healthy ComfyUI is reported as absent for the whole time the panel
   * is open. The answer itself is not read — it is a dependency of the
   * catalogue below, so that landing recomputes what "local" resolves to.
   */
  const localEngine = useLocalHealth()
  // The deployment's runtime answer, which narrows what the build predicted (27.2.2).
  const capabilities = useAiCapabilities()
  // The project's own AI policy (27.4.4), predicted with as the role is: the endpoint refuses regardless.
  const policy = useProjectAiPolicy(projectId, signedIn)?.policy ?? null
  const ctx = { online, signedIn, role, policy }
  // What the rest of the room is generating, from presence and nothing else.
  const roomJobs = peerJobs(usePeers())
  const running = activeEntries(entries)

  /*
   * The catalogue, resolved once for both the count and the list.
   *
   * The count is on the folded row, so this is needed whether or not anybody
   * unfolds it — and resolving it twice would read the vault's keys
   * twenty-four times per render instead of twelve.
   */
  const availabilities = useMemo(
    () => AI_ACTION_IDS.map((actionId) => aiAvailability(actionId, ctx)),
    // `localEngine` is here rather than in the body: the probe landing is what
    // turns "your ComfyUI is not answering" into a price, and a memo that did
    // not list it would keep the stale answer for as long as the panel is open.
    [online, signedIn, role, policy, localEngine, capabilities],
  )
  const runnable = availabilities.filter((a) => a.runnable).length

  /*
   * What has been spent, per provider, account-wide.
   *
   * Account-wide and not per project on purpose: a key is billed to a person,
   * not to a board, and "how much have I spent on Anthropic" is not a
   * question that changes when you open a different project. Read from the
   * vault rather than from `entries`, which is this page load's list — and
   * recomputed when a job settles, because that is when a row is written.
   */
  // The RunPod bar is enabled by either credential: the deployment's, or
  // one the user pasted for their own account.
  const usage = useMemo(
    () => aiUsageTotals(aiHistory(), hasHostedAiBackend || hasRunPodCredential()),
    [entries],
  )
  const windowed = usage.rows.some((row) => row.windows.length > 0)

  /*
   * The server's answer, asked once when the panel opens.
   *
   * `null` means "not asked, or the ask failed", and the panel shows no
   * allowance at all rather than a comfortable zero — a spend figure nobody
   * verified is exactly the reassurance this surface must not give. Asked
   * against the cheapest action in the catalogue, because the numbers that
   * matter here are the account's, not any one action's.
   */
  const [allowance, setAllowance] = useState<AiEstimateResponse | null>(null)
  useEffect(() => {
    let live = true
    void fetchAiAllowance('upscale', projectId).then((answer) => {
      if (live) setAllowance(answer)
    })
    return () => {
      live = false
    }
  }, [projectId])

  const toSettings = () => {
    openSettings('ai')
    onClose()
  }

  return (
    <div className="flex max-h-full min-h-0 flex-col">
      <div className="flex h-9 flex-none items-center justify-between border-b border-bord px-3">
        <h2
          ref={heading}
          tabIndex={-1}
          className="flex items-center gap-2 text-[11px] font-semibold tracking-widest text-muted uppercase outline-none"
        >
          <IcSparkles size={14} className="text-accent" /> {t.ai.panelTitle}
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toSettings}
            className="icon-btn"
            aria-label={t.ai.openAiSettings}
            title={t.ai.openAiSettings}
          >
            <IcSettings size={14} />
          </button>
          <button type="button" onClick={onClose} className="icon-btn" aria-label={t.ai.close}>
            <IcX size={14} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {/* ---- the link to what is open or selected (44.7) ---- */}
        <McpLinkSection />

        {/* ---- where the credits went ---- */}
        <section className="space-y-2.5">
          <SectionTitle>{t.ai.creditsTitle}</SectionTitle>
          {usage.rows.map((row) => (
            <UsageRow key={row.provider.id} row={row} basis={usage.basis} />
          ))}
          {/* What "full" means, said once for the group rather than guessed
              at four times — and the one clause that says two of these bars
              mean something else. The basis sentence is dropped when it would
              be describing no bars at all: with only a windowed provider in
              use, "nothing has run on any of these" is simply untrue. */}
          <p className="text-[10px] leading-relaxed text-muted">
            {(usage.basis !== 'none' || !windowed) && words.creditsBasis[usage.basis]}{' '}
            {windowed && words.creditsWindowNote}
          </p>
        </section>

        {/* ---- how much room is left, when a server is metering one ---- */}
        <AllowanceMeters allowance={allowance} />

        {/* ---- what the rest of the room is doing ---- */}
        {roomJobs.length > 0 && (
          <section>
            <SectionTitle>{t.ai.peerGeneratingTitle}</SectionTitle>
            {roomJobs.map((job) => (
              <p key={job.traceId} className="flex items-center gap-1.5 py-0.5 text-[10.5px]">
                <span
                  aria-hidden
                  className="inline-block size-1.5 flex-none rounded-full"
                  style={{ background: job.color ?? 'currentColor' }}
                />
                {t.ai.peerGenerating(job.name, t.ai.actions[job.actionId])}
              </p>
            ))}
          </section>
        )}

        {ComfyHere && (
          <Suspense fallback={null}>
            <ComfyHere brief />
          </Suspense>
        )}

        {/* ---- what is running, and only when something is ---- */}
        {entries.length > 0 && (
          <section>
            <SectionTitle>
              {t.ai.jobsTitle}
              {running.length > 0 && (
                <span className="ml-2 font-normal normal-case">
                  {t.ai.jobsRunning(running.length)}
                </span>
              )}
            </SectionTitle>
            {entries.map((entry) => (
              <AiJobRow
                key={entry.snapshot.jobId}
                entry={entry}
                onCancel={(id) => void cancel(id)}
                onDismiss={dismiss}
                onCollectAgain={(id) => void collectAgain(id)}
              />
            ))}
          </section>
        )}

        {/*
          ---- the catalogue, folded ----

          Below the bars and shut by default, because a price list is not what
          somebody opens this panel to see: they open it for the bill, and
          twelve rows of catalogue between that and the way out is the length
          this panel keeps being trimmed for. The folded row still carries the
          one fact worth having without opening it — how many of the twelve
          anything can actually run right now.

          Unfolded state lives in `useUiStore`, not here: this panel is a
          popover and is unmounted the moment the user clicks elsewhere, and
          local state would re-fold the list on every single open.
        */}
        <section>
          <h3 className="text-[10px] font-semibold tracking-widest text-muted uppercase">
            <button
              type="button"
              /* `uppercase` again, on the button: a form control's UA style
                 resets text-transform, so the heading around it does not
                 reach the label and this title alone would render in
                 sentence case among nine that do not. */
              className="flex min-h-6 w-full cursor-pointer items-center gap-2 text-left uppercase"
              aria-expanded={actionsOpen}
              onClick={() => setActionsOpen(!actionsOpen)}
            >
              {t.ai.actionsTitle}
              <span className="flex-1" />
              <span className="font-normal tracking-normal normal-case">
                {t.ai.actionsRunnable(runnable, availabilities.length)}
              </span>
              <IcChevronDown
                size={11}
                aria-hidden
                className={`flex-none transition-transform ${actionsOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </h3>
          {actionsOpen && (
            <div className="mt-1">
              {availabilities.map((availability) => {
                const actionId = availability.actionId
                const inPhoto = actionId === 'design-set'
                return (
                  <div
                    key={actionId}
                    className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-bord py-1.5 last:border-b-0"
                  >
                    <span className="text-[11.5px]">{t.ai.actions[actionId]}</span>
                    {availability.blocked && (
                      <span
                        className="rounded-full bg-panel2 px-1.5 py-0.5 text-[9.5px] text-muted"
                        title={t.ai.blocked[availability.blocked]}
                      >
                        {t.ai.blockedShort[availability.blocked]}
                      </span>
                    )}
                    <span className="flex-1" />
                    {inPhoto && availability.runnable ? (
                      <button
                        type="button"
                        className="cursor-pointer text-[10.5px] text-accent hover:underline"
                        onClick={() => {
                          setViewMode('photo')
                          usePhotoStore.getState().setAiPanelOpen(true)
                          onClose()
                        }}
                      >
                        {t.ai.openInPhoto}
                      </button>
                    ) : (
                      <span className="text-[10.5px] tabular-nums text-muted">
                        {availability.cost
                          ? formatCostRange(locale, availability.cost)
                          : t.ai.noEstimate}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* ---- the way to everything this panel stopped saying ---- */}
        <button
          type="button"
          onClick={toSettings}
          className="flex min-h-6 w-full cursor-pointer items-center gap-1.5 text-[10.5px] text-accent hover:underline"
        >
          <IcSettings size={11} /> {words.moreInSettings}
        </button>
      </div>
    </div>
  )
}

/**
 * One provider's row: the spend in both units it can be counted in, and the
 * reason nothing can run on it when nothing can.
 *
 * The two units are not interchangeable and neither stands in for the other:
 * a GPU job is priced in worker seconds and a language job in tokens, so the
 * row shows the money and then whichever second unit that provider actually
 * bills in. Printing "0 tokens" beside a rented GPU would be arithmetic
 * nobody performed.
 *
 * A provider that declares windows gets one bar per window *instead of* the
 * share bar — its name once, then the windows under it. Three bars for one
 * vendor is not what anybody asked to see, and a window measured against a
 * limit the user typed is the more specific answer.
 */
function UsageRow({ row, basis }: { row: AiUsageRow; basis: AiUsageTotals['basis'] }) {
  const t = useI18n()
  const locale = useLocale()
  const number = new Intl.NumberFormat(locale)

  /** Tokens, or worker seconds, or neither — whichever this spend was billed in. */
  const secondUnit = (tokens: number, gpuSeconds: number): string | null => {
    if (tokens > 0) return t.ai.creditsTokens(number.format(tokens))
    if (gpuSeconds > 0) return t.ai.creditsGpuSeconds(number.format(Math.round(gpuSeconds)))
    return null
  }

  const missingCredential = row.provider.byokId ? t.ai.creditsNoKey : t.ai.creditsNotInBuild

  if (row.windows.length > 0) {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className={`text-[11px] font-medium ${row.enabled ? '' : 'text-muted'}`}>{row.provider.label}</span>
          {!row.enabled && (
            <span className="rounded-full bg-panel2 px-1.5 py-0.5 text-[9.5px] text-muted">
              {missingCredential}
            </span>
          )}
        </div>
        {/* Not indented: every track in this group has to stay the same width
            or the bars stop being comparable, which is the only reason to draw
            them together. The name above them and the window on each row are
            what say these two belong to one vendor. */}
        <div className="space-y-1.5">
          {row.windows.map((slice) => {
            const spent = formatMoney(locale, slice.costUsd)
            const lines = [
              slice.ceilingUsd === null
                ? spent
                : t.ai.creditsOfLimit(spent, formatMoney(locale, slice.ceilingUsd)),
            ]
            const unit = secondUnit(slice.tokens, 0)
            if (unit) lines.push(unit)
            return (
              <AiUsageBar
                key={slice.window}
                label={t.ai.creditsWindow[slice.window]}
                ariaLabel={`${row.provider.label} — ${t.ai.creditsWindow[slice.window]}`}
                colour={row.provider.colour}
                lines={lines}
                valueText={lines.join(' · ')}
                // No declared ceiling is nothing to divide by, so the track
                // stays empty and the chip says why rather than the bar
                // implying a limit that was never published.
                fraction={slice.fraction ?? 0}
                enabled={row.enabled}
                note={slice.ceilingUsd === null ? t.ai.creditsNoLimit : undefined}
              />
            )
          })}
        </div>
      </div>
    )
  }

  const lines: string[] = []
  if (row.costUsd > 0) lines.push(formatMoney(locale, row.costUsd))
  const unit = secondUnit(row.tokens, row.gpuSeconds)
  if (unit) lines.push(unit)
  if (lines.length === 0) lines.push(t.ai.creditsNothing)

  return (
    <AiUsageBar
      label={row.provider.label}
      colour={row.provider.colour}
      lines={lines}
      valueText={lines.join(' · ')}
      // A share of nothing is not a share, so an empty group renders four
      // empty tracks rather than four identical quarters.
      fraction={basis === 'none' ? 0 : row.share}
      enabled={row.enabled}
      note={row.enabled ? undefined : missingCredential}
    />
  )
}

/**
 * The allowance, and only when a server answered with one.
 *
 * Three states collapse to two renderings: *nobody asked, or the ask failed*
 * and *the server meters nothing* both draw nothing at all, because a bar
 * against a ceiling that does not exist would invent one, and a paragraph
 * explaining the absence is the kind of prose this panel exists without.
 */
function AllowanceMeters({ allowance }: { allowance: AiEstimateResponse | null }) {
  const t = useI18n()
  const locale = useLocale()

  if (allowance === null || allowance.ceilingUsd === null) return null

  const ceiling = allowance.ceilingUsd
  const remaining = Math.max(0, allowance.remainingUsd ?? 0)
  const fraction = ceiling > 0 ? remaining / ceiling : 0
  /*
   * The same money in the unit somebody actually plans in. Floored rather
   * than rounded, and dropped entirely under a minute: "≈ 0 min" is a worse
   * answer than not answering, and rounding thirty seconds up to a minute
   * quotes time that is not there.
   */
  const gpuMinutes = Math.floor(gpuSecondsForMoney(remaining) / 60)
  const window = t.ai.budgetWindow(Math.round(allowance.windowMs / 3_600_000))

  return (
    <section className="space-y-2.5">
      <SectionTitle>{t.ai.meterTitle}</SectionTitle>
      <AiMeter
        label={t.ai.meterBudget}
        value={t.ai.meterBudgetValue(formatMoney(locale, remaining), formatMoney(locale, ceiling))}
        fraction={fraction}
        low={fraction <= 0.15}
        caption={gpuMinutes >= 1 ? `${t.ai.meterGpuMinutes(gpuMinutes)} · ${window}` : window}
      />
      {/* WHICH of the two allowances that bar is (21.7). The remedy differs:
          one waits for the window to roll, the other is a conversation with
          whoever else works here. */}
      <p className="text-[10px] leading-relaxed text-muted">{t.ai.budgetScope[allowance.scope]}</p>
      {allowance.maxInFlight > 0 && (
        <AiMeter
          label={t.ai.meterSlots}
          value={t.ai.meterSlotsValue(allowance.inFlight, allowance.maxInFlight)}
          fraction={allowance.inFlight / allowance.maxInFlight}
          low={allowance.inFlight >= allowance.maxInFlight}
        />
      )}
    </section>
  )
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-1.5 text-[10px] font-semibold tracking-widest text-muted uppercase">
      {children}
    </h3>
  )
}
