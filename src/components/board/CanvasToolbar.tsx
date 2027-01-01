import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import type { CardType } from '@/types/model'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { cardSpecFor, importFiles, reportErrors } from '@/lib/import/ImportService'
import { useCollabStore } from '@/lib/collab/collabStore'
import { useCan } from '@/lib/collab/useCollab'
import { useBoardTool } from '@/lib/board/boardTool'
import { cardTypeNoun } from '@/lib/board/keyboardNav'
import { useCanRedo, useCanUndo } from '@/lib/board/history'
import { TOOLBAR_MODES, useToolbarMode, type ToolbarMode } from '@/lib/board/toolbarMode'
import { toast } from '@/components/ui/Toaster'
import { promptDialog } from '@/components/ui/ConfirmDialog'
import { useI18n } from '@/lib/i18n'
import {
  ToolbarFamily,
  ToolbarGroup,
  ToolbarOverflow,
  ToolbarRoot,
  useToolbarOverflow,
  type ToolbarMenuItem,
} from '@/components/ui/toolbar'
import {
  IcBoardCodeBlock,
  IcBoardDocument,
  IcBoardLink,
  IcBoardModel3d,
  IcBoardNote,
  IcBoardPhotoScene,
  IcBoardPresentation,
  IcBoardSectionNew,
  IcBoardSpreadsheet,
  IcBoardToolsReferences,
  IcBoardTraceArtboard,
  IcBoardWebEmbed,
} from '@/components/lattice-glyphs/board'
import {
  IcCommonCommandSearch,
  IcCommonCommentAdd,
  IcCommonCommentThreads,
  IcCommonFileImport,
  IcCommonMoreCommands,
  IcCommonPan,
  IcCommonRedo,
  IcCommonSelect,
  IcCommonUndo,
  IcCommonVersionHistory,
} from '@/components/lattice-glyphs/common'
import { IcAiComfyOpen, IcAiJobsActive, IcAiStorageSpaceConnections, IcAiToolsAiText } from '@/components/lattice-glyphs/ai'
import { IcDocumentToolsInsert, IcDocumentToolsText } from '@/components/lattice-glyphs/document'
import { useBoardUndo } from './useBoardUndo'
import { announceCardInserted, OPEN_CREATE_MENU_EVENT } from './boardToolEvents'
import { BOTTOM_BAR_INSET_PX } from '@/lib/layout/boardChrome'
import { ModeSelector } from './toolbar/ModeSelector'
import { MorphGroup } from './toolbar/MorphGroup'

// the artboard picker (36.27) and the snapshot library behind it load when an
// artboard is placed, not with the bar
const ArtboardPicker = lazy(() => import('./ArtboardPicker').then((m) => ({ default: m.ArtboardPicker })))

const g = (Glyph: (p: { size?: number }) => React.ReactNode) => <Glyph size={16} />

/** One tool of the mode in force: how it is drawn, and what it is once it has folded. */
interface BarTool {
  key: string
  control: React.ReactNode
  items: ToolbarMenuItem[]
}

/**
 * The tools of the mode in force, as many as the room allows and the rest in a
 * menu — so that the selector after them is always on screen, whatever the
 * inspector leaves of the pane.
 *
 * Mounted once per mode (`key`), because what the overflow remembers is the
 * width of each tool, and another mode's tools are other tools.
 */
function BarTools({ tools, label, rootRef, paneRef }: { tools: BarTool[]; label: string; rootRef: React.RefObject<HTMLElement | null>; paneRef: React.RefObject<HTMLElement | null> }) {
  // The bar folds against the room it may actually have, not against the pane
  // (22.9): what the minimap leaves of it — see `lib/layout/boardChrome`. The 40
  // is the overflow button and the space before it.
  const visible = useToolbarOverflow(rootRef, tools.length, 40, paneRef, BOTTOM_BAR_INSET_PX)
  const folded = tools.slice(visible)
  return (
    <>
      {tools.slice(0, visible).map((tool) => (
        <span key={tool.key} className="flex flex-none items-center" data-toolbar-item data-bar-tool={tool.key}>
          {tool.control}
        </span>
      ))}
      {folded.length > 0 && <ToolbarOverflow label={label} items={folded.flatMap((tool) => tool.items)} density="compact" />}
    </>
  )
}

/**
 * The board's bar, as the frames' "Lattice Toolbar" draws it: one 48 px pill
 * of 32 px controls in four parts — the tools every mode has (selection,
 * comments, import), the tools of the mode in force, the quick actions, and the
 * selector of the modes. The selector changes the second part in place, with
 * the bar growing or shortening around it, and nothing is navigated: the board
 * stays where it is (the frames: "Mode cambia la famiglia di strumenti senza
 * navigare fuori dal contenuto attivo").
 *
 * **Every tool here works.** The frames draw more than the board can do; those
 * were drawn too, off and marked "Coming soon", until half the bar was off and
 * nobody could tell which half. A tool joins the bar with its function. Names
 * and shortcuts are in the tooltips and the accessible names; a tool that is
 * its menu opens it on a click, one with a chevron runs the tool last used and
 * opens the rest from the chevron (36.28).
 */
export function CanvasToolbar() {
  const t = useI18n()
  const b = t.toolbar.board
  const bar = t.toolbar.bar
  const { screenToFlowPosition } = useReactFlow()
  const addCard = useStore((s) => s.addCard)
  const addSection = useStore((s) => s.addSection)
  const addWebEmbedCard = useStore((s) => s.addWebEmbedCard)
  const commentMode = useCollabStore((s) => s.commentMode)
  const setCommentMode = useCollabStore((s) => s.setCommentMode)
  const mayComment = useCan('comments.add')
  const pointer = useBoardTool((s) => s.tool)
  const setPointer = useBoardTool((s) => s.setTool)
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen)
  const mode = useToolbarMode((s) => s.mode)
  const setMode = useToolbarMode((s) => s.setMode)
  const setAiPanelOpen = useUiStore((s) => s.setAiPanelOpen)
  const setAiQueueOpen = useUiStore((s) => s.setAiQueueOpen)
  const setViewMode = useStore((s) => s.setViewMode)
  const setPanel = useCollabStore((s) => s.setPanel)
  const words = t.board
  const boardId = useStore((s) => s.activeBoardId)
  const canUndo = useCanUndo(boardId)
  const canRedo = useCanRedo(boardId)
  const undoOrRedo = useBoardUndo(boardId)
  const importInput = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)
  const pillRef = useRef<HTMLDivElement>(null)
  /**
   * The room the bar actually has is the canvas pane's, not its own: the pill
   * is `w-max` inside a shrink-to-fit React Flow panel, so measuring it
   * against itself would find that everything always fits. The pane is not a
   * React child of this component, so it is reached the only way it can be.
   *
   * In a layout effect: `BarTools` measures in an effect of its own, and a
   * child's effects run before its parent's. Set in a plain one, the pane came
   * too late, the bar was measured against itself and stayed folded.
   */
  const paneRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    paneRef.current = pillRef.current?.closest<HTMLElement>('.react-flow') ?? null
  }, [])

  const centerPos = () => {
    const p = screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    // slight jitter so repeated inserts don't stack perfectly
    return { x: p.x - 150 + Math.random() * 40, y: p.y - 100 + Math.random() * 40 }
  }

  /** Insert and hand the new card to the canvas so it can focus + announce it. */
  const inserted = (id: string, type: CardType) => {
    if (id) announceCardInserted(id, cardTypeNoun(type, words))
    return id
  }

  const insert = (type: CardType) => inserted(addCard(type, centerPos()), type)

  /** All file pickers route through the universal ImportService. */
  const importAndPlace = async (list: FileList | null) => {
    const outcomes = await importFiles(Array.from(list ?? []))
    reportErrors(outcomes)
    for (const outcome of outcomes) {
      const spec = cardSpecFor(outcome)
      if (spec) addCard(spec.type, centerPos(), spec.data, spec.size)
    }
  }

  /**
   * A row of a menu. Its tooltip is "Add <thing>", localised in one place —
   * except where the tooltip has to do real work: Note and Document are both
   * text, so each also says what it is FOR.
   */
  const item = (
    id: string,
    label: string,
    icon: React.ReactNode,
    run: () => void,
    extra: Partial<ToolbarMenuItem> = {},
  ): ToolbarMenuItem => ({ id, label, description: b.addTool(label), icon, run, ...extra })

  const promptWebEmbed = () => {
    void promptDialog({
      title: words.embed.title,
      body: words.embed.body,
      label: words.embed.label,
      placeholder: 'https://…',
      confirmLabel: words.embed.confirm,
    }).then((url) => {
      if (!url) return
      const res = addWebEmbedCard(url, centerPos())
      if (!res.cardId) toast.error(words.embed.failed, res.reason)
      else inserted(res.cardId, 'webembed')
    })
  }

  /* ---------------------------------------------------------- common tools */

  // The pointer: the board as it always was, or the hand that moves the view
  // from anywhere (36.28). Picking either leaves comment mode, as Figma's
  // move tool leaves its comment tool.
  const pointerItems: ToolbarMenuItem[] = [
    item(
      'select',
      b.select,
      g(IcCommonSelect),
      () => {
        setPointer('select')
        setCommentMode(false)
      },
      { description: b.selectTip, shortcut: 'V' },
    ),
    item(
      'hand',
      b.hand,
      g(IcCommonPan),
      () => {
        setPointer('hand')
        setCommentMode(false)
      },
      { description: b.handTip, shortcut: 'H' },
    ),
  ]

  const commentItems: ToolbarMenuItem[] = [
    item('comment', bar.addComment, g(IcCommonCommentAdd), () => setCommentMode(!commentMode), {
      description: b.commentTip,
      shortcut: 'C',
    }),
    item('threads', bar.discussions, g(IcCommonCommentThreads), () => setPanel('comments'), { description: bar.discussions }),
  ]

  const importItem = item('import', bar.importFiles, g(IcCommonFileImport), () => importInput.current?.click(), {
    description: `${bar.importFiles}\n${b.import}`,
  })

  /* ----------------------------------------------------------- board tools */

  const sectionItem = item('section', bar.newSection, g(IcBoardSectionNew), () => inserted(addSection(centerPos()), 'section'), {
    description: b.sectionTip,
  })

  // Creation — document entities that can really be created from the board
  const createItems: ToolbarMenuItem[] = [
    item('note', b.note, g(IcBoardNote), () => insert('note'), {
      description: `${b.addTool(b.note)}\n${t.textEntities.notePurpose}`,
    }),
    item('richdoc', b.document, g(IcBoardDocument), () => createDocument(), {
      description: `${b.addTool(b.document)}\n${t.textEntities.documentPurpose}`,
    }),
    item('sheet', b.spreadsheet, g(IcBoardSpreadsheet), () => {
      const sheetId = useStore.getState().createSheetDoc()
      inserted(addCard('sheet', centerPos(), { sheetId, mode: 'compact', color: 'green' }), 'sheet')
    }),
    item('presentation', b.presentation, g(IcBoardPresentation), () => {
      const presentId = useStore.getState().createPresentDoc()
      inserted(addCard('presentation', centerPos(), { presentId, mode: 'compact', color: 'orange' }), 'presentation')
    }),
    item('code', b.code, g(IcBoardCodeBlock), () => {
      const codeId = useStore.getState().createCode()
      inserted(addCard('code', centerPos(), { codeId, mode: 'compact', color: 'purple' }), 'code')
    }),
  ]

  function createDocument() {
    const docId = useStore.getState().createDoc()
    inserted(addCard('richdoc', centerPos(), { docId, mode: 'compact', color: 'blue' }), 'richdoc')
  }

  // The quick document (the frames' "quick.document"): the Document of the Create menu, on the bar itself
  const quickDocumentItem = item('quickDocument', bar.quickDocument, g(IcBoardDocument), createDocument, {
    description: `${b.addTool(b.document)}\n${t.textEntities.documentPurpose}`,
  })

  // What the board points at rather than holds: links, pages, and the creative suite's work (36.27)
  const referenceItems: ToolbarMenuItem[] = [
    item('link', bar.link, g(IcBoardLink), () => insert('link')),
    item('web', bar.webPage, g(IcBoardWebEmbed), promptWebEmbed),
    item('artboard', bar.traceArtboard, g(IcBoardTraceArtboard), () => setPicking(true), {
      description: `${t.media.fromDrawing}\n${t.media.pickHint}`,
      separatorBefore: true,
    }),
    item('model3d', bar.model3d, g(IcBoardModel3d), () => insert('embed3d')),
    item('photo', bar.photoScene, g(IcBoardPhotoScene), () => insert('photo')),
  ]

  /** A tool that is one action. */
  const one = (key: string, tool: ToolbarMenuItem): BarTool => ({
    key,
    control: <ToolbarFamily id={`board.${key}`} items={[tool]} menuLabel={tool.label} />,
    items: [tool],
  })
  /** A tool that is its menu. */
  const menu = (key: string, icon: React.ReactNode, label: string, items: ToolbarMenuItem[], chevron = false): BarTool => ({
    key,
    control: <ToolbarFamily id={`board.${key}`} items={items} menuOnly chevron={chevron} trigger={{ icon, label }} menuLabel={chevron ? bar.openTools(label) : label} />,
    items,
  })
  const created = (id: string) => createItems.find((c) => c.id === id)!

  /**
   * Each mode's tools in fold order: what leaves first is last in its list
   * (12.4). On the board, references fold first — links, pages, 3D and photos
   * can also arrive by dropping a file on the canvas; Create folds next — it is
   * also the `A` shortcut; the quick document and Sections stay longest, the
   * cheapest controls on the bar. What a folded tool becomes: **its items,
   * flattened into the menu**.
   */
  const tools: Record<ToolbarMode, BarTool[]> = {
    board: [
      one('section', sectionItem),
      {
        key: 'create',
        control: (
          // also the target of the board's `A` shortcut
          <ToolbarFamily
            id="board.create"
            items={createItems}
            menuLabel={b.openCardTools}
            defaultItemId="note"
            openOnEvent={OPEN_CREATE_MENU_EVENT}
          />
        ),
        items: createItems,
      },
      one('quickDocument', quickDocumentItem),
      menu('references', g(IcBoardToolsReferences), bar.references, referenceItems),
    ],
    document: [
      menu('write', g(IcDocumentToolsText), bar.write, [created('note'), created('richdoc')], true),
      menu('insert', g(IcDocumentToolsInsert), bar.insert, [created('sheet'), created('presentation'), created('code')], true),
    ],
    ai: [
      one('aiActions', item('aiActions', bar.aiActions, g(IcAiToolsAiText), () => setAiPanelOpen(true), { description: bar.aiActions })),
      one('queue', item('queue', bar.queue, g(IcAiJobsActive), () => setAiQueueOpen(true), { description: bar.queue })),
      one('comfy', item('comfy', bar.comfy, g(IcAiComfyOpen), () => setViewMode('comfy'), { description: bar.comfy })),
      one('storage', item('storage', bar.storage, g(IcAiStorageSpaceConnections), () => setViewMode('storage'), { description: bar.storage })),
    ],
  }

  const undoItem = item('undo', bar.undo, g(IcCommonUndo), () => undoOrRedo('undo'), { description: bar.undo, shortcut: 'Ctrl+Z' })
  const redoItem = item('redo', bar.redo, g(IcCommonRedo), () => undoOrRedo('redo'), { description: bar.redo, shortcut: 'Ctrl+Shift+Z' })
  const quickMenu: ToolbarMenuItem[] = [
    item('versions', bar.versions, g(IcCommonVersionHistory), () => setPanel('versions'), { description: bar.versions }),
    item('find', bar.findCommand, g(IcCommonCommandSearch), () => setPaletteOpen(true), {
      description: bar.findCommand,
      shortcut: 'Ctrl+K',
    }),
  ]

  return (
    <div ref={pillRef} data-bar-mode={mode}>
      <ToolbarRoot
        label={b.label}
        // w-max: the pill sizes to its tools. React Flow's centred panel is
        // shrink-to-fit and would otherwise cap the bar below its content.
        // h-12: 48 px with its border, gap-3: 12 px between the parts, as the
        // frames have them.
        className="h-12 w-max gap-3 rounded-xl border border-bord bg-panel px-2 shadow-lg"
      >
        <ToolbarGroup label={t.toolbar.groups.select} className="gap-2">
          <ToolbarFamily
            id="board.pointer"
            items={pointerItems}
            menuLabel={b.openPointerTools}
            currentId={pointer}
            // the pointer is the active tool unless comment mode has taken over
            pressed={!commentMode}
          />
          {mayComment && (
            <ToolbarFamily
              id="board.comment"
              items={commentItems}
              menuOnly
              trigger={{ icon: g(IcCommonCommentAdd), label: b.comment, description: b.commentTip, shortcut: 'C' }}
              menuLabel={bar.comments}
              pressed={commentMode}
            />
          )}
          <ToolbarFamily id="board.import" items={[importItem]} menuLabel={bar.importFiles} />
        </ToolbarGroup>

        <MorphGroup mode={mode} order={TOOLBAR_MODES.indexOf(mode)}>
          <ToolbarGroup label={mode === 'board' ? t.toolbar.groups.create : bar.mode[mode]} className="gap-2">
            <BarTools key={mode} tools={tools[mode]} label={b.moreTools} rootRef={pillRef} paneRef={paneRef} />
          </ToolbarGroup>
        </MorphGroup>

        <ToolbarGroup label={bar.quick} className="gap-0">
          {/* off and not disabled: the last undo must not drop the focus it was pressed with */}
          <ToolbarFamily id="board.undo" items={[undoItem]} menuLabel={bar.undo} disabled={!canUndo} disabledReason={words.a11y.nothingToUndo} />
          <ToolbarFamily id="board.redo" items={[redoItem]} menuLabel={bar.redo} disabled={!canRedo} disabledReason={words.a11y.nothingToRedo} />
          <ToolbarFamily
            id="board.more"
            items={quickMenu}
            menuOnly
            trigger={{ icon: g(IcCommonMoreCommands), label: bar.moreActions }}
            menuLabel={bar.moreActions}
          />
        </ToolbarGroup>

        <ModeSelector
          modes={TOOLBAR_MODES}
          mode={mode}
          label={bar.modes}
          names={{ board: bar.modeLabel(bar.mode.board), document: bar.modeLabel(bar.mode.document), ai: bar.modeLabel(bar.mode.ai) }}
          onChange={setMode}
        />

        {picking ? (
          <Suspense fallback={null}>
            <ArtboardPicker
              onClose={() => setPicking(false)}
              onPick={(shot) => {
                // the card takes the artboard's proportions, at a size a board reads
                const width = 360
                const height = Math.max(120, Math.round((width * shot.height) / Math.max(1, shot.width)) + 30)
                inserted(addCard('artboard', centerPos(), { creativeDocumentId: shot.documentId, partId: shot.partId, title: shot.name }, { w: width, h: height }), 'artboard')
                setPicking(false)
              }}
            />
          </Suspense>
        ) : null}
        <input
          ref={importInput}
          data-import-input
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void importAndPlace(e.target.files)
            e.target.value = ''
          }}
        />
      </ToolbarRoot>
    </div>
  )
}
