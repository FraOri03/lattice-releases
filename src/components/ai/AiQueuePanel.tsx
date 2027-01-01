import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { env } from '@/lib/env'
import { projectFolderName } from '@/lib/storage/driveProjectFolder'
import { useI18n } from '@/lib/i18n'
import { activeEntries, useAiJobs, type AiJobEntry } from '@/lib/ai/jobsStore'
import { isTerminal } from '@/lib/ai/jobModel'
import { aiFailureMessage, aiStateLabel } from '@/lib/ai/strings'
import {
  aiJobMark,
  formatDuration,
  jobTiming,
  outputHome,
  type AiJobTiming,
} from '@/lib/ai/queue'
import { AiTraceId } from './parts'
import { IcAlert, IcCheck, IcClock, IcFolder, IcSparkles, IcX } from '@/components/Icons'

/**
 * The creation queue: every generation this browser has started, what it is
 * doing right now, and the folder its result will land in.
 *
 * ## Why it is not the AI panel's job list
 *
 * The AI panel already lists jobs, and deliberately keeps them thin: it is a
 * surface about *cost*, opened before a run to answer "have I got room for
 * this", and a run is one line of it. This one is opened *during* a run, from
 * whatever the user moved on to, and answers a different question in four
 * figures — how far, how long so far, how long left, and where it lands.
 *
 * Both read the same store, which is the point: `jobsStore` outlives every
 * panel, so two views of one job cannot disagree about it.
 *
 * ## Why the clock is computed and not counted
 *
 * Nothing here holds a timer per job. One interval ticks while something is
 * running, every figure on screen is arithmetic on `Date.now()` against the
 * snapshot, and the interval stops the moment the last job settles — a panel
 * that re-renders once a second forever, to show numbers that have stopped
 * changing, is a battery cost with nothing on the other side of it.
 *
 * The honesty rule the whole surface is built on: `queue.ts` returns `null`
 * rather than a guess, and every `null` is rendered as an em dash or as an
 * explicit ceiling. A queue whose figures are invented is worse than no
 * queue, because the user cannot tell which of the two they are looking at.
 */

const GREEN = '#14ae5c'
const RED = '#f24822'

/**
 * `Date.now()` on a one-second tick, and only while `active`.
 *
 * The clock is state of the *view*, not of the job: the store is written when
 * the backend says something, which on a sixty-second generation is four or
 * five times. Everything between those polls — elapsed, remaining, the second
 * hand — is this hook.
 */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

/**
 * One progress bar. `percent` is `null` for a job that has not reported any
 * progress yet — those get a moving stripe rather than a 0% that would read
 * as "started and got nowhere".
 */
function Bar({
  percent,
  color = 'var(--accent)',
  label,
  running,
}: {
  percent: number | null
  color?: string
  label: string
  running: boolean
}) {
  return (
    <div
      className="h-1 overflow-hidden rounded-full bg-panel2"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent === null ? undefined : Math.round(percent * 100)}
    >
      {percent === null ? (
        <div
          className={
            running
              ? 'h-full w-1/3 animate-pulse rounded-full'
              : 'h-full w-full rounded-full opacity-40'
          }
          style={{ background: color }}
        />
      ) : (
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${Math.max(percent * 100, 2)}%`, background: color }}
        />
      )}
    </div>
  )
}

/** A label over a figure, in the row's two-column readout. */
function Figure({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[9.5px] tracking-wide text-muted uppercase">{label}</div>
      <div className="truncate text-[11px] font-medium tabular-nums" title={title}>
        {value}
      </div>
    </div>
  )
}

/**
 * Where the result of this job goes, in the words the user would use to find
 * it again: the project, then the sidebar section — and, when Drive is
 * verified, the path it is mirrored to underneath.
 *
 * Read from the action's declared output rather than from anything the job
 * reports, because it has to be true *before* the job finishes: a destination
 * that only appears once the file exists is not a destination, it is a
 * receipt. The three homes are the three `persistResult` actually has — an
 * image becomes an asset, a set design goes straight into Photo mode, and a
 * text answer is written into no folder at all.
 */
function Destination({ entry }: { entry: AiJobEntry }) {
  const t = useI18n()
  const project = useStore((s) => s.projects[entry.projectId])
  const driveOn = useSyncStore((s) => s.provider === 'google-drive')
  const home = outputHome(entry.snapshot.actionId)
  const name = project?.name ?? entry.projectId

  const line =
    home === 'assets'
      ? t.aiQueue.destAssets(name)
      : home === 'scene'
        ? t.aiQueue.destScene(name)
        : t.aiQueue.destInline

  const note =
    home === 'assets'
      ? driveOn
        ? t.aiQueue.destAssetsDrive(
            `${env.driveAppFolder}/projects/${projectFolderName(project?.name, entry.projectId)}/assets`,
          )
        : t.aiQueue.destAssetsLocal
      : home === 'scene'
        ? t.aiQueue.destSceneTitle
        : t.aiQueue.destInlineTitle

  return (
    <div className="mt-1.5 flex items-start gap-1.5 text-[10px] text-muted">
      <IcFolder size={10} className="mt-[3px] flex-none" aria-hidden />
      <div className="min-w-0">
        <span className="sr-only">{t.aiQueue.destination}: </span>
        <span className="font-medium text-ink">{line}</span>
        <span className="block leading-snug break-words">{note}</span>
      </div>
    </div>
  )
}

/** The two clocks, side by side, with the difference between them stated. */
function Clocks({ timing }: { timing: AiJobTiming }) {
  const t = useI18n()
  const left =
    timing.remainingMs === null
      ? { value: t.aiQueue.unknown, title: t.aiQueue.unknownTitle }
      : timing.remainingKind === 'ceiling'
        ? {
            value: t.aiQueue.atMost(formatDuration(timing.remainingMs)),
            title: t.aiQueue.ceilingTitle,
          }
        : {
            value: formatDuration(timing.remainingMs),
            title: t.aiQueue.projectedTitle,
          }

  return (
    <div className="mt-1.5 grid grid-cols-2 gap-x-3">
      <Figure label={t.aiQueue.elapsed} value={formatDuration(timing.elapsedMs)} />
      <Figure label={t.aiQueue.remaining} value={left.value} title={left.title} />
    </div>
  )
}

function QueueRow({
  entry,
  now,
  onCancel,
  onDismiss,
}: {
  entry: AiJobEntry
  now: number
  onCancel: (jobId: string) => void
  onDismiss: (jobId: string) => void
}) {
  const t = useI18n()
  const { snapshot } = entry
  const done = isTerminal(snapshot.state)
  const failed = done && snapshot.state !== 'succeeded'
  const action = t.ai.actions[snapshot.actionId]
  const timing = jobTiming(snapshot, aiJobMark(snapshot.jobId), now)
  const color = failed ? RED : done ? GREEN : 'var(--accent)'

  return (
    <li className="px-3 py-2">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium">{action}</span>
        <span
          className="flex flex-none items-center gap-1 text-[10.5px] font-semibold tabular-nums"
          style={{ color: done ? color : undefined }}
        >
          {failed ? <IcAlert size={9} /> : done ? <IcCheck size={9} /> : null}
          {done || timing.percent === null
            ? aiStateLabel(t, snapshot.state)
            : `${Math.round(timing.percent * 100)}%`}
        </span>
        {done ? (
          <button
            type="button"
            className="flex-none cursor-pointer text-[10.5px] text-muted hover:text-ink"
            onClick={() => onDismiss(snapshot.jobId)}
          >
            {t.ai.dismiss}
          </button>
        ) : (
          <button
            type="button"
            className="flex-none cursor-pointer text-[10.5px] text-accent hover:underline"
            onClick={() => onCancel(snapshot.jobId)}
          >
            {t.ai.cancel}
          </button>
        )}
      </div>

      {!done && (
        <p className="mt-0.5 text-[10px] text-muted">
          {aiStateLabel(t, snapshot.state)}
          {snapshot.queuePosition !== undefined
            ? ` · ${t.ai.queuePosition(snapshot.queuePosition)}`
            : ''}
        </p>
      )}

      <div className="mt-1.5">
        <Bar
          percent={timing.percent}
          color={color}
          running={!done}
          label={t.ai.progressAria(action, Math.round((timing.percent ?? 0) * 100))}
        />
      </div>

      {done ? (
        <p className="mt-1.5 text-[10px] text-muted tabular-nums">
          {t.aiQueue.took(formatDuration(timing.elapsedMs))}
        </p>
      ) : (
        <Clocks timing={timing} />
      )}

      <Destination entry={entry} />

      {snapshot.state === 'cold-start' && (
        <p className="mt-1 text-[10px] leading-snug text-muted">{snapshot.coldStartCause === 'model-staging' ? t.ai.coldStartStagingHint : t.ai.coldStartHint}</p>
      )}
      {entry.failure && (
        <p className="mt-1 text-[10px] leading-snug" style={{ color: RED }}>
          {aiFailureMessage(t, entry.failure)}
        </p>
      )}
      {failed && (
        <div className="mt-1">
          <AiTraceId traceId={snapshot.traceId} />
        </div>
      )}
    </li>
  )
}

export default function AiQueuePanel({ onClose }: { onClose: () => void }) {
  const t = useI18n()
  const entries = useAiJobs((s) => s.entries)
  const cancel = useAiJobs((s) => s.cancel)
  const dismiss = useAiJobs((s) => s.dismiss)
  const setAiPanelOpen = useUiStore((s) => s.setAiPanelOpen)
  const heading = useRef<HTMLHeadingElement>(null)

  const running = activeEntries(entries)
  const finished = entries.filter((e) => isTerminal(e.snapshot.state))
  const now = useNow(running.length > 0)

  // focus lands inside the panel when it opens; the tab puts it back on close
  useEffect(() => heading.current?.focus(), [])

  const toPanel = () => {
    setAiPanelOpen(true)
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
          <IcClock size={14} className="text-accent" /> {t.aiQueue.title}
        </h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toPanel}
            className="icon-btn"
            aria-label={t.aiQueue.openPanel}
            title={t.aiQueue.openPanelTitle}
          >
            <IcSparkles size={14} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn"
            aria-label={t.aiQueue.close}
          >
            <IcX size={14} />
          </button>
        </div>
      </div>

      <div className="flex-none border-b border-bord px-3 py-1.5">
        <p className="text-[10.5px] text-muted" role="status">
          {running.length > 0 ? t.aiQueue.running(running.length) : t.aiQueue.idle}
        </p>
      </div>

      {entries.length === 0 ? (
        <div className="px-3 py-6 text-center">
          <IcClock size={18} className="mx-auto mb-1.5 text-muted" aria-hidden />
          <p className="text-[11.5px] font-medium">{t.aiQueue.empty}</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted">{t.aiQueue.emptyHint}</p>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-bord overflow-y-auto">
          {running.map((entry) => (
            <QueueRow
              key={entry.snapshot.jobId}
              entry={entry}
              now={now}
              onCancel={(id) => void cancel(id)}
              onDismiss={dismiss}
            />
          ))}
          {finished.length > 0 && (
            <li className="bg-panel2/40 px-3 py-1 text-[9.5px] font-semibold tracking-widest text-muted uppercase">
              {t.aiQueue.finished}
            </li>
          )}
          {finished.map((entry) => (
            <QueueRow
              key={entry.snapshot.jobId}
              entry={entry}
              now={now}
              onCancel={(id) => void cancel(id)}
              onDismiss={dismiss}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
