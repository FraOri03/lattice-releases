import { Suspense, lazy, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole } from '@/lib/collab/useCollab'
import { useOnline } from '@/lib/net/useOnline'
import { useI18n } from '@/lib/i18n'
import { aiSurfaceState } from '@/lib/ai/availability'
import { hasRunPodCredential } from '@/lib/ai/byok'
import { consentHistory } from '@/lib/ai/consent'
import { deploymentTakesReferences } from '@/lib/ai/registry'
import { INPUT_RETENTION_GRACE_MS, RESULT_RETENTION_MS } from '@/lib/infra/storagePolicy'
import { useLocalHealth } from '@/lib/ai/comfy/useLocalHealth'
import { useAiCapabilities } from '@/lib/ai/useAiCapabilities'
import { useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import { hasHostedAiBackend } from '@/lib/env'
import { aiHistory, clearAiHistory } from '@/lib/ai/history'
import { Card } from '@/components/settings/panels'
import { AiConsentRow, AiHistoryRow } from './parts'
import { AiEngineSettings } from './AiEngineSettings'
import { AiCard } from './AiCard'
import { AiActionsListCard, AiCostsCard, AiPrivacyCard, buildActionsModel } from './AiActionsCard'

/** The Windows program connects the AI apps of the PC (47.11). */
const AiApps = __DESKTOP__ ? lazy(() => import('@/desktop/AiApps')) : null

/**
 * Settings → AI: everything about the feature that is read once and then
 * configured.
 *
 * ## Why this is a section and not a block in the panel
 *
 * The board panel used to hold all of this, and the result was a surface
 * where "how much have I got left" was four screens above the fold. The two
 * kinds of information have different lifetimes: an allowance changes while
 * you work and belongs over the workspace, and an engine address, a licence
 * and a retention policy are read carefully once and then left alone. This is
 * where the second kind lives; the keys are next door, in `ApiKeys`.
 *
 * Nothing here is a summary of what the panel says — the panel no longer says
 * it. What a job carries, where it goes, who is billed and what may be done
 * with the result are stated here in full, and again beside the button at the
 * moment of use, which is the place a disclosure was always owed.
 *
 * ## Why it is not under Connected apps
 *
 * It was, as a nested block on the AI row, and it outgrew it: a row that
 * answers "what does this deployment talk to" cannot also carry twelve
 * actions, a consent log and a project's history without becoming the panel
 * this section exists to relieve.
 *
 * Lazily loaded from `panels.tsx`. The settings screen mounts on every page
 * load and must not drag the cost tables, the catalogue and the providers in
 * with it.
 */
export default function AiSettings() {
  const t = useI18n()
  const online = useOnline()
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const role = useMyRole()
  const projectId = useStore((s) => s.activeProjectId)
  // consent, the history and the engine preference live in storage rather than in a
  // store: this is what re-reads them after a field here has changed one
  const [revision, bump] = useState(0)
  void revision

  /*
   * The probe that fills the cache every "local" answer below is read from.
   *
   * `aiAvailability` resolves the local engine synchronously, out of a cache
   * with a short life, because a render cannot await a request to somebody's
   * own machine. The engine row above keeps its own probe — it checks an
   * address the user is *typing* — and it does not re-render this section
   * when its answer lands, so without this hook every disclosure below would
   * report a healthy ComfyUI as absent. The value is not read: it is here so
   * this section re-renders when the answer changes, and so the "use the
   * hosted backend instead" button below is followed by a recomputation.
   */
  const localEngine = useLocalHealth(0, { starts: false })
  void localEngine
  // Likewise the deployment's runtime answer: a withdrawn action is shown as
  // withdrawn once it lands, rather than discovered on press (27.2.2).
  const capabilities = useAiCapabilities()
  void capabilities

  const policy = useProjectAiPolicy(projectId, signedIn)?.policy ?? null
  const ctx = { online, signedIn, role, policy }
  const state = aiSurfaceState(ctx)
  // "Run it on the paid engine instead" is offerable when a RunPod account
  // is reachable at all — this deployment's, or the user's own.
  const hostedReady = (hasHostedAiBackend || hasRunPodCredential()) && signedIn
  const grants = consentHistory()
  const history = aiHistory(projectId)

  const model = buildActionsModel({
    ctx,
    state: t.ai.surface[state],
    online,
    hostedReady,
    onPreference: () => bump((n) => n + 1),
    estimateWhy: t.ai.estimateWhy,
    tokenEstimateWhy: t.ai.tokenEstimateWhy,
  })

  return (
    <>
      {/* which engine, and whether the free one is answering (21.6) */}
      <AiCard
        title={t.ai.engineTitle}
        description={<p className="text-[10.5px] leading-[17.06px] text-muted">{t.ai.engineBody}</p>}
      >
        <AiEngineSettings intro={false} />
      </AiCard>

      {AiApps && (
        <Suspense fallback={null}>
          {/* any account the server knows, not only Google's */}
          <AiApps signedIn={!!account && !account.providers.includes('mock')} />
        </Suspense>
      )}

      {/* 37.21: said once where it is the same, then a row each — see AiActionsCard */}
      <AiCostsCard model={model} />
      <AiActionsListCard model={model} />

      <Card title={t.ai.consentTitleList}>
        {grants.length === 0 ? (
          <p className="text-[11px] text-muted">{t.ai.consentEmpty}</p>
        ) : (
          grants.map((grant) => (
            <AiConsentRow
              key={`${grant.destination}:${grant.vendor}`}
              subject={grant}
              grantedAt={grant.grantedAt}
              onRevoked={() => bump((n) => n + 1)}
            />
          ))
        )}
        {/* What this deployment keeps, and for how long (27.3.4, 27.3.5) — only where it keeps anything. */}
        {deploymentTakesReferences() && (
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
            {t.ai.storageRetentionNote(INPUT_RETENTION_GRACE_MS / 3_600_000, RESULT_RETENTION_MS / 86_400_000)}
          </p>
        )}
      </Card>

      {/*
       * What ran in THIS project, from the vault rather than from the job
       * store (21.11).
       *
       * The store's list is this page load's and is gone on refresh — fine
       * for a live panel and useless for a bug report, because the moment
       * somebody decides to report a failure is usually after they refreshed.
       * Re-read on `revision` so clearing the list updates the section.
       */}
      <Card title={t.ai.historyTitle}>
        {history.length === 0 ? (
          <p className="text-[11px] text-muted">{t.ai.historyEmpty}</p>
        ) : (
          <>
            <p className="mb-1.5 text-[10.5px] leading-relaxed text-muted">{t.ai.historyBody}</p>
            {history.map((entry) => (
              <AiHistoryRow key={entry.traceId} entry={entry} />
            ))}
            <button
              type="button"
              className="mt-1.5 cursor-pointer text-[10.5px] text-accent hover:underline"
              onClick={() => {
                clearAiHistory()
                bump((n) => n + 1)
              }}
            >
              {t.ai.historyClear}
            </button>
          </>
        )}
      </Card>

      {/* last, as the frame draws it: the notes are what you read after you know what runs */}
      <AiPrivacyCard model={model} />
    </>
  )
}
