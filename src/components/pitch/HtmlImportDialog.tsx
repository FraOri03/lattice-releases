import { useEffect, useMemo, useRef, useState } from 'react'
import { useModal } from '@/lib/ui/focusTrap'
import { useLocale } from '@/lib/i18n'
import { importCopy } from '@/lib/i18n/pitchImportMessages'
import type { PitchBody } from '@/lib/pitch/model'
import type { HtmlImport } from '@/lib/pitch/importHtml'

/**
 * The review before a web deck comes in (43.12, Figma 556:110342): what was
 * found, what each kind of content becomes, and the one choice the owner
 * makes — keep each scene as it is, or convert the chosen scenes to layers.
 */

export interface ImportOutcome {
  body: PitchBody
  title: string
  layers: number
  originalKept: boolean
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`

export function HtmlImportDialog({
  file,
  onClose,
  onChooseAnother,
  onDone,
}: {
  file: File
  onClose: () => void
  onChooseAnother: () => void
  onDone: (outcome: ImportOutcome) => void
}) {
  const tx = importCopy[useLocale()]
  const panel = useRef<HTMLDivElement>(null)
  const [read, setRead] = useState<HtmlImport | 'failed' | null>(null)
  const [mode, setMode] = useState<'keep' | 'convert'>('keep')
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [source, setSource] = useState(false)
  useModal({ open: true, surface: panel, onClose: () => void (busy || onClose()) })

  useEffect(() => {
    let alive = true
    setRead(null)
    void import('@/lib/pitch/importHtml')
      .then(({ importHtmlDeck }) => importHtmlDeck(file, file.name))
      .then((r) => {
        if (!alive) return
        setRead(r)
        setChosen(new Set(r.body.scenes.map((s) => s.id)))
      })
      .catch(() => alive && setRead('failed'))
    return () => {
      alive = false
    }
  }, [file])

  const audit = read && read !== 'failed' ? read.audit : null
  const featureList = useMemo(() => {
    if (!audit) return []
    const f = audit.features
    return [f.webgl && 'webgl', f.video && 'video', f.audio && 'audio', audit.steps > 0 && 'steps', f.galleries && 'galleries', f.modals && 'modals', f.presenter && 'presenter'].filter(Boolean) as string[]
  }, [audit])

  const run = async () => {
    if (!read || read === 'failed') return
    const urls: Record<string, string> = {}
    for (const f of read.files) urls[f.id] = URL.createObjectURL(f.blob)
    try {
      let body = read.body
      let layers = 0
      if (mode === 'convert' && chosen.size) {
        const { liftScenes } = await import('@/lib/pitch/importLayers')
        setBusy(tx.importing(0, chosen.size))
        const r = await liftScenes(body, chosen, urls, (done, total) => setBusy(tx.importing(done, total)))
        body = r.body
        layers = r.lifted
      }
      // the media and the file itself go into the project's files
      setBusy(tx.storing)
      const { importAsAsset } = await import('@/lib/import/ImportService')
      const assets = { ...body.assets }
      for (const f of read.files) {
        const stored = await importAsAsset(new File([f.blob], f.name, { type: f.mime })).catch(() => null)
        assets[f.id] = stored?.kind === 'asset' ? { ...assets[f.id], assetId: stored.asset.id } : { ...assets[f.id], src: await blobToDataUrl(f.blob) }
      }
      const original = await importAsAsset(file).catch(() => null)
      const originalKept = original?.kind === 'asset'
      body = {
        ...body,
        assets,
        provenance: { kind: 'html', fileName: file.name, format: read.audit.format, originalAssetId: originalKept ? original.asset.id : undefined },
      }
      onDone({ body, title: read.audit.title, layers, originalKept })
    } finally {
      for (const u of Object.values(urls)) URL.revokeObjectURL(u)
      setBusy(null)
    }
  }

  const rows = audit
    ? [
        [tx.rows.scenes, tx.editing.both, tx.result.scenes(audit.scenes, audit.sceneRule)],
        [tx.rows.text, tx.editing.both, tx.result.text(audit.textBlocks, audit.titled, audit.notes, mode === 'convert' && chosen.size > 0)],
        [tx.rows.code, tx.editing.code, tx.result.code(audit.scripts)],
        [tx.rows.media, tx.editing.library, tx.result.media(read && read !== 'failed' ? read.files.length : 0, audit.media.duplicates, mb(audit.media.bytes))],
        [tx.rows.external, tx.editing.off, tx.result.external(audit.external)],
      ]
    : []

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-bg/95">
      <div ref={panel} role="dialog" aria-modal="true" aria-label={tx.title} className="mx-auto flex max-w-[1180px] flex-col gap-5 px-6 py-6 text-[12.5px] text-ink">
        <div className="flex items-center gap-3">
          <p className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.kicker}</p>
          <span className="flex-1" />
          <button className="btn" disabled={!!busy} onClick={onClose}>
            {tx.cancel}
          </button>
        </div>
        <div>
          <h2 className="text-[22px] font-semibold">{tx.title}</h2>
          <p className="mt-1 text-muted">{tx.intro}</p>
        </div>

        {!read && <p className="text-muted">{tx.reading}</p>}
        {read === 'failed' && (
          <div className="space-y-3">
            <p className="text-danger">{tx.failed}</p>
            <button className="btn" onClick={onChooseAnother}>
              {tx.another}
            </button>
          </div>
        )}

        {audit && read && read !== 'failed' && (
          <div className="grid gap-5 md:grid-cols-[340px_1fr]">
            {/* the file */}
            <section className="space-y-3 rounded-xl border border-bord bg-panel p-5">
              <p className="text-[24px] font-semibold break-words">{audit.title}</p>
              <p className="break-all text-muted">{audit.fileName}</p>
              <span className="inline-block rounded bg-[#ff9a3c]/15 px-2 py-0.5 text-[11px] text-pitch">{tx.format[audit.format]}</span>
              <hr className="border-bord" />
              <p className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.detected}</p>
              <p className="text-[26px] font-semibold">{tx.scenes(audit.scenes)}</p>
              {featureList.length > 0 && <p className="text-muted">{featureList.map((f) => tx.features[f]).join(' · ')}</p>}
              <hr className="border-bord" />
              <p className="text-muted">{tx.preserved}</p>
              <button className="btn" disabled={!!busy} onClick={onChooseAnother}>
                {tx.another}
              </button>
            </section>

            {/* the review */}
            <section className="space-y-4 rounded-xl border border-bord bg-panel p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold">{tx.review}</h3>
                <span className="rounded bg-[#ff9a3c]/15 px-2 py-0.5 text-[11px] text-pitch">{tx.ready}</span>
              </div>
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-panel2 text-[11px] text-muted uppercase">
                    <th className="px-3 py-2 font-semibold">{tx.cols.content}</th>
                    <th className="px-3 py-2 font-semibold">{tx.cols.editing}</th>
                    <th className="px-3 py-2 font-semibold">{tx.cols.result}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([a, b, c]) => (
                    <tr key={a} className="border-b border-bord align-top">
                      <td className="px-3 py-3">{a}</td>
                      <td className="px-3 py-3 text-muted">{b}</td>
                      <td className="px-3 py-3 text-muted">{c}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(audit.outside > 0 || audit.unresolved.length > 0) && (
                <div className="space-y-1 text-[11.5px] text-muted">
                  {audit.outside > 0 && <p>{tx.outside(audit.outside)}</p>}
                  {audit.unresolved.length > 0 && <p className="text-warn" title={audit.unresolved.join('\n')}>{tx.unresolved(audit.unresolved.length)}</p>}
                </div>
              )}
              {(audit.scripts > 0 || audit.external.length > 0) && (
                <div className="rounded-lg bg-panel2 p-3">
                  <p className="font-semibold text-pitch">{tx.needsCode}</p>
                  <p className="mt-1 text-muted">{tx.needsCodeHint}</p>
                </div>
              )}

              {/* the choice */}
              <fieldset className="space-y-2" disabled={!!busy}>
                <legend className="mb-1 font-semibold">{tx.mode}</legend>
                {(['keep', 'convert'] as const).map((m) => (
                  <label key={m} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${mode === m ? 'border-[#ff9a3c] bg-[#ff9a3c]/5' : 'border-bord'}`}>
                    <input type="radio" name="pitch-import-mode" checked={mode === m} onChange={() => setMode(m)} className="mt-0.5 accent-[#ff9a3c]" />
                    <span>
                      <span className="block font-semibold">{m === 'keep' ? tx.keep : tx.convert}</span>
                      <span className="block text-muted">{m === 'keep' ? tx.keepHint : tx.convertHint}</span>
                    </span>
                  </label>
                ))}
                {mode === 'convert' && (
                  <div className="space-y-2 rounded-lg bg-panel2 p-3">
                    {audit.scripts > 0 && <p className="text-warn">{tx.convertWarn}</p>}
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{tx.pick}</span>
                      <span className="flex-1" />
                      <button type="button" className="btn !py-0.5" onClick={() => setChosen(new Set(read.body.scenes.map((s) => s.id)))}>
                        {tx.all}
                      </button>
                      <button type="button" className="btn !py-0.5" onClick={() => setChosen(new Set())}>
                        {tx.none}
                      </button>
                    </div>
                    <div className="grid max-h-[220px] grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                      {read.body.scenes.map((s, k) => (
                        <label key={s.id} className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            className="accent-[#ff9a3c]"
                            checked={chosen.has(s.id)}
                            onChange={() =>
                              setChosen((prev) => {
                                const next = new Set(prev)
                                if (next.has(s.id)) next.delete(s.id)
                                else next.add(s.id)
                                return next
                              })
                            }
                          />
                          <span className="tabular-nums text-muted">{String(k + 1).padStart(2, '0')}</span>
                          <span className="truncate" title={s.title}>{s.title}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </fieldset>

              {source && (
                <pre className="max-h-[260px] overflow-auto rounded-lg bg-bg p-3 font-mono text-[11px] break-all whitespace-pre-wrap text-muted">
                  {(read.body.scenes[0]?.components[0] as { html?: string } | undefined)?.html?.slice(0, 20000)}
                </pre>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <p className="text-muted">{tx.original}</p>
                <span className="flex-1" />
                {busy && <span className="text-muted" aria-live="polite">{busy}</span>}
                <button className="btn" onClick={() => setSource((v) => !v)}>
                  {source ? tx.hideSource : tx.viewSource}
                </button>
                <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" disabled={!!busy || !audit.scenes} onClick={() => void run()}>
                  {tx.import(audit.scenes)}
                </button>
              </div>
            </section>
          </div>
        )}
        <p className="text-[11.5px] text-muted">{tx.intake}</p>
      </div>
    </div>
  )
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}
