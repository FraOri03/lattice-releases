import { useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useTimeAgo } from '@/lib/i18n'
import { useMyRole, usePeers } from '@/lib/collab/useCollab'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toaster'
import {
  AI_REPORT_REASONS,
  clearContentReport,
  fileContentReport,
  isWithheld,
  mayReportAiContent,
  mayReviewAiReport,
  readContentReport,
  type AiContentReport,
  type AiReportReason,
} from '@/lib/ai/contentReport'
import { isAiGenerated } from '@/lib/ai/provenance'
import type { AssetDoc } from '@/types/model'
import { IcAlert, IcSparkles } from '@/components/Icons'

/**
 * Reporting a generated asset, and what the room sees while it is being
 * decided (Phase 21.9, #269).
 *
 * The surface half of `src/lib/ai/contentReport.ts`, which holds the rules
 * and the reasoning. Three pieces, and they appear in different places on
 * purpose:
 *
 *  - {@link AiGeneratedBadge} wherever a generated asset is rendered, so it
 *    is identifiable as generated **without inspecting metadata**. A label
 *    inside the app is the half of transparency that cannot be stripped —
 *    a file's metadata can be deleted by anyone, and this cannot.
 *  - {@link WithheldNotice} in place of the asset once it is reported, at
 *    every site that would have drawn it.
 *  - {@link AssetReportControls} in the inspector, next to Download, because
 *    that is where somebody already goes to act on a file.
 */

/** Whether this asset is currently being withheld, and who may do what. */
export function useAssetReport(asset: AssetDoc | undefined) {
  const role = useMyRole()
  // Presence, only to tell a shared project from a solo one — the sentence
  // in the dialog changes, because "hidden from everyone" is a strange
  // promise to make to somebody working alone.
  const shared = usePeers().length > 0
  const report = readContentReport(asset?.contentReport)
  return {
    report,
    withheld: isWithheld(report),
    mayReport: mayReportAiContent(role),
    mayReview: mayReviewAiReport(role),
    shared,
  }
}

/** The same question without the hooks, for a render site that has the asset. */
export function assetIsWithheld(asset: AssetDoc | undefined): boolean {
  return isWithheld(readContentReport(asset?.contentReport))
}

/**
 * The in-app marking: this was generated.
 *
 * Small, always present, and never conditional on a setting. The issue asks
 * for a generated asset to be identifiable inside the app without opening
 * metadata, and a badge that could be switched off would not answer it.
 */
export function AiGeneratedBadge({ className = '' }: { className?: string }) {
  const t = useI18n()
  return (
    <span
      title={t.ai.badgeAiTitle}
      className={`pointer-events-none inline-flex select-none items-center gap-0.5 rounded-full bg-panel2/90 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-ink uppercase ${className}`}
    >
      <IcSparkles size={9} aria-hidden />
      {t.ai.badgeAi}
      <span className="sr-only">{t.ai.badgeAiTitle}</span>
    </span>
  )
}

/** The badge, only where the asset actually was generated. */
export function AiAssetBadge({ asset, className }: { asset: AssetDoc; className?: string }) {
  if (!isAiGenerated(asset.ai)) return null
  return <AiGeneratedBadge className={className} />
}

/**
 * What is drawn instead of a reported asset.
 *
 * It says who reported it and why, rather than rendering a blank box: a
 * placeholder that explains nothing turns a moderation action into a
 * suspected bug, and the next thing that happens is somebody refreshing.
 */
export function WithheldNotice({ report }: { report: AiContentReport }) {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  return (
    <div className="flex h-full min-h-16 w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-bord bg-panel2 p-3 text-center">
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
        <IcAlert size={12} /> {t.ai.report.withheldTitle}
      </span>
      <span className="text-[10.5px] leading-relaxed text-muted">
        {t.ai.report.withheldBy(report.byName, t.ai.report.reason[report.reason])}
      </span>
      <span className="text-[10px] text-muted">
        {t.ai.report.reportedAt(report.byName, timeAgo(report.at))}
      </span>
    </div>
  )
}

/**
 * The whole report-and-remove path, in the inspector.
 *
 * One component rather than two because the states are one flow seen from
 * two roles: nothing filed yet (report it), filed (review it, or wait for
 * somebody who can), reviewed and kept (a note that says so).
 */
export function AssetReportControls({ asset }: { asset: AssetDoc }) {
  const t = useI18n()
  const { report, withheld, mayReport, mayReview, shared } = useAssetReport(asset)
  const patchAsset = useStore((s) => s.patchAsset)
  const purgeAsset = useStore((s) => s.purgeAsset)
  const [open, setOpen] = useState(false)

  if (withheld && report) {
    return (
      <div className="mt-2 space-y-1.5 rounded-md border border-bord bg-panel2 p-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium">
          <IcAlert size={12} /> {t.ai.report.reviewTitle}
        </p>
        <p className="text-[10.5px] leading-relaxed text-muted">
          {t.ai.report.withheldBy(report.byName, t.ai.report.reason[report.reason])}
        </p>
        {report.note && (
          <p className="text-[10.5px] leading-relaxed text-ink italic">{report.note}</p>
        )}
        {mayReview ? (
          <div className="flex gap-2">
            <button
              type="button"
              className="btn flex-1 !py-1 text-[11px]"
              onClick={() => {
                const me = currentIdentity()
                patchAsset(asset.id, {
                  contentReport: clearContentReport(report, {
                    id: me.userId,
                    name: me.name,
                  }),
                })
                toast.success(t.ai.report.keptTitle, t.ai.report.keptBody)
              }}
            >
              {t.ai.report.keep}
            </button>
            <button
              type="button"
              className="btn flex-1 !py-1 text-[11px]"
              onClick={async () => {
                /*
                 * `purgeAsset`, which is the destroy that already exists —
                 * this path routes an existing power rather than adding a
                 * new one. Asked first, because deleting bytes is irreversible.
                 */
                if (!(await confirmDialog({ title: t.ai.report.removeConfirm, confirmLabel: t.ai.report.remove, danger: true }))) return
                purgeAsset(asset.id)
                toast.success(t.ai.report.removedTitle)
              }}
            >
              {t.ai.report.remove}
            </button>
          </div>
        ) : (
          <p className="text-[10.5px] leading-relaxed text-muted">{t.ai.report.cannotReview}</p>
        )}
      </div>
    )
  }

  if (report?.clearedAt !== undefined) {
    return (
      <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
        {t.ai.report.clearedBy(report.clearedBy ?? report.byName)}
      </p>
    )
  }

  if (!mayReport) return null

  if (!open) {
    return (
      <button
        type="button"
        className="mt-2 cursor-pointer text-[10.5px] text-muted hover:text-ink"
        onClick={() => setOpen(true)}
      >
        {t.ai.report.open}
      </button>
    )
  }

  return (
    <ReportForm
      shared={shared}
      onCancel={() => setOpen(false)}
      onSubmit={(reason, note) => {
        const me = currentIdentity()
        patchAsset(asset.id, {
          contentReport: fileContentReport({ id: me.userId, name: me.name }, reason, note),
        })
        setOpen(false)
        toast.success(t.ai.report.filedTitle, t.ai.report.filedBody)
      }}
    />
  )
}

function ReportForm({
  shared,
  onSubmit,
  onCancel,
}: {
  shared: boolean
  onSubmit: (reason: AiReportReason, note: string) => void
  onCancel: () => void
}) {
  const t = useI18n()
  const [reason, setReason] = useState<AiReportReason>('sexual')
  const [note, setNote] = useState('')

  return (
    <div className="mt-2 space-y-2 rounded-md border border-bord bg-panel2 p-2">
      <p className="text-[11px] font-medium">{t.ai.report.title}</p>
      <p className="text-[10.5px] leading-relaxed text-muted">
        {shared ? t.ai.report.body : t.ai.report.soloNote}
      </p>

      <label className="block text-[10px] font-medium text-muted" htmlFor="ai-report-reason">
        {t.ai.report.reasonLabel}
      </label>
      <select
        id="ai-report-reason"
        className="field"
        value={reason}
        onChange={(e) => setReason(e.target.value as AiReportReason)}
      >
        {AI_REPORT_REASONS.map((value) => (
          <option key={value} value={value}>
            {t.ai.report.reason[value]}
          </option>
        ))}
      </select>

      <label className="block text-[10px] font-medium text-muted" htmlFor="ai-report-note">
        {t.ai.report.noteLabel}
      </label>
      <input
        id="ai-report-note"
        className="field"
        value={note}
        placeholder={t.ai.report.notePlaceholder}
        onChange={(e) => setNote(e.target.value)}
      />

      <div className="flex gap-2">
        <button
          type="button"
          className="btn flex-1 !py-1 text-[11px]"
          onClick={() => onSubmit(reason, note)}
        >
          {t.ai.report.submit}
        </button>
        <button type="button" className="btn flex-1 !py-1 text-[11px]" onClick={onCancel}>
          {t.ai.report.cancel}
        </button>
      </div>
    </div>
  )
}
