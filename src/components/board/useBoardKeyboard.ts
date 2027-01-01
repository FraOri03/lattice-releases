import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { announce, announceSettled, cancelSettled } from '@/lib/a11y/announcer'
import { useI18n } from '@/lib/i18n'
import type { Catalog } from '@/lib/i18n'
import {
  cardAccessibleName,
  cardTypeNoun,
  isEditableTarget,
  resolveBoardKey,
} from '@/lib/board/keyboardNav'
import type { BoardNode } from '@/types/model'

/** The live-region stream a held arrow key writes into (33.16). */
export const MOVE_ANNOUNCEMENT = 'board-move'

/**
 * Board keyboard controller (A11Y-1). React Flow keeps nodes Tab-focusable
 * but its own key handling is turned off (`disableKeyboardA11y`), so this
 * hook fully owns arrow-move / open / delete / link / add from a single
 * container-level handler. All decision logic lives in the pure
 * `keyboardNav` module; here we translate actions into store mutations,
 * focus moves and live-region announcements.
 */

function nodeById(id: string): BoardNode | undefined {
  const s = useStore.getState()
  return s.boards[s.activeBoardId]?.nodes.find((n) => n.id === id)
}

/** Resolve a card's entity title from the vault (for rich announcements). */
export function entityTitle(node: BoardNode, s = useStore.getState()): string | undefined {
  const d = node.data
  if (d.noteId) return s.notes[d.noteId]?.title
  if (d.docId) return s.docs[d.docId]?.title
  if (d.codeId) return s.codeDocs[d.codeId]?.title
  if (d.sheetId) return s.sheetDocs[d.sheetId]?.title
  if (d.presentId) return s.presentDocs[d.presentId]?.title
  if (d.assetId) return s.assets[d.assetId]?.name
  if (d.section) return d.section.title
  return typeof d.title === 'string' ? d.title : undefined
}

function nameFor(node: BoardNode, words: Catalog['board']): string {
  return cardAccessibleName(node, entityTitle(node), words)
}

/** Open a card's underlying entity in its workspace; false when it has none. */
function openEntity(node: BoardNode): boolean {
  const s = useStore.getState()
  const d = node.data
  if (d.noteId) return s.openNote(d.noteId), true
  if (d.docId) return s.openDoc(d.docId), true
  if (d.codeId) return s.openCode(d.codeId), true
  if (d.sheetId) return s.openSheet(d.sheetId), true
  if (d.presentId) return s.openPresent(d.presentId), true
  if (d.assetId) return s.openAsset(d.assetId), true
  return false
}

function cssId(id: string): string {
  const esc = (globalThis as { CSS?: { escape?: (s: string) => string } }).CSS?.escape
  return esc ? esc(id) : id.replace(/["\\]/g, '\\$&')
}

export interface BoardKeyboard {
  onKeyDown: (e: React.KeyboardEvent) => void
  /** id of the card a keyboard link is being drawn from (null when idle) */
  linkSourceId: string | null
  /** focus a card's DOM node by id (used after inserts/creation) */
  focusCard: (id: string) => void
}

export function useBoardKeyboard({
  containerRef,
  readOnly,
  onOpenAddMenu,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>
  readOnly: boolean
  onOpenAddMenu: () => void
}): BoardKeyboard {
  const [linkSourceId, setLinkSourceId] = useState<string | null>(null)
  const linkRef = useRef<string | null>(null)
  linkRef.current = linkSourceId
  const activeIdRef = useRef<string | null>(null)
  const words = useI18n().board
  // Read through a ref inside the listeners, which are not re-created on every
  // catalog identity change.
  const wordsRef = useRef(words)
  wordsRef.current = words

  // A pending "moved to" belongs to this board; leaving must not let it fire
  // into a surface that no longer exists.
  useEffect(() => () => cancelSettled(MOVE_ANNOUNCEMENT), [])

  const focusCard = useCallback(
    (id: string) => {
      const el = containerRef.current?.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${cssId(id)}"]`,
      )
      el?.focus()
    },
    [containerRef],
  )

  // Focus tracking: whichever card owns DOM focus is the "active" card that
  // arrow-move / open / delete / link act on. Focusing a card also selects it
  // (so the inspector + resizer follow) and announces its name.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null
      const node = target?.closest?.('.react-flow__node') as HTMLElement | null
      const id = node?.getAttribute('data-id') ?? null
      if (id && id !== activeIdRef.current) {
        activeIdRef.current = id
        useStore.getState().selectCard(id)
        const n = nodeById(id)
        if (n) announce(nameFor(n, wordsRef.current))
      }
    }
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null
      if (next && el.contains(next)) return
      activeIdRef.current = null
    }
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener('focusout', onFocusOut)
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener('focusout', onFocusOut)
    }
  }, [containerRef])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const action = resolveBoardKey(
        { key: e.key, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey },
        {
          hasActive: !!activeIdRef.current,
          linking: !!linkRef.current,
          readOnly,
          editable: isEditableTarget(e.target),
        },
      )
      if (!action) return
      const s = useStore.getState()
      const activeId = activeIdRef.current

      switch (action.kind) {
        case 'add-menu':
          e.preventDefault()
          onOpenAddMenu()
          break

        case 'cancel':
          if (linkRef.current) {
            e.preventDefault()
            setLinkSourceId(null)
            announce(words.a11y.linkCancelled)
          }
          break

        case 'move': {
          if (!activeId) break
          e.preventDefault()
          s.nudgeCards([activeId], action.dx, action.dy)
          const n = nodeById(activeId)
          if (n) {
            // Once the key is released, not once per auto-repeat (33.16).
            announceSettled(
              words.a11y.movedTo(
                cardTypeNoun(n.data.type, words),
                Math.round(n.position.x),
                Math.round(n.position.y),
              ),
              MOVE_ANNOUNCEMENT,
            )
          }
          break
        }

        case 'open': {
          if (!activeId) break
          const n = nodeById(activeId)
          if (n && openEntity(n)) {
            e.preventDefault()
            announce(words.a11y.opened(nameFor(n, words)))
          }
          break
        }

        case 'delete': {
          // Delete acts on the current selection; fall back to the focused card.
          const board = s.boards[s.activeBoardId]
          const selectedIds = board.nodes.filter((n) => n.selected).map((n) => n.id)
          const ids = selectedIds.length ? selectedIds : activeId ? [activeId] : []
          if (!ids.length) break
          e.preventDefault()
          const label =
            ids.length === 1
              ? (() => {
                  const n = nodeById(ids[0])
                  return n ? nameFor(n, words) : words.a11y.card
                })()
              : words.a11y.cards(ids.length)
          for (const id of ids) s.deleteCard(id)
          activeIdRef.current = null
          if (linkRef.current && ids.includes(linkRef.current)) setLinkSourceId(null)
          announce(words.a11y.deleted(label))
          // nodes are gone: return focus to the board so Tab keeps working
          containerRef.current?.focus?.()
          break
        }

        case 'duplicate': {
          // Same selection rule as delete: the selection, else the focused card.
          const board = s.boards[s.activeBoardId]
          const selectedIds = board.nodes.filter((n) => n.selected).map((n) => n.id)
          const ids = selectedIds.length ? selectedIds : activeId ? [activeId] : []
          if (!ids.length) break
          e.preventDefault()
          const copies = ids
            .map((cardId) => s.duplicateCard(cardId))
            .filter((cid): cid is string => !!cid)
          if (!copies.length) break
          const label =
            ids.length === 1
              ? (() => {
                  const n = nodeById(ids[0])
                  return n ? nameFor(n, words) : words.a11y.card
                })()
              : words.a11y.cards(copies.length)
          announce(words.a11y.duplicated(label))
          // focus the last copy so arrow-move acts on what was just created
          const last = copies[copies.length - 1]
          if (last) requestAnimationFrame(() => focusCard(last))
          break
        }

        case 'link-start': {
          if (!activeId) break
          e.preventDefault()
          setLinkSourceId(activeId)
          const n = nodeById(activeId)
          announce(words.a11y.linkingFrom(n ? nameFor(n, words) : words.a11y.card))
          break
        }

        case 'link-confirm': {
          e.preventDefault()
          const src = linkRef.current
          const tgt = activeIdRef.current
          if (src && tgt && src !== tgt) {
            s.onConnect({ source: src, target: tgt, sourceHandle: null, targetHandle: null })
            const a = nodeById(src)
            const b = nodeById(tgt)
            announce(
              words.a11y.connected(
                a ? nameFor(a, words) : words.a11y.card,
                b ? nameFor(b, words) : words.a11y.card,
              ),
            )
          } else {
            announce(words.a11y.linkNeedsTarget)
          }
          setLinkSourceId(null)
          break
        }
      }
    },
    [readOnly, onOpenAddMenu, containerRef, focusCard, words],
  )

  return { onKeyDown, linkSourceId, focusCard }
}
