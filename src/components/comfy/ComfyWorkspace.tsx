import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'
import { useUiStore } from '@/store/useUiStore'
import { useComfyStore, type ComfySectionView } from '@/store/comfyStore'
import { useLocalHealth } from '@/lib/ai/comfy/useLocalHealth'
import type { LocalHealthState } from '@/lib/ai/comfy/health'
import { useEndpoint } from '@/lib/ai/comfy/useEndpoint'
import { objectInfo, resetObjectInfo, type ComfyCatalogue } from '@/lib/ai/comfy/objectInfo'
import { bundledWorkflows } from '@/lib/ai/comfy/graph'
import {
  graphProblems,
  layoutPrompt,
  parseWorkflowText,
  workflowFileText,
  WorkflowFormatError,
} from '@/lib/ai/comfy/workflowDoc'
import { toast } from '@/components/ui/Toaster'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import {
  IcCheck,
  IcComfyUI,
  IcDownload,
  IcExternal,
  IcLayout,
  IcPlay,
  IcRefresh,
  IcSettings,
  IcUpload,
  IcX,
} from '@/components/Icons'
import { canFrame, EmbeddedComfy } from './EmbeddedComfy'
import { ComfyGraph } from './ComfyGraph'
import { ComfyInspector } from './ComfyInspector'
import { ComfyNodePalette } from './ComfyNodePalette'
import { useComfyRun } from './useComfyRun'

/**
 * The ComfyUI section: your own ComfyUI, or the graphs behind the AI actions.
 *
 * ## Two views, and why the frame is the default
 *
 * The tab opens on the user's ComfyUI in a frame ({@link EmbeddedComfy}), and
 * the editor described below is one click away in the strip. That ordering is
 * the answer to the first thing anybody said after connecting an engine: they
 * had pointed Lattice at *their* ComfyUI — their nodes, their saved
 * workflows, their queue — and the tab answered with a picker listing four
 * graphs that were not theirs. The picker is the right surface for the
 * question it answers; it is the wrong thing to answer with first.
 *
 * A stored draft overrides that default, in `comfyStore`: a graph somebody
 * wired must not come back hidden behind a frame.
 *
 * ## What this tab is, now that it opens
 *
 * It was a disabled placeholder for a phase, next to an AI panel that was
 * already running jobs on the user's own ComfyUI. The engine had shipped; the
 * editor for the graphs it runs had not. This is that editor, and the split
 * it keeps with the panel beside it is deliberate:
 *
 *  - the **AI panel** runs a *catalogue action* — priced, validated, with a
 *    declared output and a ledger entry, on whichever engine is chosen;
 *  - this **section** runs *a graph*, on the local ComfyUI, exactly as it is
 *    on screen, with no catalogue in the way.
 *
 * The graphs are the same files. `bundledWorkflows()` reads what the action
 * map resolves and the container runs, so "this is what the button does" is
 * true by construction rather than by a copy somebody has to keep in step.
 *
 * ## It opens without an engine
 *
 * Health is a strip at the top, never a gate. Editing, importing, exporting
 * and laying out all work with ComfyUI switched off — only Run needs it, and
 * only Run is disabled. Somebody wiring a graph before they start the process
 * is doing ordinary work, and the version of this surface that refused to
 * load without a running engine would have been the one that made the tab
 * feel broken all over again.
 */
export default function ComfyWorkspace() {
  const doc = useComfyStore((s) => s.doc)
  const view = useComfyStore((s) => s.view)
  const setView = useComfyStore((s) => s.setView)
  const endpoint = useEndpoint()
  const [catalogue, setCatalogue] = useState<ComfyCatalogue | null>(null)
  const [frameKey, setFrameKey] = useState(0)
  /*
   * Bumped by the strip's "Check again". Without it that button reset the
   * node catalogue and nothing else, so the health line — and now the frame
   * that depends on it — went on saying "not answering" for up to half a
   * minute after somebody started ComfyUI and clicked the button that exists
   * to say they had.
   */
  const [probe, setProbe] = useState(0)
  const health = useLocalHealth(probe)

  /*
   * `/object_info` is asked for once the engine answers, and only then: it is
   * a large reply (every class on the machine, custom nodes included), and
   * asking an address nothing is listening on just to fail is two seconds of
   * timeout on every visit.
   */
  useEffect(() => {
    if (health?.state !== 'ready') return
    let live = true
    void objectInfo(endpoint).then((answer) => {
      if (live) setCatalogue(answer)
    })
    return () => {
      live = false
    }
  }, [endpoint, health?.state])

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-bg">
      <EngineStrip
        health={health?.state ?? null}
        endpoint={endpoint}
        missing={health?.missing ?? []}
        view={view}
        onView={setView}
        onReloadFrame={() => setFrameKey((n) => n + 1)}
        onRecheck={() => {
          resetObjectInfo()
          setCatalogue(null)
          void objectInfo(endpoint, true).then(setCatalogue)
          setProbe((n) => n + 1)
        }}
      />
      {view === 'embedded' ? (
        <EmbeddedComfy
          endpoint={endpoint}
          health={health?.state ?? null}
          reloadKey={frameKey}
          onUseEditor={() => setView('editor')}
        />
      ) : doc ? (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <WorkflowBar
              ready={health?.state === 'ready'}
              catalogue={catalogue}
              endpoint={endpoint}
            />
            <div className="min-h-0 flex-1">
              <ComfyGraph catalogue={catalogue} />
            </div>
            <ResultsStrip />
          </div>
          <ComfyInspector catalogue={catalogue} />
        </div>
      ) : (
        <WorkflowLibrary />
      )}
    </section>
  )
}

/* ---------------- the engine strip ---------------- */

function EngineStrip({
  health,
  endpoint,
  missing,
  view,
  onView,
  onReloadFrame,
  onRecheck,
}: {
  health: LocalHealthState | null
  endpoint: string
  missing: readonly string[]
  view: ComfySectionView
  onView: (view: ComfySectionView) => void
  onReloadFrame: () => void
  onRecheck: () => void
}) {
  const t = useI18n()
  const setAiPanelOpen = useUiStore((s) => s.setAiPanelOpen)
  const ready = health === 'ready'
  // the frame's own controls are meaningless when there is no frame
  const framed = view === 'embedded' && canFrame(health)

  return (
    <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1 border-b border-bord bg-panel px-3 py-1.5 text-[10.5px]">
      <span className="flex items-center gap-1.5" style={{ color: ready ? '#14ae5c' : undefined }}>
        {ready ? <IcCheck size={10} /> : <IcX size={10} />}
        {health === null
          ? t.comfy.engineChecking
          : ready
            ? t.comfy.engineReady(endpoint)
            : // the settings row's own four-way sentence, in the UI language
              t.comfy.engineAt(t.ai.localState[health], endpoint)}
      </span>
      <button
        type="button"
        className="flex min-h-6 cursor-pointer items-center gap-1 text-accent hover:underline"
        onClick={onRecheck}
      >
        <IcRefresh size={10} /> {t.comfy.engineRecheck}
      </button>
      <button
        type="button"
        className="flex min-h-6 cursor-pointer items-center gap-1 text-muted hover:text-ink"
        onClick={() => setAiPanelOpen(true)}
      >
        <IcSettings size={10} /> {t.comfy.engineSettings}
      </button>
      {!ready && health !== null && (
        <>
          <span className="text-muted">{t.ai.localFix[health]}</span>
          <span className="text-muted">
            {/* the offline note is about the editor, and would read as a lie
                next to a frame that is visibly serving ComfyUI */}
            {framed ? t.comfy.embeddedDespiteNote : t.comfy.engineOfflineNote}
          </span>
        </>
      )}
      {!ready && missing.length > 0 && (
        <span className="text-muted">{t.ai.localMissing(missing.slice(0, 4).join(', '))}</span>
      )}

      <div className="ml-auto flex items-center gap-3">
        {framed && (
          <>
            <button
              type="button"
              className="flex min-h-6 cursor-pointer items-center gap-1 text-muted hover:text-ink"
              onClick={onReloadFrame}
            >
              <IcRefresh size={10} /> {t.comfy.embeddedReload}
            </button>
            <a
              href={endpoint}
              target="_blank"
              rel="noreferrer noopener"
              className="flex items-center gap-1 text-muted hover:text-ink"
            >
              <IcExternal size={10} /> {t.comfy.embeddedOpenTab}
            </a>
          </>
        )}
        <div className="flex items-center overflow-hidden rounded-md border border-bord">
          <ViewTab active={view === 'embedded'} onClick={() => onView('embedded')}>
            {t.comfy.viewComfy}
          </ViewTab>
          <ViewTab active={view === 'editor'} onClick={() => onView('editor')}>
            {t.comfy.viewWorkflows}
          </ViewTab>
        </div>
      </div>
    </div>
  )
}

function ViewTab({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`h-6 cursor-pointer px-2 text-[10.5px] ${
        active ? 'bg-panel2 text-ink' : 'text-muted hover:text-ink'
      }`}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/* ---------------- the workflow bar ---------------- */

function WorkflowBar({
  ready,
  catalogue,
  endpoint,
}: {
  ready: boolean
  catalogue: ComfyCatalogue | null
  endpoint: string
}) {
  const t = useI18n()
  const doc = useComfyStore((s) => s.doc)
  const run = useComfyStore((s) => s.run)
  const close = useComfyStore((s) => s.close)
  const open = useComfyStore((s) => s.open)
  const relayout = useComfyStore((s) => s.relayout)
  const { start, stop, running } = useComfyRun()

  if (!doc) return null
  const problems = graphProblems(doc.prompt)
  const blocked = !ready || problems.length > 0

  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-b border-bord bg-panel px-3 py-2">
      <IcComfyUI size={13} />
      <span className="text-[12px] font-semibold">{doc.name}</span>
      <span className="text-[10px] text-muted">
        {t.comfy.nodeCount(Object.keys(doc.prompt).length)}
        {doc.dirty && ` · ${t.comfy.edited}`}
        {doc.origin.kind === 'imported' && ` · ${t.comfy.imported}`}
      </span>

      <div className="ml-auto flex items-center gap-1.5">
        <ComfyNodePalette catalogue={catalogue} endpoint={endpoint} />
        <button type="button" className="btn" onClick={relayout} title={t.comfy.relayout}>
          <IcLayout size={12} />
        </button>
        <ExportButton />
        <ResetButton onOpen={open} />
        <button
          type="button"
          className="btn"
          onClick={() =>
            void (async () => {
              // edits that were never exported exist nowhere else (#804)
              if (
                doc.dirty &&
                !(await confirmDialog({
                  title: t.comfy.closeDirtyTitle,
                  body: t.comfy.closeDirtyBody,
                  confirmLabel: t.comfy.closeDirtyConfirm,
                  danger: true,
                }))
              )
                return
              close()
            })()
          }
        >
          {t.comfy.close}
        </button>
        {running ? (
          <button type="button" className="btn" onClick={stop}>
            <IcX size={12} /> {t.comfy.stop}
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={blocked}
            onClick={start}
            title={
              !ready
                ? t.comfy.runBlocked
                : problems.length > 0
                  ? t.comfy.runProblems(problems.length)
                  : t.comfy.runFree
            }
          >
            <IcPlay size={12} /> {t.comfy.run}
          </button>
        )}
      </div>

      <RunLine state={run.state} progress={run.progress} error={run.error} running={running} />
    </div>
  )
}

/**
 * One line under the bar saying what the engine is doing.
 *
 * A determinate bar only when the engine has given a number: ComfyUI reports
 * sampling steps and says nothing at all while a checkpoint loads, and a bar
 * that invents motion during the slowest part of a run is the progress
 * indicator that teaches people to distrust progress indicators.
 */
function RunLine({
  state,
  progress,
  error,
  running,
}: {
  state: string
  progress: number | null
  error: string | null
  running: boolean
}) {
  const t = useI18n()

  if (error) {
    return (
      <p className="w-full text-[10.5px] text-[var(--danger,#e5484d)]">
        {t.comfy.runFailed} — {error}
      </p>
    )
  }
  if (state === 'cancelled') {
    return <p className="w-full text-[10.5px] text-muted">{t.comfy.runStopped}</p>
  }
  if (running) {
    return (
      <div className="flex w-full items-center gap-2">
        <span className="text-[10.5px] text-muted">
          {state === 'queued' ? t.comfy.queued : t.comfy.running}
        </span>
        <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-panel2">
          {progress !== null && (
            <div
              className="h-full bg-accent transition-[width]"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          )}
        </div>
      </div>
    )
  }
  return null
}

function ExportButton() {
  const t = useI18n()
  const doc = useComfyStore((s) => s.doc)
  if (!doc) return null
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        const blob = new Blob([workflowFileText(doc.prompt)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `${doc.name.replace(/[^\w.-]+/g, '-')}.api.json`
        link.click()
        URL.revokeObjectURL(url)
        toast.success(t.comfy.exported)
      }}
    >
      <IcDownload size={12} /> {t.comfy.export}
    </button>
  )
}

/** Back to the shipped copy — only for a bundled graph, which is the only
 *  kind that has a copy to go back to. */
function ResetButton({ onOpen }: { onOpen: ReturnType<typeof useComfyStore.getState>['open'] }) {
  const t = useI18n()
  const doc = useComfyStore((s) => s.doc)
  if (!doc || doc.origin.kind !== 'bundled' || !doc.dirty) return null
  const action = doc.origin.action

  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        void confirmDialog({
          title: t.comfy.resetTitle,
          body: t.comfy.resetBody,
          confirmLabel: t.comfy.reset,
          danger: true,
        }).then((ok) => {
          if (!ok) return
          const shipped = bundledWorkflows().find((w) => w.action === action)
          if (!shipped) return
          onOpen({
            origin: {
              kind: 'bundled',
              action: shipped.action,
              workflowVersion: shipped.workflowVersion,
            },
            name: shipped.action,
            prompt: shipped.prompt,
            positions: layoutPrompt(shipped.prompt),
          })
        })
      }}
    >
      <IcRefresh size={12} /> {t.comfy.reset}
    </button>
  )
}

/* ---------------- results ---------------- */

function ResultsStrip() {
  const t = useI18n()
  const results = useComfyStore((s) => s.results)
  const preview = useComfyStore((s) => s.run.previewUrl)
  const running = useComfyStore((s) => s.running)

  if (results.length === 0 && !(running && preview)) return null

  return (
    <div className="flex-none border-t border-bord bg-panel px-3 py-2">
      <h4 className="mb-1.5 text-[10px] font-semibold tracking-widest text-muted uppercase">
        {running && preview ? t.comfy.preview : t.comfy.results}
      </h4>
      <div className="flex gap-2 overflow-x-auto">
        {running && preview ? (
          <img
            src={preview}
            alt={t.comfy.preview}
            className="h-24 rounded-md border border-bord object-contain"
          />
        ) : (
          results.map((image) => (
            <a
              key={image.url}
              href={image.url}
              download={`${image.nodeId}.png`}
              title={t.comfy.saveImage}
              className="flex-none"
            >
              <img
                src={image.url}
                alt={t.comfy.nodeId(image.nodeId)}
                className="h-24 rounded-md border border-bord object-contain"
              />
            </a>
          ))
        )}
      </div>
    </div>
  )
}

/* ---------------- the library ---------------- */

/**
 * What is on offer before a graph is open: the workflows this build ships,
 * and a file picker for one exported from ComfyUI.
 *
 * The shipped list is not a demo set. Each entry is the graph behind an
 * action in the AI panel, so opening one answers the question people actually
 * arrive with — *what is that button doing?* — and then lets them change it.
 */
function WorkflowLibrary() {
  const t = useI18n()
  const open = useComfyStore((s) => s.open)
  const file = useRef<HTMLInputElement>(null)
  const workflows = bundledWorkflows()

  const importFile = async (chosen: File) => {
    try {
      const prompt = parseWorkflowText(await chosen.text())
      open({
        origin: { kind: 'imported', filename: chosen.name },
        name: chosen.name.replace(/\.json$/i, ''),
        prompt,
        positions: layoutPrompt(prompt),
      })
    } catch (err) {
      // The format confusion has its own sentence and it is the whole value
      // of this catch — "could not read the file" would send somebody looking
      // for a typo that is not there.
      const { importWords } = await import('@/lib/import/importWords')
      toast.error(importWords().workflow[err instanceof WorkflowFormatError ? err.reason : 'unreadable'])
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-8 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-bord bg-panel2 text-muted">
        <IcComfyUI size={26} />
      </span>
      <div className="space-y-1.5">
        <p className="text-[14px] font-semibold">{t.comfy.emptyHeadline}</p>
        <p className="max-w-md text-[12px] leading-relaxed text-muted">{t.comfy.emptyHint}</p>
      </div>

      <div className="w-full max-w-lg space-y-1.5 text-left">
        <h4 className="text-[10px] font-semibold tracking-widest text-muted uppercase">
          {t.comfy.bundled}
        </h4>
        <ul className="divide-y divide-bord overflow-hidden rounded-lg border border-bord bg-panel">
          {workflows.map((workflow) => (
            <li key={workflow.action} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium">{workflow.action}</span>
                <span className="block truncate font-mono text-[10px] text-muted">
                  {workflow.workflowVersion} · {t.comfy.nodeCount(Object.keys(workflow.prompt).length)}
                </span>
              </span>
              <button
                type="button"
                className="btn flex-none"
                onClick={() =>
                  open({
                    origin: {
                      kind: 'bundled',
                      action: workflow.action,
                      workflowVersion: workflow.workflowVersion,
                    },
                    name: workflow.action,
                    prompt: workflow.prompt,
                    positions: layoutPrompt(workflow.prompt),
                  })
                }
              >
                {t.comfy.open}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-[10px] text-muted">{t.comfy.bundledHint}</p>
      </div>

      <div className="space-y-1.5">
        <button type="button" className="btn" onClick={() => file.current?.click()}>
          <IcUpload size={12} /> {t.comfy.openFile}
        </button>
        <p className="max-w-sm text-[10px] leading-relaxed text-muted">{t.comfy.openFileHint}</p>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const chosen = e.target.files?.[0]
            // Cleared so choosing the same file twice fires again — the
            // second attempt is usually the one after fixing the export.
            e.target.value = ''
            if (chosen) void importFile(chosen)
          }}
        />
      </div>
    </div>
  )
}
