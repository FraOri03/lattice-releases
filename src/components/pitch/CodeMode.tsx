import { useEffect, useMemo, useRef, useState } from 'react'
import Editor, { type OnMount } from '@monaco-editor/react'
import { CODE_DARK, CODE_LIGHT, defineCodeThemes } from '@/components/code/codeThemes'
import '@/components/code/monacoSetup'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { fileCopy } from '@/lib/i18n/fileMessages'
import { codeCopy } from '@/lib/i18n/pitchCodeMessages'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toaster'
import { sceneAssetIds, type PitchBody } from '@/lib/pitch/model'
import { loadAppAsset } from '@/lib/pitch/appAssets'
import {
  applyCodeFile,
  codeFiles,
  isolatePreview,
  lineDiff,
  readCodeFile,
  restoreOriginal,
  validateCodeFile,
  type CodeFile,
} from '@/lib/pitch/codeFiles'
import { playerHtml } from './PreviewDialog'

/**
 * Code mode (43.11): the deck as files, an editor that validates before it
 * applies, and a preview in an isolated runtime. The preview is a sandboxed
 * frame without same-origin (an opaque origin: no cookies, storage or
 * Lattice) whose CSP closes the network unless the deck allows it; its media
 * are embedded as data: URLs, since the app's blob: URLs belong to the app.
 */

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(b)
  })

/** The one scene as a deck of its own, with its media embedded. */
async function isolatedPreview(body: PitchBody, sceneId: string, title: string): Promise<string> {
  const scene = body.scenes.find((s) => s.id === sceneId) ?? body.scenes[0]
  const assets: PitchBody['assets'] = {}
  for (const id of sceneAssetIds(scene)) {
    const a = body.assets[id]
    if (!a) continue
    const blob = await loadAppAsset(a)
    assets[id] = { ...a, assetId: undefined, src: blob ? await blobToDataUrl(blob) : a.src }
  }
  const one: PitchBody = { ...body, scenes: [{ ...scene, hidden: undefined }], assets }
  return isolatePreview(await playerHtml(one, title, { scene: 0 }), body)
}

function groupOf(f: CodeFile): string {
  const slash = f.path.indexOf('/')
  return slash < 0 ? '' : f.path.slice(0, slash)
}

export function CodeMode({
  body,
  sceneId,
  readOnly,
  onApply,
}: {
  body: PitchBody
  sceneId: string
  readOnly: boolean
  onApply: (next: PitchBody) => void
}) {
  const locale = useLocale()
  const tx = codeCopy[locale]
  const theme = useStore((s) => s.theme)
  const files = useMemo(() => codeFiles(body), [body])
  // the scene on screen opens first
  const [path, setPath] = useState<string>(() => files.find((f) => f.target.kind === 'scene' && f.target.sceneId === sceneId)?.path ?? files[0]?.path ?? '')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [view, setView] = useState<'source' | 'original' | 'changes'>('source')
  const [preview, setPreview] = useState<{ html: string; draft: boolean } | 'failed' | null>(null)
  const [running, setRunning] = useState(false)
  const file = files.find((f) => f.path === path) ?? files[0]
  const saved = file ? readCodeFile(body, file) : ''
  const text = file && drafts[file.path] !== undefined ? drafts[file.path] : saved
  const dirty = !!file && drafts[file.path] !== undefined && drafts[file.path] !== saved
  const problems = file ? validateCodeFile(body, file, text) : []
  const errors = problems.filter((p) => p.level === 'error')
  const block = file?.target.kind === 'block' ? body.scenes.find((s) => s.id === (file.target as { sceneId: string }).sceneId)?.components.find((c) => c.id === (file.target as { componentId: string }).componentId) : undefined
  const custom = block?.type === 'custom' ? block : undefined
  const part = file?.target.kind === 'block' ? file.target.part : undefined
  const original = custom?.original && part ? ((part === 'html' ? custom.original.html : custom.original[part]) ?? '') : undefined
  const previewScene = file?.target.kind === 'scene' || file?.target.kind === 'block' ? file.target.sceneId : sceneId

  // a file the deck lost (a scene removed elsewhere) falls back to the first
  useEffect(() => {
    if (file && file.path !== path) setPath(file.path)
  }, [file, path])
  useEffect(() => setView('source'), [path])

  const apply = () => {
    if (!file || !dirty || readOnly) return
    const next = applyCodeFile(body, file, text)
    if (!next) {
      toast.warning(tx.notApplied)
      return
    }
    onApply(next)
    setDrafts(({ [file.path]: _gone, ...rest }) => rest)
    toast.success(tx.applied)
  }
  const applyRef = useRef(apply)
  applyRef.current = apply

  const onMount: OnMount = (editor, monaco) => {
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => applyRef.current())
  }

  const run = async () => {
    setRunning(true)
    try {
      // the preview shows the draft when it applies, so an edit can be tried first
      const draftBody = file && dirty ? applyCodeFile(body, file, text) : null
      setPreview({ html: await isolatedPreview(draftBody ?? body, previewScene, tx.preview), draft: !!draftBody })
    } catch {
      setPreview('failed')
    } finally {
      setRunning(false)
    }
  }

  if (!file) return <div className="grid flex-1 place-items-center text-[12px] text-muted">{tx.empty}</div>

  const groups = new Map<string, CodeFile[]>()
  for (const f of files) groups.set(groupOf(f), [...(groups.get(groupOf(f)) ?? []), f])
  const network = body.settings.network === 'allowed'
  const diff = view === 'changes' && original !== undefined ? lineDiff(original, text) : null

  return (
    <div className="flex min-h-0 flex-1">
      {/* files */}
      <nav className="flex w-[220px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-bord bg-panel p-3 text-[12px]" aria-label={tx.files}>
        <p className="mb-1 text-[13px] font-semibold">{tx.files}</p>
        {[...groups].map(([group, list]) => (
          <div key={group || 'root'} className="mb-1">
            {group && <p className="px-2 py-1 text-muted">{tx.groups[group] ?? group}</p>}
            {list.map((f) => {
              const name = group ? f.path.slice(group.length + 1) : f.path
              const changed = drafts[f.path] !== undefined && drafts[f.path] !== readCodeFile(body, f)
              return (
                <button
                  key={f.path}
                  className={`block w-full truncate rounded px-2 py-1 text-left ${group ? 'pl-4' : ''} ${f.path === file.path ? 'bg-panel2 text-pitch' : 'text-muted hover:bg-panel2 hover:text-ink'}`}
                  aria-current={f.path === file.path ? 'true' : undefined}
                  title={f.path}
                  onClick={() => setPath(f.path)}
                >
                  {name}
                  {changed && <span className="ml-1 text-pitch" aria-hidden>•</span>}
                </button>
              )
            })}
          </div>
        ))}
        {custom?.original && (
          <div className="mt-auto space-y-1 pt-3">
            <span className="inline-block rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-ok">{tx.originalRetained}</span>
            <p className="text-[11px] text-muted">{tx.originalHint}</p>
          </div>
        )}
      </nav>

      {/* editor */}
      <section className="flex min-w-0 flex-1 flex-col bg-bg">
        <div className="flex flex-none items-center gap-3 border-b border-bord px-3 py-1.5 text-[12px]">
          <span className="truncate text-pitch">{file.path}</span>
          {view !== 'source' && (
            <button className="btn !py-0.5" onClick={() => setView('source')}>
              {tx.backToSource}
            </button>
          )}
          <span className="flex-1" />
          {dirty && !readOnly && (
            <>
              <button className="btn !py-0.5" onClick={() => setDrafts(({ [file.path]: _gone, ...rest }) => rest)}>
                {tx.discard}
              </button>
              <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !py-0.5 !text-black" title={tx.applyHint} disabled={errors.length > 0} onClick={apply}>
                {tx.apply}
              </button>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1">
          {diff ? (
            <pre className="h-full overflow-auto p-3 font-mono text-[12px] leading-5 break-all whitespace-pre-wrap">
              {diff.every((d) => d.kind === 'same') ? (
                <span className="text-muted">{tx.noChanges}</span>
              ) : (
                diff.map((d, k) => (
                  <div key={k} className={d.kind === 'added' ? 'bg-emerald-500/15 text-ok' : d.kind === 'removed' ? 'bg-red-500/15 text-danger' : 'text-muted'}>
                    {d.kind === 'added' ? '+ ' : d.kind === 'removed' ? '- ' : '  '}
                    {d.text}
                  </div>
                ))
              )}
            </pre>
          ) : (
            <Editor
              key={`${file.path}:${view}`}
              path={view === 'original' ? `original/${file.path}` : file.path}
              language={file.language}
              value={view === 'original' ? original : text}
              theme={theme === 'dark' ? CODE_DARK : CODE_LIGHT}
              beforeMount={defineCodeThemes}
              onMount={onMount}
              onChange={(v) => view === 'source' && setDrafts((d) => ({ ...d, [file.path]: v ?? '' }))}
              options={{
                ariaLabel: fileCopy[locale].codeHelp(file.path),
                readOnly: readOnly || !!file.readOnly || view === 'original',
                minimap: { enabled: false },
                fontSize: 12.5,
                wordWrap: 'on',
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          )}
        </div>
        <div className="flex flex-none flex-col gap-1 border-t border-bord px-3 py-2 text-[11.5px]" aria-live="polite">
          <div className="flex items-center gap-3">
            <span className={`rounded px-2 py-0.5 ${errors.length ? 'bg-red-500/15 text-danger' : 'bg-emerald-500/15 text-ok'}`}>{errors.length ? tx.sourceInvalid : tx.sourceValid}</span>
            <span className="text-muted">{dirty ? tx.unsaved : tx.noUnsaved}</span>
            {file.readOnly && <span className="text-muted">{tx.readOnlyFile}</span>}
          </div>
          {problems.map((p, k) => (
            <p key={k} className={p.level === 'error' ? 'text-danger' : 'text-warn'}>
              {p.line ? `${tx.line(p.line)}: ` : ''}
              {tx.problems[p.message] ?? p.message}
            </p>
          ))}
        </div>
      </section>

      {/* isolated preview */}
      <aside className="flex w-[min(44%,560px)] flex-none flex-col gap-3 overflow-y-auto border-l border-bord bg-panel p-4 text-[12px]">
        <div className="flex items-center justify-between">
          <p className="text-[13px] font-semibold">{tx.preview}</p>
          <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-ok" title={tx.isolatedHint(network)}>
            {tx.isolated}
          </span>
        </div>
        <div className="aspect-video w-full overflow-hidden rounded-lg bg-black">
          {preview && preview !== 'failed' ? (
            <iframe
              title={tx.preview}
              className="h-full w-full border-0"
              // scripts only: no same-origin, so the frame cannot reach Lattice
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={preview.html}
            />
          ) : (
            <div className="grid h-full place-items-center p-6 text-center text-white/60">{preview === 'failed' ? tx.previewFailed : tx.previewIdle}</div>
          )}
        </div>
        <p className="text-[11px] text-muted">{tx.isolatedHint(network)}</p>
        {custom && (
          <div className="space-y-1 rounded-lg bg-panel2 p-3">
            <p className="font-semibold text-pitch">{tx.block}</p>
            <p className="text-muted">{tx.blockHint}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {original !== undefined && (
            <>
              <button className="btn" aria-pressed={view === 'original'} onClick={() => setView(view === 'original' ? 'source' : 'original')}>
                {tx.openOriginal}
              </button>
              <button className="btn" aria-pressed={view === 'changes'} onClick={() => setView(view === 'changes' ? 'source' : 'changes')}>
                {tx.viewChanges}
              </button>
              {!readOnly && custom && (
                <button
                  className="btn"
                  onClick={async () => {
                    if (!(await confirmDialog({ title: tx.restoreConfirm, confirmLabel: tx.restoreOriginal, danger: true }))) return
                    const target = file.target as { sceneId: string; componentId: string }
                    onApply(restoreOriginal(body, target.sceneId, target.componentId))
                    setDrafts({})
                  }}
                >
                  {tx.restoreOriginal}
                </button>
              )}
            </>
          )}
          <span className="flex-1" />
          <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" disabled={running} onClick={() => void run()}>
            {tx.runPreview}
          </button>
        </div>
        {preview && preview !== 'failed' && <p className="text-[11px] text-muted">{tx.previewReady(preview.draft)}</p>}
      </aside>
    </div>
  )
}
