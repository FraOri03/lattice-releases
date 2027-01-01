import type { SpreadsheetDocMeta } from '@/types/model'
import { useStore } from '@/store/useStore'
import { useReadOnly } from '@/lib/collab/useCollab'
import { IcTable, IcX } from '@/components/Icons'
import { SheetHistoryScope, SheetSessionProvider } from './SheetSession'
import { SpreadsheetEditor } from './SpreadsheetEditor'
import { SpreadsheetToolbar } from './SpreadsheetToolbar'
import { FormulaBar } from './FormulaBar'
import { SheetTabs } from './SheetTabs'
import { CellInspector } from './CellInspector'
import { TitleInput } from '@/components/ui/TitleInput'
import { fileCopy } from '@/lib/i18n/fileMessages'
import { useI18n, useLocale } from '@/lib/i18n'

/**
 * The full spreadsheet workspace (Excel-style): title bar, formatting
 * toolbar, formula bar, editable grid, sheet tabs with selection stats,
 * and — in Document view mode — the CellInspector panel. Everything below
 * the title bar shares one SheetSession. Default export: lazy-loaded so
 * SheetJS and the grid stay out of the main bundle.
 */
export default function SpreadsheetWorkspace({ meta }: { meta: SpreadsheetDocMeta }) {
  const tx = fileCopy[useLocale()]
  const { units: u, untitled } = useI18n()
  const updateSheetMeta = useStore((s) => s.updateSheetMeta)
  const closeSheet = useStore((s) => s.closeSheet)
  const viewMode = useStore((s) => s.viewMode)
  const readOnly = useReadOnly()

  return (
    <section className="flex h-full min-w-0 flex-1 border-r border-bord bg-panel">
      <SheetSessionProvider sheetId={meta.id} readOnly={readOnly}>
        <SheetHistoryScope className="flex h-full min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-center gap-2 border-b border-bord px-4 py-2">
            <IcTable size={15} className="flex-none text-muted" />
            <TitleInput
              className="min-h-6 min-w-0 flex-1 bg-transparent text-[15px] font-bold outline-none"
              value={meta.title}
              fallback={untitled.sheet}
              created={{ id: meta.id, at: meta.createdAt }}
              disabled={readOnly}
              onSave={(title) => updateSheetMeta(meta.id, { title })}
              aria-label={tx.spreadsheetTitle}
            />
            <span className="flex-none text-[11px] text-muted">
              {u.sheets(meta.sheetNames.length)} · {u.cells(meta.cellCount)}
            </span>
            <button className="icon-btn" title={tx.closeSpreadsheet} aria-label={tx.closeSpreadsheet} onClick={closeSheet}>
              <IcX size={14} />
            </button>
          </div>
          <SpreadsheetToolbar />
          <FormulaBar />
          <div className="min-h-0 flex-1">
            <SpreadsheetEditor />
          </div>
          <SheetTabs />
        </SheetHistoryScope>
        {(viewMode === 'doc' || viewMode === 'sheet') && <CellInspector />}
      </SheetSessionProvider>
    </section>
  )
}
