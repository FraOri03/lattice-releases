import { lazy, Suspense, useState } from 'react'
import { backlinksToTitle, useStore } from '@/store/useStore'
import { SharedTextarea } from '@/components/ui/SharedTextarea'
import { useOpenEntity, useOpenId } from '@/lib/tabs/openEntity'
import { useI18n, useLocale } from '@/lib/i18n'
import { downloadText, slugify } from '@/lib/download'
import { ToolbarAction, ToolbarGroup, ToolbarRoot, ToolbarToggle } from '@/components/ui/toolbar'
import { MarkdownView } from '@/components/MarkdownView'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toaster'
import { AssetPreviewPane } from '@/components/preview/AssetPreviewPane'
import { RichDocWorkspacePane } from '@/components/richdoc/RichDocWorkspacePane'
import { documentPaneFor } from '@/lib/nav/activePane'
import { IcDoc, IcNote, IcX } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { TitleInput } from '@/components/ui/TitleInput'
import { documentCopy } from '@/lib/i18n/documentMessages'

// The page the section shows with nothing open (37.15) loads when it is shown
const DocumentsLanding = lazy(() => import('@/components/DocumentsLanding').then((m) => ({ default: m.DocumentsLanding })))
// Monaco and friends load only when a code file is opened
const CodeWorkspacePane = lazy(() => import('@/components/code/CodeWorkspacePane'))
// The grid + SheetJS load only when a spreadsheet is opened
const SpreadsheetWorkspace = lazy(() => import('@/components/sheet/SpreadsheetWorkspace'))
// where a file of a folder is, and whether it is saved there: the Windows program only (47.8)
const OnDisk = __DESKTOP__ ? lazy(() => import('@/desktop/OnDisk')) : null

export function DocumentView() {
  const tx = documentCopy[useLocale()]
  const notes = useStore((s) => s.notes)
  const assets = useStore((s) => s.assets)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const activeNoteId = useOpenId('note')
  const activeAssetId = useOpenId('asset')
  const activeDocId = useOpenId('doc')
  const activeCodeId = useOpenId('code')
  const activeSheetId = useOpenId('sheet')
  const updateNote = useStore((s) => s.updateNote)
  const openNote = useStore((s) => s.openNote)
  const setViewMode = useStore((s) => s.setViewMode)
  const viewMode = useStore((s) => s.viewMode)
  const t = useI18n()
  const [tab, setTab] = useState<'write' | 'preview'>('write')

  /** Capture → deliverable. Confirmed first: the note does not survive it. */
  const promote = async (id: string, title: string) => {
    const ok = await confirmDialog({
      title: t.textEntities.promoteTitle(title),
      body: t.textEntities.promoteBody,
      confirmLabel: t.textEntities.promoteConfirm,
    })
    if (!ok) return
    const docId = await useStore.getState().promoteNoteToDoc(id)
    if (!docId) return
    useStore.getState().openDoc(docId)
    toast.success(t.textEntities.promoted, t.textEntities.promotedDetail(title))
  }

  // Which single pane this mode may mount (see lib/nav/activePane): Document
  // hosts asset/document/note, Split additionally hosts code and sheets.
  // Dangling ids are nulled out here so the pane always has an entity.
  const activeAsset = activeAssetId ? assets[activeAssetId] : undefined
  const activeCode = activeCodeId ? useStore.getState().codeDocs[activeCodeId] : undefined
  const activeSheet = activeSheetId ? sheetDocs[activeSheetId] : undefined
  const activeDoc = activeDocId ? docs[activeDocId] : undefined
  // a dangling id must reach the resolver as "nothing open", so the pane it
  // picks always has an entity behind it
  const open = useOpenEntity()
  const resolved =
    (open?.kind === 'asset' && !activeAsset) ||
    (open?.kind === 'code' && !activeCode) ||
    (open?.kind === 'sheet' && !activeSheet) ||
    (open?.kind === 'doc' && !activeDoc)
      ? null
      : open
  const pane = documentPaneFor(viewMode, resolved)

  if (pane === 'asset' && activeAsset) return <AssetPreviewPane asset={activeAsset} />
  if (pane === 'code' && activeCode) {
    return (
      <Suspense
        fallback={
          <section className="flex h-full min-w-0 flex-1 items-center justify-center border-r border-bord bg-panel text-xs text-muted">
            {tx.loadingCodeWorkspace}
          </section>
        }
      >
        <CodeWorkspacePane />
      </Suspense>
    )
  }
  if (pane === 'sheet' && activeSheet) {
    return (
      <Suspense
        fallback={
          <section className="flex h-full min-w-0 flex-1 items-center justify-center border-r border-bord bg-panel text-xs text-muted">
            {tx.loadingSpreadsheetWorkspace}
          </section>
        }
      >
        <SpreadsheetWorkspace meta={activeSheet} />
      </Suspense>
    )
  }
  if (pane === 'doc' && activeDoc) return <RichDocWorkspacePane doc={activeDoc} />

  const note = activeNoteId ? notes[activeNoteId] : undefined

  // 37.15: nothing open — the page where the choice between the two text
  // editors is made, each saying what it is for
  if (!note)
    return (
      <Suspense fallback={null}>
        <DocumentsLanding />
      </Suspense>
    )

  const backlinks = backlinksToTitle(
    notes,
    docs,
    useStore.getState().codeDocs,
    note.title,
    note.id,
  )

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col border-r border-bord bg-panel">
      {/* header */}
      <div className="flex flex-none items-center gap-2 border-b border-bord px-4 py-2">
        <IcNote size={15} className="flex-none text-muted" />
        <TitleInput
          className="min-h-6 min-w-0 flex-1 bg-transparent text-[15px] font-bold outline-none"
          value={note.title}
          fallback={t.untitled.note}
          created={{ id: note.id, at: note.createdAt }}
          onSave={(title) => updateNote(note.id, { title })}
          aria-label={t.inspector.card.noteTitle}
        />
        {/* Deliberately small: a note is markdown, so it inherits none of the
            Document toolbar's formatting grammar — and it needs no
            `preserveFocus`, because nothing here acts on a text selection. */}
        {/* Two sizes on purpose, both matching what was there before: the icon
            actions come from the .icon-btn family, so `md` (32px) keeps them
            from shrinking below their old 28px, while the segmented view switch
            stays `sm` (24px), exactly its previous height. */}
        <ToolbarRoot label={t.toolbar.note.label} className="flex-none gap-1">
          <ToolbarGroup
            label={t.toolbar.note.viewGroup}
            className="rounded-lg border border-bord bg-panel2 p-0.5"
          >
            <ToolbarToggle
              label={t.toolbar.note.write}
              content="icon-text"
              size="sm"
              // px-2.5 restores this pill's original inset: the compact strips
              // use 5px, but a segmented switch is roomier. Per-instance
              // utilities work because the primitive is layered.
              className="px-2.5"
              pressed={tab === 'write'}
              onRun={() => setTab('write')}
            />
            <ToolbarToggle
              label={t.toolbar.note.preview}
              content="icon-text"
              size="sm"
              // px-2.5 restores this pill's original inset: the compact strips
              // use 5px, but a segmented switch is roomier. Per-instance
              // utilities work because the primitive is layered.
              className="px-2.5"
              pressed={tab === 'preview'}
              onRun={() => setTab('preview')}
            />
          </ToolbarGroup>
          <ToolbarAction
            icon={<ActionIcon.Export size={14} />}
            label={t.toolbar.note.exportMd}
            onRun={() =>
              downloadText(`${slugify(note.title)}.md`, `# ${note.title}\n\n${note.content}`)
            }
          />
          {/* the one bridge between the two entities, and only this way
              round — see the store's promoteNoteToDoc */}
          <ToolbarAction
            icon={<IcDoc size={14} />}
            label={t.toolbar.note.promote}
            onRun={() => void promote(note.id, note.title)}
          />
          {viewMode !== 'board' && (
            <ToolbarAction
              icon={<IcX size={14} />}
              label={t.toolbar.note.close}
              onRun={() => setViewMode('board')}
            />
          )}
        </ToolbarRoot>
      </div>

      {OnDisk && (
        <Suspense fallback={null}>
          <OnDisk kind="note" id={note.id} />
        </Suspense>
      )}

      {/* body */}
      {tab === 'write' ? (
        <SharedTextarea
          key={note.id}
          aria-label={tx.noteText}
          className="min-h-0 flex-1 resize-none bg-transparent p-5 font-mono text-[13px] leading-relaxed outline-none"
          value={note.content}
          onChange={(e) => updateNote(note.id, { content: e.target.value })}
          placeholder={tx.writeMarkdownLinkOther}
          spellCheck={false}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <MarkdownView content={note.content || tx.nothingHereYet} />
        </div>
      )}

      {/* backlinks: notes and rich documents that link here */}
      {(backlinks.notes.length > 0 || backlinks.docs.length > 0) && (
        <div className="flex-none border-t border-bord px-4 py-2">
          <span className="mr-2 text-[10px] font-semibold tracking-widest text-muted uppercase">
            {tx.backlinks}
          </span>
          {backlinks.notes.map((b) => (
            <button
              key={b.id}
              className="mr-2 min-h-6 cursor-pointer text-xs text-accent hover:underline"
              onClick={() => openNote(b.id)}
            >
              ← {b.title}
            </button>
          ))}
          {backlinks.docs.map((b) => (
            <button
              key={b.id}
              className="mr-2 min-h-6 cursor-pointer text-xs text-accent hover:underline"
              onClick={() => useStore.getState().openDoc(b.id)}
            >
              ← {b.title} <span className="text-muted">(doc)</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
