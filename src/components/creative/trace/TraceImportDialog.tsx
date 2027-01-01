import { useRef, useState } from 'react'
import { IcX } from '@/components/Icons'
import type { FidelityNote } from '@/lib/creative/services/exportPipeline'
import { creativeSentence } from '@/lib/creative/tools/terminology'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { importEdit } from '@/lib/creative/modes/trace/editor/importOps'
import { drawingParent } from '@/lib/creative/modes/trace/editor/pathOps'
import type { ImportFidelity } from '@/lib/creative/modes/trace/io/svgImport'
import { importArtwork, importKindOf, pdfPageCount, refusalOf, type ImportKind } from './importFiles'
import { useTraceText } from './useTraceText'

/**
 * Import (26.12): an SVG, a PDF — an Illustrator file with PDF content is
 * one — or an image, brought into the drawing as editable artwork, placed
 * where the person is looking, as one step one undo takes back.
 *
 * Before: the choices a format has (a PDF's pages and whether each becomes an
 * artboard; an image embedded or linked from the project's library). After:
 * how faithfully it came in, and what did not come across, said plainly —
 * the import's own fidelity statement. The importers are loaded when a file
 * is chosen, not with the workbench; a file dropped on the canvas is read by
 * the same ones (`importFiles.ts`), with this dialogue's defaults.
 */

interface Chosen {
  name: string
  bytes: Uint8Array
  type: string
  kind: ImportKind
  pageCount: number
}

interface Report {
  fidelity: ImportFidelity
  notes: FidelityNote[]
  objects: number
}

export function TraceImportDialog({ editor, onClose }: { editor: TraceEditor; onClose: () => void }) {
  const { t, tt } = useTraceText()
  const w = tt.import
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const input = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const [pages, setPages] = useState<Set<number>>(new Set([1]))
  const [artboards, setArtboards] = useState(false)
  const [linked, setLinked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<Report | null>(null)

  const choose = async (file: File) => {
    setError(null)
    setReport(null)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const kind = importKindOf(bytes)
    if (!kind) {
      setError(w.error.unknown)
      return
    }
    const pageCount = kind === 'pdf' ? await pdfPageCount(bytes) : 1
    setPages(new Set([1]))
    setChosen({ name: file.name, bytes, type: file.type, kind, pageCount })
  }

  const run = async () => {
    const payload = editor.payload
    if (!chosen || !payload) return
    const parentId = drawingParent(payload, editor.selection)
    if (!parentId) return
    setBusy(true)
    setError(null)
    try {
      const { imported, fidelity, notes } = await importArtwork(editor, payload, chosen, parentId, { pages: [...pages], linked }, w.page)
      const at = editor.toDocument(editor.viewport.width / 2, editor.viewport.height / 2)
      editor.applyEdit(importEdit(payload, imported, at, { artboards: chosen.kind === 'pdf' && artboards }), w.history)
      setReport({ fidelity, notes, objects: imported.objects.length })
    } catch (e) {
      // an importer's refusal carries its reason; anything else is said as unknown
      setError((w.error as Record<string, string>)[refusalOf(e)] ?? w.error.unknown)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trace-import-title"
        className="flex max-h-[85vh] w-[26rem] max-w-full flex-col rounded-lg border border-bord bg-panel text-[11px] shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <header className="flex items-center gap-1 border-b border-bord px-3 py-2">
          <h2 id="trace-import-title" className="min-w-0 flex-1 truncate text-xs font-semibold">
            {w.title}
          </h2>
          <button type="button" aria-label={t.creative.panel.close} onClick={onClose} disabled={busy} className="icon-btn rounded p-0.5">
            <IcX size={12} />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
          {report ? (
            <section aria-live="polite" className="space-y-1.5">
              <p className="font-semibold">{w.fidelity[report.fidelity]}</p>
              <p className="text-muted">{w.imported(report.objects)}</p>
              {report.notes.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4" data-testid="import-notes">
                  {report.notes.map((n) => (
                    <li key={n.key} className={n.severity === 'lost' ? 'font-medium text-ink' : 'text-muted'}>
                      {creativeSentence(t, n.key, n.count ?? 1, n.values)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <>
              <div className="space-y-1">
                <input
                  ref={input}
                  type="file"
                  className="sr-only"
                  accept=".svg,.pdf,.ai,.png,.jpg,.jpeg,.webp,.gif,image/svg+xml,application/pdf,image/png,image/jpeg,image/webp,image/gif"
                  aria-label={w.choose}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void choose(f)
                  }}
                />
                <button type="button" className="btn h-7 rounded-md px-2" onClick={() => input.current?.click()} disabled={busy}>
                  {w.choose}
                </button>
                <p className="text-muted">{w.accepts}</p>
                {chosen && <p className="truncate">{w.file(chosen.name)}</p>}
              </div>
              {chosen?.kind === 'pdf' && chosen.pageCount > 1 && (
                <fieldset className="space-y-1">
                  <legend className="mb-1 font-semibold">{w.pages}</legend>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={pages.size === chosen.pageCount}
                      onChange={(e) => setPages(e.target.checked ? new Set(Array.from({ length: chosen.pageCount }, (_, i) => i + 1)) : new Set([1]))}
                    />
                    <span>{w.allPages}</span>
                  </label>
                  <div className="ml-5 grid max-h-28 grid-cols-3 gap-x-2 overflow-auto">
                    {Array.from({ length: chosen.pageCount }, (_, i) => i + 1).map((n) => (
                      <label key={n} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={pages.has(n)}
                          onChange={(e) => {
                            // read here, not in the updater: React may run it after restoring the box (36.18)
                            const on = e.target.checked
                            setPages((prev) => {
                              const next = new Set(prev)
                              if (on) next.add(n)
                              else if (next.size > 1) next.delete(n)
                              return next
                            })
                          }}
                        />
                        <span>{w.page(n)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {chosen?.kind === 'pdf' && (
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={artboards} onChange={(e) => setArtboards(e.target.checked)} />
                  <span>{w.pageArtboards}</span>
                </label>
              )}
              {chosen?.kind === 'image' && (
                <fieldset className="space-y-1">
                  <legend className="mb-1 font-semibold">{w.placeAs}</legend>
                  <label className="flex items-start gap-1.5">
                    <input type="radio" name="trace-image-place" checked={!linked} onChange={() => setLinked(false)} />
                    <span>
                      {w.embedded}
                      <span className="block text-muted">{w.embeddedHint}</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-1.5">
                    <input type="radio" name="trace-image-place" checked={linked} onChange={() => setLinked(true)} />
                    <span>
                      {w.linked}
                      <span className="block text-muted">{w.linkedHint}</span>
                    </span>
                  </label>
                </fieldset>
              )}
              {error && (
                <p role="alert" className="font-medium text-ink">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-bord px-3 py-2">
          {report ? (
            <button type="button" className="btn h-7 rounded-md px-3 font-semibold" onClick={onClose}>
              {w.done}
            </button>
          ) : (
            <>
              <button type="button" className="btn h-7 rounded-md px-3" onClick={onClose} disabled={busy}>
                {w.cancel}
              </button>
              <button type="button" className="btn h-7 rounded-md border-accent px-3 font-semibold" onClick={() => void run()} disabled={!chosen || busy} aria-busy={busy}>
                {busy ? w.importing : w.run}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
