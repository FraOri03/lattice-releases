import { useSyncExternalStore } from 'react'
import { IcX } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { downloadJob, exportJobs, type ExportJobState } from '@/lib/creative/services/exportJobs'
import { exportDialogText, registerExportDialogCatalogue } from '@/lib/creative/services/exportMessages'
import { creativeText } from '@/lib/creative/tools/terminology'

/**
 * Exports running in the background (26.12): each with its progress — a bar
 * when the encoder can say how far it is, a pulse when it cannot, never an
 * invented number — a way to stop it, and, when it is done, its download.
 *
 * The jobs are the window's (`exportJobs`), not this component's: the tray
 * lives in the shell, so switching environment unmounts nothing a job needs,
 * and a job started in one environment finishes while the person is in
 * another. A finished file downloads once by itself (the job does that, not
 * this tray); the tray keeps a way to download it again until it is cleared.
 */

registerExportDialogCatalogue()

export function ExportJobsTray() {
  const t = useI18n()
  const d = exportDialogText(t)
  const jobs = useSyncExternalStore(
    (fn) => exportJobs.subscribe(fn),
    () => exportJobs.list(),
  )
  if (!jobs.length) return null
  return (
    <section aria-label={d.jobs} className="pointer-events-auto absolute right-3 bottom-8 z-30 w-72 rounded-lg border border-bord bg-panel p-2 text-[11px] shadow-lg">
      <header className="mb-1 flex items-center gap-1">
        <h2 className="min-w-0 flex-1 font-semibold">{d.jobs}</h2>
        {jobs.some((j) => j.progress.phase !== 'running' && j.progress.phase !== 'queued') && (
          <button type="button" className="btn h-6 rounded px-1.5" onClick={() => exportJobs.clearFinished()}>
            {d.clear}
          </button>
        )}
      </header>
      <ul className="space-y-1.5">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} />
        ))}
      </ul>
    </section>
  )
}

function JobRow({ job }: { job: ExportJobState }) {
  const t = useI18n()
  const d = exportDialogText(t)
  const { phase, fraction } = job.progress
  const pct = fraction === null ? null : Math.round(fraction * 100)
  return (
    <li className="space-y-0.5">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate">{job.label}</span>
        {phase === 'running' && (
          <button type="button" className="icon-btn rounded p-0.5" aria-label={d.cancelJob} title={d.cancelJob} onClick={() => exportJobs.cancel(job.id)}>
            <IcX size={10} />
          </button>
        )}
        {phase === 'done' && (
          <button type="button" className="btn h-6 rounded px-1.5" onClick={() => downloadJob(job)}>
            {d.download}
          </button>
        )}
      </div>
      {phase === 'running' && (
        <div
          role="progressbar"
          aria-label={job.label}
          aria-valuemin={0}
          aria-valuemax={100}
          {...(pct === null ? {} : { 'aria-valuenow': pct })}
          aria-valuetext={d.jobRunning(pct)}
          className="h-1.5 overflow-hidden rounded bg-bord"
        >
          <div className={pct === null ? 'h-full w-1/3 animate-pulse rounded bg-accent' : 'h-full rounded bg-accent transition-[width]'} style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
      )}
      {phase !== 'running' && (
        <p className={phase === 'failed' ? 'font-medium text-ink' : 'text-muted'} role={phase === 'failed' ? 'alert' : 'status'}>
          {phase === 'done' ? d.jobDone : phase === 'failed' ? d.jobFailed(job.errorKey ? creativeText(t, job.errorKey) : (job.error ?? '')) : d.jobCancelled}
        </p>
      )}
    </li>
  )
}
