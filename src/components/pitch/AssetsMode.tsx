import { useMemo, useRef, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { assetCopy } from '@/lib/i18n/pitchAssetMessages'
import { toast } from '@/components/ui/Toaster'
import { downloadBlob } from '@/lib/download'
import { nid } from '@/lib/id'
import { storage } from '@/lib/storage/StorageProvider'
import { loadAppAsset } from '@/lib/pitch/appAssets'
import { recompressPicture } from '@/lib/pitch/export'
import { fontFamilyOf, type PitchAsset, type PitchBody } from '@/lib/pitch/model'
import {
  ASSET_CATEGORIES,
  addVariant,
  deckManifest,
  filterRows,
  inUse,
  kindForFile,
  libraryRows,
  offlineReadiness,
  removeAsset,
  updateAsset,
  chooseVersion,
  type AssetCategory,
  type LibraryRow,
  type Readiness,
} from '@/lib/pitch/library'
import type { PitchPatch } from './usePitchDeck'
import { IcFile, IcGlobe, IcImage, IcMusic, IcSearch, IcVideo } from '@/components/Icons'

/**
 * Media and assets (43.13, frame 556:110511): the deck's files by type, where
 * each is used, whether it will be there offline, and what needs attention —
 * an interrupted upload, a missing file, a font licence nobody reviewed, a
 * map whose coverage is short. The library's reads and edits are
 * `lib/pitch/library`; this screen adds the bytes (the vault, the network).
 */

/** This editing session: a pending upload from any other one was interrupted. */
export const LIBRARY_SESSION = nid('session')
/** files picked in this session, kept for a retry without choosing them again */
const picked = new Map<string, File>()

const WEB_VARIANT = { maxEdge: 2560, quality: 0.86 }

const mb = (n: number | undefined) => (n === undefined ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

interface Props {
  body: PitchBody
  title: string
  readOnly: boolean
  apply: (patch: PitchPatch) => void
  onBack: () => void
  onImport: () => void
  onExport: () => void
  onOpenScene: (sceneId: string) => void
}

export function AssetsMode({ body, title, readOnly, apply, onBack, onImport, onExport, onOpenScene }: Props) {
  const tx = assetCopy[useLocale()]
  const [filter, setFilter] = useState<AssetCategory | 'all' | 'attention'>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState(false)
  const addInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const replaceFor = useRef<string | null>(null)

  const rows = useMemo(() => libraryRows(body, LIBRARY_SESSION), [body])
  const usage = (id: string) => rows.find((r) => r.asset.id === id)?.usedIn.length ?? 0
  const shown = useMemo(() => filterRows(rows, filter, query), [rows, filter, query])
  const attention = rows.filter((r) => r.attention).length
  const selected = rows.find((r) => r.asset.id === selectedId) ?? shown.find((r) => r.attention) ?? null
  const sceneLabel = (id: string) => {
    const i = body.scenes.findIndex((s) => s.id === id)
    return i < 0 ? id : `${String(i + 1).padStart(2, '0')} · ${body.scenes[i].title}`
  }
  const usedLabel = (r: LibraryRow) => (r.usedIn.length === 0 ? tx.unused : r.usedIn.length === 1 ? sceneLabel(r.usedIn[0]) : tx.scenes(r.usedIn.length))
  const actionKey = (r: LibraryRow) => (r.availability === 'offline' && r.variants.length ? 'variants' : r.availability)

  /* ---------------- bytes ---------------- */

  const store = async (id: string, file: File) => {
    picked.set(id, file)
    apply((b) => updateAsset(b, id, { transfer: { state: 'pending', session: LIBRARY_SESSION } }))
    const [{ importAsAsset }, { importReason }] = await Promise.all([import('@/lib/import/ImportService'), import('@/lib/import/importWords')])
    const stored = await importAsAsset(file).catch((e: unknown) => ({ kind: 'error' as const, message: importReason(e) }))
    if (stored.kind !== 'asset') {
      apply((b) => updateAsset(b, id, { transfer: { state: 'failed', session: LIBRARY_SESSION, error: stored.message } }))
      toast.warning(tx.addFailed, stored.message)
      return
    }
    let size: { width?: number; height?: number } = {}
    if (file.type.startsWith('image/') && typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file).catch(() => null)
      if (bmp) {
        size = { width: bmp.width, height: bmp.height }
        bmp.close()
      }
    }
    picked.delete(id)
    apply((b) => updateAsset(b, id, { assetId: stored.asset.id, bytes: file.size, mime: file.type || b.assets[id]?.mime, src: undefined, transfer: undefined, ...size }))
  }

  const addFiles = async (files: File[]) => {
    const made: { asset: PitchAsset; file: File }[] = []
    for (const file of files) {
      const kind = kindForFile(file.name, file.type)
      if (!kind) {
        toast.warning(tx.unsupported(file.name))
        continue
      }
      const asset: PitchAsset = {
        id: nid('asset'),
        kind,
        mime: file.type || (kind === 'font' ? 'font/woff2' : 'application/octet-stream'),
        name: file.name,
        bytes: file.size,
        ...(kind === 'font' ? { family: file.name.replace(/\.[^.]+$/, '') } : {}),
        transfer: { state: 'pending', session: LIBRARY_SESSION },
      }
      made.push({ asset, file })
    }
    if (!made.length) return
    apply((b) => ({ ...b, assets: { ...b.assets, ...Object.fromEntries(made.map((m) => [m.asset.id, m.asset])) } }))
    setSelectedId(made[0].asset.id)
    await Promise.all(made.map((m) => store(m.asset.id, m.file)))
    toast.info(tx.added(made.length))
  }

  const retry = (id: string) => {
    const file = picked.get(id)
    if (file) return void store(id, file)
    replaceFor.current = id
    replaceInput.current?.click()
  }

  const makeVariant = async (original: PitchAsset) => {
    setBusy(true)
    try {
      const blob = await loadAppAsset(original)
      const smaller = blob && (await recompressPicture(blob, original, WEB_VARIANT).catch(() => undefined))
      if (!blob || !smaller || smaller.size >= blob.size) return void toast.warning(tx.variantFailed)
      const name = `${original.name.replace(/\.[^.]+$/, '')}.webp`
      const { importAsAsset } = await import('@/lib/import/ImportService')
      const stored = await importAsAsset(new File([smaller], name, { type: 'image/webp' }))
      if (stored.kind !== 'asset') return void toast.warning(tx.variantFailed, stored.message)
      const scale = Math.min(1, WEB_VARIANT.maxEdge / Math.max(original.width ?? 0, original.height ?? 0, 1))
      apply((b) =>
        addVariant(b, original.id, {
          kind: 'image',
          mime: 'image/webp',
          name,
          assetId: stored.asset.id,
          bytes: smaller.size,
          ...(original.width ? { width: Math.round(original.width * scale), height: Math.round((original.height ?? 0) * scale) } : {}),
        }).body,
      )
      toast.info(usage(original.id) ? tx.variantMade : tx.variantMadeUnused)
    } finally {
      setBusy(false)
    }
  }

  const downloadLinked = async (ids: string[]) => {
    setBusy(true)
    let done = 0
    try {
      const { importAsAsset } = await import('@/lib/import/ImportService')
      for (const id of ids) {
        const a = body.assets[id]
        if (!a?.src) continue
        try {
          const res = await fetch(a.src)
          if (!res.ok) throw new Error(String(res.status))
          const blob = await res.blob()
          const stored = await importAsAsset(new File([blob], a.name, { type: blob.type || a.mime }))
          if (stored.kind !== 'asset') throw new Error(stored.message)
          apply((b) => updateAsset(b, id, { assetId: stored.asset.id, bytes: blob.size, src: undefined }))
          done++
        } catch {
          toast.warning(tx.downloadFailed)
        }
      }
      if (done) toast.info(tx.downloaded(done))
    } finally {
      setBusy(false)
      setReadiness(null)
    }
  }

  const checkReadiness = async () => {
    setChecking(true)
    try {
      const video = document.createElement('video')
      const audio = document.createElement('audio')
      setReadiness(
        await offlineReadiness(body, LIBRARY_SESSION, {
          readable: async (a) => {
            if (a.assetId) return !!(await storage.getBlob(a.assetId).catch(() => null))
            return !!a.src && /^(data|blob):/.test(a.src)
          },
          canPlay: (mime) => (mime.startsWith('audio/') ? audio : video).canPlayType(mime) !== '',
        }),
      )
    } finally {
      setChecking(false)
    }
  }

  const saveManifest = () => {
    const json = JSON.stringify(deckManifest(body, title, LIBRARY_SESSION), null, 2)
    const base = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Presentation'
    downloadBlob(`${base} — manifest.json`, new Blob([json], { type: 'application/json' }))
  }

  /* ---------------- drawing ---------------- */

  const btn = 'h-9 rounded-md border border-bord bg-panel2 px-3 text-[13px] font-medium text-ink hover:bg-bord disabled:opacity-40'
  const primary = 'h-9 rounded-md bg-[#ff9a3c] px-3 text-[13px] font-medium text-[#1b1b1f] disabled:opacity-40'
  const top = 'h-[30px] rounded-md border border-bord bg-panel2 px-2.5 text-[12px] font-medium text-ink hover:bg-bord'
  const linked = rows.filter((r) => r.availability === 'linked').map((r) => r.asset.id)
  const offline = rows.filter((r) => r.availability === 'offline' || r.availability === 'not-embedded').length

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 flex-none items-center gap-2 border-b border-bord bg-panel px-3">
        <span className="text-[14px] font-semibold">{tx.title}</span>
        <span className="max-w-[260px] truncate text-[11px] text-muted">{title}</span>
        <span className="flex-1" />
        <button className={top} onClick={onBack}>{tx.back}</button>
        {!readOnly && <button className={top} onClick={onImport}>{tx.import}</button>}
        <button className={top} onClick={onExport}>{tx.export}</button>
      </div>

      <div className="flex min-h-0 flex-1">
        <nav className="flex w-[248px] flex-none flex-col gap-3 overflow-y-auto bg-panel p-5" aria-label={tx.assets}>
          <h2 className="text-[18px] font-semibold leading-[26px]">{tx.assets}</h2>
          {(['all', ...ASSET_CATEGORIES, 'attention'] as const).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              className={`h-9 w-full rounded-md text-[13px] font-medium ${filter === f ? 'bg-bord text-pitch' : 'text-muted hover:bg-panel2 hover:text-ink'}`}
              onClick={() => setFilter(f)}
            >
              {f === 'attention' ? tx.attentionFilter(attention) : tx.categories[f]}
            </button>
          ))}
          <span className="flex-1" />
          <p className="text-[12px] leading-[17px] text-muted">{tx.footer[0]}<br />{tx.footer[1]}</p>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-8">
          <p className="text-[12px] font-semibold text-muted">{tx.eyebrow}</p>
          <h1 className="text-[28px] font-semibold leading-10">{tx.heading}</h1>
          <p className="text-[15px] leading-[21px] text-muted">{tx.summary(attention)}</p>
          <div className="flex h-[42px] flex-none items-center gap-3">
            <label className="flex h-10 w-[420px] max-w-full items-center gap-2 rounded-md border border-bord bg-bg px-3">
              <IcSearch size={18} className="text-muted" />
              <input className="min-h-6 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted" placeholder={tx.search} aria-label={tx.search} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <span className="flex-1" />
            <button className={btn} onClick={saveManifest}>{tx.manifest}</button>
            {!readOnly && <button className={btn} onClick={() => addInput.current?.click()}>{tx.addMedia}</button>}
          </div>

          <div role="table" aria-label={tx.heading} className="flex-none">
            <div role="row" className="grid grid-cols-[470fr_170fr_330fr_330fr_220fr] bg-panel2 p-3 text-[12px] font-semibold">
              <span role="columnheader" className="text-ink">{tx.cols.asset}</span>
              {[tx.cols.type, tx.cols.availability, tx.cols.usedIn, tx.cols.action].map((c) => <span key={c} role="columnheader" className="text-muted">{c}</span>)}
            </div>
            {shown.length === 0 && <p className="border-b border-bord p-3 text-[13px] text-muted">{rows.length ? tx.noMatch : tx.empty}</p>}
            {shown.map((r) => {
              const isSel = selected?.asset.id === r.asset.id
              return (
                <div
                  key={r.asset.id}
                  role="row"
                  aria-selected={isSel}
                  onClick={() => setSelectedId(r.asset.id)}
                  className={`grid h-14 cursor-default grid-cols-[470fr_170fr_330fr_330fr_220fr] items-start p-3 text-[13px] leading-[19px] ${isSel ? 'rounded-md border border-[#ff9a3c] bg-panel2' : 'border-b border-bord'}`}
                >
                  <span role="cell" className="truncate pr-3 text-ink" title={r.asset.name}>{r.asset.name}</span>
                  <span role="cell" className="text-muted">{tx.kind[r.asset.kind]}</span>
                  <span role="cell" className={r.attention ? 'text-pitch' : r.availability === 'offline' ? 'text-ink' : 'text-muted'}>{tx.availability[r.availability]}</span>
                  <span role="cell" className="truncate pr-3 text-muted">{usedLabel(r)}</span>
                  <span role="cell">
                    <button
                      className="text-left text-ink underline underline-offset-2"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedId(r.asset.id)
                        if (r.availability === 'linked' && r.asset.src) window.open(r.asset.src, '_blank', 'noopener')
                        else if (r.availability === 'interrupted' && !readOnly) retry(r.asset.id)
                        else if (r.availability === 'missing' && !readOnly) retry(r.asset.id)
                        else if (r.availability === 'coverage' && r.usedIn[0]) onOpenScene(r.usedIn[0])
                      }}
                    >
                      {tx.action[actionKey(r)]}
                    </button>
                  </span>
                </div>
              )
            })}
          </div>

          <div className="grid flex-none grid-cols-1 gap-6 pt-3 xl:grid-cols-2">
            <section className="flex min-h-[260px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6" aria-label={selected?.asset.name ?? tx.pickRow}>
              {selected ? (
                <Details
                  key={selected.asset.id}
                  row={selected}
                  body={body}
                  tx={tx}
                  readOnly={readOnly}
                  busy={busy}
                  hasFile={picked.has(selected.asset.id)}
                  btn={btn}
                  primary={primary}
                  onRetry={() => retry(selected.asset.id)}
                  onCancel={() => {
                    picked.delete(selected.asset.id)
                    apply((b) => removeAsset(b, selected.asset.id))
                    setSelectedId(null)
                  }}
                  onRemove={() => {
                    apply((b) => removeAsset(b, selected.asset.id))
                    setSelectedId(null)
                  }}
                  onPatch={(patch) => apply((b) => updateAsset(b, selected.asset.id, patch))}
                  onOpenScene={() => selected.usedIn[0] && onOpenScene(selected.usedIn[0])}
                  onDownload={() => void downloadLinked([selected.asset.id])}
                  onVariant={() => void makeVariant(selected.asset)}
                  onUse={(id) => apply((b) => chooseVersion(b, selected.asset.id, id))}
                />
              ) : (
                <p className="text-[16px] leading-[23px] text-muted">{rows.length ? tx.pickRow : tx.empty}</p>
              )}
            </section>
            <section className="flex min-h-[260px] flex-col gap-4 rounded-xl border border-bord bg-panel p-6">
              <h3 className="text-[20px] font-semibold leading-7">{tx.readinessTitle}</h3>
              <p className="max-w-[740px] text-[16px] leading-[23px] text-muted">{tx.readinessBody}</p>
              {readiness && (
                <div className="text-[13px] leading-[19px]" role="status">
                  {readiness.issues.length === 0 ? (
                    <p className="text-ink">{tx.ready(readiness.checked)}</p>
                  ) : (
                    <>
                      <p className="text-pitch">{tx.notReady(new Set(readiness.issues.map((i) => i.assetId)).size, readiness.checked)}</p>
                      <ul className="mt-1 list-disc pl-5 text-muted">
                        {readiness.issues.slice(0, 6).map((i) => (
                          <li key={`${i.assetId}-${i.code}`}>
                            <button className="text-ink underline underline-offset-2" onClick={() => setSelectedId(rows.find((r) => r.asset.id === i.assetId || r.variants.some((v) => v.id === i.assetId))?.asset.id ?? null)}>
                              {body.assets[i.assetId]?.name ?? i.assetId}
                            </button>{' '}
                            — {tx.issue[i.code]}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button className={btn} disabled={checking} onClick={() => void checkReadiness()}>{checking ? tx.checking : tx.checkReadiness}</button>
                {!readOnly && linked.length > 0 && <button className={btn} disabled={busy} onClick={() => void downloadLinked(linked)}>{tx.downloadLinked}</button>}
              </div>
            </section>
          </div>
        </div>
      </div>

      <div className="flex h-8 flex-none items-center gap-4 bg-panel p-2 text-[12px] text-muted" role="status">
        <span>{tx.status.media} · {rows.length}</span>
        <span>{tx.status.offline(offline, rows.length)}</span>
        <span className="text-pitch">{tx.status.webDeck}</span>
      </div>

      <input
        ref={addInput}
        type="file"
        hidden
        multiple
        accept="image/*,video/*,audio/*,.woff,.woff2,.ttf,.otf,.json,.geojson,.csv"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void addFiles(files)
        }}
      />
      <input
        ref={replaceInput}
        type="file"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          const id = replaceFor.current
          e.target.value = ''
          replaceFor.current = null
          if (file && id) void store(id, file)
        }}
      />
    </div>
  )
}

const KIND_ICON = { image: IcImage, video: IcVideo, audio: IcMusic, font: IcFile, data: IcGlobe }

function Details(props: {
  row: LibraryRow
  body: PitchBody
  tx: typeof assetCopy.en
  readOnly: boolean
  busy: boolean
  hasFile: boolean
  btn: string
  primary: string
  onRetry: () => void
  onCancel: () => void
  onRemove: () => void
  onPatch: (patch: Partial<PitchAsset>) => void
  onOpenScene: () => void
  onDownload: () => void
  onVariant: () => void
  onUse: (id: string) => void
}) {
  const { row, body, tx, readOnly, busy, btn, primary } = props
  const a = row.asset
  const Icon = KIND_ICON[a.kind]
  const unused = row.usedIn.length === 0
  const explain = row.availability === 'interrupted' && !props.hasFile ? tx.explain.interruptedAgain : tx.explain[row.availability]
  const current = inUse(body, a.id)
  const raster = a.kind === 'image' && /^image\/(png|jpe?g|webp|bmp)$/i.test(a.mime)
  const [attribution, setAttribution] = useState(a.licence?.attribution ?? '')
  const [family, setFamily] = useState(fontFamilyOf(a))

  return (
    <>
      <div className="flex items-center gap-3">
        <Icon size={18} className="flex-none text-muted" />
        <h3 className="min-w-0 truncate text-[18px] font-semibold leading-[26px]" title={a.name}>{a.name}</h3>
        {row.attention && <span className="flex-none rounded-md bg-panel2 px-1.5 py-1 text-[12px] font-medium text-pitch">{tx.needsAttention}</span>}
        <span className="ml-auto flex-none text-[12px] text-muted tabular-nums">{mb(a.bytes)}</span>
      </div>
      <p className="max-w-[740px] text-[16px] leading-[23px] text-muted">{explain}</p>

      {a.kind === 'font' && (
        <div className="flex flex-col gap-2 text-[13px]">
          <div className="flex flex-wrap gap-4" role="radiogroup" aria-label={tx.attribution}>
            {(['embed', 'no-embed'] as const).map((status) => (
              <label key={status} className="flex items-center gap-2">
                <input type="radio" disabled={readOnly} checked={a.licence?.status === status} onChange={() => props.onPatch({ licence: { status, attribution: attribution || undefined } })} />
                {status === 'embed' ? tx.licenceEmbed : tx.licenceNoEmbed}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2">
            <span className="w-40 flex-none text-muted">{tx.attribution}</span>
            <input
              className="field min-w-0 flex-1"
              readOnly={readOnly}
              placeholder={tx.attributionPlaceholder}
              value={attribution}
              onChange={(e) => setAttribution(e.target.value)}
              onBlur={() => a.licence && attribution !== (a.licence.attribution ?? '') && props.onPatch({ licence: { ...a.licence, attribution: attribution || undefined } })}
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="w-40 flex-none text-muted">{tx.family}</span>
            <input className="field min-w-0 flex-1" readOnly={readOnly} value={family} onChange={(e) => setFamily(e.target.value)} onBlur={() => family.trim() && family !== fontFamilyOf(a) && props.onPatch({ family: family.trim() })} />
          </label>
        </div>
      )}

      {(row.variants.length > 0 || (raster && row.availability === 'offline')) && (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span className="font-semibold text-muted">{tx.variants}</span>
          {[a, ...row.variants].map((v) => (
            <div key={v.id} className="flex items-center gap-3">
              <span className="w-28 flex-none text-muted">{v === a ? tx.original : tx.variant}</span>
              <span className="min-w-0 flex-1 truncate">{v.name}</span>
              <span className="whitespace-nowrap text-muted tabular-nums">{mb(v.bytes)}{v.width ? ` · ${v.width}×${v.height}` : ''}</span>
              <span className="w-16 flex-none text-right">
                {current === v.id ? (
                  <span className="whitespace-nowrap text-pitch">{tx.inUse}</span>
                ) : (
                  !readOnly && <button className="underline underline-offset-2" onClick={() => props.onUse(v.id)}>{tx.use}</button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {!readOnly && (
        <div className="mt-auto flex flex-wrap items-center gap-3">
          {row.availability === 'interrupted' && (
            <>
              <button className={btn} disabled={!unused} title={tx.cancelHint} onClick={props.onCancel}>{tx.cancelUpload}</button>
              <button className={primary} onClick={props.onRetry}>{tx.retry}</button>
            </>
          )}
          {row.availability === 'missing' && <button className={primary} onClick={props.onRetry}>{tx.chooseFile}</button>}
          {row.availability === 'coverage' && <button className={primary} onClick={props.onOpenScene}>{tx.openScene}</button>}
          {row.availability === 'linked' && (
            <>
              <button className={btn} onClick={() => a.src && window.open(a.src, '_blank', 'noopener')}>{tx.openAsset}</button>
              <button className={primary} disabled={busy} onClick={props.onDownload}>{tx.download}</button>
            </>
          )}
          {raster && row.availability === 'offline' && row.variants.length === 0 && (
            <button className={btn} disabled={busy} title={tx.makeVariantHint} onClick={props.onVariant}>{tx.makeVariant}</button>
          )}
          {row.availability !== 'interrupted' && row.availability !== 'uploading' && (
            <button className={`${btn} ml-auto`} disabled={!unused} title={tx.removeHint} onClick={props.onRemove}>{tx.remove}</button>
          )}
        </div>
      )}
    </>
  )
}
