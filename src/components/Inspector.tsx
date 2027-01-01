import { backlinksTo, useStore } from '@/store/useStore'
import { SharedTextarea } from '@/components/ui/SharedTextarea'
import type { BoardNode } from '@/types/model'
import type { Edge } from '@xyflow/react'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { AssetReportControls } from '@/components/ai/ContentReport'

import { formatBytes } from '@/lib/media'
import { labelForLang } from '@/lib/code/languages'
import { useCollabStore } from '@/lib/collab/collabStore'
import { useMyRole, useOpenCommentCount, useReadOnly } from '@/lib/collab/useCollab'
import { ROLE_LABEL } from '@/types/collab'
import { ColorSwatches } from '@/components/ui/ColorSwatches'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { TitleInput } from '@/components/ui/TitleInput'
import { PhotoShotPicker } from '@/components/board/PhotoShotPicker'
import { lazy, Suspense, useState, type ReactNode } from 'react'
import {
  IcChevronDown,
  IcChevronRight,
  IcCopy,
  IcEdit,
  IcEye,
  IcMessage,
  IcTrash,
} from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { EditorAi } from '@/components/ai/EditorAi'
import { InspectorPanel } from '@/components/shell/InspectorPanel'
import { useI18n, useLocale } from '@/lib/i18n'

/**
 * What made a generated asset (21.5). Lazy, and mounted only when there is
 * a record to show: the Inspector is on every page load, and this panel
 * reaches the AI seam.
 */
const AssetWords = lazy(() => import('./AssetWords'))
const AiAssetPanel = lazy(() => import('@/components/ai/AiAssetPanel'))
const MediaDisplaySection = lazy(() => import('./board/MediaDisplay').then((m) => ({ default: m.MediaDisplaySection })))

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-[11.5px]">
      <span className="flex-none text-muted">{label}</span>
      <span className="min-w-0 truncate text-right" title={typeof value === 'string' ? value : undefined}>
        {value}
      </span>
    </div>
  )
}

function NodeInspector({ node }: { node: BoardNode }) {
  const updateCardData = useStore((s) => s.updateCardData)
  const deleteCard = useStore((s) => s.deleteCard)
  const duplicateCard = useStore((s) => s.duplicateCard)
  const updateNote = useStore((s) => s.updateNote)
  const openNote = useStore((s) => s.openNote)
  const openAsset = useStore((s) => s.openAsset)
  const openDoc = useStore((s) => s.openDoc)
  const openCode = useStore((s) => s.openCode)
  const openSheet = useStore((s) => s.openSheet)
  const openPresent = useStore((s) => s.openPresent)
  const deleteAsset = useStore((s) => s.deleteAsset)
  const deleteDoc = useStore((s) => s.deleteDoc)
  const deleteCode = useStore((s) => s.deleteCode)
  const deleteSheetDoc = useStore((s) => s.deleteSheetDoc)
  const deletePresentDoc = useStore((s) => s.deletePresentDoc)
  const renameAsset = useStore((s) => s.renameAsset)
  const updateDocMeta = useStore((s) => s.updateDocMeta)
  const updateCodeMeta = useStore((s) => s.updateCodeMeta)
  const updateSheetMeta = useStore((s) => s.updateSheetMeta)
  const updatePresentMeta = useStore((s) => s.updatePresentMeta)
  const notes = useStore((s) => s.notes)
  const assets = useStore((s) => s.assets)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const note = node.data.noteId ? notes[node.data.noteId] : undefined
  const asset = node.data.assetId ? assets[node.data.assetId] : undefined
  const richdoc = node.data.docId ? docs[node.data.docId] : undefined
  const codeDoc = node.data.codeId ? codeDocs[node.data.codeId] : undefined
  const sheetDoc = node.data.sheetId ? sheetDocs[node.data.sheetId] : undefined
  const presentDoc = node.data.presentId ? presentDocs[node.data.presentId] : undefined
  const backlinks = note ? backlinksTo(notes, note) : []

  const i18n = useI18n()
  const t = i18n.inspector.card
  const { untitled } = i18n
  const shared = i18n.inspector.common
  const locale = useLocale()
  const d = node.data
  const w = node.width ?? node.measured?.width
  const h = node.height ?? node.measured?.height

  return (
    <>
      <div className="insp-h">{t.heading}</div>
      <div className="mb-2 text-xs font-semibold">
        {d.type === 'asset' && asset ? <Suspense fallback={t.kinds.asset}><AssetWords asset={asset} what="card" /></Suspense> : t.kinds[d.type]}
      </div>
      <ColorSwatches value={d.color} onChange={(color) => updateCardData(node.id, { color })} />
      <div className="mt-2 grid grid-cols-2 gap-x-3 text-[11px] text-muted">
        <span>
          {t.x} {Math.round(node.position.x)}
        </span>
        <span>
          {t.y} {Math.round(node.position.y)}
        </span>
        {w != null && (
          <span>
            {t.w} {Math.round(w)}
          </span>
        )}
        {h != null && (
          <span>
            {t.h} {Math.round(h)}
          </span>
        )}
      </div>

      {note && (
        <>
          <div className="insp-h">{t.note}</div>
          <TitleInput
            className="field mb-2"
            value={note.title}
            fallback={untitled.note}
            onSave={(title) => updateNote(note.id, { title })}
            aria-label={t.noteTitle}
          />
          <SharedTextarea
            key={note.id}
            className="field mb-2 h-44 resize-none font-mono text-[12px] leading-relaxed"
            value={note.content}
            onChange={(e) => updateNote(note.id, { content: e.target.value })}
            placeholder={t.noteBody}
          />
          <input
            key={`tags-${note.id}`}
            className="field mb-2"
            defaultValue={note.tags.join(', ')}
            placeholder={t.tags}
            onBlur={(e) =>
              updateNote(note.id, {
                tags: e.target.value
                  .split(',')
                  .map((t) => t.trim().toLowerCase())
                  .filter(Boolean),
              })
            }
          />
          <button className="btn w-full" onClick={() => openNote(note.id)}>
            <IcEdit size={12} /> {t.openInEditor}
          </button>
          {backlinks.length > 0 && (
            <>
              <div className="insp-h">{shared.backlinks}</div>
              {backlinks.map((b) => (
                <button
                  key={b.id}
                  className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
                  onClick={() => openNote(b.id)}
                >
                  ← {b.title}
                </button>
              ))}
            </>
          )}
        </>
      )}

      {d.type === 'asset' && asset && (
        <>
          <div className="insp-h">{t.asset}</div>
          <input
            className="field mb-2"
            value={asset.name}
            onChange={(e) => renameAsset(asset.id, e.target.value)}
            placeholder={t.assetName}
          />
          <InfoRow label={t.kind} value={<Suspense fallback={null}><AssetWords asset={asset} what="kind" /></Suspense>} />
          <InfoRow label={t.format} value={asset.ext ? asset.ext.toUpperCase() : asset.mime} />
          <InfoRow label={t.size} value={formatBytes(asset.size)} />
          <InfoRow label={t.original} value={asset.originalName} />
          <InfoRow
            label={t.imported}
            value={new Date(asset.importedAt).toLocaleDateString(locale)}
          />
          <InfoRow label={t.vaultPath} value={asset.assetPath} />
          {/* what made it, when an AI action did (21.5) */}
          {asset.ai !== undefined && (
            <Suspense fallback={null}>
              <AiAssetPanel asset={asset} />
            </Suspense>
          )}
          <Suspense fallback={null}>
            <AssetWords asset={asset} what="kept" />
          </Suspense>
          <div className="mt-2 flex gap-2">
            <button className="btn flex-1" onClick={() => openAsset(asset.id)}>
              <IcEye size={12} /> {t.preview}
            </button>
            <button
              className="btn flex-1"
              title={t.downloadHint}
              onClick={() => void downloadAsset(asset)}
            >
              <ActionIcon.DownloadLocal size={12} /> {t.download}
            </button>
          </div>
          {/* Report-and-remove, next to Download because that is where
              somebody already comes to act on a file (21.9). */}
          <AssetReportControls asset={asset} />
        </>
      )}
      {d.type === 'asset' && !asset && (
        <p className="mt-2 text-xs text-muted">{t.assetRemoved}</p>
      )}

      {d.type === 'richdoc' && richdoc && (
        <>
          <div className="insp-h">{t.document}</div>
          <TitleInput
            className="field mb-2"
            value={richdoc.title}
            fallback={untitled.doc}
            onSave={(title) => updateDocMeta(richdoc.id, { title })}
            aria-label={t.documentTitle}
          />
          <InfoRow label={t.words} value={String(richdoc.wordCount)} />
          <InfoRow
            label={shared.edited}
            value={new Date(richdoc.updatedAt).toLocaleDateString(locale)}
          />
          {richdoc.sourceAssetId && <InfoRow label={t.source} value={t.sourceDocx} />}
          <div className="insp-h">{t.cardMode}</div>
          <div className="flex rounded-lg border border-bord bg-panel2 p-0.5">
            {(['compact', 'expanded'] as const).map((m) => (
              <button
                key={m}
                onClick={() => updateCardData(node.id, { mode: m })}
                className={`flex-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium ${
                  (d.mode ?? 'compact') === m
                    ? 'bg-panel text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {m === 'compact' ? t.modeCompact : t.modeExpanded}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{t.cardModeHint}</p>
          <button className="btn mt-2 w-full" onClick={() => openDoc(richdoc.id)}>
            <IcEdit size={12} /> {t.openInWorkspace}
          </button>
        </>
      )}
      {d.type === 'richdoc' && !richdoc && (
        <p className="mt-2 text-xs text-muted">{t.deletedDocument}</p>
      )}

      {d.type === 'code' && codeDoc && (
        <>
          <div className="insp-h">{t.codeFile}</div>
          <TitleInput
            className="field mb-2"
            value={codeDoc.title}
            fallback={untitled.code}
            onSave={(title) => updateCodeMeta(codeDoc.id, { title })}
            aria-label={t.filename}
          />
          <InfoRow label={t.language} value={labelForLang(codeDoc.language)} />
          <InfoRow label={t.lines} value={String(codeDoc.lineCount)} />
          <InfoRow label={t.size} value={formatBytes(codeDoc.size)} />
          <div className="insp-h">{t.cardMode}</div>
          <div className="flex rounded-lg border border-bord bg-panel2 p-0.5">
            {(['compact', 'expanded'] as const).map((m) => (
              <button
                key={m}
                onClick={() => updateCardData(node.id, { mode: m })}
                className={`flex-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium ${
                  (d.mode ?? 'compact') === m
                    ? 'bg-panel text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {m === 'compact' ? t.modeCompact : t.modeExpanded}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
            {t.cardModeHintCode}
          </p>
          <button className="btn mt-2 w-full" onClick={() => openCode(codeDoc.id)}>
            <IcEdit size={12} /> {t.openInCodeWorkspace}
          </button>
        </>
      )}
      {d.type === 'code' && !codeDoc && (
        <p className="mt-2 text-xs text-muted">{t.deletedCode}</p>
      )}

      {d.type === 'sheet' && sheetDoc && (
        <>
          <div className="insp-h">{t.spreadsheet}</div>
          <TitleInput
            className="field mb-2"
            value={sheetDoc.title}
            fallback={untitled.sheet}
            onSave={(title) => updateSheetMeta(sheetDoc.id, { title })}
            aria-label={t.spreadsheetTitle}
          />
          <InfoRow label={t.sheets} value={sheetDoc.sheetNames.join(', ')} />
          <InfoRow label={t.cells} value={String(sheetDoc.cellCount)} />
          <InfoRow
            label={shared.edited}
            value={new Date(sheetDoc.updatedAt).toLocaleDateString(locale)}
          />
          {sheetDoc.sourceAssetId && <InfoRow label={t.source} value={t.sourceFile} />}
          <div className="insp-h">{t.cardMode}</div>
          <div className="flex rounded-lg border border-bord bg-panel2 p-0.5">
            {(['compact', 'expanded'] as const).map((m) => (
              <button
                key={m}
                onClick={() => updateCardData(node.id, { mode: m })}
                className={`flex-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium ${
                  (d.mode ?? 'compact') === m
                    ? 'bg-panel text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {m === 'compact' ? t.modeCompact : t.modeExpanded}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
            {t.cardModeHintSheet}
          </p>
          <button className="btn mt-2 w-full" onClick={() => openSheet(sheetDoc.id)}>
            <IcEdit size={12} /> {t.openInWorkspace}
          </button>
        </>
      )}
      {d.type === 'sheet' && !sheetDoc && (
        <p className="mt-2 text-xs text-muted">{t.deletedSheet}</p>
      )}

      {d.type === 'presentation' && presentDoc && (
        <>
          <div className="insp-h">{t.presentation}</div>
          <TitleInput
            className="field mb-2"
            value={presentDoc.title}
            fallback={untitled.present}
            onSave={(title) => updatePresentMeta(presentDoc.id, { title })}
            aria-label={t.presentationTitle}
          />
          <InfoRow label={t.slides} value={String(presentDoc.slideCount)} />
          <InfoRow
            label={shared.edited}
            value={new Date(presentDoc.updatedAt).toLocaleDateString(locale)}
          />
          {presentDoc.sourceAssetId && <InfoRow label={t.source} value={t.sourceDeck} />}
          <div className="insp-h">{t.cardMode}</div>
          <div className="flex rounded-lg border border-bord bg-panel2 p-0.5">
            {(['compact', 'expanded'] as const).map((m) => (
              <button
                key={m}
                onClick={() => updateCardData(node.id, { mode: m })}
                className={`flex-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium ${
                  (d.mode ?? 'compact') === m
                    ? 'bg-panel text-ink shadow-sm'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {m === 'compact' ? t.modeCompact : t.modeExpanded}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
            {t.cardModeHintPresentation}
          </p>
          <button className="btn mt-2 w-full" onClick={() => openPresent(presentDoc.id)}>
            <IcEdit size={12} /> {t.openInWorkspace}
          </button>
        </>
      )}
      {d.type === 'presentation' && !presentDoc && (
        <p className="mt-2 text-xs text-muted">{t.deletedPresentation}</p>
      )}

      {d.type === 'photo' && <PhotoShotPicker node={node} />}

      {/* 36.27: how a picture sits in its card — loaded for a picture's card only */}
      <Suspense fallback={null}>
        {d.type === 'artboard' && <MediaDisplaySection node={node} kind="vector" />}
        {d.type === 'asset' && asset?.kind === 'image' && (
          <MediaDisplaySection node={node} kind={asset.mime === 'image/svg+xml' || asset.ext === 'svg' ? 'vector' : 'raster'} />
        )}
        {d.type === 'image' && d.src && <MediaDisplaySection node={node} kind={/\.svg(\?|#|$)/i.test(d.src) ? 'vector' : 'raster'} />}
      </Suspense>

      {(d.type === 'image' || d.type === 'video' || d.type === 'link') && (
        <>
          <div className="insp-h">{d.type === 'image' ? t.source : t.url}</div>
          <input
            key={`title-${node.id}`}
            className="field mb-2"
            defaultValue={d.title ?? ''}
            placeholder={t.title}
            onBlur={(e) => updateCardData(node.id, { title: e.target.value })}
          />
          <input
            key={`url-${node.id}`}
            className="field mb-2"
            defaultValue={(d.type === 'image' ? d.src : d.url) ?? ''}
            placeholder={
              d.type === 'image'
                ? t.imageUrl
                : d.type === 'video'
                  ? t.videoUrl
                  : t.linkUrl
            }
            onBlur={(e) =>
              updateCardData(
                node.id,
                d.type === 'image' ? { src: e.target.value } : { url: e.target.value },
              )
            }
          />
          {d.type === 'image' && (
            <input
              key={`cap-${node.id}`}
              className="field mb-2"
              defaultValue={d.caption ?? ''}
              placeholder={t.caption}
              onBlur={(e) => updateCardData(node.id, { caption: e.target.value })}
            />
          )}
        </>
      )}

      {d.type === 'embed3d' && (
        <>
          <div className="insp-h">{t.embed3d}</div>
          <p className="text-[11px] leading-relaxed text-muted">{t.embed3dHint}</p>
        </>
      )}

      <div className="insp-h">{shared.actions}</div>
      <button
        className="btn w-full"
        title={t.duplicateHint}
        onClick={() => duplicateCard(node.id)}
      >
        <IcCopy size={12} /> {t.duplicate}
      </button>

      <div className="insp-h">{shared.danger}</div>
      <button
        className="btn w-full text-danger"
        onClick={async () => {
          if (
            await confirmDialog({
              title: t.deleteCardTitle,
              body: t.deleteCardBody,
              confirmLabel: t.deleteCard,
              danger: true,
            })
          )
            deleteCard(node.id)
        }}
      >
        <IcTrash size={12} /> {t.deleteCard}
      </button>
      {d.type === 'asset' && asset && (
        <button
          className="btn mt-2 w-full text-danger"
          onClick={async () => {
            if (
              await confirmDialog({
                title: t.deleteAssetTitle(asset.name),
                body: shared.deleteEntityBody,
                confirmLabel: t.deleteAsset,
                danger: true,
              })
            )
              deleteAsset(asset.id)
          }}
        >
          <IcTrash size={12} /> {t.deleteFromVault(t.vaultKinds.asset)}
        </button>
      )}
      {d.type === 'richdoc' && richdoc && (
        <button
          className="btn mt-2 w-full text-danger"
          onClick={async () => {
            if (
              await confirmDialog({
                title: shared.deleteTitle(richdoc.title),
                body: shared.deleteEntityBody,
                confirmLabel: t.deleteDocument,
                danger: true,
              })
            )
              deleteDoc(richdoc.id)
          }}
        >
          <IcTrash size={12} /> {t.deleteFromVault(t.vaultKinds.document)}
        </button>
      )}
      {d.type === 'code' && codeDoc && (
        <button
          className="btn mt-2 w-full text-danger"
          onClick={async () => {
            if (
              await confirmDialog({
                title: shared.deleteTitle(`${codeDoc.title}.${codeDoc.extension}`),
                body: shared.deleteEntityBody,
                confirmLabel: t.deleteCode,
                danger: true,
              })
            )
              deleteCode(codeDoc.id)
          }}
        >
          <IcTrash size={12} /> {t.deleteFromVault(t.vaultKinds.code)}
        </button>
      )}
      {d.type === 'sheet' && sheetDoc && (
        <button
          className="btn mt-2 w-full text-danger"
          onClick={async () => {
            if (
              await confirmDialog({
                title: shared.deleteTitle(sheetDoc.title),
                body: shared.deleteEntityBody,
                confirmLabel: t.deleteSpreadsheet,
                danger: true,
              })
            )
              deleteSheetDoc(sheetDoc.id)
          }}
        >
          <IcTrash size={12} /> {t.deleteFromVault(t.vaultKinds.sheet)}
        </button>
      )}
      {d.type === 'presentation' && presentDoc && (
        <button
          className="btn mt-2 w-full text-danger"
          onClick={async () => {
            if (
              await confirmDialog({
                title: shared.deleteTitle(presentDoc.title),
                body: t.deletePresentationBody,
                confirmLabel: t.deletePresentation,
                danger: true,
              })
            )
              deletePresentDoc(presentDoc.id)
          }}
        >
          <IcTrash size={12} /> {t.deleteFromVault(t.vaultKinds.presentation)}
        </button>
      )}
    </>
  )
}

/**
 * The board hints, shut by default. Seven lines of onboarding are worth one
 * click to reach and not worth the height they cost on every visit to an
 * empty selection — which is the state the inspector sits in most of the time.
 */
function BoardTips() {
  const t = useI18n().inspector.card
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="insp-h flex min-h-6 w-full cursor-pointer items-center gap-1 text-left hover:text-ink"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? <IcChevronDown size={10} /> : <IcChevronRight size={10} />}
        {t.tips}
      </button>
      {open && (
        <ul className="space-y-1.5 text-[11.5px] leading-relaxed text-muted">
          {t.tipList.map((tip) => (
            <li key={tip}>· {tip}</li>
          ))}
        </ul>
      )}
    </>
  )
}

/** Comments summary + entry point for the selected card. */
function CardCommentsRow({ nodeId }: { nodeId: string }) {
  const t = useI18n().inspector.card
  const count = useOpenCommentCount(nodeId)
  const setPanel = useCollabStore((s) => s.setPanel)
  const setFocusedThread = useCollabStore((s) => s.setFocusedThread)
  return (
    <>
      <div className="insp-h">{t.comments}</div>
      <button
        className="btn w-full"
        onClick={() => {
          const projectId = useStore.getState().activeProjectId
          const thread = (useCollabStore.getState().comments[projectId] ?? []).find(
            (t) => t.targetId === nodeId && !t.resolved,
          )
          setPanel('comments')
          setFocusedThread(thread?.id ?? null)
        }}
      >
        <IcMessage size={12} />
        {count ? t.openComments(count) : t.commentOnCard}
      </button>
    </>
  )
}

function EdgeInspector({ edge }: { edge: Edge }) {
  const t = useI18n().inspector.card
  const updateEdgeLabel = useStore((s) => s.updateEdgeLabel)
  const deleteEdge = useStore((s) => s.deleteEdge)
  return (
    <>
      <div className="insp-h">{t.connection}</div>
      <input
        key={edge.id}
        className="field mb-2"
        defaultValue={typeof edge.label === 'string' ? edge.label : ''}
        placeholder={t.connectionLabel}
        onBlur={(e) => updateEdgeLabel(edge.id, e.target.value)}
      />
      <button className="btn w-full text-danger" onClick={() => deleteEdge(edge.id)}>
        <IcTrash size={12} /> {t.deleteConnection}
      </button>
    </>
  )
}

export function Inspector() {
  const t = useI18n().inspector.card
  const board = useStore((s) => s.boards[s.activeBoardId])
  const readOnly = useReadOnly()
  const role = useMyRole()
  const selectedNodes = board.nodes.filter((n) => n.selected)
  const selectedEdge = board.edges.find((e) => e.selected)

  return (
    <InspectorPanel>
      {readOnly && (
        <div className="mt-3 flex items-center gap-1.5 rounded-md bg-panel2 px-2 py-1.5 text-[10.5px] text-muted">
          <IcEye size={11} className="flex-none" />
          {t.readOnly(ROLE_LABEL[role])}
        </div>
      )}
      {/* comments stay usable for commenter roles, so they live outside the
          disabled fieldset that neutralizes every editing control below */}
      {selectedNodes.length === 1 && <CardCommentsRow nodeId={selectedNodes[0].id} />}
      <fieldset
        disabled={readOnly}
        className="m-0 min-w-0 border-0 p-0"
        style={{ minInlineSize: 'auto' }}
      >
      {selectedNodes.length === 1 ? (
        <NodeInspector node={selectedNodes[0]} />
      ) : selectedNodes.length > 1 ? (
        <>
          <div className="insp-h">{t.selection}</div>
          <p className="text-xs text-muted">
            {t.selectionHint(selectedNodes.length)}{' '}
            <kbd className="rounded border border-bord bg-panel2 px-1">{t.deleteKey}</kbd>{' '}
            {t.selectionHintEnd}
          </p>
        </>
      ) : selectedEdge ? (
        <EdgeInspector edge={selectedEdge} />
      ) : (
        <>
          <div className="insp-h">{t.boardHeading}</div>
          <div className="mb-3 text-xs text-muted">
            {t.boardSummary(board.nodes.length, board.edges.length)}
          </div>
          <BoardTips />
        </>
      )}
      </fieldset>
      {/* reading the board is not editing it, so it is outside the fieldset too */}
      {selectedNodes.length === 0 && !selectedEdge && (
        <EditorAi
          editor="board"
          id={board.id}
          title={board.name}
          read={async () => (await import('@/lib/ai/editorText')).boardText(board, useStore.getState().notes)}
        />
      )}
    </InspectorPanel>
  )
}
