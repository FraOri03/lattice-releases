/** Boards, and what stands on them. */
import { addEdge as rfAddEdge, applyEdgeChanges, applyNodeChanges } from '@/lib/board/flowChanges'
import type { BoardNode, BoardSection, CardData, NoteDoc } from '@/types/model'
import { nid } from '@/lib/id'
import {
  absolutePositionOf,
  orderSectionsFirst,
  refreshSectionChildren,
} from '@/lib/board/sections'
import { messages } from '@/lib/i18n/catalogs'
import { boardWatch } from '@/lib/board/boardWatch'
import { createWebEmbed } from '@/lib/web/WebEmbedService'
import {
  CARD_DEFAULTS,
  SECTION_COLLAPSED_H,
  DUPLICATE_OFFSET,
  DEFAULT_EDGE,
  pushRecent,
  dropRecent,
  boardName,
  patchBoard,
  untitled,
} from '../helpers'
import type { AppState, SetState, GetState } from '../appState'
import { markMade } from '@/lib/ui/justMade'

/** Every action here is this person's edit to the board on screen: the history hears of it (`lib/board/history`). */
const heard = (set: SetState, get: GetState): SetState => ((...args: Parameters<SetState>) => {
  const { activeBoardId, boards } = get()
  set(...args)
  const after = get().boards[activeBoardId]
  if (after && boards[activeBoardId] && after !== boards[activeBoardId]) boardWatch.edited?.(boards[activeBoardId], after)
}) as SetState

export const boardsSlice = (store: SetState, get: GetState, set = heard(store, get)) => ({
  /* ---------------- boards ---------------- */

  setActiveBoard: (id) =>
    set((s) =>
      s.boards[id]
        ? {
            activeBoardId: id,
            recents: pushRecent(s.recents, { kind: 'board', id }),
          }
        : {},
    ),

  addBoard: () => {
    const id = nid('board')
    markMade(id)
    set((s) => {
      return {
        boards: {
          ...s.boards,
          [id]: {
            id,
            name: boardName(s),
            nodes: [],
            edges: [],
            projectId: s.activeProjectId,
          },
        },
        boardOrder: [...s.boardOrder, id],
        activeBoardId: id,
      }
    })
    return id
  },

  renameBoard: (id, name) => set((s) => patchBoard(s, id, { name })),

  purgeBoard: (id) => {
    const s = get()
    const projectBoards = s.boardOrder.filter(
      (b) => s.boards[b]?.projectId === s.boards[id]?.projectId,
    )
    if (projectBoards.length <= 1) return
    const boards = { ...s.boards }
    delete boards[id]
    const boardOrder = s.boardOrder.filter((b) => b !== id)
    const fallback =
      projectBoards.find((b) => b !== id && !s.boards[b].deletedAt) ??
      projectBoards.find((b) => b !== id) ??
      boardOrder[0]
    set({
      boards,
      boardOrder,
      activeBoardId: s.activeBoardId === id ? fallback : s.activeBoardId,
      recents: dropRecent(s.recents, 'board', id),
    })
  },

  onNodesChange: (changes) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: applyNodeChanges(changes, board.nodes),
      })
    }),

  onEdgesChange: (changes) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        edges: applyEdgeChanges(changes, board.edges),
      })
    }),

  onConnect: (conn) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        edges: rfAddEdge({ ...conn, ...DEFAULT_EDGE }, board.edges),
      })
    }),

  /* ---------------- cards ---------------- */

  addCard: (type, position, data = {}, size) => {
    const s = get()
    const defaults = CARD_DEFAULTS[type]
    let notes = s.notes
    let noteId = data.noteId
    if (type === 'note' && !noteId) {
      noteId = nid('note')
      const doc: NoteDoc = {
        id: noteId,
        title: untitled(s, 'note'),
        content: '',
        tags: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        projectId: s.activeProjectId,
      }
      notes = { ...notes, [noteId]: doc }
    }
    const node: BoardNode = {
      id: nid('card'),
      type,
      position,
      width: size?.w ?? defaults.w,
      height: size?.h ?? defaults.h,
      dragHandle: '.drag-handle',
      selected: true,
      data: { color: 'gray', ...data, noteId, type },
    }
    const board = s.boards[s.activeBoardId]
    set({
      notes,
      ...patchBoard(s, board.id, {
        nodes: [...board.nodes.map((n) => ({ ...n, selected: false })), node],
      }),
    })
    return node.id
  },

  updateCardData: (id, patch) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          n.id === id ? { ...n, data: { ...n.data, ...patch } } : n,
        ),
      })
    }),

  resizeCard: (id, w, h) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          n.id === id ? { ...n, width: w, height: h } : n,
        ),
      })
    }),

  deleteCard: (id) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      const node = board.nodes.find((n) => n.id === id)
      let nodes = board.nodes
      if (node?.type === 'section') {
        // free the section's cards first: back to absolute coordinates
        nodes = nodes.map((n) => {
          if (n.parentId !== id) return n
          const abs = absolutePositionOf(n, nodes)
          const { parentId: _drop, ...rest } = n
          return { ...rest, position: abs, hidden: false }
        })
      }
      return patchBoard(s, board.id, {
        nodes: refreshSectionChildren(nodes.filter((n) => n.id !== id)),
        edges: board.edges.filter((e) => e.source !== id && e.target !== id),
      })
    }),

  duplicateCard: (id) => {
    const s = get()
    const board = s.boards[s.activeBoardId]
    const source = board?.nodes.find((n) => n.id === id)
    if (!source) return null

    // Entity references (assetId, docId, noteId, sheetId…) are copied
    // verbatim: the copy is a second view onto the same stored entity,
    // so nothing is re-imported and no blob is written twice. Only the
    // payloads a card OWNS get a fresh identity.
    const isSection = source.type === 'section' && !!source.data.section
    const newId = isSection ? nid('section') : nid('card')
    const data: CardData = { ...source.data }
    if (isSection && data.section) {
      // a section node's id IS its section id; the copy is an empty
      // frame — the original keeps its cards
      data.section = {
        ...data.section,
        id: newId,
        x: data.section.x + DUPLICATE_OFFSET,
        y: data.section.y + DUPLICATE_OFFSET,
        childCardIds: [],
      }
    }
    if (data.embed) {
      const now = Date.now()
      data.embed = { ...data.embed, id: nid('embed'), createdAt: now, updatedAt: now }
    }

    // drop React Flow's measurement/drag bookkeeping so the copy is
    // measured fresh rather than inheriting the original's runtime state
    const { measured: _measured, dragging: _dragging, ...rest } = source
    const copy: BoardNode = {
      ...rest,
      id: newId,
      position: {
        x: source.position.x + DUPLICATE_OFFSET,
        y: source.position.y + DUPLICATE_OFFSET,
      },
      selected: true,
      data,
    }

    const others = board.nodes.map((n) => ({ ...n, selected: false }))
    set(
      patchBoard(s, board.id, {
        // sections live at the START: rendered behind cards, and React
        // Flow requires a parent to precede its children
        nodes: refreshSectionChildren(
          isSection ? [copy, ...others] : [...others, copy],
        ),
      }),
    )
    return newId
  },

  nudgeCards: (ids, dx, dy) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      const targets = new Set(ids)
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          targets.has(n.id)
            ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
            : n,
        ),
      })
    }),

  selectCard: (id) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          (n.selected ?? false) === (n.id === id)
            ? n
            : { ...n, selected: n.id === id },
        ),
        edges: board.edges.some((e) => e.selected)
          ? board.edges.map((e) => (e.selected ? { ...e, selected: false } : e))
          : board.edges,
      })
    }),

  updateEdgeLabel: (id, label) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        edges: board.edges.map((e) => (e.id === id ? { ...e, label } : e)),
      })
    }),

  deleteEdge: (id) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        edges: board.edges.filter((e) => e.id !== id),
      })
    }),

  /* ---------------- board sections ---------------- */

  addSection: (position, title = messages[get().locale].untitled.section) => {
    const s = get()
    const id = nid('section')
    const defaults = CARD_DEFAULTS.section
    const section: BoardSection = {
      id,
      title,
      x: position.x,
      y: position.y,
      width: defaults.w,
      height: defaults.h,
      color: 'gray',
      collapsed: false,
      childCardIds: [],
      metadata: {},
    }
    const node: BoardNode = {
      id,
      type: 'section',
      position,
      width: defaults.w,
      height: defaults.h,
      dragHandle: '.section-drag',
      selected: true,
      data: { type: 'section', color: 'gray', section },
    }
    const board = s.boards[s.activeBoardId]
    // sections live at the START of the array: rendered behind cards,
    // and React Flow requires parents to precede their children
    set(
      patchBoard(s, board.id, {
        nodes: [node, ...board.nodes.map((n) => ({ ...n, selected: false }))],
      }),
    )
    return id
  },

  updateSection: (id, patch) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          n.id === id && n.data.section
            ? { ...n, data: { ...n.data, section: { ...n.data.section, ...patch } } }
            : n,
        ),
      })
    }),

  toggleSectionCollapsed: (id) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      const target = board.nodes.find((n) => n.id === id)
      const sec = target?.data.section
      if (!target || !sec) return {}
      const collapsed = !sec.collapsed
      const prevHeight = collapsed
        ? (target.height ?? CARD_DEFAULTS.section.h)
        : ((sec.metadata.prevHeight as number) ?? CARD_DEFAULTS.section.h)
      const nodes = board.nodes.map((n) => {
        if (n.id === id) {
          return {
            ...n,
            height: collapsed ? SECTION_COLLAPSED_H : prevHeight,
            data: {
              ...n.data,
              section: {
                ...sec,
                collapsed,
                metadata: { ...sec.metadata, prevHeight },
              },
            },
          }
        }
        if (n.parentId === id) return { ...n, hidden: collapsed }
        return n
      })
      return patchBoard(s, board.id, { nodes })
    }),

  attachCardToSection: (cardId, sectionId) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      const nodes = board.nodes
      const card = nodes.find((n) => n.id === cardId)
      const section = nodes.find((n) => n.id === sectionId)
      if (!card || !section || card.type === 'section') return {}
      if (card.parentId === sectionId) return {}
      const abs = absolutePositionOf(card, nodes)
      const rel = {
        x: abs.x - section.position.x,
        y: abs.y - section.position.y,
      }
      const next = nodes.map((n) =>
        n.id === cardId ? { ...n, parentId: sectionId, position: rel } : n,
      )
      return patchBoard(s, board.id, {
        nodes: refreshSectionChildren(orderSectionsFirst(next)),
      })
    }),

  detachCardFromSection: (cardId) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      const nodes = board.nodes
      const card = nodes.find((n) => n.id === cardId)
      if (!card?.parentId) return {}
      const abs = absolutePositionOf(card, nodes)
      const next = nodes.map((n) => {
        if (n.id !== cardId) return n
        const { parentId: _drop, ...rest } = n
        return { ...rest, position: abs }
      })
      return patchBoard(s, board.id, {
        nodes: refreshSectionChildren(next),
      })
    }),

  /* ---------------- web embeds ---------------- */

  addWebEmbedCard: (rawUrl, position) => {
    // sanitization lives in WebEmbedService — unsafe schemes never
    // reach the board; the caller shows `reason` to the user
    const res = createWebEmbed(rawUrl)
    if (!res.embed) return { cardId: null, reason: res.reason }
    const cardId = get().addCard('webembed', position, {
      embed: res.embed,
      title: res.embed.title,
      url: res.embed.url,
      color: 'blue',
    })
    return { cardId }
  },

  updateWebEmbed: (cardId, patch) =>
    set((s) => {
      const board = s.boards[s.activeBoardId]
      return patchBoard(s, board.id, {
        nodes: board.nodes.map((n) =>
          n.id === cardId && n.data.embed
            ? {
                ...n,
                data: {
                  ...n.data,
                  embed: { ...n.data.embed, ...patch, updatedAt: Date.now() },
                },
              }
            : n,
        ),
      })
    }),
}) satisfies Partial<AppState>
