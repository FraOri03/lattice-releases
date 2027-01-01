import { useEffect, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import { backlinksToTitle, useStore } from '@/store/useStore'
import type { RichDocMeta } from '@/types/model'
import { useOpenId } from '@/lib/tabs/openEntity'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import {
  EXPORT_FORMATS,
  companionFileName,
  exportDocument,
  type ExportFormat,
} from '@/lib/export/ExportService'
import { rememberedExportFormat, rememberExportFormat } from '@/lib/export/exportPreference'
import { digestDocJson, EMPTY_DOC } from '@/lib/richdoc/docjson'
import { useDocSaving } from '@/lib/richdoc/saveState'
import { storage } from '@/lib/storage/StorageProvider'
import { useReadOnly } from '@/lib/collab/useCollab'
import { KIND_ICONS } from '@/components/assetKinds'
import { DocumentOutline } from '@/components/richdoc/DocumentOutline'
import { toast } from '@/components/ui/Toaster'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { IcChevronDown, IcDrive, IcTrash } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { EditorAi } from '@/components/ai/EditorAi'
import { InspectorPanel } from '@/components/shell/InspectorPanel'
import { useI18n, useLocale } from '@/lib/i18n'

/** What the inspector's Content says (37.16). */
type ContentStats = Pick<Required<RichDocMeta>, 'charCount' | 'linkCount' | 'imageCount' | 'blockCount'>

/**
 * The document's Content figures: digested on every save — or, for a
 * document not saved since they were, read once from its stored body. Null
 * while that read is under way.
 */
function useContentStats(doc: RichDocMeta | undefined): ContentStats | null {
  const digested: ContentStats | null =
    doc && doc.charCount !== undefined
      ? { charCount: doc.charCount, linkCount: doc.linkCount ?? 0, imageCount: doc.imageCount ?? 0, blockCount: doc.blockCount ?? 0 }
      : null
  const [read, setRead] = useState<{ id: string; stats: ContentStats } | null>(null)
  const id = doc?.id
  const missing = !!doc && !digested
  useEffect(() => {
    if (!missing || !id) return
    let live = true
    storage
      .getDocument(id)
      .then((body) => {
        if (!live) return
        const d = digestDocJson((body as JSONContent | undefined) ?? EMPTY_DOC)
        setRead({ id, stats: { charCount: d.charCount, linkCount: d.linkCount, imageCount: d.imageCount, blockCount: d.blockCount } })
      })
      // a body that cannot be read or is too deep to walk: the figures stay unknown
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id, missing])
  return digested ?? (read && read.id === id ? read.stats : null)
}

/**
 * Right panel of the document workspace, as the owner's frame draws it
 * (37.16, node 16:15922): the document, its last edit, what it holds, its
 * tags and outline, the linked assets and backlinks it has, one export
 * button with the format under it, and deleting it.
 */
export function DocumentInspector() {
  const openId = useOpenId('doc')
  const doc = useStore((s) => (openId ? s.docs[openId] : undefined))
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const openNote = useStore((s) => s.openNote)
  const openDoc = useStore((s) => s.openDoc)
  const openAsset = useStore((s) => s.openAsset)
  const openCode = useStore((s) => s.openCode)
  const updateDocMeta = useStore((s) => s.updateDocMeta)
  const deleteDoc = useStore((s) => s.deleteDoc)
  const t = useI18n().inspector.doc
  const shared = useI18n().inspector.common
  const tagsPlaceholder = useI18n().inspector.card.tags
  const locale = useLocale()
  const readOnly = useReadOnly()
  const saving = useDocSaving(openId ?? '')
  const content = useContentStats(doc)
  // the format the one export button exports in, as last chosen (37.16)
  const [format, setFormat] = useState<ExportFormat>(rememberedExportFormat)

  if (!doc) return null

  const backlinks = backlinksToTitle(notes, docs, codeDocs, doc.title, doc.id)
  const sourceAsset = doc.sourceAssetId ? assets[doc.sourceAssetId] : undefined

  const onExport = async (format: ExportFormat) => {
    try {
      await exportDocument(doc, format)
    } catch (err) {
      toast.error(shared.exportFailed, err instanceof Error ? err.message : undefined)
    }
  }

  const chosen = EXPORT_FORMATS.find((f) => f.format === format) ?? EXPORT_FORMATS[0]
  const last = doc.lastEdit
  const where = last?.section ? t.whereSection(last.section) : last && doc.outline.length ? t.whereTop : t.unknown
  const state = readOnly ? t.stateReadOnly : saving ? t.stateSaving : t.stateSaved
  // an image placed in the body, or a file of the project embedded in it that is one
  const images = content ? content.imageCount + doc.linkedAssets.filter((id) => assets[id]?.kind === 'image').length : null

  return (
    <InspectorPanel>
      <div className="insp-h">{t.heading}</div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 text-[11px] leading-[16.5px] text-muted">
        <span>{t.wordCount(doc.wordCount)}</span>
        <span>{t.headingCount(doc.outline.length)}</span>
        <span>
          {shared.created} {new Date(doc.createdAt).toLocaleDateString(locale)}
        </span>
        <span>
          {shared.edited} {new Date(doc.updatedAt).toLocaleDateString(locale)}
        </span>
      </div>

      {/* 37.16: the last change — when, where in the document, by whom — and whether it is written yet */}
      <div className="insp-h">{t.lastEdit}</div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 text-[11px] leading-[16.5px] text-muted" data-testid="doc-last-edit">
        <span>{t.lastWhen(new Date(last?.at ?? doc.updatedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }))}</span>
        <span className="min-w-0 break-words">{t.lastWhere(where)}</span>
        <span className="min-w-0 break-words">{t.lastWho(last?.by ?? t.unknown)}</span>
        {/* not a live region: it would speak at every pause in typing */}
        <span>{t.lastState(state)}</span>
      </div>

      <div className="insp-h">{t.content}</div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-3 text-[11px] leading-[16.5px] text-muted" data-testid="doc-content">
        <span>{content ? t.charCount(content.charCount) : t.unknown}</span>
        <span>{content ? t.linkCount(content.linkCount) : t.unknown}</span>
        <span>{images !== null ? t.imageCount(images) : t.unknown}</span>
        <span>{content ? t.blockCount(content.blockCount) : t.unknown}</span>
      </div>

      <div className="insp-h">{t.tags}</div>
      <input
        key={`tags-${doc.id}`}
        className="field"
        aria-label={t.tags}
        defaultValue={doc.tags.join(', ')}
        placeholder={tagsPlaceholder}
        onBlur={(e) =>
          updateDocMeta(doc.id, {
            tags: e.target.value
              .split(',')
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean),
          })
        }
      />

      {doc.driveExport && (
        <div
          className="mt-2 flex items-center gap-1.5 text-[10.5px] text-muted"
          title={t.markdownHint}
        >
          <IcDrive size={11} className="flex-none" />
          <span className="min-w-0 truncate">{t.readableOnDrive(companionFileName(doc.title))}</span>
        </div>
      )}

      <EditorAi
        editor="doc"
        id={doc.id}
        title={doc.title}
        read={async () => {
          const [body, { docText }] = await Promise.all([storage.getDocument(doc.id), import('@/lib/ai/editorText')])
          return docText(body)
        }}
      />

      <div className="insp-h">{t.outline}</div>
      <DocumentOutline doc={doc} />

      {doc.linkedAssets.length > 0 && (
        <>
          <div className="insp-h">{t.linkedAssets}</div>
          {doc.linkedAssets.map((id) => {
            const asset = assets[id]
            if (!asset) return null
            const Icon = KIND_ICONS[asset.kind]
            return (
              <button
                key={id}
                className="flex w-full cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-left text-xs text-muted hover:bg-panel2 hover:text-ink"
                onClick={() => openAsset(id)}
              >
                <Icon size={12} />
                <span className="min-w-0 flex-1 truncate">{asset.name}</span>
              </button>
            )
          })}
        </>
      )}

      {sourceAsset && (
        <>
          <div className="insp-h">{shared.sourceFile}</div>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate" title={sourceAsset.originalName}>
              {sourceAsset.originalName}
            </span>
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

      {(backlinks.notes.length > 0 ||
        backlinks.docs.length > 0 ||
        backlinks.code.length > 0) && (
        <>
          <div className="insp-h">{shared.backlinks}</div>
          {backlinks.notes.map((n) => (
            <button
              key={n.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openNote(n.id)}
            >
              ← {n.title} <span className="text-muted">(note)</span>
            </button>
          ))}
          {backlinks.docs.map((d) => (
            <button
              key={d.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openDoc(d.id)}
            >
              ← {d.title} <span className="text-muted">(document)</span>
            </button>
          ))}
          {backlinks.code.map((c) => (
            <button
              key={c.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openCode(c.id)}
            >
              ← {c.title}.{c.extension} <span className="text-muted">(code)</span>
            </button>
          ))}
        </>
      )}

      {/* 37.16: one button, in the format chosen under it — six buttons were one decision spread out */}
      <div className="insp-h">{shared.export}</div>
      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          className="btn w-full justify-between"
          aria-label={t.exportAs(chosen.label)}
          title={t.formatNotes[chosen.format] ?? t.exportAs(chosen.label)}
          onClick={() => void onExport(chosen.format)}
        >
          <span className="flex items-center gap-1.5">
            {/* The label is an extension, and an extension is a proper noun. */}
            <ActionIcon.Export size={12} /> {chosen.label}
          </span>
          {chosen.status === 'planned' && (
            <span className="rounded bg-panel px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-muted uppercase">
              {t.planned}
            </span>
          )}
        </button>
        <div className="relative">
          <select
            className="field w-full cursor-pointer appearance-none pr-7 pl-2.5 text-[11px]"
            aria-label={t.exportFormat}
            value={chosen.format}
            onChange={(e) => {
              const next = e.target.value as ExportFormat
              setFormat(next)
              rememberExportFormat(next)
            }}
          >
            {EXPORT_FORMATS.map((f) => (
              <option key={f.format} value={f.format}>
                {f.label}
              </option>
            ))}
          </select>
          <IcChevronDown size={12} aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted" />
        </div>
      </div>

      <div className="insp-h">{shared.danger}</div>
      <button
        className="btn w-full text-danger"
        onClick={async () => {
          if (
            await confirmDialog({
              title: shared.deleteTitle(doc.title),
              body: shared.deleteEntityBody,
              confirmLabel: t.delete,
              danger: true,
            })
          )
            deleteDoc(doc.id)
        }}
      >
        <IcTrash size={12} /> {t.delete}
      </button>
    </InspectorPanel>
  )
}
