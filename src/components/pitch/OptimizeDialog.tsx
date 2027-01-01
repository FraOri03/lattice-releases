import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useModal } from '@/lib/ui/focusTrap'
import { useLocale } from '@/lib/i18n'
import { optimizeCopy } from '@/lib/i18n/pitchOptimizeMessages'
import { toast } from '@/components/ui/Toaster'
import { downloadBlob } from '@/lib/download'
import { useStore } from '@/store/useStore'
import { useEndpoint } from '@/lib/ai/comfy/useEndpoint'
import { endpointTarget, localEndpointConfigured } from '@/lib/ai/localSettings'
import { WorkflowRunError } from '@/lib/ai/comfy/runWorkflow'
import { loadAppAsset } from '@/lib/pitch/appAssets'
import type { PitchBody } from '@/lib/pitch/model'
import {
  OPTIMIZE_PROFILES,
  OPTIMIZE_STAGES,
  buildPackage,
  deckSize,
  formatBytes,
  loadWork,
  optimiseInBrowser,
  readAnswer,
  rebuildDeck,
  type AssetAnswer,
  type Loaded,
  type OptimizeProfile,
  type OptimizeStage,
  type Progress,
  type Rebuilt,
} from '@/lib/pitch/optimize'
import { SLIDES_WORKFLOW, checkWorkflow, fetchOutput, jobStatus, runSlides } from '@/lib/pitch/optimizeComfy'
import { IcCheck } from '@/components/Icons'
import { SceneThumb } from './SceneRail'
// already in the first load, for video uploads: a static import costs this chunk nothing there
import { videoConversionClient } from '@/lib/video/VideoConversionClient'
import { AUTO_CONVERT_MAX_BYTES } from '@/lib/video/videoConversion'

/**
 * Optimize HTML with Comfy (43.16, frames 611:118220 … 618:118527): an
 * optimised copy of the deck, made by the user's own ComfyUI from their
 * profile or, when none is set, by this browser. The engines and the rebuild
 * are `lib/pitch/optimize*`; this is the dialogue around them, in the ten
 * states the frames draw.
 */

type Conn = 'unknown' | 'checking' | 'absent' | 'missing' | 'ready'

type Run =
  | { kind: 'idle' }
  | { kind: 'running'; stage: OptimizeStage; done: number; total: number; progress: number | null; startedAt: number; job: string | null }
  | { kind: 'lost'; stage: OptimizeStage; pct: number; job: string }
  | { kind: 'complete' | 'saving'; rebuilt: Rebuilt; job: string | null }
  | { kind: 'saved'; rebuilt: Rebuilt; job: string | null; copyId: string; name: string }
  | { kind: 'failed'; message: string }

/** each stage's share of the bar, so the percentage moves forward through all five */
const SPAN: Record<OptimizeStage, [number, number]> = { analyse: [0, 10], media: [10, 70], minify: [70, 82], verify: [82, 95], rebuild: [95, 100] }
const overall = (stage: OptimizeStage, progress: number | null) => Math.round(SPAN[stage][0] + (SPAN[stage][1] - SPAN[stage][0]) * Math.min(1, progress ?? 0))
const shortJob = (id: string | null) => (id ? id.slice(0, 8).toUpperCase() : '—')
const clock = (raw: number) => {
  const ms = Math.max(0, raw)
  return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
}
const GREEN = 'text-ok'
const ORANGE = 'text-pitch'

/** Video in the browser: the ffmpeg.wasm worker uploads already use, within its own size limit. */
async function browserVideo(blob: Blob, name: string): Promise<Blob | undefined> {
  if (!videoConversionClient.isAvailable || blob.size > AUTO_CONVERT_MAX_BYTES) return undefined
  return (await videoConversionClient.convert(new File([blob], name, { type: blob.type || 'video/mp4' }))).output
}

export function OptimizeDialog({ body, title, onClose }: { body: PitchBody; title: string; onClose: () => void }) {
  const tx = optimizeCopy[useLocale()]
  const endpoint = useEndpoint()
  const remote = endpointTarget() === 'remote'
  const configured = localEndpointConfigured()
  const [forceBrowser, setForceBrowser] = useState(false)
  const engine: 'comfy' | 'browser' = configured && !forceBrowser ? 'comfy' : 'browser'
  const [conn, setConn] = useState<Conn>('unknown')
  const [missingNodes, setMissingNodes] = useState<string[]>([])
  const [profile, setProfile] = useState<OptimizeProfile>('balanced')
  const [draft, setDraft] = useState('')
  const [sent, setSent] = useState<string | null>(null)
  const [run, setRun] = useState<Run>({ kind: 'idle' })
  const [showReport, setShowReport] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const abort = useRef<AbortController | null>(null)
  const urls = useRef<string[]>([])
  const work = useRef<{ items: Loaded[]; missing: string[] } | null>(null)
  const last = useRef<{ stage: OptimizeStage; pct: number; job: string | null }>({ stage: 'analyse', pct: 0, job: null })
  const size = useMemo(() => deckSize(body), [body])

  const check = useCallback(async () => {
    setConn('checking')
    const r = await checkWorkflow(endpoint)
    setConn(r.state)
    setMissingNodes(r.state === 'missing' ? r.missing : [])
  }, [endpoint])

  useEffect(() => {
    if (engine === 'comfy') void check().catch(() => setConn('absent'))
  }, [engine, check])

  useEffect(() => {
    const own = urls.current
    return () => {
      abort.current?.abort()
      own.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [])

  // the report is a modal of its own on top of this one, and takes the first Escape
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open: true, surface: panel, onClose })

  const running = run.kind === 'running'
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running])

  /* ---------------- the run ---------------- */

  const progressTo = (stage: OptimizeStage, done: number, total: number, progress: number | null) => {
    last.current = { ...last.current, stage, pct: overall(stage, progress) }
    setRun((r) => (r.kind === 'running' ? { ...r, stage, done, total, progress } : r))
  }

  const finish = (answers: AssetAnswer[], job: string | null) => {
    const w = work.current!
    progressTo('verify', 0, body.scenes.length, 0)
    const rebuilt = rebuildDeck(body, w.items, answers, w.missing)
    progressTo('verify', body.scenes.length, body.scenes.length, 1)
    urls.current.push(...rebuilt.urls)
    progressTo('rebuild', 1, 1, 1)
    setRun({ kind: 'complete', rebuilt, job })
  }

  const start = async () => {
    const ac = new AbortController()
    abort.current = ac
    last.current = { stage: 'analyse', pct: 0, job: null }
    setShowReport(false)
    setNow(Date.now())
    setRun({ kind: 'running', stage: 'analyse', done: 0, total: 0, progress: 0, startedAt: Date.now(), job: null })
    const onProgress: Progress = (stage, done, total) => progressTo(stage, done, total, total ? done / total : null)
    try {
      work.current = await loadWork(body, loadAppAsset, onProgress)
      const ids = work.current.items.map((i) => i.asset.id)
      if (engine === 'comfy') {
        const pkg = await buildPackage(work.current.items, profile)
        const zip = await runSlides(endpoint, pkg, profile, sent ?? '', {
          signal: ac.signal,
          onQueued: (job) => {
            last.current.job = job
            setRun((r) => (r.kind === 'running' ? { ...r, job } : r))
          },
          // Comfy reports a fraction; the media stage's is over the files sent
          onStage: (stage, progress) => {
            const n = stage === 'media' ? work.current?.items.length ?? 0 : 0
            progressTo(stage, Math.round((progress ?? 0) * n), n, progress)
          },
        })
        finish(await readAnswer(zip, ids), last.current.job)
      } else {
        finish(await optimiseInBrowser(work.current.items, profile, onProgress, ac.signal, browserVideo), null)
      }
    } catch (e) {
      if (ac.signal.aborted) return void setRun({ kind: 'idle' })
      const message = e instanceof Error ? e.message : String(e)
      if (engine === 'comfy' && e instanceof WorkflowRunError && last.current.job && /connection|closed/i.test(message)) {
        setConn('absent')
        setRun({ kind: 'lost', stage: last.current.stage, pct: last.current.pct, job: last.current.job })
      } else setRun({ kind: 'failed', message })
    }
  }

  const reconnect = async (job: string) => {
    setConn('checking')
    try {
      for (;;) {
        const s = await jobStatus(endpoint, job)
        setConn('ready')
        if (s.status === 'done') {
          const zip = await fetchOutput(endpoint, job)
          if (!zip || !work.current) throw new Error(tx.msgFailed('—'))
          return finish(await readAnswer(zip, work.current.items.map((i) => i.asset.id)), job)
        }
        if (s.status === 'failed' || s.status === 'unknown') return setRun({ kind: 'failed', message: s.message || s.status })
        setRun({ kind: 'running', stage: last.current.stage, done: 0, total: 0, progress: null, startedAt: Date.now(), job })
        await new Promise((r) => window.setTimeout(r, 2000))
      }
    } catch {
      setConn('absent')
      setRun({ kind: 'lost', stage: last.current.stage, pct: last.current.pct, job })
    }
  }

  const stop = () => {
    abort.current?.abort()
    setRun({ kind: 'idle' })
  }

  const save = async (rebuilt: Rebuilt, job: string | null) => {
    setRun({ kind: 'saving', rebuilt, job })
    try {
      const { importAsAsset } = await import('@/lib/import/ImportService')
      const copy = structuredClone(rebuilt.body) as PitchBody
      for (const [id, { blob, name, mime }] of rebuilt.blobs) {
        const stored = await importAsAsset(new File([blob], name, { type: mime }))
        if (stored.kind !== 'asset') throw new Error(stored.message)
        copy.assets[id] = { ...copy.assets[id], assetId: stored.asset.id, src: undefined }
      }
      const name = tx.copyTitle(title)
      const copyId = useStore.getState().createPresentDoc({ title: name }, copy)
      setRun({ kind: 'saved', rebuilt, job, copyId, name })
      toast.info(tx.savedToast(name))
    } catch (e) {
      toast.warning(tx.saveFailed, e instanceof Error ? e.message : String(e))
      setRun({ kind: 'complete', rebuilt, job })
    }
  }

  const downloadNodes = async () => {
    const [{ default: JSZip }, init, core, flow] = await Promise.all([
      import('jszip'),
      import('../../../comfy/html-slides/lattice_html_slides/__init__.py?raw'),
      import('../../../comfy/html-slides/lattice_html_slides/core.py?raw'),
      import('../../../comfy/html-slides/workflow.json?raw'),
    ])
    const zip = new JSZip()
    zip.file('lattice_html_slides/__init__.py', init.default)
    zip.file('lattice_html_slides/core.py', core.default)
    zip.file('lattice_html_slides/workflow.json', flow.default)
    downloadBlob('lattice_html_slides.zip', await zip.generateAsync({ type: 'blob' }))
  }

  /* ---------------- what the frames show ---------------- */

  const comfy = engine === 'comfy'
  const result = run.kind === 'complete' || run.kind === 'saving' || run.kind === 'saved' ? run.rebuilt : null
  const job = 'job' in run ? run.job : null
  const pct = run.kind === 'running' ? overall(run.stage, run.progress) : run.kind === 'lost' ? run.pct : 0
  const verifying = run.kind === 'running' && (run.stage === 'verify' || run.stage === 'rebuild')
  const profileName = tx.profiles[profile]
  const says = comfy ? tx.workflowSays : tx.browserSays
  const footerKey =
    run.kind === 'running' ? (verifying ? 'verifying' : 'running')
    : run.kind === 'lost' ? 'lost'
    : result ? (run.kind === 'saved' ? 'saved' : 'complete')
    : run.kind === 'failed' ? 'failed'
    : comfy && conn === 'missing' ? 'setup'
    : comfy && conn !== 'ready' ? 'connect'
    : sent ? 'sent' : 'ready'
  const [footTitle, footSub] = tx.footer[footerKey]
  const footTitleShown = result ? `${tx.copyTitle(title)} · ${formatBytes(result.report.after)}` : footTitle

  const pill =
    run.kind === 'saved' ? [tx.pill.saved, GREEN]
    : result ? [tx.pill.complete, GREEN]
    : run.kind === 'lost' ? [tx.pill.lost, ORANGE]
    : run.kind === 'failed' ? [tx.pill.failed, ORANGE]
    : run.kind === 'running' ? [comfy ? tx.pill.running(remote) : tx.pill.browserRunning, GREEN]
    : !comfy ? [tx.pill.unset, GREEN]
    : conn === 'ready' ? [tx.pill.ready(remote), GREEN]
    : conn === 'missing' ? [tx.pill.setup, ORANGE]
    : conn === 'checking' ? [tx.pill.checking, 'text-muted']
    : [tx.pill.off, 'text-muted']

  const dialogueState =
    result ? 'done' : run.kind === 'lost' ? 'lost' : run.kind === 'running' ? 'live' : run.kind === 'failed' ? 'failed'
    : !comfy ? 'browser' : conn === 'missing' ? 'setup' : conn === 'ready' ? 'connected' : 'waiting'

  const stageState = (i: number): 'waiting' | 'progress' | 'complete' | 'last' => {
    if (result) return 'complete'
    if (run.kind !== 'running' && run.kind !== 'lost') return 'waiting'
    const at = OPTIMIZE_STAGES.indexOf(run.stage)
    return i < at ? 'complete' : i > at ? 'waiting' : run.kind === 'lost' ? 'last' : 'progress'
  }

  const locked = run.kind !== 'idle' && run.kind !== 'failed'
  const sceneCount = body.scenes.length
  const scenesOk = result ? result.report.scenes.filter((s) => s.ok).length : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={comfy ? tx.titleComfy : tx.titleBrowser} className="flex max-h-full w-[min(1180px,100%)] flex-col rounded-xl border border-bord bg-bg shadow-2xl">
        <header className="flex items-start gap-4 px-6 pt-5 pb-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold">{comfy ? tx.titleComfy : tx.titleBrowser}</h2>
            <p className="mt-1 text-[11.5px] text-muted">{tx.subtitle(title, sceneCount, formatBytes(size))}</p>
          </div>
          <span className={`rounded-md bg-panel2 px-3 py-1 text-[11px] ${pill[1]}`} role="status">{pill[0]}</span>
          <button className="px-2 text-[11px] text-muted hover:text-ink" onClick={onClose}>{tx.closeEsc}</button>
        </header>

        <div className="flex min-h-0 flex-1 gap-3 overflow-hidden px-6">
          <aside className="flex w-[300px] flex-none flex-col gap-3 overflow-y-auto rounded-lg bg-panel p-4">
            <h3 className="text-[13px] font-semibold">{tx.connection}</h3>
            {configured ? (
              <input className="field w-full font-mono text-[11.5px]" value={endpoint} readOnly aria-label={tx.connection} />
            ) : (
              <p className="text-[11.5px] text-muted">{tx.notSet}</p>
            )}
            {comfy && (
              <p className={`text-[11px] ${conn === 'ready' && run.kind !== 'lost' ? GREEN : conn === 'missing' || run.kind === 'lost' ? ORANGE : 'text-muted'}`}>
                {run.kind === 'lost' ? tx.disconnectedSaved
                  : conn === 'checking' ? tx.checking
                  : conn === 'missing' ? tx.connectedSetup
                  : conn !== 'ready' ? tx.notConnected(remote)
                  : result ? tx.jobComplete
                  : run.kind === 'running' && job ? tx.connectedJob(shortJob(job))
                  : tx.connectedHere(remote)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="btn w-fit !text-[11.5px]" onClick={() => useStore.getState().openSettings('ai')}>{tx.connectionSettings}</button>
              {configured && !locked && (
                <button className="w-fit text-[11.5px] text-accent hover:underline" onClick={() => setForceBrowser((v) => !v)}>
                  {forceBrowser ? tx.useComfy : tx.useBrowser}
                </button>
              )}
            </div>

            <h3 className="mt-2 text-[13px] font-semibold">{comfy ? tx.workflow : tx.engine}</h3>
            <div className="rounded-md bg-panel2 p-3">
              {comfy ? (
                <>
                  <p className="text-[12px] font-medium">{conn === 'missing' ? tx.chooseWorkflow : SLIDES_WORKFLOW.name}</p>
                  <p className="mt-0.5 text-[10.5px] text-muted">{conn === 'missing' ? tx.chooseWorkflowSub : tx.workflowSub(SLIDES_WORKFLOW.version)}</p>
                </>
              ) : (
                <>
                  <p className="text-[12px] font-medium">{tx.engineBrowser}</p>
                  <p className="mt-0.5 text-[10.5px] text-muted">{tx.engineBrowserSub}</p>
                </>
              )}
            </div>
            <p className={`text-[11px] ${comfy ? (conn === 'ready' && run.kind !== 'lost' ? GREEN : conn === 'missing' ? ORANGE : 'text-muted') : 'text-muted'}`}>
              {!comfy ? tx.engineBrowserNote : run.kind === 'lost' ? tx.workflowLast : conn === 'ready' ? tx.workflowOk : conn === 'missing' ? tx.workflowMissing : tx.workflowConnect}
            </p>

            <h3 className="mt-1 text-[11.5px] font-semibold">{tx.profile}</h3>
            <div role="radiogroup" aria-label={tx.profile} className="grid grid-cols-3 gap-1">
              {OPTIMIZE_PROFILES.map((p) => (
                <button
                  key={p}
                  role="radio"
                  aria-checked={profile === p}
                  disabled={locked}
                  onClick={() => setProfile(p)}
                  className={`rounded-md border py-1.5 text-[11px] disabled:opacity-50 ${profile === p ? `border-transparent bg-panel2 ${ORANGE}` : 'border-bord'}`}
                >
                  {tx.profiles[p]}
                </button>
              ))}
            </div>
            <ul className="space-y-1.5 rounded-md bg-panel2 p-3 text-[11px]">
              {tx.keeps.map((k) => (
                <li key={k} className="flex items-start gap-1.5">
                  <IcCheck size={12} className="mt-0.5 flex-none" aria-hidden /> {k}
                </li>
              ))}
            </ul>
          </aside>

          <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto rounded-lg bg-panel p-4">
            <div className="flex items-center">
              <h3 className="flex-1 text-[13px] font-semibold">{tx.dialogue}</h3>
              <span className={`text-[10.5px] ${dialogueState === 'setup' || dialogueState === 'lost' || dialogueState === 'failed' ? ORANGE : dialogueState === 'waiting' ? 'text-muted' : GREEN}`}>
                {tx.dialogueState[dialogueState]}
              </span>
            </div>
            <ol className="grid grid-cols-5 gap-2">
              {OPTIMIZE_STAGES.map((s, i) => {
                const st = stageState(i)
                const tone = st === 'complete' ? GREEN : st === 'progress' || st === 'last' ? ORANGE : ''
                return (
                  <li key={s} className={`rounded-md border p-2.5 ${st === 'progress' || st === 'last' ? 'border-[#ff9a3c]/60' : 'border-bord'} bg-panel2`}>
                    <p className={`text-[11px] font-medium ${tone}`}>{i + 1}&nbsp; {tx.stages[s]}</p>
                    <p className="mt-0.5 text-[10px] text-muted">{tx.stageState[st]}</p>
                  </li>
                )
              })}
            </ol>

            {result && (
              <div className="grid grid-cols-3 rounded-md bg-panel2 p-3">
                <Stat label={tx.before} value={formatBytes(result.report.before)} sub={tx.originalSize} muted />
                <Stat label={tx.after} value={formatBytes(result.report.after)} sub={tx.optimizedSize} />
                <Stat
                  label={tx.reduction}
                  value={`−${result.report.before ? Math.round((1 - result.report.after / result.report.before) * 1000) / 10 : 0}%`}
                  sub={tx.saved(formatBytes(Math.max(0, result.report.before - result.report.after)))}
                  green
                />
              </div>
            )}

            {comfy && conn !== 'ready' && conn !== 'missing' && run.kind === 'idle' && (
              <>
                <Msg label={says} tone="green">{tx.msgConnect}</Msg>
                <Msg label={tx.whatItDoes} tone="orange">{tx.msgWhat}</Msg>
              </>
            )}
            {comfy && conn === 'missing' && run.kind === 'idle' && (
              <>
                <Msg label={says} tone="orange">{tx.msgSetup}</Msg>
                <Msg label={tx.nextStep}>
                  {tx.msgSetupNext}
                  <span className="mt-2 block font-mono text-[10.5px] text-muted">{tx.missingNodes(missingNodes.join(', '))}</span>
                  <button className="btn mt-2 !text-[11.5px]" onClick={() => void downloadNodes().catch((e: unknown) => toast.warning(String(e)))}>{tx.downloadNodes}</button>
                </Msg>
              </>
            )}
            {(run.kind === 'idle' || run.kind === 'running') && (!comfy || conn === 'ready') && (
              <>
                <Msg label={tx.you} tone="orange">{sent || tx.defaultRequest}</Msg>
                {run.kind === 'idle' ? (
                  <>
                    <Msg label={says} tone="green">{comfy ? tx.msgReady : tx.msgBrowserReady}</Msg>
                    <p className="text-[10.5px] text-muted">{tx.readyCaption}</p>
                    {sent && <Msg label={says} tone="green">{tx.msgInstructions(profileName)}</Msg>}
                  </>
                ) : (
                  <>
                    <Msg label={says} tone="green">{verifying ? tx.msgVerifying : tx.msgAnalysed(sceneCount, profileName)}</Msg>
                    <Bar
                      title={tx.progressTitle(tx.stages[run.stage], pct)}
                      pct={pct}
                      caption={
                        verifying
                          ? tx.scenesChecked(run.done, run.total || sceneCount, clock(now - run.startedAt))
                          : run.total
                            ? tx.itemsDone(run.done, run.total, clock(now - run.startedAt))
                            : tx.elapsedLive(clock(now - run.startedAt))
                      }
                    />
                    <p className="text-[10.5px] text-muted">{tx.runningCaption(shortJob(run.job), title)}</p>
                  </>
                )}
              </>
            )}
            {run.kind === 'lost' && (
              <>
                <Msg label={tx.interrupted} tone="orange">{tx.msgInterrupted(run.pct)}</Msg>
                <Bar title={tx.lastProgress(run.pct)} pct={run.pct} caption={tx.lastJob(shortJob(run.job))} />
                <Msg label={tx.originalSafe}>{tx.msgSafe}</Msg>
              </>
            )}
            {run.kind === 'failed' && <Msg label={says} tone="orange">{tx.msgFailed(run.message)}</Msg>}
            {result && (
              <>
                <Msg label={says} tone="green">
                  {run.kind === 'saved' ? tx.msgSaved(run.name) : tx.msgDone(tx.copyTitle(title), formatBytes(result.report.after))}
                </Msg>
                <p className="text-[10.5px] text-muted">{tx.doneCaption(sceneCount)} · {tx.reportScenes(scenesOk, sceneCount)}</p>
                <SceneCompare tx={tx} before={body} after={result.body} checks={result.report.scenes} />
              </>
            )}

            {!result && comfy && (
              <Instructions
                tx={tx}
                mode={run.kind === 'running' ? 'running' : run.kind === 'lost' ? 'reconnect' : comfy && conn === 'missing' ? 'setup' : comfy && conn !== 'ready' ? 'locked' : sent ? 'sent' : 'open'}
                draft={draft}
                sent={sent}
                onDraft={setDraft}
                onSend={() => setSent(draft.trim() || null)}
                onEdit={() => {
                  setDraft(sent ?? '')
                  setSent(null)
                }}
              />
            )}
          </section>
        </div>

        <footer className="flex items-center gap-3 px-6 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold">{footTitleShown}</p>
            <p className="mt-0.5 text-[11px] text-muted">{result ? tx.footer.saved[0] : footSub}</p>
          </div>
          {footerKey === 'connect' && <Buttons secondary={[tx.close, onClose]} primary={[tx.connect, () => void check().catch(() => setConn('absent'))]} busy={conn === 'checking'} />}
          {footerKey === 'setup' && <Buttons secondary={[tx.close, onClose]} primary={[tx.checkAgain, () => void check().catch(() => setConn('absent'))]} busy={conn === 'checking'} />}
          {(footerKey === 'ready' || footerKey === 'sent') && <Buttons secondary={[tx.cancel, onClose]} primary={[tx.start, () => void start()]} />}
          {(footerKey === 'running' || footerKey === 'verifying') && <Buttons secondary={[tx.stopRun, stop]} primary={[tx.working(pct), () => {}]} busy />}
          {footerKey === 'lost' && run.kind === 'lost' && <Buttons secondary={[tx.close, onClose]} primary={[tx.reconnect, () => void reconnect(run.job)]} busy={conn === 'checking'} />}
          {footerKey === 'complete' && result && (
            <Buttons secondary={[tx.viewReport, () => setShowReport(true)]} primary={[run.kind === 'saving' ? tx.saving : tx.save, () => void save(result, job)]} busy={run.kind === 'saving'} />
          )}
          {footerKey === 'saved' && run.kind === 'saved' && (
            <Buttons
              secondary={[tx.openCopy, () => { useStore.getState().openPresent(run.copyId); onClose() }]}
              primary={[tx.done, onClose]}
            />
          )}
          {footerKey === 'failed' && <Buttons secondary={[tx.close, onClose]} primary={[tx.tryAgain, () => void start()]} />}
        </footer>
      </div>

      {showReport && result && (
        <Report tx={tx} title={title} profile={profileName} engine={comfy ? tx.engineComfy(shortJob(job)) : tx.engineBrowser} rebuilt={result} onBack={() => setShowReport(false)} />
      )}
    </div>
  )
}

type Copy = (typeof optimizeCopy)['en']

function Msg({ label, tone, children }: { label: string; tone?: 'green' | 'orange'; children: ReactNode }) {
  return (
    <div className="rounded-md bg-panel2 p-3">
      <p className={`text-[9.5px] font-semibold tracking-[0.06em] ${tone === 'green' ? GREEN : tone === 'orange' ? ORANGE : 'text-muted'}`}>{label}</p>
      <div className="mt-1 text-[12px] leading-snug">{children}</div>
    </div>
  )
}

function Bar({ title, pct, caption }: { title: string; pct: number; caption: string }) {
  return (
    <div className="rounded-md bg-panel2 p-3">
      <p className={`text-[13px] font-semibold ${ORANGE}`}>{title}</p>
      <div className="mt-2 h-1.5 rounded-full bg-bord" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-[#ff9a3c]" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-[10.5px] text-muted">{caption}</p>
    </div>
  )
}

function Stat({ label, value, sub, muted, green }: { label: string; value: string; sub: string; muted?: boolean; green?: boolean }) {
  return (
    <div>
      <p className="text-[10px] text-muted">{label}</p>
      <p className={`text-[18px] font-semibold ${muted ? 'text-muted' : green ? GREEN : ''}`}>{value}</p>
      <p className="text-[10px] text-muted">{sub}</p>
    </div>
  )
}

function Buttons({ secondary, primary, busy }: { secondary: [string, () => void]; primary: [string, () => void]; busy?: boolean }) {
  return (
    <>
      <button className="btn" onClick={secondary[1]}>{secondary[0]}</button>
      <button className="btn min-w-[150px] justify-center !border-[#ff9a3c] !bg-[#ff9a3c] !text-black disabled:opacity-60" disabled={busy} onClick={primary[1]}>
        {primary[0]}
      </button>
    </>
  )
}

function Instructions(props: {
  tx: Copy
  mode: 'locked' | 'setup' | 'open' | 'sent' | 'running' | 'reconnect'
  draft: string
  sent: string | null
  onDraft: (v: string) => void
  onSend: () => void
  onEdit: () => void
}) {
  const { tx, mode } = props
  const hint = mode === 'running' ? tx.instructionsHintRunning : mode === 'reconnect' ? tx.instructionsHintReconnect : mode === 'locked' ? tx.instructionsLocked : tx.instructionsHint
  const still = mode === 'running' ? tx.instructionsRunning : mode === 'reconnect' ? tx.instructionsReconnect : mode === 'setup' ? tx.instructionsSetup : null
  return (
    <div className="mt-auto rounded-md border border-bord bg-panel2 p-3">
      <div className="flex items-center gap-2">
        {mode === 'sent' ? (
          <p className="flex-1 text-[12px] text-muted">{props.sent}</p>
        ) : still ? (
          <p className="flex-1 text-[12px] text-muted">{still}</p>
        ) : (
          <input
            className="field flex-1 !bg-transparent text-[12px]"
            placeholder={tx.instructionsPlaceholder}
            aria-label={tx.instructionsPlaceholder}
            value={props.draft}
            disabled={mode === 'locked'}
            maxLength={2000}
            onChange={(e) => props.onDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && props.draft.trim() && props.onSend()}
          />
        )}
        {mode === 'sent' ? (
          <button className="btn !text-[11px]" onClick={props.onEdit}>{tx.editInstructions}</button>
        ) : (
          <button className="btn !text-[11px] disabled:opacity-50" disabled={mode !== 'open' || !props.draft.trim()} onClick={props.onSend}>
            {tx.sendInstructions}
          </button>
        )}
      </div>
      <p className="mt-2 text-[10px] text-muted">{hint}</p>
    </div>
  )
}

function SceneCompare({ tx, before, after, checks }: { tx: Copy; before: PitchBody; after: PitchBody; checks: Rebuilt['report']['scenes'] }) {
  return (
    <div>
      <p className="mb-2 text-[11px] font-semibold">{tx.compare}</p>
      <ul className="space-y-2">
        {before.scenes.map((scene, i) => {
          const next = after.scenes.find((s) => s.id === scene.id)
          const check = checks.find((c) => c.sceneId === scene.id)
          return (
            <li key={scene.id} className="flex items-center gap-3 rounded-md bg-panel2 p-2">
              <span className="w-[120px] flex-none text-[11px]">
                {String(i + 1).padStart(2, '0')} · {scene.title}
                <span className={`mt-1 block text-[10px] ${check?.ok ? GREEN : ORANGE}`}>
                  {check?.ok ? tx.sceneOk : check?.problems.map((p) => tx.sceneProblem[p]).join(' · ')}
                </span>
              </span>
              <figure className="overflow-hidden rounded border border-bord" aria-label={tx.before}>
                <SceneThumb body={before} scene={scene} width={150} />
              </figure>
              <span className="text-muted" aria-hidden>→</span>
              {next && (
                <figure className="overflow-hidden rounded border border-bord" aria-label={tx.after}>
                  <SceneThumb body={after} scene={next} width={150} />
                </figure>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Report({ tx, title, profile, engine, rebuilt, onBack }: { tx: Copy; title: string; profile: string; engine: string; rebuilt: Rebuilt; onBack: () => void }) {
  const r = rebuilt.report
  const ok = r.scenes.filter((s) => s.ok).length
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open: true, surface: panel, onClose: onBack })
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/40 p-6">
      <div ref={panel} role="dialog" aria-modal="true" aria-label={tx.report} className="w-[min(560px,100%)] rounded-xl border border-bord bg-bg p-5 shadow-2xl">
        <h2 className="text-[15px] font-semibold">{tx.report}</h2>
        <p className="mt-1 text-[11px] text-muted">{tx.reportSub(title, profile, engine)}</p>
        <div className="mt-4 grid grid-cols-3 rounded-md bg-panel2 p-3">
          <Stat label={tx.originalSize} value={formatBytes(r.before)} sub="" muted />
          <Stat label={tx.optimizedSize} value={formatBytes(r.after)} sub="" />
          <Stat label={tx.reduction} value={`−${r.before ? Math.round((1 - r.after / r.before) * 1000) / 10 : 0}%`} sub="" green />
        </div>
        <table className="mt-3 w-full text-[11.5px]">
          <thead>
            <tr className="bg-panel2 text-left text-[9.5px] text-muted">
              <th className="p-2 font-medium">{tx.reportGroup}</th>
              <th className="p-2 font-medium">{tx.reportBefore}</th>
              <th className="p-2 font-medium">{tx.reportAfter}</th>
              <th className="p-2 font-medium">{tx.reportSaved}</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => (
              <tr key={row.group}>
                <td className="p-2">{tx.groups[row.group](row.count)}</td>
                <td className="p-2">{formatBytes(row.before)}</td>
                <td className="p-2">{formatBytes(row.after)}</td>
                <td className={`p-2 ${GREEN}`}>{formatBytes(Math.max(0, row.before - row.after))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 rounded-md bg-panel2 p-3 text-[11px]">
          <p className={`font-semibold ${ok === r.scenes.length ? GREEN : ORANGE}`}>{tx.reportScenes(ok, r.scenes.length)}</p>
          <p className="mt-1">{ok === r.scenes.length ? tx.reportPreserved : tx.reportNotPreserved}</p>
          {r.kept.length > 0 && (
            <p className="mt-1 text-muted">
              {tx.reportKept(r.kept.length)}: {[...new Set(r.kept.map((k) => tx.keptReason[k.reason] ?? k.reason))].join(', ')}
            </p>
          )}
          <p className="mt-1 text-muted">{tx.reportFooter}</p>
        </div>
        <div className="mt-4 flex justify-end">
          <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" onClick={onBack}>{tx.backToResult}</button>
        </div>
      </div>
    </div>
  )
}
