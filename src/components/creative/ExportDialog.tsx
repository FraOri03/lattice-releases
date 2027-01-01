import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { IcX } from '@/components/Icons'
import { nid } from '@/lib/id'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { exportDialogText, registerExportDialogCatalogue } from '@/lib/creative/services/exportMessages'
import { exportJobs } from '@/lib/creative/services/exportJobs'
import { DEFAULT_NAMING, exportFileName, uniqueNames } from '@/lib/creative/services/exportNaming'
import { creativeExports, optionsWith, type ExportDescriptor, type ExportOptionSchema, type ExportTarget, type FidelityNote } from '@/lib/creative/services/exportPipeline'
import { exportPresets, type ExportPreset } from '@/lib/creative/services/exportPresets'
import { creativeMemory, degradationFor } from '@/lib/creative/perf/memory'
import type { ExportSource } from '@/lib/creative/shell/workbench'
import { creativeSentence, creativeText, hasSentence } from '@/lib/creative/tools/terminology'
import { useFocusTrap } from '@/lib/ui/focusTrap'

/**
 * The export dialogue (25.5, built out in 26.12) — one shape for every
 * environment: the format, its options as the format declares them, what to
 * make a file of (every artboard or page, the one being worked in, a choice,
 * or the selected objects as assets), how the files are named, the project's
 * presets — and, before anything runs, what this export will change.
 *
 * Exporting starts a background job (`exportJobs`) and closes the dialogue:
 * the work goes on while the person works, in this environment or another.
 */

registerExportDialogCatalogue()

type Scope = 'all' | 'active' | 'chosen' | 'assets'

export function ExportDialog({ modeId, projectId, source, onClose }: { modeId: string; projectId: string; source: ExportSource; onClose: () => void }) {
  const t = useI18n()
  const locale = useStore((s) => s.locale)
  const d = exportDialogText(t)
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const descriptors = useMemo(() => creativeExports.forMode(modeId).filter((x) => x.format), [modeId])
  const [formatId, setFormatId] = useState(descriptors[0]?.format.id ?? '')
  const descriptor = descriptors.find((x) => x.format.id === formatId) as ExportDescriptor | undefined
  const [options, setOptions] = useState<Record<string, unknown>>(() => (descriptor ? optionsWith(descriptor) : {}))
  const [ready, setReady] = useState(!descriptor?.prepare)
  const [presets, setPresets] = useState<ExportPreset[]>(() => exportPresets.get(projectId))
  const [presetId, setPresetId] = useState('')
  const [presetName, setPresetName] = useState('')
  const selection = useMemo(() => source.selection ?? [], [source.selection])
  const [scope, setScope] = useState<Scope>('all')
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [naming, setNaming] = useState(DEFAULT_NAMING)
  // the parts left out when parts are exported; the other formats made too; and each format's options, kept while another's are looked at
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set())
  const [also, setAlso] = useState<readonly string[]>([])
  const [kept, setKept] = useState<Record<string, Record<string, unknown>>>({})

  useEffect(() => {
    void exportPresets.load(projectId).then(setPresets)
    return exportPresets.subscribe(projectId, setPresets)
  }, [projectId])

  // what must be ready before targets and changes can be told: images, fonts
  useEffect(() => {
    if (!descriptor?.prepare) {
      setReady(true)
      return
    }
    let live = true
    setReady(false)
    // every format chosen is asked to be ready, not only the one shown
    const others = descriptors.filter((x) => x !== descriptor && also.includes(x.format.id))
    void Promise.all([descriptor, ...others].map((x) => x.prepare?.(source.payload))).finally(() => {
      if (live) setReady(true)
    })
    return () => {
      live = false
    }
  }, [also, descriptor, descriptors, source.payload])

  const allTargets: readonly ExportTarget[] = useMemo(() => (ready && descriptor?.targets ? descriptor.targets(source.payload, { selection }) : []), [descriptor, ready, selection, source.payload])
  const pages = allTargets.filter((x) => x.kind !== 'asset')
  const assets = allTargets.filter((x) => x.kind === 'asset')
  const active = pages.find((p) => p.id === source.activeTarget) ?? null
  const targets: ExportTarget[] =
    scope === 'assets' ? assets.filter((a) => !leftOut.has(a.id)) : scope === 'active' && active ? [active] : scope === 'chosen' ? pages.filter((p) => chosen.has(p.id)) : pages

  // what this export makes: the format shown, and the others chosen with it
  const outputs = useMemo(
    () =>
      descriptor
        ? [
            { descriptor, options },
            ...descriptors.filter((x) => x.format.id !== formatId && also.includes(x.format.id)).map((x) => ({ descriptor: x as ExportDescriptor, options: optionsWith(x as ExportDescriptor, kept[x.format.id]) })),
          ]
        : [],
    [also, descriptor, descriptors, formatId, kept, options],
  )

  const names = useMemo(() => {
    const list = targets.length ? targets : [null]
    return uniqueNames(
      outputs.flatMap((o) =>
        list.map((x, i) =>
          exportFileName(naming || (x ? DEFAULT_NAMING : '{document}'), { document: source.documentName, target: x?.name, index: x ? i + 1 : undefined, count: list.length, extension: o.descriptor.format.extension }),
        ),
      ),
    )
  }, [naming, outputs, source.documentName, targets])

  const notes: FidelityNote[] = useMemo(() => {
    if (!ready) return []
    const asked = scope === 'all' ? [undefined] : targets.map((x) => x.id)
    // one statement for every file: a change is said once, at the most it happens in any one file
    const merged = new Map<string, FidelityNote>()
    for (const o of outputs) {
      for (const id of asked) {
        for (const n of o.descriptor.fidelity?.(source.payload, { ...o.options, ...(id ? { target: id } : {}) }) ?? []) {
          const known = merged.get(n.key)
          if (!known || (n.count ?? 0) > (known.count ?? 0)) merged.set(n.key, n)
        }
      }
    }
    return [...merged.values()]
  }, [outputs, ready, scope, source.payload, targets])

  // about how large the files will be: asked once the choices have settled, dropped when they change
  const [estimate, setEstimate] = useState<number | 'asking' | null>(null)
  const targetIds = targets.map((x) => x.id).join('\n')
  const tooMuch = notes.some((n) => n.blocks)
  useEffect(() => {
    setEstimate(null)
    if (!ready || tooMuch || !outputs.length || !outputs.every((o) => o.descriptor.estimate)) return
    const ids = targetIds ? targetIds.split('\n') : [undefined]
    const stop = new AbortController()
    const release = outputs[0].descriptor.hold?.(source.payload)
    const timer = setTimeout(async () => {
      setEstimate('asking')
      try {
        let total = 0
        for (const o of outputs) {
          for (const id of ids) {
            const bytes = await o.descriptor.estimate!(source.payload, { ...o.options, ...(id ? { target: id } : {}) }, stop.signal)
            if (stop.signal.aborted) return
            if (bytes === null) return setEstimate(null)
            total += bytes
          }
        }
        setEstimate(total)
      } catch {
        // an estimate that cannot be made is not shown; the export itself says what is wrong
        if (!stop.signal.aborted) setEstimate(null)
      }
    }, 400)
    return () => {
      clearTimeout(timer)
      stop.abort()
      release?.()
    }
  }, [outputs, ready, source.payload, targetIds, tooMuch])

  const chooseFormat = (id: string) => {
    const next = descriptors.find((x) => x.format.id === id)
    setKept((prev) => ({ ...prev, [formatId]: options }))
    // with several formats, the one that was shown stays one of them
    if (also.some((x) => x !== formatId)) setAlso((prev) => [...new Set([...prev, formatId, id])])
    setFormatId(id)
    setOptions(next ? optionsWith(next as ExportDescriptor, kept[id]) : {})
    setPresetId('')
  }

  const applyPreset = (id: string) => {
    setPresetId(id)
    const p = presets.find((x) => x.id === id)
    if (!p) return
    const next = descriptors.find((x) => x.format.id === p.formatId)
    if (!next) return
    setFormatId(p.formatId)
    setOptions(optionsWith(next as ExportDescriptor, p.options))
    setAlso((p.also ?? []).map((x) => x.formatId))
    setKept(Object.fromEntries((p.also ?? []).map((x) => [x.formatId, x.options])))
    setNaming(p.naming || DEFAULT_NAMING)
    setScope(p.targets === 'active' && active ? 'active' : 'all')
  }

  const savePreset = () => {
    const name = presetName.trim()
    if (!name || !descriptor) return
    const preset: ExportPreset = { id: nid('preset'), name, modeId, formatId, options, targets: scope === 'active' ? 'active' : 'all', naming, ...(outputs.length > 1 ? { also: outputs.slice(1).map((o) => ({ formatId: o.descriptor.format.id, options: o.options })) } : {}) }
    exportPresets.save(projectId, preset)
    setPresetId(preset.id)
    setPresetName('')
  }

  const run = () => {
    if (!descriptor || blocked || (descriptor.targets && !targets.length && allTargets.length)) return
    exportJobs.start({
      descriptor,
      payload: source.payload,
      options,
      also: outputs.slice(1),
      documentName: source.documentName,
      targets: descriptor.targets ? targets : null,
      naming,
      autoDownload: true,
    })
    onClose()
  }

  const shown = (o: ExportOptionSchema) => !o.when || o.when.is.includes(options[o.when.option] as string | boolean | number)
  // what the environment calls its targets, where it has its own words for them; the shared ones otherwise
  const worded = (key: string | undefined, n: number, shared: (n: number) => string) => (key && hasSentence(t, key) ? creativeSentence(t, key, n) : shared(n))
  // a new background job waits while memory is critical (26.14, `refuse-new-background-jobs`), and says why
  const memory = useSyncExternalStore(creativeMemory.subscribe, () => creativeMemory.pressure)
  const refusesJobs = degradationFor(memory).actions.includes('refuse-new-background-jobs')
  const said: FidelityNote[] = refusesJobs ? [{ key: 'creative.status.memoryExport', severity: 'lost', blocks: true }, ...notes] : notes
  // a note that says the export cannot run with these options stops it before it starts
  const blocked = said.some((n) => n.blocks)
  const modePresets = presets.filter((p) => p.modeId === modeId)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="flex max-h-[90vh] w-[30rem] max-w-full flex-col rounded-lg border border-bord bg-panel shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <header className="flex items-center gap-1 border-b border-bord px-3 py-2">
          <h2 id="export-title" className="min-w-0 flex-1 truncate text-xs font-semibold">
            {d.title}
          </h2>
          <button type="button" aria-label={t.creative.panel.close} onClick={onClose} className="icon-btn rounded p-0.5">
            <IcX size={12} />
          </button>
        </header>
        {!descriptor ? (
          <p className="p-3 text-[11px] text-muted">{d.noFormats}</p>
        ) : (
          <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-[11px]">
            <div className="grid grid-cols-[7rem_1fr] items-center gap-x-2 gap-y-1.5">
              <label htmlFor="export-format" className="text-muted">
                {d.format}
              </label>
              <select id="export-format" className="field h-7 rounded-md px-1.5" value={formatId} onChange={(e) => chooseFormat(e.target.value)}>
                {descriptors.map((x) => (
                  <option key={x.format.id} value={x.format.id}>
                    {creativeText(t, x.format.labelKey)}
                  </option>
                ))}
              </select>
              <label htmlFor="export-preset" className="text-muted">
                {d.preset}
              </label>
              <div className="flex items-center gap-1">
                <select id="export-preset" className="field h-7 min-w-0 flex-1 rounded-md px-1.5" value={presetId} onChange={(e) => applyPreset(e.target.value)} title={d.presetHint}>
                  <option value="">{d.noPreset}</option>
                  {modePresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {presetId && (
                  <button type="button" className="icon-btn rounded p-1" aria-label={d.deletePreset} title={d.deletePreset} onClick={() => {
                    exportPresets.remove(projectId, presetId)
                    setPresetId('')
                  }}>
                    <IcX size={11} />
                  </button>
                )}
              </div>
            </div>

            {descriptors.length > 1 && (
              <fieldset>
                <legend className="mb-1 font-semibold">{d.also}</legend>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {descriptors.map((x) => {
                    const id = x.format.id
                    return (
                      <label key={id} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={id === formatId || also.includes(id)}
                          disabled={id === formatId}
                          onChange={(e) => {
                            const on = e.target.checked
                            setAlso((prev) => (on ? [...prev, id] : prev.filter((y) => y !== id)))
                          }}
                        />
                        <span>{creativeText(t, x.format.labelKey)}</span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            )}

            {descriptor.options.length > 0 && (
              <fieldset className="space-y-1.5">
                <legend className="mb-1 font-semibold">{d.options}</legend>
                {descriptor.options.filter(shown).map((o) => (
                  <OptionField key={o.id} option={o} value={options[o.id]} onChange={(v) => setOptions((prev) => ({ ...prev, [o.id]: v }))} />
                ))}
              </fieldset>
            )}

            {descriptor.targets && (
              <fieldset className="space-y-1">
                <legend className="mb-1 font-semibold">{d.what}</legend>
                {!ready ? (
                  <p className="text-muted" role="status">
                    {d.preparing}
                  </p>
                ) : (
                  <>
                    <Radio name="export-scope" checked={scope === 'all'} onChange={() => setScope('all')} label={pages.length ? worded(descriptor.words?.pages, pages.length, d.allTargets) : d.whole} />
                    {active && pages.length > 1 && <Radio name="export-scope" checked={scope === 'active'} onChange={() => setScope('active')} label={d.activeTarget(active.name)} />}
                    {pages.length > 1 && <Radio name="export-scope" checked={scope === 'chosen'} onChange={() => setScope('chosen')} label={d.chosenTargets} />}
                    {scope === 'chosen' && (
                      <div className="ml-5 space-y-0.5">
                        {pages.map((p) => (
                          <label key={p.id} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={chosen.has(p.id)}
                              onChange={(e) => {
                                // read here, not in the updater: React may run it after restoring the box (36.18)
                                const on = e.target.checked
                                setChosen((prev) => {
                                  const next = new Set(prev)
                                  if (on) next.add(p.id)
                                  else next.delete(p.id)
                                  return next
                                })
                              }}
                            />
                            <span>{p.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    {assets.length > 0 && <Radio name="export-scope" checked={scope === 'assets'} onChange={() => setScope('assets')} label={worded(descriptor.words?.assets, assets.length, d.assets)} />}
                    {scope === 'assets' && assets.length > 1 && (
                      <div className="ml-5 space-y-0.5">
                        {assets.map((a) => (
                          <label key={a.id} className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={!leftOut.has(a.id)}
                              onChange={(e) => {
                                const on = e.target.checked
                                setLeftOut((prev) => {
                                  const next = new Set(prev)
                                  if (on) next.delete(a.id)
                                  else next.add(a.id)
                                  return next
                                })
                              }}
                            />
                            <span>{a.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </fieldset>
            )}

            <div className="space-y-1">
              <label htmlFor="export-naming" className="font-semibold">
                {d.naming}
              </label>
              <input id="export-naming" className="field h-7 w-full rounded-md px-1.5 font-mono" value={naming} onChange={(e) => setNaming(e.target.value)} aria-describedby="export-naming-hint" />
              <p id="export-naming-hint" className="text-muted">
                {d.namingHint}
              </p>
              <p className="text-muted">{d.files(names.length)}</p>
              <ul className="max-h-20 overflow-auto rounded border border-bord px-1.5 py-1 font-mono" aria-label={d.files(names.length)}>
                {names.map((n) => (
                  <li key={n} className="truncate">
                    {n}
                  </li>
                ))}
              </ul>
              {estimate !== null && (
                <p className="text-muted" role="status">
                  {estimate === 'asking' ? d.estimating : d.estimate(fileSizeText(estimate, locale))}
                </p>
              )}
              {names.length > 1 && <p className="text-muted">{d.archive(exportFileName('{document}', { document: source.documentName, extension: 'zip' }))}</p>}
            </div>

            <section aria-labelledby="export-changes" className="space-y-1">
              <h3 id="export-changes" className="font-semibold">
                {d.changes}
              </h3>
              {!ready ? (
                <p className="text-muted">{d.preparing}</p>
              ) : said.length === 0 ? (
                <p className="text-muted">{d.nothingChanged}</p>
              ) : (
                <ul className="list-disc space-y-0.5 pl-4" data-testid="export-notes">
                  {said.map((n) => (
                    <li key={n.key} className={n.blocks || n.severity === 'lost' ? 'font-medium text-ink' : 'text-muted'}>
                      <span role={n.blocks ? 'alert' : undefined}>{creativeSentence(t, n.key, n.count ?? 1, n.values)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="flex items-center gap-1">
              <input className="field h-7 min-w-0 flex-1 rounded-md px-1.5" value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder={d.presetName} aria-label={d.presetName} />
              <button type="button" className="btn h-7 rounded-md px-2" disabled={!presetName.trim()} onClick={savePreset}>
                {d.savePreset}
              </button>
            </div>
          </div>
        )}
        <footer className="flex items-center justify-end gap-2 border-t border-bord px-3 py-2">
          {descriptor?.targets && ready && pages.length > 0 && scope === 'chosen' && !targets.length && <span className="mr-auto text-[11px] text-muted">{d.noTargets}</span>}
          <button type="button" className="btn h-7 rounded-md px-3 text-[11px]" onClick={onClose}>
            {d.cancel}
          </button>
          <button type="button" className="btn h-7 rounded-md border-accent px-3 text-[11px] font-semibold" disabled={!descriptor || !ready || blocked || ((scope === 'chosen' || scope === 'assets') && !targets.length)} onClick={run}>
            {d.run}
          </button>
        </footer>
      </div>
    </div>
  )
}

/** A file's size in words: two significant figures, as an estimate has no more. */
export function fileSizeText(bytes: number, locale: string): string {
  const unit = bytes >= 1e6 ? 1e6 : 1e3
  return `${Math.max(0.1, bytes / unit).toLocaleString(locale, { maximumSignificantDigits: 2, useGrouping: false })} ${unit === 1e6 ? 'MB' : 'kB'}`
}

function Radio({ name, checked, onChange, label }: { name: string; checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex items-center gap-1.5">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  )
}

function OptionField({ option, value, onChange }: { option: ExportOptionSchema; value: unknown; onChange: (v: unknown) => void }) {
  const t = useI18n()
  const id = `export-option-${option.id}`
  const label = creativeText(t, option.labelKey)
  if (option.kind === 'toggle') {
    return (
      <label className="flex items-center gap-1.5">
        <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
    )
  }
  if (option.kind === 'number') {
    return (
      <div className="grid grid-cols-[7rem_1fr] items-center gap-x-2">
        <label htmlFor={id} className="text-muted">
          {label}
        </label>
        <div className="flex items-center gap-1">
          <input
            id={id}
            type="number"
            className="field h-7 w-24 rounded-md px-1.5"
            value={typeof value === 'number' ? value : option.default}
            min={option.min}
            max={option.max}
            step={option.step}
            onChange={(e) => {
              const v = Number(e.target.value)
              if (Number.isFinite(v)) onChange(Math.min(option.max ?? Infinity, Math.max(option.min ?? -Infinity, v)))
            }}
          />
          {option.unitKey && <span className="text-muted">{creativeText(t, option.unitKey)}</span>}
        </div>
      </div>
    )
  }
  const selected = option.options.find((o) => o.value === value) ?? option.options[0]
  return (
    <div className="grid grid-cols-[7rem_1fr] items-start gap-x-2">
      <label htmlFor={id} className="pt-1.5 text-muted">
        {label}
      </label>
      <div className="space-y-1">
        <select id={id} className="field h-7 w-full rounded-md px-1.5" value={String(value ?? option.default)} onChange={(e) => onChange(e.target.value)} aria-describedby={selected?.hintKey ? `${id}-hint` : undefined}>
          {option.options.map((o) => (
            <option key={o.value} value={o.value}>
              {creativeText(t, o.labelKey)}
            </option>
          ))}
        </select>
        {selected?.hintKey && (
          <p id={`${id}-hint`} className="leading-snug text-muted">
            {creativeText(t, selected.hintKey)}
          </p>
        )}
      </div>
    </div>
  )
}
