import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import { notTrashed } from '@/lib/entities/entityLabel'
import { useStore, type SidebarFilter } from '@/store/useStore'
import type { Board, VaultExport } from '@/types/model'
import { isOcsName } from '@/lib/ocs/format'
import { env } from '@/lib/env'
import { formatBytes } from '@/lib/media'
import {
  ASSET_DRAG_MIME,
  CODE_DRAG_MIME,
  DOC_DRAG_MIME,
  NOTE_DRAG_MIME,
  PRESENT_DRAG_MIME,
  SHEET_DRAG_MIME,
} from '@/lib/dnd'
import { importFiles, reportErrors } from '@/lib/import/ImportService'
import { labelForLang } from '@/lib/code/languages'
import { ProjectSwitcher } from '@/components/projects/ProjectSwitcher'
import { openRecent, resolveRecents } from '@/lib/recents/resolveRecents'
import { useI18n } from '@/lib/i18n'
import { useCan } from '@/lib/collab/useCollab'
import { toast } from '@/components/ui/Toaster'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { assetRefsOf, describeAssetRefs } from '@/lib/assets/assetRefs'
import { assetSectionGroups } from '@/lib/sidebar/assetSections'
import { SidebarCategory } from '@/components/sidebar/SidebarCategory'
import { SidebarRow, useOnScreen } from '@/components/sidebar/SidebarRow'
import { MOD_KEY } from '@/lib/ui/modKey'
import { useUiStore } from '@/store/useUiStore'
import { BOARD_DRAG_MIME } from '@/lib/dnd'
import {
  IcChevronLeft,
  IcSearch,
  IcTag,
} from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { LatticeLogotype, LatticeMark } from '@/components/Brand'
import { SidePanel } from '@/components/shell/SidePanel'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { panelsAreDocked } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'

const ResourceMeters = lazy(() => import('@/components/sidebar/ResourceMeters'))
// the PC's own meters: the Windows program only (47.6)
const SidebarMeters = __DESKTOP__ ? lazy(() => import('@/desktop/SidebarMeters')) : null
// the files of the workspace's folder on this PC: the program only too (47.8)
const FolderFiles = __DESKTOP__ ? lazy(() => import('@/desktop/FolderFiles')) : null
const OcsMenu = __DESKTOP__ ? lazy(() => import('@/desktop/OcsMenu')) : null
const CreativeFiles = lazy(() => import('@/components/sidebar/CreativeFiles'))

/** The sidebar is a fixed width: unlike the inspector it is not resizable. */
const SIDEBAR_WIDTH = 240

/**
 * The filter chips, in order. Only the keys live here: the words come from
 * the catalog, so a filter added without one is a compile error.
 */
const FILTERS: SidebarFilter[] = ['all', 'notes', 'docs', 'sheets', 'code', 'assets']


export function Sidebar() {
  const t = useI18n()
  const sb = t.sidebar
  const { units } = t
  const sidebarCollapsed = useWorkspaceLayoutStore((s) => s.sidebarCollapsed)
  const setSidebarCollapsed = useWorkspaceLayoutStore((s) => s.setSidebarCollapsed)
  const docked = panelsAreDocked(useViewportTier())
  const openDashboard = useStore((s) => s.openDashboard)
  const projects = useStore((s) => s.projects)
  const boards = useStore((s) => s.boards)
  const boardOrder = useStore((s) => s.boardOrder)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const setActiveBoard = useStore((s) => s.setActiveBoard)
  const setViewMode = useStore((s) => s.setViewMode)
  const addBoard = useStore((s) => s.addBoard)
  const deleteBoard = useStore((s) => s.deleteBoard)
  /** Made and shown, as every other + here does: the board used to be added behind whatever was open. */
  const newBoard = () => {
    addBoard()
    if (!useWorkspaceLayoutStore.getState().split) setViewMode('board')
  }
  const notes = useStore((s) => s.notes)
  const assets = useStore((s) => s.assets)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const drawings = useStore((s) => s.drawings)
  const onScreen = useOnScreen()
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen)
  const recents = useStore((s) => s.recents)
  const openNote = useStore((s) => s.openNote)
  const openAsset = useStore((s) => s.openAsset)
  const openDoc = useStore((s) => s.openDoc)
  const openCode = useStore((s) => s.openCode)
  const openSheet = useStore((s) => s.openSheet)
  const openPresent = useStore((s) => s.openPresent)
  const createNote = useStore((s) => s.createNote)
  const createDoc = useStore((s) => s.createDoc)
  const createCode = useStore((s) => s.createCode)
  const createSheetDoc = useStore((s) => s.createSheetDoc)
  const createPresentDoc = useStore((s) => s.createPresentDoc)
  const deleteNote = useStore((s) => s.deleteNote)
  const deleteAsset = useStore((s) => s.deleteAsset)
  const deleteDoc = useStore((s) => s.deleteDoc)
  const deleteCode = useStore((s) => s.deleteCode)
  const deleteSheetDoc = useStore((s) => s.deleteSheetDoc)
  const deletePresentDoc = useStore((s) => s.deletePresentDoc)
  const search = useStore((s) => s.search)
  const setSearch = useStore((s) => s.setSearch)
  const tagFilter = useStore((s) => s.tagFilter)
  const setTagFilter = useStore((s) => s.setTagFilter)
  const sidebarFilter = useStore((s) => s.sidebarFilter)
  const setSidebarFilter = useStore((s) => s.setSidebarFilter)
  const importVault = useStore((s) => s.importVault)

  const vaultInput = useRef<HTMLInputElement>(null)
  const filesInput = useRef<HTMLInputElement>(null)
  const [exporting, setExporting] = useState(false)
  const mayCreate = useCan('content.create')

  const q = search.trim().toLowerCase()
  const show = (f: SidebarFilter) => sidebarFilter === 'all' || sidebarFilter === f

  /**
   * Every list below excludes what the trash is holding (22.18).
   *
   * 15.6 built soft delete around one checkpoint — `describeEntity` — and
   * said so: recents, the tab strip and the Starred shelf all resolve a
   * name through it, so a single check keeps a deleted file out of every
   * list that is not the trash. This file was never wired to it. A trashed
   * note stayed here looking live, and clicking it opened it, put it back
   * in Recents and let you edit it — inside a thirty-day timer nobody
   * mentioned, and on a shared project those edits synced.
   */
  const projectBoards = useMemo(
    () =>
      boardOrder.filter(
        (id) => boards[id]?.projectId === activeProjectId && notTrashed(boards[id]),
      ),
    [boardOrder, boards, activeProjectId],
  )

  /**
   * The project search filters the boards too (#778): a board whose name
   * does not match left the Boards section looking like a hit.
   */
  const boardList = useMemo(
    () =>
      projectBoards
        .map((id) => boards[id])
        .filter((b): b is Board => !!b && (!q || b.name.toLowerCase().includes(q))),
    [projectBoards, boards, q],
  )

  const noteList = useMemo(
    () =>
      Object.values(notes)
        .filter(
          (n) =>
            n.projectId === activeProjectId &&
            notTrashed(n) &&
            (!q ||
              n.title.toLowerCase().includes(q) ||
              n.content.toLowerCase().includes(q)) &&
            (!tagFilter || n.tags.includes(tagFilter)),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [notes, q, tagFilter, activeProjectId],
  )

  const assetList = useMemo(
    () =>
      Object.values(assets)
        .filter(
          (a) =>
            a.projectId === activeProjectId &&
            notTrashed(a) &&
            (!q ||
              a.name.toLowerCase().includes(q) ||
              a.originalName.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.importedAt - a.importedAt),
    [assets, q, activeProjectId],
  )

  // files group themselves under the board section whose cards use them;
  // everything else stays in the flat list below the groups
  const assetSections = useMemo(
    () =>
      assetSectionGroups(
        assetList,
        projectBoards.map((id) => boards[id]).filter(Boolean),
      ),
    [assetList, projectBoards, boards],
  )

  const docList = useMemo(
    () =>
      Object.values(docs)
        .filter(
          (d) =>
            d.projectId === activeProjectId &&
            notTrashed(d) &&
            (!q ||
              d.title.toLowerCase().includes(q) ||
              d.snippet.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [docs, q, activeProjectId],
  )

  const codeList = useMemo(
    () =>
      Object.values(codeDocs)
        .filter(
          (c) =>
            c.projectId === activeProjectId &&
            notTrashed(c) &&
            (!q ||
              c.title.toLowerCase().includes(q) ||
              c.snippet.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [codeDocs, q, activeProjectId],
  )

  const sheetList = useMemo(
    () =>
      Object.values(sheetDocs)
        .filter(
          (sh) =>
            sh.projectId === activeProjectId &&
            notTrashed(sh) &&
            (!q ||
              sh.title.toLowerCase().includes(q) ||
              sh.snippet.toLowerCase().includes(q) ||
              sh.sheetNames.some((n) => n.toLowerCase().includes(q))),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sheetDocs, q, activeProjectId],
  )

  const presentList = useMemo(
    () =>
      Object.values(presentDocs)
        .filter(
          (p) =>
            p.projectId === activeProjectId &&
            notTrashed(p) &&
            (!q ||
              p.title.toLowerCase().includes(q) ||
              p.snippet.toLowerCase().includes(q)),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [presentDocs, q, activeProjectId],
  )

  const allTags = useMemo(
    () =>
      [
        ...new Set(
          Object.values(notes)
            .filter((n) => n.projectId === activeProjectId && notTrashed(n))
            .flatMap((n) => n.tags),
        ),
      ].sort(),
    [notes, activeProjectId],
  )

  // Scoped to the open project on purpose: `recents` is one global list, so
  // before 11.2.3 this pane could offer a file belonging to another project
  // and open it under this one's URL. Home is where cross-project recents
  // belong, and it says which project each file comes from.
  const recentRows = useMemo(() => {
    if (q || sidebarFilter !== 'all') return []
    return resolveRecents(
      recents,
      { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects },
      { projectId: activeProjectId, limit: 3 },
    )
  }, [
    recents,
    notes,
    docs,
    sheetDocs,
    presentDocs,
    codeDocs,
    assets,
    boards,
    projects,
    activeProjectId,
    q,
    sidebarFilter,
  ])

  /**
   * A search that finds nothing says so once. Each category used to say it for
   * itself, and the one result sat under five of those lines.
   */
  const nothingFound = useMemo(() => {
    if (!q) return false
    const shown = [
      boardList,
      ...(show('docs') ? [docList] : []),
      ...(show('sheets') ? [sheetList] : []),
      ...(show('all') ? [presentList] : []),
      ...(show('code') ? [codeList] : []),
      ...(show('notes') ? [noteList] : []),
      ...(show('assets') ? [assetList] : []),
    ]
    if (shown.some((list) => list.length > 0)) return false
    return !(show('all') && Object.values(drawings).some((d) => d.projectId === activeProjectId && d.title.toLowerCase().includes(q)))
    // `show` reads the filter, which is here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, sidebarFilter, boardList, docList, sheetList, presentList, codeList, noteList, assetList, drawings, activeProjectId])

  // One file can back many cards and documents, so say exactly what would
  // break before removing the binary.
  const assetBody = (id: string) => {
    const used = describeAssetRefs(assetRefsOf(id, useStore.getState()))
    return used ? sb.assetStillUsed(used) : sb.deleteAssetBody(0)
  }

  /** Universal import: any file type, from the sidebar. */
  const onImportFiles = async (list: FileList | null) => {
    const outcomes = await importFiles(Array.from(list ?? []))
    reportErrors(outcomes)
    const firstDoc = outcomes.find((o) => o.kind === 'richdoc')
    const firstSheet = outcomes.find((o) => o.kind === 'sheet')
    const firstCode = outcomes.find((o) => o.kind === 'code')
    const firstAsset = outcomes.find((o) => o.kind === 'asset')
    const firstNote = outcomes.find((o) => o.kind === 'note')
    if (firstDoc?.kind === 'richdoc') openDoc(firstDoc.docId)
    else if (firstSheet?.kind === 'sheet') openSheet(firstSheet.sheetId)
    else if (firstCode?.kind === 'code') openCode(firstCode.codeId)
    else if (firstAsset?.kind === 'asset') openAsset(firstAsset.asset.id)
    else if (firstNote?.kind === 'note') openNote(firstNote.noteId)
  }

  const onImportVaultFile = async (file: File | null) => {
    if (!file) return
    try {
      if (isOcsName(file.name)) return await (await import('@/lib/ocs/actions')).openFiles([file])
      const data = JSON.parse(await file.text()) as VaultExport
      const ok = await confirmDialog({
        title: sb.vault.replaceTitle,
        body: sb.vault.replaceBody,
        confirmLabel: sb.vault.replaceConfirm,
        danger: true,
      })
      if (!ok) return
      await importVault(data)
      toast.success(sb.vault.imported)
    } catch (err) {
      toast.error(
        sb.vault.importFailed,
        err instanceof Error ? err.message : sb.vault.unreadable,
      )
    }
  }

  const onExportVault = async () => {
    setExporting(true)
    try {
      await (await import('@/lib/ocs/actions')).downloadProjects()
      const { activityLog } = await import('@/lib/collab/ActivityLogService')
      activityLog.log(activeProjectId, 'export', sb.vault.exported)
    } catch (err) {
      toast.error(sb.vault.exportFailed, err instanceof Error ? err.message : undefined)
    } finally {
      setExporting(false)
    }
  }

  return (
    <SidePanel
      side="left"
      title={t.panel.navigation}
      width={SIDEBAR_WIDTH}
      collapsed={sidebarCollapsed}
      onCollapsedChange={setSidebarCollapsed}
      chrome="none"
    >
      <div data-look="page" className="dh-nav sb flex min-h-0 flex-1 flex-col">
      <div className="flex items-start">
        {/* logo — and the only way back to Home, which is what the product
            mark means everywhere else on the web */}
        <button
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-4 pt-4 pb-3 text-left hover:opacity-80"
          onClick={() => openDashboard()}
          // said with what the button shows, so that speaking it presses it
          aria-label={`${t.dashboard.title} — ${env.appStage} v${env.appVersion}`}
        >
          <LatticeMark height={26} className="flex-none" />
          <div className="min-w-0">
            <LatticeLogotype height={12} />
            {/* Release stage + version: the app is pre-1.0, so say so where the
                user always sees it rather than only in the account menu. */}
            <div className="mt-1 text-[10px] leading-none tracking-wide text-muted">
              <span className="capitalize">{env.appStage}</span> v{env.appVersion}
            </div>
          </div>
        </button>
        {/* docked, this is how the sidebar gets out of the way; as a drawer it
            is redundant with the scrim and the panel's own close, so it goes */}
        {docked && (
          <button
            className="icon-btn mt-3 mr-1.5 h-6 w-6"
            title={t.panel.hide(t.panel.navigation)}
            aria-label={t.panel.hide(t.panel.navigation)}
            aria-expanded
            data-moves="panel-left"
            onClick={() => setSidebarCollapsed(true)}
          >
            <IcChevronLeft size={13} />
          </button>
        )}
      </div>

      {/* project switcher */}
      <ProjectSwitcher />
      {OcsMenu && (
        <Suspense fallback={<div className="mb-2 h-7" />}>
          <OcsMenu inProject />
        </Suspense>
      )}

      {/* search */}
      <div className="px-3 pb-2.5">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">
            <IcSearch size={13} />
          </span>
          <input
            className="field sb-search"
            placeholder={sb.search}
            aria-label={sb.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {/* the other search: every project, every section and every command. The
            top bar folds its own button into a menu at most window widths */}
        <button className="sb-everywhere" onClick={() => setPaletteOpen(true)}>
          <IcSearch size={12} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{sb.searchEverywhere}</span>
          <kbd>{MOD_KEY} K</kbd>
        </button>
      </div>

      {/* file type filters */}
      <div className="flex flex-wrap gap-1 px-3 pb-1">
        {FILTERS.map((key) => (
          <button
            key={key}
            onClick={() => setSidebarFilter(key)}
            aria-pressed={sidebarFilter === key}
            className="sb-chip"
          >
            {sb.filters[key]}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {FolderFiles && !q && show('all') && (
          <Suspense fallback={null}>
            <FolderFiles />
          </Suspense>
        )}

        {/* recents */}
        {recentRows.length > 0 && (
          <>
            <div className="sb-h">
              {sb.recent}
            </div>
            {recentRows.map((r) => (
              <SidebarRow key={`${r.kind}:${r.id}`} kind={r.kind} id={r.id} name={r.title} on={false} onOpen={() => openRecent(r)} />
            ))}
          </>
        )}

        {nothingFound && (
          <p role="status" className="sb-hint pt-3">
            {sb.noMatches(search.trim())}
          </p>
        )}

        {/* boards */}
        <SidebarCategory
          searching={!!q}
          category="boards"
          label={sb.categories.boards}
          items={boardList}
          onCreate={mayCreate ? newBoard : undefined}
          createLabel={sb.create.board}
          mayEditFolders={mayCreate}
          renderItem={(b) => (
            <SidebarRow
              key={b.id}
              kind="board"
              id={b.id}
              name={b.name}
              count={b.nodes.length}
              on={onScreen('board', b.id)}
              dragMime={BOARD_DRAG_MIME}
              onOpen={() => {
                // choosing a board SHOWS it, as the Recent row for it does —
                // selecting it under an open editor changed nothing visible (#764)
                setActiveBoard(b.id)
                // in a split the board is already one of the panes
                if (!useWorkspaceLayoutStore.getState().split) setViewMode('board')
              }}
              remove={
                projectBoards.length > 1
                  ? { action: sb.deleteBoard, title: sb.deleteKindTitle(sb.kinds.board, b.name), body: () => sb.deleteBoardBody, confirm: sb.confirmDeleteBoard, run: () => deleteBoard(b.id) }
                  : undefined
              }
            />
          )}
        />

        {/* documents */}
        {show('docs') && (
          <>
            <SidebarCategory
              searching={!!q}
              category="docs"
              label={sb.categories.documents}
              items={docList}
              emptyHint={sb.empty.documents}
              onCreate={mayCreate ? () => openDoc(createDoc()) : undefined}
              createLabel={sb.create.document}
              mayEditFolders={mayCreate}
              renderItem={(d) => (
                <SidebarRow
                  key={d.id}
                  kind="doc"
                  id={d.id}
                  name={d.title}
                  hint={sb.openDocItem}
                  count={units.words(d.wordCount)}
                  on={onScreen('doc', d.id)}
                  dragMime={DOC_DRAG_MIME}
                  onOpen={() => openDoc(d.id)}
                  remove={{ action: sb.deleteDocument, title: sb.deleteTitle(d.title), body: () => sb.deleteEntityBody, confirm: sb.confirmDeleteDocument, run: () => deleteDoc(d.id) }}
                />
              )}
            />
          </>
        )}

        {/* spreadsheets */}
        {show('sheets') && (
          <SidebarCategory
            searching={!!q}
            category="sheets"
            label={sb.categories.spreadsheets}
            items={sheetList}
            emptyHint={sb.empty.spreadsheets}
            onCreate={mayCreate ? () => openSheet(createSheetDoc()) : undefined}
            createLabel={sb.create.spreadsheet}
            mayEditFolders={mayCreate}
            renderItem={(sh) => (
              <SidebarRow
                key={sh.id}
                kind="sheet"
                id={sh.id}
                name={sh.title}
                hint={sb.openItem}
                count={units.cells(sh.cellCount)}
                on={onScreen('sheet', sh.id)}
                dragMime={SHEET_DRAG_MIME}
                onOpen={() => openSheet(sh.id)}
                remove={{ action: sb.deleteSpreadsheet, title: sb.deleteTitle(sh.title), body: () => sb.deleteEntityBody, confirm: sb.confirmDeleteSpreadsheet, run: () => deleteSheetDoc(sh.id) }}
              />
            )}
          />
        )}

        {/* presentations (Phase 8) */}
        {show('all') && (
          <SidebarCategory
            searching={!!q}
            category="presentations"
            label={sb.categories.presentations}
            items={presentList}
            emptyHint={sb.empty.presentations}
            onCreate={mayCreate ? () => openPresent(createPresentDoc()) : undefined}
            createLabel={sb.create.presentation}
            mayEditFolders={mayCreate}
            renderItem={(p) => (
              <SidebarRow
                key={p.id}
                kind="present"
                id={p.id}
                name={p.title}
                hint={sb.openSlides}
                count={units.slides(p.slideCount)}
                on={onScreen('present', p.id)}
                dragMime={PRESENT_DRAG_MIME}
                onOpen={() => openPresent(p.id)}
                remove={{ action: sb.deletePresentation, title: sb.deleteTitle(p.title), body: () => sb.deleteEntityBody, confirm: sb.confirmDeletePresentation, run: () => deletePresentDoc(p.id) }}
              />
            )}
          />
        )}

        {/* drawings, images, scenes, publications and films */}
        {show('all') && (
          <Suspense fallback={null}>
            <CreativeFiles query={search.trim()} />
          </Suspense>
        )}

        {/* code files */}
        {show('code') && (
          <SidebarCategory
            searching={!!q}
            category="code"
            label={sb.categories.code}
            items={codeList}
            emptyHint={sb.empty.code}
            onCreate={mayCreate ? () => openCode(createCode()) : undefined}
            createLabel={sb.create.code}
            mayEditFolders={mayCreate}
            renderItem={(c) => (
              <SidebarRow
                key={c.id}
                kind="code"
                id={c.id}
                name={`${c.title}.${c.extension}`}
                hint={`${labelForLang(c.language)} · ${sb.openItem}`}
                count={units.lines(c.lineCount)}
                on={onScreen('code', c.id)}
                dragMime={CODE_DRAG_MIME}
                onOpen={() => openCode(c.id)}
                remove={{ action: sb.deleteCode, title: sb.deleteTitle(`${c.title}.${c.extension}`), body: () => sb.deleteEntityBody, confirm: sb.confirmDeleteCode, run: () => deleteCode(c.id) }}
              />
            )}
          />
        )}

        {/* notes */}
        {show('notes') && (
          <SidebarCategory
            searching={!!q}
            category="notes"
            label={sb.categories.notes}
            items={noteList}
            // capture, not filing: no folders here, and the hint says what
            // the section is for rather than reporting an empty query
            flat
            emptyHint={`${t.textEntities.notesEmpty} — ${t.textEntities.notePurpose}`}
            onCreate={mayCreate ? () => openNote(createNote()) : undefined}
            createLabel={t.textEntities.newNote}
            mayEditFolders={mayCreate}
            renderItem={(n) => (
              <SidebarRow
                key={n.id}
                kind="note"
                id={n.id}
                name={n.title}
                hint={sb.openNoteItem}
                on={onScreen('note', n.id)}
                dragMime={NOTE_DRAG_MIME}
                onOpen={() => openNote(n.id)}
                remove={{ action: sb.deleteNote, title: sb.deleteKindTitle(sb.kinds.note, n.title), body: () => sb.deleteEntityBody, confirm: sb.confirmDeleteNote, run: () => deleteNote(n.id) }}
              />
            )}
          />
        )}

        {/* asset library */}
        {show('assets') && (
          <SidebarCategory
            searching={!!q}
            category="assets"
            label={sb.categories.assets}
            items={assetList}
            autoGroups={assetSections}
            emptyHint={sb.empty.assets}
            onCreate={mayCreate ? () => filesInput.current?.click() : undefined}
            createLabel={sb.create.importFiles}
            mayEditFolders={mayCreate}
            renderItem={(a) => (
              <SidebarRow
                key={a.id}
                kind="asset"
                id={a.id}
                name={a.name}
                hint={`${a.originalName} · ${sb.previewItem}`}
                count={formatBytes(a.size)}
                on={onScreen('asset', a.id)}
                dragMime={ASSET_DRAG_MIME}
                onOpen={() => openAsset(a.id)}
                remove={{ action: sb.deleteAsset, title: sb.deleteKindTitle(sb.kinds.asset, a.name), body: () => assetBody(a.id), confirm: sb.confirmDeleteAsset, run: () => deleteAsset(a.id) }}
              />
            )}
          />
        )}
        {show('assets') && mayCreate && (
          <button
            className="btn mt-1.5 w-full"
            onClick={() => filesInput.current?.click()}
            title={sb.importFilesHint}
          >
            <ActionIcon.Import size={13} /> {sb.importFilesButton}
          </button>
        )}
        <input
          ref={filesInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void onImportFiles(e.target.files)
            e.target.value = ''
          }}
        />

        {/* tags */}
        {allTags.length > 0 && show('notes') && (
          <>
            <div className="sb-h">{sb.tags}</div>
            <div className="flex flex-wrap gap-1.5 px-1">
              {allTags.map((t) => (
                <button
                  key={t}
                  onClick={() => setTagFilter(tagFilter === t ? null : t)}
                  aria-pressed={tagFilter === t}
                  className="sb-chip gap-1"
                >
                  <IcTag size={10} />
                  {t}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* what is left — space, AI tokens, credit — always in sight. The placeholder is
          its exact height, so the list above does not jump when it lands. */}
      <div className="sb-foot">
        <Suspense fallback={<div className="h-10" />}>
          <ResourceMeters />
        </Suspense>
        {SidebarMeters && (
          <Suspense fallback={null}>
            <SidebarMeters />
          </Suspense>
        )}
      </div>

      {/* footer: project file export/import */}
      <div className="flex gap-2 px-3 pt-1.5 pb-3">
        <button
          className="btn flex-1"
          disabled={exporting}
          title={sb.vault.exportHint}
          aria-label={sb.vault.exportLabel}
          onClick={() => void onExportVault()}
        >
          <ActionIcon.Export size={13} /> {exporting ? sb.vault.exporting : sb.vault.export}
        </button>
        <button
          className="btn flex-1"
          title={sb.vault.importHint}
          aria-label={sb.vault.importLabel}
          onClick={() => vaultInput.current?.click()}
        >
          <ActionIcon.Import size={13} /> {sb.vault.import}
        </button>
        <input
          ref={vaultInput}
          type="file"
          accept=".ocs,application/json,.json"
          hidden
          onChange={(e) => {
            void onImportVaultFile(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
      </div>
      </div>
    </SidePanel>
  )
}
