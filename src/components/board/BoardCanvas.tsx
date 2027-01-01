import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  MarkerType,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type OnNodeDrag,
  type OnSelectionChangeFunc,
} from '@xyflow/react'
import { useStore, CARD_DEFAULTS } from '@/store/useStore'
import {
  ASSET_DRAG_MIME,
  CODE_DRAG_MIME,
  DOC_DRAG_MIME,
  NOTE_DRAG_MIME,
  PRESENT_DRAG_MIME,
  SHEET_DRAG_MIME,
} from '@/lib/dnd'
import { KIND_CARD_SIZE } from '@/lib/assets/detect'
import { KIND_DEFAULT_COLOR } from '@/components/assetKinds'
import { cardSpecFor, importFiles, reportErrors } from '@/lib/import/ImportService'
import { toVideoEmbed } from '@/lib/media'
import { looksLikeUrl } from '@/lib/web/WebEmbedService'
import { centerOf, sectionAtPoint } from '@/lib/board/sections'
import type { BoardNode } from '@/types/model'
import { presenceService } from '@/lib/collab/PresenceService'
import { commentService } from '@/lib/collab/CommentService'
import { useCollabStore } from '@/lib/collab/collabStore'
import { useBoardTool } from '@/lib/board/boardTool'
import { usePeers, useReadOnly } from '@/lib/collab/useCollab'
import { capabilityAt } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import { BoardPresenceLayer } from '@/components/collab/BoardPresenceLayer'
import { CommentPins } from '@/components/collab/CommentPins'
import { CommentAreas } from '@/components/collab/CommentAreas'
import { onFocusArea } from '@/components/collab/focusArea'
import { toast } from '@/components/ui/Toaster'
import { promptDialog } from '@/components/ui/ConfirmDialog'
import { IcBoard, IcNote, IcSection } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import {
  FileCardNode,
  ImageCardNode,
  LinkCardNode,
  NoteCardNode,
  ThreeDCardNode,
  VideoCardNode,
} from './cards'
import { AssetCardNode } from './AssetCardNode'
import { RichDocCardNode } from './RichDocCardNode'
import { CodeCardNode } from './CodeCardNode'
import { SheetCardNode } from './SheetCardNode'
import { PresentationCardNode } from './PresentationCardNode'
import { SectionNode } from './SectionNode'
import { WebEmbedCardNode } from './WebEmbedCardNode'
import { PhotoCardNode } from './PhotoCardNode'
import { ArtboardCard } from './ArtboardCardLazy'
import { CanvasToolbar } from './CanvasToolbar'
import { BoardMinimap, BoardZoomBar } from './BoardMinimap'
import {
  CARD_INSERTED_EVENT,
  announceCardInserted,
  OPEN_CREATE_MENU_EVENT,
  focusBoardCard,
  type CardInsertedDetail,
} from './boardToolEvents'
import { useShallow } from 'zustand/react/shallow'
import { entityTitle, MOVE_ANNOUNCEMENT, useBoardKeyboard } from './useBoardKeyboard'
import { useBoardUndo } from './useBoardUndo'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { cardAccessibleName, cardTypeNoun, isEditableTarget } from '@/lib/board/keyboardNav'
import { announce, announceSettled } from '@/lib/a11y/announcer'

const nodeTypes = {
  note: NoteCardNode,
  image: ImageCardNode,
  video: VideoCardNode,
  link: LinkCardNode,
  file: FileCardNode,
  embed3d: ThreeDCardNode,
  asset: AssetCardNode,
  richdoc: RichDocCardNode,
  code: CodeCardNode,
  sheet: SheetCardNode,
  presentation: PresentationCardNode,
  section: SectionNode,
  webembed: WebEmbedCardNode,
  photo: PhotoCardNode,
  // 36.27: a drawing's artboard, from the picture Trace writes when it saves —
  // loaded with the first artboard a board shows
  artboard: ArtboardCard,
}

const defaultEdgeOptions = {
  type: 'default',
  markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
}

/**
 * A board with nothing on it (23.6).
 *
 * Case one — *you have not made one yet* — and the best place in the product to
 * spend one sentence teaching, because a card being a reference rather than a
 * copy is the single idea the board turns on and this is the moment the user is
 * looking straight at it.
 *
 * Read-only is the same case with a different next step: an editor's, not
 * yours. It is not "unknowable" — the board is demonstrably empty — so it keeps
 * the same label and drops the actions.
 */
function EmptyBoardState({ readOnly }: { readOnly: boolean }) {
  const { board: words, emptyState } = useI18n()
  const t = emptyState.board
  const addSection = useStore((s) => s.addSection)
  const addCard = useStore((s) => s.addCard)
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-12">
      <div className="pointer-events-auto">
        <EmptyRegion
          kind="none"
          icon={<IcBoard size={26} />}
          title={t.title}
          body={readOnly ? t.readOnly : t.body}
          teach={readOnly ? undefined : t.teach}
          action={
            readOnly
              ? undefined
              : {
                  label: t.action,
                  icon: <IcNote size={13} aria-hidden />,
                  // the button goes away with the empty board: the card it made has the focus
                  onClick: () => announceCardInserted(addCard('note', { x: 0, y: 0 }), cardTypeNoun('note', words)),
                }
          }
          secondary={
            readOnly
              ? undefined
              : {
                  label: t.section,
                  icon: <IcSection size={13} className="mr-1.5 inline" aria-hidden />,
                  onClick: () => addSection({ x: -320, y: -210 }),
                }
          }
        />
      </div>
    </div>
  )
}

function Canvas() {
  const board = useStore((s) => s.boards[s.activeBoardId])
  const theme = useStore((s) => s.theme)
  const onNodesChange = useStore((s) => s.onNodesChange)
  const onEdgesChange = useStore((s) => s.onEdgesChange)
  const onConnect = useStore((s) => s.onConnect)
  const addCard = useStore((s) => s.addCard)
  const addWebEmbedCard = useStore((s) => s.addWebEmbedCard)
  const attachCardToSection = useStore((s) => s.attachCardToSection)
  const detachCardFromSection = useStore((s) => s.detachCardFromSection)
  const commentMode = useCollabStore((s) => s.commentMode)
  const setFocusedThread = useCollabStore((s) => s.setFocusedThread)
  const readOnly = useReadOnly()
  const pointer = useBoardTool((s) => s.tool)
  // the Hand (36.28) moves the view from anywhere, over cards too; comment
  // mode takes the pointer over while it is on, and a board without the
  // toolbar has no way to pick the hand back off, so it keeps the default
  const hand = pointer === 'hand' && !commentMode && !readOnly
  /**
   * The tier is read on its own line, and that is not a style preference:
   * inlining the call into the `&&` below made it a CONDITIONAL hook. A
   * read-only board short-circuits on `!readOnly`, so `useViewportTier` was
   * never reached, every hook after it shifted up one, and React tore the
   * whole canvas down with "change in the order of Hooks" — a blank screen.
   *
   * It survived because nothing reached it: `useMyRole` used to answer
   * `owner` for any project it did not recognise, so `readOnly` was
   * effectively never true here.
   */
  const tier = useViewportTier()
  // pan, zoom, open a card and comment survive every tier; dragging cards
  // around and drawing connections do not below 768px
  const canLayOut = !readOnly && capabilityAt('board', tier) === 'edit'
  const { screenToFlowPosition, fitBounds } = useReactFlow()
  const peers = usePeers()
  const words = useI18n().board

  // Keyboard operability (A11Y-1): the container owns arrow-move / open /
  // delete / link / add; React Flow keeps nodes Tab-focusable but its own
  // key handling is off (disableKeyboardA11y) so nothing double-fires.
  const containerRef = useRef<HTMLDivElement>(null)
  const { onKeyDown, linkSourceId } = useBoardKeyboard({
    containerRef,
    readOnly,
    // `A` opens the toolbar's Create menu (the separate Add-card menu is gone)
    onOpenAddMenu: () => window.dispatchEvent(new Event(OPEN_CREATE_MENU_EVENT)),
  })

  // a card inserted from the toolbar takes focus and is announced (A11Y-1).
  // React Flow mounts the node asynchronously, so retry for a few frames
  // instead of firing once and silently missing it.
  useEffect(() => {
    const onInserted = (e: Event) => {
      const detail = (e as CustomEvent<CardInsertedDetail>).detail
      if (!detail?.id) return
      announce(words.a11y.added(detail.label))
      // Retry until focus is on THIS node: React Flow mounts it asynchronously
      // and then re-renders it once (the new card is inserted selected), which
      // can drop a focus that landed too early.
      // timers rather than rAF: a background/hidden tab never runs rAF, and a
      // card inserted from the command palette should still take focus.
      let tries = 0
      const tryFocus = () => {
        if (focusBoardCard(detail.id)) return
        if (++tries < 10) setTimeout(tryFocus, 40)
      }
      setTimeout(tryFocus, 0)
    }
    window.addEventListener(CARD_INSERTED_EVENT, onInserted)
    return () => window.removeEventListener(CARD_INSERTED_EVENT, onInserted)
  }, [words])

  // undo and redo, from wherever on the page that is not a text of its own:
  // the bar and the inspector act on the board too. Beside another editor, only
  // from the board, because there the same keys are the other one's
  const undoOrRedo = useBoardUndo(board?.id ?? '')
  useEffect(() => {
    if (readOnly) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return
      const key = e.key.toLowerCase()
      const redo = key === 'y' ? !e.shiftKey : key === 'z' && e.shiftKey
      if (!redo && (key !== 'z' || e.shiftKey)) return
      const at = e.target instanceof Element ? e.target : null
      if (isEditableTarget(e.target) || at?.closest('[aria-modal="true"]')) return
      if (useWorkspaceLayoutStore.getState().split && !containerRef.current?.contains(at)) return
      e.preventDefault()
      undoOrRedo(redo ? 'redo' : 'undo')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undoOrRedo, readOnly])

  // one authoritative drag at a time: a node a peer is actively dragging
  // cannot be grabbed here until they release it
  const peerDraggedIds = useMemo(() => {
    const ids = new Set<string>()
    for (const p of peers) {
      if (p.dragging?.boardId !== board?.id) continue
      for (const id of Object.keys(p.dragging.nodes)) ids.add(id)
    }
    return ids
  }, [peers, board?.id])

  // the title is the file's, not the card's: every note on the board was read out as "note card"
  const titles = useStore(useShallow((s) => (board?.nodes ?? []).map((n) => entityTitle(n, s))))
  const renderNodes = useMemo(() => {
    return (board?.nodes ?? []).map((n, i) => ({
      ...n,
      // one authoritative drag at a time (a peer is dragging this node)
      draggable: peerDraggedIds.has(n.id) ? false : n.draggable,
      // accessible name for screen readers (rich title announced on focus)
      ariaLabel: cardAccessibleName(n, titles[i], words),
      // highlight the source card while a keyboard link is being drawn
      className: n.id === linkSourceId ? 'is-link-source' : undefined,
    }))
  }, [board?.nodes, titles, peerDraggedIds, linkSourceId, words])

  /** Cards dropped on a section join it; dragged out, they leave it. */
  const onNodeDragStop = useCallback<OnNodeDrag<BoardNode>>(
    (_e, node, dragged) => {
      const nodes = useStore.getState().boards[useStore.getState().activeBoardId].nodes
      for (const n of dragged) {
        if (n.type === 'section') continue
        const current = nodes.find((x) => x.id === n.id)
        if (!current) continue
        const hit = sectionAtPoint(nodes, centerOf(current, nodes))
        if (hit && hit.id !== current.parentId) attachCardToSection(current.id, hit.id)
        else if (!hit && current.parentId) detachCardFromSection(current.id)
      }
      // The mirror of the keyboard flood (33.16): a pointer drag used to
      // announce nothing at all. The correct behaviour is the same for both —
      // the settled position, once.
      const moved = nodes.find((x) => x.id === node.id) ?? node
      announceSettled(
        words.a11y.movedTo(
          cardTypeNoun(moved.data.type, words),
          Math.round(moved.position.x),
          Math.round(moved.position.y),
        ),
        MOVE_ANNOUNCEMENT,
      )
    },
    [attachCardToSection, detachCardFromSection, words],
  )

  /** Live selection outlines for peers. */
  const onSelectionChange = useCallback<OnSelectionChangeFunc>(({ nodes }) => {
    presenceService.setSelection(nodes.map((n) => n.id))
  }, [])

  // paste a URL anywhere on the board → web embed card
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target)) return
      const text = e.clipboardData?.getData('text') ?? ''
      if (!looksLikeUrl(text)) return
      e.preventDefault()
      if (readOnly) {
        toast.warning(words.readOnly.title, words.readOnly.body)
        return
      }
      const base = screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      })
      const res = addWebEmbedCard(text, {
        x: base.x - CARD_DEFAULTS.webembed.w / 2,
        y: base.y - CARD_DEFAULTS.webembed.h / 2,
      })
      if (!res.cardId) toast.error(words.embed.failed, res.reason)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addWebEmbedCard, screenToFlowPosition, readOnly, words])

  // "zoom to area" requests from the comments panel
  useEffect(() => {
    return onFocusArea((threadId) => {
      const projectId = useStore.getState().activeProjectId
      const thread = useCollabStore
        .getState()
        .comments[projectId]?.find((t) => t.id === threadId)
      const area = thread?.area
      if (!area || area.boardId !== board.id) return
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      void fitBounds(
        { x: area.x, y: area.y, width: area.width, height: area.height },
        { padding: 0.6, duration: reduceMotion ? 0 : 350 },
      )
      setFocusedThread(threadId)
    })
  }, [board.id, fitBounds, setFocusedThread])

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      if (readOnly) {
        toast.warning(words.readOnly.title, words.readOnly.body)
        return
      }
      const base = screenToFlowPosition({ x: e.clientX, y: e.clientY })

      const noteId = e.dataTransfer.getData(NOTE_DRAG_MIME)
      if (noteId) {
        addCard('note', base, { noteId })
        return
      }

      const assetId = e.dataTransfer.getData(ASSET_DRAG_MIME)
      if (assetId) {
        const asset = useStore.getState().assets[assetId]
        if (asset) {
          addCard(
            'asset',
            base,
            { assetId, color: KIND_DEFAULT_COLOR[asset.kind] },
            KIND_CARD_SIZE[asset.kind],
          )
        }
        return
      }

      const docId = e.dataTransfer.getData(DOC_DRAG_MIME)
      if (docId) {
        if (useStore.getState().docs[docId]) {
          addCard(
            'richdoc',
            base,
            { docId, mode: 'compact', color: 'blue' },
            { w: CARD_DEFAULTS.richdoc.w, h: CARD_DEFAULTS.richdoc.h },
          )
        }
        return
      }

      const codeId = e.dataTransfer.getData(CODE_DRAG_MIME)
      if (codeId) {
        if (useStore.getState().codeDocs[codeId]) {
          addCard(
            'code',
            base,
            { codeId, mode: 'compact', color: 'purple' },
            { w: CARD_DEFAULTS.code.w, h: CARD_DEFAULTS.code.h },
          )
        }
        return
      }

      const sheetId = e.dataTransfer.getData(SHEET_DRAG_MIME)
      if (sheetId) {
        if (useStore.getState().sheetDocs[sheetId]) {
          addCard(
            'sheet',
            base,
            { sheetId, mode: 'compact', color: 'green' },
            { w: CARD_DEFAULTS.sheet.w, h: CARD_DEFAULTS.sheet.h },
          )
        }
        return
      }

      const presentId = e.dataTransfer.getData(PRESENT_DRAG_MIME)
      if (presentId) {
        if (useStore.getState().presentDocs[presentId]) {
          addCard(
            'presentation',
            base,
            { presentId, mode: 'compact', color: 'orange' },
            { w: CARD_DEFAULTS.presentation.w, h: CARD_DEFAULTS.presentation.h },
          )
        }
        return
      }

      const files = Array.from(e.dataTransfer.files)
      if (files.length) {
        const outcomes = await importFiles(files)
        reportErrors(outcomes)
        let offset = 0
        for (const outcome of outcomes) {
          const spec = cardSpecFor(outcome)
          if (!spec) continue
          addCard(
            spec.type,
            { x: base.x + offset, y: base.y + offset },
            spec.data,
            spec.size,
          )
          offset += 32
        }
        return
      }

      const uri =
        e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
      if (uri && /^https?:\/\//.test(uri.trim())) {
        const url = uri.trim().split('\n')[0]
        if (toVideoEmbed(url)) addCard('video', base, { url })
        else if (/\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i.test(url))
          addCard('image', base, { src: url })
        else {
          const res = addWebEmbedCard(url, base)
          if (!res.cardId) toast.error(words.embed.failed, res.reason)
        }
      }
    },
    [addCard, addWebEmbedCard, screenToFlowPosition, readOnly, words],
  )

  return (
    <div
      ref={containerRef}
      role="application"
      aria-label={words.canvas}
      aria-describedby="board-kbd-help"
      tabIndex={-1}
      className={`relative h-full min-w-0 flex-1 outline-none ${commentMode ? 'cursor-crosshair' : ''} ${hand ? 'board-hand' : ''}`}
      onKeyDown={onKeyDown}
      onDrop={(e) => void onDrop(e)}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy'
      }}
      onPointerMove={(e) => {
        const p = screenToFlowPosition({ x: e.clientX, y: e.clientY })
        presenceService.setCursor(board.id, p.x, p.y)
      }}
      onPointerLeave={() => presenceService.clearCursor()}
    >
      <p id="board-kbd-help" className="sr-only">
        {words.keyboardHelp}
      </p>
      <ReactFlow
        aria-label={board.name}
        nodes={renderNodes}
        edges={board.edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={onNodeDragStop}
        onSelectionChange={onSelectionChange}
        colorMode={theme}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.1}
        maxZoom={4}
        connectionMode={ConnectionMode.Loose}
        defaultEdgeOptions={defaultEdgeOptions}
        // Two different reasons not to edit, deliberately kept apart: a role
        // that cannot write, and a viewport where laying a board out is not a
        // job anyone is doing (12.5). Both stop the same three interactions;
        // only the first has anything to say about permissions, so the copy
        // elsewhere still keys off `readOnly` alone.
        nodesDraggable={canLayOut}
        nodesConnectable={canLayOut}
        edgesReconnectable={canLayOut}
        // keyboard delete + arrow-move are owned by useBoardKeyboard (guarded
        // against editor focus, with live announcements); React Flow's own
        // key handling is disabled so nothing double-fires. Nodes stay
        // Tab-focusable (nodesFocusable defaults true).
        deleteKeyCode={null}
        disableKeyboardA11y
        // the hand selects nothing, so Shift and a drag pans with it too
        selectionKeyCode={hand ? null : 'Shift'}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
        {/* 37.13: the zoom bar over the minimap, bottom right, as the owner's
            frames draw them — the CanvasToolbar keeps clear of its column
            (every React Flow panel shares z-index 5) */}
        <Panel position="bottom-right" className="flex flex-col items-end gap-2">
          <BoardZoomBar />
          <BoardMinimap label={words.minimap} />
        </Panel>
        {!readOnly && (
          <Panel position="bottom-center">
            <CanvasToolbar />
          </Panel>
        )}
        <BoardPresenceLayer boardId={board.id} />
        <CommentPins boardId={board.id} />
        <CommentAreas boardId={board.id} />
      </ReactFlow>
      {board.nodes.length === 0 && <EmptyBoardState readOnly={readOnly} />}
      {linkSourceId && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-accent/40 bg-accent/15 px-3 py-1 text-[11px] font-medium text-accent">
          {words.linkingHint}
        </div>
      )}
      {commentMode && <CommentDrawOverlay boardId={board.id} />}
      {commentMode && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-accent/40 bg-accent/15 px-3 py-1 text-[11px] font-medium text-accent">
          {words.commentHint}
        </div>
      )}
    </div>
  )
}

/**
 * Comment drawing overlay (Phase 8). While comment mode is active it
 * captures the pointer: a plain click drops a point pin, click-and-drag
 * draws a translucent rectangle that becomes an area comment on release.
 * Escape (handled by BoardCanvas) cancels; cancelling the composer
 * removes the temporary rectangle.
 */
function CommentDrawOverlay({ boardId }: { boardId: string }) {
  const { screenToFlowPosition } = useReactFlow()
  const words = useI18n().board
  const setCommentMode = useCollabStore((s) => s.setCommentMode)
  const setPanel = useCollabStore((s) => s.setPanel)
  const setFocusedThread = useCollabStore((s) => s.setFocusedThread)
  const containerRef = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<{
    sx: number
    sy: number
    cx: number
    cy: number
  } | null>(null)
  const busy = useRef(false)
  /** The pointer that owns the current draft; null when none does (33.15). */
  const drawingPointer = useRef<number | null>(null)

  const finish = async (sx: number, sy: number, cx: number, cy: number) => {
    if (busy.current) return
    busy.current = true
    try {
      const projectId = useStore.getState().activeProjectId
      const isClick = Math.hypot(cx - sx, cy - sy) < 6
      const body = await promptDialog({
        title: isClick ? words.comment.spotTitle : words.comment.areaTitle,
        label: words.comment.label,
        placeholder: words.comment.placeholder,
        confirmLabel: words.comment.confirm,
      })
      setDraft(null)
      setCommentMode(false)
      if (!body?.trim()) return // cancel removes the temporary area
      let thread = null
      if (isClick) {
        const pos = screenToFlowPosition({ x: sx, y: sy })
        thread = commentService.add(projectId, 'board', boardId, body, {
          boardId,
          x: pos.x,
          y: pos.y,
        })
      } else {
        const a = screenToFlowPosition({
          x: Math.min(sx, cx),
          y: Math.min(sy, cy),
        })
        const b = screenToFlowPosition({
          x: Math.max(sx, cx),
          y: Math.max(sy, cy),
        })
        thread = commentService.addArea(
          projectId,
          boardId,
          { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y },
          body,
        )
      }
      if (thread) {
        setPanel('comments')
        setFocusedThread(thread.id)
      }
    } finally {
      busy.current = false
    }
  }

  const bounds = containerRef.current?.getBoundingClientRect()
  const rect =
    draft && bounds
      ? {
          left: Math.min(draft.sx, draft.cx) - bounds.left,
          top: Math.min(draft.sy, draft.cy) - bounds.top,
          width: Math.abs(draft.cx - draft.sx),
          height: Math.abs(draft.cy - draft.sy),
        }
      : null

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-10 cursor-crosshair"
      role="application"
      aria-label={words.comment.layer}
      // The browser must not also pan/zoom the page under a drag we are
      // interpreting; ProjectCard.tsx is the existing precedent for saying so
      // explicitly rather than relying on the default.
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        if (busy.current) return
        // A drag surface on a pannable, zoomable canvas needs a multi-pointer
        // rule (33.15). Without one, a two-finger pinch opened a draft on the
        // first finger, moved its origin to the second, and committed a
        // comment on the first release — from a gesture that meant "zoom".
        if (drawingPointer.current !== null) {
          // A second finger is down: this was a pinch, not a drag.
          setDraft(null)
          drawingPointer.current = null
          return
        }
        // Not the primary pointer, or not the left button: not a drawing
        // gesture either. Right- and middle-click used to start a draft too.
        if (!e.isPrimary || e.button !== 0) return
        drawingPointer.current = e.pointerId
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // capture is an optimization; drawing works without it
        }
        setDraft({ sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY })
      }}
      onPointerMove={(e) => {
        if (!draft || busy.current || e.pointerId !== drawingPointer.current) return
        setDraft({ ...draft, cx: e.clientX, cy: e.clientY })
      }}
      onPointerUp={(e) => {
        if (e.pointerId !== drawingPointer.current) return
        drawingPointer.current = null
        if (!draft || busy.current) return
        void finish(draft.sx, draft.sy, e.clientX, e.clientY)
      }}
      // A cancelled pointer (the browser took the gesture over) is not a
      // comment either.
      onPointerCancel={(e) => {
        if (e.pointerId !== drawingPointer.current) return
        drawingPointer.current = null
        setDraft(null)
      }}
    >
      {rect && rect.width + rect.height > 4 && (
        <div
          className="comment-area-draft"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
          aria-hidden
        />
      )}
    </div>
  )
}

export function BoardCanvas() {
  const setCommentMode = useCollabStore((s) => s.setCommentMode)
  const setPointer = useBoardTool((s) => s.setTool)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCommentMode(false)
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !isEditableTarget(e.target)
      // C activates the comment tool (click = pin, drag = area)
      if ((e.key === 'c' || e.key === 'C') && plain) {
        setCommentMode(true)
      }
      // V and H pick the pointer (36.28), as in Figma: select, or the hand
      // that moves the view from anywhere. Either leaves comment mode.
      if ((e.key === 'v' || e.key === 'V' || e.key === 'h' || e.key === 'H') && plain) {
        setPointer(e.key === 'v' || e.key === 'V' ? 'select' : 'hand')
        setCommentMode(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setCommentMode, setPointer])
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  )
}
