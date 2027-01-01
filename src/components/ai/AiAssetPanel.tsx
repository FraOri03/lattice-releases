import { useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { env } from '@/lib/env'
import { formatMoney } from '@/lib/ai/cost'
import {
  readProvenance,
  regenerationOf,
  type AiProvenance,
  type AiRegeneration,
} from '@/lib/ai/provenance'
import { formatReproKit, reproKitOf } from '@/lib/ai/reproKit'
import { useAiJobs } from '@/lib/ai/jobsStore'
import { duplicateJob, type AiPeerJob } from '@/lib/ai/sharedJob'
import { usePeers } from '@/lib/collab/useCollab'
import type { AssetDoc } from '@/types/model'
import { outputLicenceFor } from '@/lib/ai/licensing'
import { AiAttribution, AiLicenceNote, AiTraceId } from './parts'
import { IcAlert, IcCheck, IcCopy, IcSparkles } from '@/components/Icons'

/**
 * What made this asset, in the inspector where the asset already lives.
 *
 * The requirement it answers is "provenance is readable by a person, not a
 * JSON blob dumped into a tooltip" — so it is rows with labels, in the
 * reader's language, and the two numbers a person actually asks about (what
 * it cost, which seed) are first-class rather than buried in a parameter
 * dump.
 *
 * It also carries the two things that only make sense next to a generated
 * asset: the description field, because a filename is not an accessible
 * name and this is where somebody would fix that, and the regenerate
 * button, because the settings that made it are right here.
 *
 * Default-exported and lazily loaded. The Inspector is mounted on every page
 * load and this panel reaches the jobs store, which reaches the whole seam —
 * so importing it eagerly would undo the lazy chunk 21.3 built, for a panel
 * that only appears next to an asset an AI made.
 */
export default function AiAssetPanel({ asset }: { asset: AssetDoc }) {
  const t = useI18n()
  const locale = useLocale()
  const patchAsset = useStore((s) => s.patchAsset)
  const submit = useAiJobs((s) => s.submit)
  const projectId = useStore((s) => s.activeProjectId)
  const peers = usePeers()

  const provenance = readProvenance(asset.ai)
  if (!provenance) {
    /*
     * `ai` is set but unreadable: a record from a newer build. The asset
     * still renders — the bytes are what the user paid for — and the panel
     * says why it is not showing a history rather than showing a wrong one.
     */
    return asset.ai === undefined ? null : (
      <p className="mt-2 flex items-start gap-1.5 rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[11px] leading-relaxed text-muted">
        <IcAlert size={12} className="mt-0.5 flex-none" />
        {t.ai.provenanceUnreadable}
      </p>
    )
  }

  const regeneration = regenerationOf(provenance)
  const sources = provenance.sources ?? []
  /*
   * The backend this asset was made on, turned back into a disclosure so the
   * licence answer is about the run that happened. `vendor` is what the
   * record kept; a third-party asset with no vendor recorded resolves to the
   * unnamed sentence rather than to a confident wrong one.
   */
  const licence = outputLicenceFor(provenance.actionId, {
    destination: provenance.backend,
    cost: provenance.backend === 'device' ? 'free' : 'deployment',
    vendor: provenance.vendor,
  })

  return (
    <div className="mt-3 space-y-2 rounded-md border border-bord bg-panel2/40 p-2.5">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-widest text-accent uppercase">
        <IcSparkles size={13} /> {t.ai.provenanceTitle}
      </div>
      <p className="text-[10.5px] leading-relaxed text-muted">{t.ai.provenanceBody}</p>

      <dl className="space-y-1">
        <Row label={t.ai.provenanceAction} value={t.ai.actions[provenance.actionId]} />
        <Row
          label={t.ai.provenanceBackend}
          value={t.ai.provenanceBackendLabel[provenance.backend]}
        />
        {provenance.workflow && (
          <Row label={t.ai.provenanceWorkflow} value={provenance.workflow} />
        )}
        {provenance.models && provenance.models.length > 0 && (
          <Row label={t.ai.provenanceModels} value={provenance.models.join(', ')} />
        )}
        {provenance.seed !== undefined && (
          <Row label={t.ai.provenanceSeed} value={String(provenance.seed)} />
        )}
        {provenance.costUsd !== undefined && (
          <Row label={t.ai.provenanceCost} value={formatMoney(locale, provenance.costUsd)} />
        )}
        <Row
          label={t.ai.provenanceWhen}
          value={new Date(provenance.createdAt).toLocaleString(locale)}
        />
        {sources.length > 0 && (
          <Row label={t.ai.provenanceFrom} value={t.ai.provenanceFromCount(sources.length)} />
        )}
      </dl>

      <p className="text-[10.5px] leading-relaxed text-muted">
        {provenance.deterministic ? t.ai.provenanceDeterministic : t.ai.provenanceVaries}
      </p>

      {/* ---- what you may do with it, and whether the file says so (21.9) ---- */}
      <div className="space-y-1.5 border-t border-bord pt-2">
        <p className="text-[10px] font-semibold tracking-widest text-muted uppercase">
          {t.ai.licenceTitle}
        </p>
        {/*
         * Resolved from where this asset ACTUALLY ran, not from where the
         * action would run today. A user who has since switched to a local
         * ComfyUI must not be told a year-old image is covered by the
         * licences of models it was never made with.
         */}
        <AiLicenceNote licence={licence} />
        <AiAttribution licence={licence} />
      </div>

      <div className="space-y-1 border-t border-bord pt-2">
        <p className="text-[10px] font-semibold tracking-widest text-muted uppercase">
          {t.ai.markingTitle}
        </p>
        <p className="text-[10.5px] leading-relaxed text-muted">
          {provenance.marked === true
            ? t.ai.markingYes
            : provenance.marked === false
              ? t.ai.markingNo
              : t.ai.markingUnknown}
        </p>
      </div>

      {/* the description, because a filename is not an accessible name */}
      <div className="space-y-1 border-t border-bord pt-2">
        <label
          className="block text-[10px] font-medium text-muted"
          htmlFor={`alt-${asset.id}`}
        >
          {t.ai.altTitle}
        </label>
        <input
          id={`alt-${asset.id}`}
          className="field"
          value={asset.altText ?? ''}
          placeholder={t.ai.altPlaceholder}
          onChange={(e) =>
            /*
             * Writing here makes it the user's answer, so the provenance
             * stops claiming it came from the prompt. A description that
             * says where it came from is the difference between an
             * accessibility debt that is paid and one that looks paid.
             */
            patchAsset(asset.id, {
              altText: e.target.value,
              ai: { ...provenance, altTextSource: 'user' as const },
            })
          }
        />
        <p className="text-[10px] leading-relaxed text-muted">
          {!asset.altText
            ? t.ai.altMissing
            : provenance.altTextSource === 'prompt'
              ? t.ai.altFromPrompt
              : ''}
        </p>
      </div>

      <ReproKitButton provenance={provenance} assetId={asset.id} />

      {regeneration && (
        <RegenerateButton
          regeneration={regeneration}
          assetId={asset.id}
          projectId={projectId}
          duplicate={duplicateJob(peers, regeneration.actionId, asset.id)}
          onRun={(targetId) =>
            void submit({
              actionId: regeneration.actionId,
              projectId,
              params: regeneration.params,
              sourceAssetIds: regeneration.sources,
              // What the room sees, and what a second person is warned about
              // before they pay for the same thing twice (21.7).
              targetId,
            }).catch(() => {
              /* the job row in the AI panel carries the failure and its reason */
            })
          }
        />
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <dt className="w-20 flex-none text-[10.5px] text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 text-[11.5px] break-words">{value}</dd>
    </div>
  )
}

/**
 * The repro kit, on the asset it belongs to (21.11).
 *
 * A user reporting "this came out wrong" has the image in front of them and
 * nothing else. One click turns the provenance already written beside it
 * into everything somebody else needs to run the same job: the action, the
 * settings, the seed, the workflow version, the backend and the trace id.
 *
 * It carries no key and no token, and there is nothing to strip — provenance
 * never holds one. The prompt IS in it, deliberately: this is text the user
 * copies and decides who receives, and a kit without the prompt reproduces
 * nothing.
 */
function ReproKitButton({
  provenance,
  assetId,
}: {
  provenance: AiProvenance
  assetId: string
}) {
  const t = useI18n()
  const [copied, setCopied] = useState(false)

  return (
    <div className="space-y-1 border-t border-bord pt-2">
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-accent hover:underline"
        onClick={() => {
          const text = formatReproKit(
            reproKitOf(provenance, {
              assetId,
              appVersion: env.appVersion,
              appCommit: env.appCommit,
            }),
          )
          void navigator.clipboard
            ?.writeText(text)
            .then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 2000)
            })
            .catch(() => {
              /* a browser that refuses the clipboard still has the panel above */
            })
        }}
      >
        {copied ? <IcCheck size={10} /> : <IcCopy size={10} />}
        {copied ? t.ai.reproCopied : t.ai.reproCopy}
      </button>
      <p className="text-[10px] leading-relaxed text-muted">{t.ai.reproBody}</p>
      {provenance.traceId && <AiTraceId traceId={provenance.traceId} />}
    </div>
  )
}

/**
 * Regenerate, with the room's other work in view (21.7).
 *
 * Two people regenerating the same asset at the same moment is the concrete
 * shape of the "duplicate work" problem: same action, same target, two
 * reservations, two bills, one of which somebody is about to discover they
 * paid for by accident.
 *
 * It is made **visible and not coalesced**, and `sharedJob.ts` says why at
 * length: two runs belong to two people's allowances, tickets, provenance
 * and history, and handing one person the asset the other paid for would
 * make a ledger line describe work somebody else received. So the warning
 * appears, the button says "run it anyway", and a second run stays a
 * decision rather than an accident.
 */
function RegenerateButton({
  regeneration,
  assetId,
  duplicate,
  onRun,
}: {
  regeneration: AiRegeneration
  assetId: string
  projectId: string
  duplicate: AiPeerJob | null
  onRun: (targetId: string) => void
}) {
  const t = useI18n()
  const label = regeneration.reproduces ? t.ai.regenerate : t.ai.regenerateVary

  return (
    <div className="space-y-1.5">
      {duplicate && (
        <p
          className="flex items-start gap-1.5 rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[10.5px] leading-relaxed text-muted"
          role="status"
        >
          <IcAlert size={12} className="mt-0.5 flex-none" />
          {t.ai.duplicateWarning(duplicate.name, t.ai.actions[duplicate.actionId])}
        </p>
      )}
      <button
        type="button"
        className="btn w-full !py-1 text-[11px]"
        onClick={() => onRun(assetId)}
      >
        {duplicate ? t.ai.duplicateRunAnyway : label}
      </button>
    </div>
  )
}
