import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useStore } from '@/store/useStore'
import { creativeAssets } from '@/lib/creative/services/assets'
import { creativeImages } from '@/lib/creative/services/images'
import { PRINT_PPI, type ImageFileInfo } from '@/lib/creative/services/imageInfo'
import { LINK_STATUS_LABEL_KEYS } from '@/lib/creative/services/links'
import { onPanelRequest, recentPanelRequest, requestPanel } from '@/lib/creative/shell/panelRequests'
import { creativeText } from '@/lib/creative/tools/terminology'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { TraceLink } from '@/lib/creative/modes/trace/editor/links'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'
import { NewSymbol, SymbolList, SymbolNotice, useSymbolLibraries } from './TraceSymbols'

/**
 * Links and assets (26.13): the two panels a drawing's links live in.
 *
 * **Links** is the shared presentation of 25.6 — name and status word — with
 * what can be done about each: update, relink, embed, keep a symbol. "Update
 * all" takes every stale link in one step. Since 36.25 it is also what
 * prepress reads, for every placed file, linked or embedded: its color mode
 * and profile from the file's own header, its pixels, the **effective
 * resolution** of its placements — said when it is below print's 300 ppi —
 * and where it is in Lattice, with a way there. **Assets** is the project's
 * library of linked files: place one, or bring in a new version of it, after
 * which every placement of it — in this drawing and every other — says it is
 * stale until it is updated.
 *
 * ## Assets, as the v3 frame draws it (37.6)
 *
 * The owner's frame makes Assets the place things are kept: a **New asset**
 * card — name, where to keep it, Create — over **This document** and **Project
 * library**, then the **linked files**. The first three are the symbol
 * library, lent by `TraceSymbols.tsx`, where components will live (37.10).
 * Every part is a card; with no linked files the card says so, with an image
 * glyph and the note on what a link does.
 */

const BUTTON =
  'cursor-pointer rounded px-1.5 py-0.5 text-[10px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40'
/** The Assets panel's buttons (37.6): the v3 frame's 28 px controls, 8 px corners. */
const CARD_BUTTON =
  'flex h-7 cursor-pointer items-center justify-center rounded-lg border border-bord bg-panel px-2.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

/** The image store's moves — a header read, pixels arrived — as a React subscription. */
function useImageEpoch(): number {
  return useSyncExternalStore(
    (fn) => creativeImages.subscribe(fn),
    () => creativeImages.epoch,
  )
}

const round = (n: number) => String(Math.round(n))
const ppiOf = (tt: TraceCatalog, p: { x: number; y: number }) =>
  Math.round(p.x) === Math.round(p.y) ? tt.links.ppi(round(p.x)) : tt.links.ppiAxes(round(p.x), round(p.y))

/** The file's color mode and profile, in words — or that it is being read, or is not here. */
function colorLine(tt: TraceCatalog, info: ImageFileInfo | null | undefined): string {
  const l = tt.links
  if (info === undefined) return l.reading
  if (info === null) return l.unreadable
  return `${l.colorModes[info.colorMode]} · ${info.profile ?? l.noProfile}`
}

/** A placed file's own picture, small: its bytes, decoded by the browser. */
function ImageThumb({ blobId }: { blobId: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
    let made: string | null = null
    let live = true
    void creativeImages.original(blobId).then((file) => {
      if (!live || !file) return
      made = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mimeType }))
      setUrl(made)
    })
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [blobId])
  return (
    <span aria-hidden className="h-8 w-8 flex-none overflow-hidden rounded border border-bord bg-panel2">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
    </span>
  )
}

/** An image's prepress facts: color, pixels, the lowest effective resolution, and where it is. */
function ImageFacts({ link, editor, projectName }: { link: TraceLink; editor: TraceEditor; projectName: string }) {
  const { tt } = useTraceText()
  const l = tt.links
  const [open, setOpen] = useState(false)
  const info = link.blobId ? creativeImages.info(link.blobId) : null
  const placements = link.placements ?? []
  const lowest = placements.length ? placements.reduce((m, p) => (Math.min(p.ppi.x, p.ppi.y) < Math.min(m.ppi.x, m.ppi.y) ? p : m)) : null
  const coarse = lowest ? Math.min(lowest.ppi.x, lowest.ppi.y) < PRINT_PPI - 0.5 : false
  const asset = link.assetId ? creativeAssets.get(link.assetId) : null
  const where = link.embedded ? l.embeddedIn(editor.title) : `${projectName} › ${l.library} › ${asset?.name ?? link.row.name ?? ''}`
  return (
    <div className="flex flex-col gap-0.5 text-[10px] text-muted">
      <span>{colorLine(tt, info)}</span>
      {link.pixelWidth && link.pixelHeight ? <span>{l.pixels(link.pixelWidth, link.pixelHeight)}</span> : null}
      {lowest ? (
        <span className={coarse ? 'font-medium text-ink' : ''}>
          {placements.length > 1 ? `${ppiOf(tt, lowest.ppi)} · ${l.lowest(placements.length)}` : ppiOf(tt, lowest.ppi)}
          {coarse ? ` — ${l.belowPrint(PRINT_PPI)}` : ''}
        </span>
      ) : null}
      {placements.length > 1 ? (
        <>
          <button type="button" className={`${BUTTON} self-start px-0`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {l.eachPlacement}
          </button>
          {open ? (
            <ul className="flex flex-col pl-2">
              {placements.map((p, i) => (
                <li key={p.id}>{l.placementPpi(i + 1, ppiOf(tt, p.ppi))}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      <span className="flex flex-wrap items-center gap-1">
        <span className="min-w-0 truncate" title={where}>
          {where}
        </span>
        {link.assetId ? (
          <button type="button" className={`${BUTTON} border border-bord`} onClick={() => requestPanel({ panelId: 'core.assets', reveal: link.assetId })}>
            {l.reveal}
          </button>
        ) : null}
      </span>
    </div>
  )
}

export const TraceLinksPanel = memo(function TraceLinksPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  usePanelVersion(editor)
  useImageEpoch()
  const { t, tt } = useTraceText()
  const l = tt.links
  const projectName = useStore((s) => s.projects[editor.projectId]?.name ?? '')
  const [relinking, setRelinking] = useState<string | null>(null)
  const links = editor.links()
  const stale = links.filter((k) => k.row.status === 'stale')
  const library = creativeAssets.listProject(editor.projectId)
  if (!links.length) return <p className="text-[11px] text-muted">{l.none}</p>
  return (
    <div className="flex flex-col gap-2">
      {!readOnly && stale.length > 1 && (
        <button type="button" className={`${BUTTON} self-start border border-bord`} onClick={() => editor.updateLinks(stale)}>
          {l.updateAll(stale.length)}
        </button>
      )}
      <ul className="flex flex-col gap-1.5">
        {links.map((k) => {
          const row = k.row
          const statusWord = k.embedded ? l.embedded : creativeText(t, LINK_STATUS_LABEL_KEYS[row.status])
          return (
            <li key={row.reference.id} className="flex gap-2 rounded border border-bord p-1.5 text-[11px]">
              {k.kind === 'image' && k.blobId ? <ImageThumb blobId={k.blobId} /> : <CreativeIcon id="ui.links" size={14} />}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium text-ink" title={row.name ?? undefined}>
                    {row.name ?? t.creative.link.forbidden}
                  </span>
                  {/* the status is a word, never a color */}
                  <span className={row.status === 'current' || row.status === 'flattened' ? 'text-muted' : 'font-medium text-ink'}>{statusWord}</span>
                </div>
                {k.kind === 'image' ? (
                  <>
                    {!k.embedded ? <span className="text-[10px] text-muted">{`${l.image} · ${l.version(k.placed, Math.max(k.placed, k.latest))} · ${l.placements(k.objectIds.length)}`}</span> : null}
                    <ImageFacts link={k} editor={editor} projectName={projectName} />
                  </>
                ) : (
                  <span className="text-[10px] text-muted">{`${l.symbol} · ${l.placements(k.objectIds.length)}`}</span>
                )}
                {readOnly ? null : (
                  <div className="flex flex-wrap gap-1">
                    {row.status === 'stale' && (
                      <button type="button" className={BUTTON} onClick={() => editor.updateLinks([k])}>
                        {l.update}
                      </button>
                    )}
                    {k.kind === 'image' && !k.embedded && (
                      <button type="button" className={BUTTON} aria-expanded={relinking === row.reference.id} onClick={() => setRelinking(relinking === row.reference.id ? null : row.reference.id)}>
                        {l.relink}
                      </button>
                    )}
                    {k.kind === 'image' && !k.embedded && (
                      <button type="button" className={BUTTON} onClick={() => editor.embedLink(k)}>
                        {l.embed}
                      </button>
                    )}
                    {k.kind === 'symbol' && row.status === 'missing' && (
                      <button type="button" className={BUTTON} onClick={() => editor.keepSymbol(k)}>
                        {l.makeLocal}
                      </button>
                    )}
                    {relinking === row.reference.id && (
                      <select
                        className="field h-6 rounded text-[11px]"
                        aria-label={l.choose}
                        defaultValue=""
                        onChange={(e) => {
                          if (!e.target.value) return
                          editor.relink(k, e.target.value)
                          setRelinking(null)
                        }}
                      >
                        <option value="" disabled>
                          {l.choose}
                        </option>
                        {library
                          .filter((a) => a.id !== k.assetId)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
})

export const TraceAssetsPanel = memo(function TraceAssetsPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  usePanelVersion(editor)
  const { tt } = useTraceText()
  const a = tt.assets
  const input = useRef<HTMLInputElement>(null)
  const [versioning, setVersioning] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  // what another panel asked to see (36.25, 37.6): a linked file, marked, or a symbol, its row opened
  const [revealed, setRevealed] = useState<string | null>(() => recentPanelRequest('core.assets')?.reveal ?? null)
  const [focused, setFocused] = useState<string | null>(revealed)
  useEffect(
    () =>
      onPanelRequest((r) => {
        if (r.panelId !== 'core.assets' || !r.reveal) return
        setRevealed(r.reveal)
        setFocused(r.reveal)
      }),
    [],
  )
  const rows = useRef(new Map<string, HTMLLIElement>())
  useEffect(() => {
    if (revealed) rows.current.get(revealed)?.scrollIntoView?.({ block: 'nearest' })
  }, [revealed])
  const libraries = useSymbolLibraries(editor)
  const assets = creativeAssets.listProject(editor.projectId)
  const placements = new Map<string, number>()
  for (const k of editor.links()) if (k.assetId) placements.set(k.assetId, (placements.get(k.assetId) ?? 0) + k.objectIds.length)
  const t = tt.symbols
  const note = (
    <p className="flex items-center gap-1.5 rounded-lg bg-panel2 px-2.5 py-2 text-[11px] leading-4 text-muted">
      <CreativeIcon id="ui.info" size={14} className="flex-none" />
      <span className="min-w-0 flex-1">{a.tied}</span>
    </p>
  )
  return (
    <div className="flex flex-col gap-4 text-[11px]">
      <input
        ref={input}
        type="file"
        className="sr-only"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label={a.replace}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          const id = versioning
          e.target.value = ''
          if (!file || !id) return
          const v = await editor.newAssetVersion(id, { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type })
          const asset = creativeAssets.get(id)
          if (v && asset) setSaid(a.replaced(asset.name, v))
          setVersioning(null)
        }}
      />
      {libraries && <SymbolNotice editor={editor} nameOf={libraries.nameOf} />}
      {libraries && <NewSymbol editor={editor} readOnly={readOnly} count={libraries.ownCount} />}
      <div className="flex flex-col gap-2">
        {libraries && (
          <>
            <SymbolList
              editor={editor}
              readOnly={readOnly}
              title={t.document}
              empty={t.none}
              symbols={libraries.documentSymbols}
              counts={libraries.counts}
              focused={focused}
              onFocus={setFocused}
            />
            <SymbolList
              editor={editor}
              readOnly={readOnly}
              title={t.project}
              empty={t.noneProject}
              symbols={libraries.projectSymbols}
              counts={libraries.counts}
              focused={focused}
              onFocus={setFocused}
            />
          </>
        )}
        {assets.length ? (
          <section aria-label={a.linked} className="flex flex-col gap-1.5 rounded-xl border border-bord bg-panel p-3">
            <h3 className="text-[11px] font-semibold text-ink">{a.linked}</h3>
            {said && (
              <p role="status" className="text-muted">
                {said}
              </p>
            )}
            <ul className="flex flex-col gap-1">
              {assets.map((asset) => (
                <li
                  key={asset.id}
                  ref={(el) => {
                    if (el) rows.current.set(asset.id, el)
                    else rows.current.delete(asset.id)
                  }}
                  aria-current={revealed === asset.id ? 'true' : undefined}
                  className={`flex flex-col gap-0.5 rounded-lg border bg-panel2 p-2 ${revealed === asset.id ? 'border-accent ring-1 ring-accent' : 'border-bord'}`}
                >
                  <span className="truncate font-medium text-ink" title={asset.name}>
                    {asset.name}
                  </span>
                  <span className="text-[10px] text-muted">{`${a.versions(asset.versions.length)} · ${a.used(placements.get(asset.id) ?? 0)}`}</span>
                  {!readOnly && (
                    <div className="mt-1 flex gap-1">
                      <button type="button" className={CARD_BUTTON} onClick={() => void editor.placeAsset(asset.id)}>
                        {a.place}
                      </button>
                      <button
                        type="button"
                        className={CARD_BUTTON}
                        onClick={() => {
                          setVersioning(asset.id)
                          input.current?.click()
                        }}
                      >
                        {a.replace}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {note}
          </section>
        ) : (
          // the frame's empty state: a glyph, what is missing, how to add one, and what a link is
          <section aria-label={a.linked} className="flex flex-col gap-3 rounded-xl border border-bord bg-panel p-4">
            <span aria-hidden className="flex size-10 items-center justify-center rounded-[10px] bg-panel2 text-muted">
              <CreativeIcon id="tool.assets" size={20} />
            </span>
            <div className="flex flex-col gap-1.5">
              <h3 className="text-[14px] font-semibold text-ink">{a.noneTitle}</h3>
              <p className="leading-4 text-muted">{a.none}</p>
            </div>
            {note}
          </section>
        )}
      </div>
    </div>
  )
})
