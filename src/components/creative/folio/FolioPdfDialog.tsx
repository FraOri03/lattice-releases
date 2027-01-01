import { useEffect, useRef, useState } from 'react'
import { IcX } from '@/components/Icons'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { bleedOf, engineOf, marksOf, planOf } from '@/lib/creative/modes/folio/editor/output'
import { closePdfDialog, openPdfDialog, pdfDialog, pdfGate, pdfName, pdfSettings, setPdf, startPdf } from '@/lib/creative/modes/folio/editor/pdf'
import { pagesIn } from '@/lib/creative/modes/folio/editor/printing'
import type { PdfTab } from '@/lib/creative/modes/folio/i18n/pdf'
import { drawPage, pageContent } from '@/lib/creative/modes/folio/render/page'
import type { PlacedPage } from '@/lib/creative/modes/folio/model/spreads'
import { formatInUnit } from '@/lib/creative/services/measure'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { Action, Note, Panel, Primary, Toggle } from './folioFields'
import { Changes, GeneralPart, ImagesPart, SummaryPart } from './FolioPdfPanels'
import { FolioColourPanel, FolioFlattenerPanel, FolioMarksPanel } from './FolioPrepressPanels'
import { drawPrintMarks } from './outputPages'
import { useFolio, useFolioText } from './useFolioText'

/**
 * The dialogue a PDF is asked for in (29.13): seven parts, the page as it will
 * be cut beside them, and what stands in the way at the foot. What is marked on
 * the paper and how colour is printed are the document's; the rest is this file's.
 */

const TABS: readonly PdfTab[] = ['general', 'images', 'marks', 'output', 'transparency', 'checks', 'summary']

export function FolioPdfDialog({ editor, readOnly, onOpen }: { editor: FolioEditor; readOnly: boolean; onOpen: (panel: string) => void }) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.pdf
  const d = w.dialog
  const surface = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const tab = pdfDialog(editor) ?? 'general'
  const s = pdfSettings(editor)
  const close = () => closePdfDialog(editor)
  const gate = pdfGate(editor)
  const p = editor.payload!
  const go = (id: PdfTab) => openPdfDialog(editor, id)
  const pages = pagesIn(editor, s.pages)
  const page = pages?.find((x) => x.page.id === editor.currentPage?.page.id) ?? pages?.[0]
  const make = (anyway: boolean) => {
    if (!startPdf(editor, { anyway })) return
    close()
    editor.say('pdfStarted')
  }
  const n = (v: number) => formatInUnit(v, editor.unit, 1)
  const props = { editor, readOnly }
  const cannot = !pages || gate.refused.length > 0
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="folio-pdf-title"
        className="flex h-[40rem] max-h-[92vh] w-[58rem] max-w-full flex-col rounded-lg border border-bord bg-panel text-[12px] text-ink shadow-xl"
        onKeyDown={(e) => {
          // what is typed here is not a command of the canvas behind
          e.stopPropagation()
          if (e.key === 'Escape') close()
        }}
      >
        <header className="flex items-center gap-2 border-b border-bord px-4 py-2.5">
          <h2 id="folio-pdf-title" className="min-w-0 flex-1 truncate text-[13px] font-semibold">
            {d.title(`${pdfName(editor)}.pdf`)}
          </h2>
          <button type="button" aria-label={d.close} onClick={close} className="icon-btn rounded p-1">
            <IcX size={12} />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div
            ref={tabs}
            role="tablist"
            aria-label={d.sections}
            aria-orientation="vertical"
            className="flex flex-none gap-0.5 overflow-auto border-b border-bord p-2 sm:w-44 sm:flex-col sm:border-r sm:border-b-0"
            onKeyDown={(e) => {
              const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
              if (!by) return
              e.preventDefault()
              const next = TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]
              go(next)
              tabs.current?.querySelector<HTMLElement>(`#folio-pdf-tab-${next}`)?.focus()
            }}
          >
            {TABS.map((id) => (
              <button
                key={id}
                id={`folio-pdf-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={id === tab}
                aria-controls="folio-pdf-part"
                tabIndex={id === tab ? 0 : -1}
                onClick={() => go(id)}
                className={`flex-none cursor-pointer rounded-md px-2.5 py-1.5 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${id === tab ? 'bg-panel2 font-semibold' : ''}`}
              >
                {w.tabs[id]}
              </button>
            ))}
          </div>
          <div id="folio-pdf-part" role="tabpanel" aria-labelledby={`folio-pdf-tab-${tab}`} tabIndex={-1} className="min-h-0 min-w-0 flex-1 overflow-auto p-4 outline-none">
            <Panel>
              {tab === 'general' && <GeneralPart {...props} />}
              {tab === 'images' && <ImagesPart editor={editor} />}
              {tab === 'marks' && (
                <>
                  <Toggle label={w.options.marks} on={s.marks} onChange={(marks) => setPdf(editor, { marks })} />
                  <Toggle label={w.options.bleed} on={s.bleed} onChange={(bleed) => setPdf(editor, { bleed })} />
                  <FolioMarksPanel {...props} />
                </>
              )}
              {tab === 'output' && <FolioColourPanel {...props} onOpen={(id) => (close(), onOpen(id))} />}
              {tab === 'transparency' && <FolioFlattenerPanel {...props} />}
              {tab === 'checks' && <Problems editor={editor} onOpen={() => (close(), onOpen('folio.checks'))} />}
              {tab === 'summary' && <SummaryPart editor={editor} gate={gate} />}
            </Panel>
          </div>
          {page && (
            <figure className="hidden w-64 flex-none flex-col items-center gap-2 border-l border-bord bg-panel2 p-4 md:flex">
              <figcaption className="self-start text-[10px] font-semibold tracking-widest text-muted uppercase">{d.preview(page.label)}</figcaption>
              <Preview editor={editor} page={page} marks={s.marks} bleed={s.bleed} />
              <p className="text-center text-[11px] text-muted">
                {d.trim(n(page.width), n(page.height), editor.unit)}
                {s.bleed && (
                  <>
                    <br />
                    {d.bleed(n(Math.max(...Object.values(bleedOf(p, page)))), n(p.print.marks.offset), editor.unit)}
                  </>
                )}
              </p>
            </figure>
          )}
        </div>
        <footer className="flex flex-col gap-2 border-t border-bord px-4 py-3">
          {gate.refused.length > 0 && (
            <div role="alert">
              <Changes gate={{ ...gate, notes: [] }} w={w} />
            </div>
          )}
          {!pages && (
            <p role="alert" className="font-medium">
              {w.badPages}
            </p>
          )}
          {!cannot && gate.blocking.length > 0 && <p role="alert">{d.blocked(gate.blocking.length)}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 text-[11px] text-muted">
              {[w.standard[s.standard], s.standard === 'screen' ? 'sRGB' : (engineOf(p).cmykProfile?.name ?? d.noProfile), d.counted(gate.blocking.length, gate.warnings.length)].join(' · ')}
            </p>
            <Action label={d.openChecks} onClick={() => (close(), onOpen('folio.checks'))} />
            <Action label={d.cancel} onClick={close} />
            {/* with errors in the publication, exporting it says that it is with them */}
            <Primary label={gate.blocking.length ? d.anyway : d.make} disabled={cannot} onClick={() => make(true)} />
          </div>
        </footer>
      </div>
    </div>
  )
}

function Problems({ editor, onOpen }: { editor: FolioEditor; onOpen: () => void }) {
  const text = useFolioText()
  const d = text.pdf.dialog
  const list = editor.problems()
  const { errors, warnings } = editor.health()
  return (
    <>
      <p className="font-medium">{d.counted(errors, warnings)}</p>
      <ul className="flex flex-col gap-1.5">
        {list.slice(0, 100).map((q, i) => (
          <li key={i}>
            <span className={q.severity === 'error' ? 'font-medium' : undefined}>
              {text.prepress.report.severity[q.severity]}: {text.checks.kinds[q.kind]}
            </span>
            {q.detail && <span className="text-muted"> · {q.detail}</span>}
          </li>
        ))}
      </ul>
      <Action label={d.openChecks} onClick={onOpen} />
      <Note>{text.checks.scope(editor.payload!.setup.minPpi)}</Note>
    </>
  )
}

const ROOM = { width: 220, height: 300 }

/** A page as it will be on its sheet: with its bleed and its marks, when it has them. */
function Preview({ editor, page, marks, bleed }: { editor: FolioEditor; page: PlacedPage; marks: boolean; bleed: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const version = editor.panelVersion()
  const p = editor.payload!
  const [top, right, bottom, left] = bleed ? bleedOf(p, page) : [0, 0, 0, 0]
  const seen = { x: -left, y: -top, width: page.width + left + right, height: page.height + top + bottom }
  const box = marks ? marksOf(p, page, planOf(p, editor).inks.length).box : seen
  const k = Math.min(ROOM.width / box.width, ROOM.height / box.height)
  const [info] = useState(() => editor.title)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(box.width * k * dpr)
    canvas.height = Math.round(box.height * k * dpr)
    const m = k * dpr
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(m, 0, 0, m, -box.x * m, -box.y * m)
    ctx.save()
    ctx.beginPath()
    ctx.rect(seen.x, seen.y, seen.width, seen.height)
    ctx.clip()
    drawPage(ctx, pageContent(editor.layout, page, m))
    ctx.restore()
    if (marks) drawPrintMarks(ctx, editor, page, m, info)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, page, version, marks, bleed, k, p])
  return <canvas ref={ref} aria-hidden className="border border-bord bg-white" style={{ width: box.width * k, height: box.height * k }} />
}
