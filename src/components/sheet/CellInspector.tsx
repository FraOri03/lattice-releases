import { useState } from 'react'
import { useStore } from '@/store/useStore'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { formatBytes } from '@/lib/media'
import {
  cellKey,
  cellRef,
  editableTextOf,
  formatCell,
  formatValue,
} from '@/lib/sheet/sheetModel'
import {
  exportSpreadsheet,
  SHEET_EXPORT_FORMATS,
} from '@/lib/sheet/SpreadsheetExportService'
import { toast } from '@/components/ui/Toaster'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { IcTrash } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { EditorAi } from '@/components/ai/EditorAi'
import { InspectorPanel } from '@/components/shell/InspectorPanel'
import { useI18n, useLocale } from '@/lib/i18n'
import { fileCopy } from '@/lib/i18n/fileMessages'
import { useSheetSession } from './SheetSession'

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-[11.5px]">
      <span className="flex-none text-muted">{label}</span>
      <span className="min-w-0 truncate text-right font-mono" title={value}>
        {value}
      </span>
    </div>
  )
}

/**
 * Right panel of the spreadsheet workspace: document stats, a live
 * breakdown of the ACTIVE CELL (raw content, formula, computed result,
 * style), the preserved source file, export formats and the danger zone.
 */
export function CellInspector() {
  const { meta, body, sheet, sheetIndex, active, computed } = useSheetSession()
  const assets = useStore((s) => s.assets)
  const deleteSheetDoc = useStore((s) => s.deleteSheetDoc)
  const [exporting, setExporting] = useState<string | null>(null)
  const i18n = useI18n()
  const locale = useLocale()
  const t = i18n.inspector.sheet
  const shared = i18n.inspector.common

  const cell = sheet.cells[cellKey(active.r, active.c)]
  const comp = cell?.f !== undefined ? computed.get(cellKey(active.r, active.c)) : undefined
  const sourceAsset = meta.sourceAssetId ? assets[meta.sourceAssetId] : undefined
  const cellCount = Object.keys(sheet.cells).length

  const onExport = async (format: 'xlsx' | 'csv' | 'json') => {
    setExporting(format)
    try {
      await exportSpreadsheet(meta, format, sheetIndex)
    } catch (err) {
      toast.error(shared.exportFailed, err instanceof Error ? err.message : undefined)
    } finally {
      setExporting(null)
    }
  }

  return (
    <InspectorPanel>
      <div className="insp-h">{t.heading}</div>
      <div className="grid grid-cols-2 gap-x-3 text-[11px] text-muted">
        {/* A count is a function of n, not a value with an `s` glued on: the
            suffix trick cannot say `1 foglio` / `2 fogli` (33.6). */}
        <span>{t.sheetCount(body.sheets.length)}</span>
        <span>{t.cellCount(meta.cellCount)}</span>
        <span>
          {shared.created} {new Date(meta.createdAt).toLocaleDateString(locale)}
        </span>
        <span>
          {shared.edited} {new Date(meta.updatedAt).toLocaleDateString(locale)}
        </span>
      </div>

      <div className="insp-h">{t.activeCell}</div>
      <InfoRow label={t.cell} value={`${sheet.name}!${cellRef(active.r, active.c)}`} />
      <InfoRow
        label={t.content}
        value={
          cell?.f !== undefined
            ? t.contentFormula
            : cell?.v === undefined
              ? t.contentEmpty
              : typeof cell.v === 'number'
                ? t.contentNumber
                : typeof cell.v === 'boolean'
                  ? t.contentBoolean
                  : t.contentText
        }
      />
      {cell?.f !== undefined && (
        <>
          <InfoRow label={t.formula} value={`=${cell.f}`} />
          <InfoRow
            label={t.result}
            value={
              comp?.error ?? formatValue(comp?.value ?? null, cell.s?.fmt)
            }
          />
        </>
      )}
      {cell?.f === undefined && cell?.v !== undefined && (
        <>
          <InfoRow label={t.raw} value={editableTextOf(cell)} />
          <InfoRow label={t.shown} value={formatCell(cell)} />
        </>
      )}
      {cell?.s && (
        <InfoRow
          label={t.style}
          value={[
            cell.s.b && t.styleBold,
            cell.s.i && t.styleItalic,
            cell.s.align && fileCopy[locale].align[cell.s.align],
            cell.s.fmt && i18n.toolbar.sheet.formats[cell.s.fmt],
            cell.s.color && t.styleColor,
            cell.s.bg && t.styleFill,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
      )}
      {comp?.error && (
        <p className="mt-1.5 rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[11px] leading-relaxed text-danger">
          {comp.error === '#CYCLE!'
            ? t.errorCycle
            : comp.error === '#NAME?'
              ? t.errorName
              : t.errorOther(comp.error)}
        </p>
      )}

      <EditorAi
        editor="sheet"
        id={`${meta.id}:${sheetIndex}`}
        title={`${meta.title} / ${sheet.name}`}
        read={async () => (await import('@/lib/ai/editorText')).sheetText(sheet)}
      />

      <div className="insp-h">{t.thisSheet}</div>
      <div className="grid grid-cols-2 gap-x-3 text-[11px] text-muted">
        <span>{t.rowCount(sheet.rows)}</span>
        <span>{t.columnCount(sheet.cols)}</span>
        <span>{t.cellCount(cellCount)}</span>
      </div>

      {sourceAsset && (
        <>
          <div className="insp-h">{shared.sourceFile}</div>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate" title={sourceAsset.originalName}>
              {sourceAsset.originalName}
            </span>
            <span className="flex-none text-[10px]">{formatBytes(sourceAsset.size)}</span>
            <button
              className="icon-btn h-6 w-6"
              title={shared.downloadOriginal}
              aria-label={shared.downloadOriginalLabel}
              onClick={() => void downloadAsset(sourceAsset)}
            >
              <ActionIcon.DownloadLocal size={12} />
            </button>
          </div>
        </>
      )}

      <div className="insp-h">{shared.export}</div>
      <div className="flex flex-col gap-1.5">
        {SHEET_EXPORT_FORMATS.map((format) => (
          <button
            key={format}
            className="btn w-full"
            disabled={exporting !== null}
            title={t.formatNotes[format]}
            onClick={() => void onExport(format)}
          >
            <ActionIcon.Export size={12} />
            {exporting === format ? shared.exporting : t.formats[format]}
          </button>
        ))}
      </div>

      <div className="insp-h">{shared.danger}</div>
      <button
        className="btn w-full text-danger"
        onClick={async () => {
          if (
            await confirmDialog({
              title: shared.deleteTitle(meta.title),
              body: shared.deleteEntityBody,
              confirmLabel: t.delete,
              danger: true,
            })
          )
            deleteSheetDoc(meta.id)
        }}
      >
        <IcTrash size={12} /> {t.delete}
      </button>
    </InspectorPanel>
  )
}
