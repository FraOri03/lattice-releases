import type { JSONContent } from '@tiptap/core'
import { ARROW_CLOSED } from '@/lib/board/flowChanges'
import type { AssetDoc, Board, BoardNode, BoardSection, CardType } from '@/types/model'
import type { Catalog } from '@/lib/i18n'
import { nid } from '@/lib/id'
import { storage } from '@/lib/storage/StorageProvider'
import { primeAssetUrl } from '@/lib/assets/AssetRegistry'
import { useStore } from '@/store/useStore'
import { createBody as createSheetBody, type SheetData } from '@/lib/sheet/sheetModel'
import { createPitchBody, createScene, createText, DEFAULT_TEXT_STYLE, type PitchBody } from '@/lib/pitch/model'

/**
 * The starter project (23.4).
 *
 * Signing in used to land on a Home that summarised the workspace — project,
 * board and file counts, bytes stored, local or synced — and for a brand-new
 * account every one of those was zero. The dashboard was being honest and the
 * result was a screen of nothings: a correct report that the person had not
 * used the product yet.
 *
 * This is the smallest artefact that makes the portal's claim true instead of
 * merely stated. The claim is *one project holds documents, boards, sheets,
 * code and presentations, connected*; the project below holds one of each, a
 * note, an image, a board whose cards reference all of them, and enough links
 * that the graph draws a shape rather than five islands.
 *
 * ## The five rules it is built under
 *
 * 1. **It is real content, not a demo mode.** Every entity is an ordinary
 *    entity in an ordinary project. Nothing about it is special-cased anywhere
 *    else in the app — editing, exporting, sharing, syncing and deleting all
 *    work because there is nothing to make them work on.
 * 2. **It is deletable in one action.** Deleting the project takes all of it,
 *    and `onboardingStore` records that it is gone so it is never recreated.
 * 3. **It is generated locally.** No network, no fixture download. It works in
 *    guest mode and offline, which is also why the image is an inline SVG
 *    rather than anything fetched.
 * 4. **It is created once.** Never for a second time, never for an invited
 *    user's first project, and never for an adopted guest vault that already
 *    had content — the offer is what enforces that, in `StarterOffer`.
 * 5. **It is small.** The vault's metadata budget is roughly 5 MB in
 *    `localStorage`; everything here is a few kilobytes, and the only binary is
 *    under one.
 *
 * Localised, because a workspace that greets an Italian user in English undoes
 * the language switch (23.9). The generator takes a catalogue and builds the
 * content out of it — there is no English original hiding underneath.
 */

/** The one binary in the project: the Lattice mark, ~600 bytes of SVG. */
function markSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">',
    '<rect width="120" height="120" fill="none"/>',
    '<g fill="none" stroke="#0d99ff" stroke-width="6" stroke-linecap="round">',
    '<rect x="18" y="18" width="36" height="36" rx="6"/>',
    '<rect x="66" y="18" width="36" height="36" rx="6"/>',
    '<rect x="18" y="66" width="36" height="36" rx="6"/>',
    '<rect x="66" y="66" width="36" height="36" rx="6"/>',
    '<path d="M54 36h12M54 84h12M36 54v12M84 54v12"/>',
    '</g></svg>',
  ].join('')
}

/** The rich document: headings, a task list, a wikilink and an embedded image. */
function starterDocBody(t: Catalog, assetId: string): JSONContent {
  const s = t.starter.doc
  const p = (text: string): JSONContent => ({
    type: 'paragraph',
    content: [{ type: 'text', text }],
  })
  const h = (level: number, text: string): JSONContent => ({
    type: 'heading',
    attrs: { level },
    content: [{ type: 'text', text }],
  })
  return {
    type: 'doc',
    content: [
      h(1, s.h1),
      p(s.intro),
      h(2, s.h2References),
      p(s.references),
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: s.wikilinkLead },
          // the edge the graph draws, and the reason the starter project is
          // not five unconnected islands
          { type: 'wikilink', attrs: { target: s.wikilinkTarget } },
          { type: 'text', text: s.wikilinkTail },
        ],
      },
      h(2, s.h2Try),
      {
        type: 'taskList',
        content: s.tasks.map((task) => ({
          type: 'taskItem',
          attrs: { checked: false },
          content: [p(task)],
        })),
      },
      h(2, s.h2Image),
      { type: 'assetEmbed', attrs: { assetId } },
      p(s.imageCaption),
    ],
  }
}

/** The grid: three rows of real numbers, a formula column and a total. */
function starterSheet(t: Catalog): SheetData {
  const s = t.starter.sheet
  const body = createSheetBody()
  const sheet = body.sheets[0]
  sheet.name = s.sheetName
  const bold = { s: { b: true } }
  const cell = (row: number, col: number, data: Record<string, unknown>) => {
    sheet.cells[`${row}:${col}`] = data as SheetData['cells'][string]
  }
  cell(0, 0, { v: s.headers.task, ...bold })
  cell(0, 1, { v: s.headers.hours, ...bold })
  cell(0, 2, { v: s.headers.rate, ...bold })
  cell(0, 3, { v: s.headers.cost, ...bold })

  const hours = [3, 1.5, 2]
  const rates = [60, 60, 75]
  s.rows.forEach((label, i) => {
    const row = i + 1
    cell(row, 0, { v: label })
    cell(row, 1, { v: hours[i] })
    cell(row, 2, { v: rates[i] })
    // a formula, not a typed number: the whole point of the surface
    cell(row, 3, { f: `B${row + 1}*C${row + 1}`, c: hours[i] * rates[i] })
  })
  const totalRow = s.rows.length + 1
  cell(totalRow, 0, { v: s.total, ...bold })
  cell(totalRow, 3, {
    f: `SUM(D2:D${totalRow})`,
    c: hours.reduce((sum, h, i) => sum + h * rates[i], 0),
    ...bold,
  })
  sheet.colW[0] = 220
  return sheet
}

/** The starter deck (43.17): a Pitch deck, title scene then two content scenes, each with a script. */
function starterDeck(t: Catalog): PitchBody {
  const s = t.starter.present
  const body = createPitchBody(s.slide1Title)
  const title = body.scenes[0]
  title.script = s.notes
  title.components.push(
    createText(s.slide1Sub, { y: 600, w: 1600, h: 80, style: { ...DEFAULT_TEXT_STYLE, size: 40, color: body.theme.textMuted } }),
  )
  const content = (heading: string, text: string) =>
    createScene(heading, {
      script: s.notes,
      components: [
        createText(heading, { variant: 'heading', x: 160, y: 160, w: 1600, h: 140, style: { ...DEFAULT_TEXT_STYLE, size: 72, weight: 700, lineHeight: 1.1 } }),
        createText(text, { x: 160, y: 360, w: 1600, h: 400, style: { ...DEFAULT_TEXT_STYLE, size: 40 } }),
      ],
    })
  body.scenes.push(content(s.slide2Title, s.slide2Body), content(s.slide3Title, s.slide3Body))
  return body
}

/**
 * Where the cards sit inside the section, and how big they are. Narrower than a
 * card made by hand: the board opens fitted to the section, so every pixel of
 * width here is text drawn smaller. No card covers another; the tests hold it
 * to that.
 */
interface CardBox {
  x: number
  y: number
  w: number
  h: number
}
const LAYOUT = {
  richdoc: { x: 50, y: 84, w: 290, h: 220 },
  sheet: { x: 384, y: 84, w: 330, h: 220 },
  code: { x: 50, y: 348, w: 290, h: 240 },
  presentation: { x: 384, y: 348, w: 330, h: 240 },
  note: { x: 758, y: 84, w: 280, h: 300 },
} satisfies Partial<Record<CardType, CardBox>>

function card(type: keyof typeof LAYOUT, data: Record<string, unknown>): BoardNode {
  const at = LAYOUT[type]
  return {
    id: nid('card'),
    type,
    position: { x: at.x, y: at.y },
    width: at.w,
    height: at.h,
    dragHandle: '.drag-handle',
    data: { type, color: 'gray', ...data },
  } as BoardNode
}

export interface StarterProject {
  projectId: string
  boardId: string
  docId: string
}

/**
 * Build it. Returns the ids so the caller can open the document, which is the
 * one entity that explains the rest.
 *
 * The bodies are written through the ordinary `persist*` actions rather than
 * straight into storage, so the digests — search snippets, outlines, the
 * document's `outgoingLinks`, the sheet's cell count, the deck's slide count —
 * are computed by the same code that computes them for anything the user
 * writes. A starter project whose metadata was hand-assembled would be a
 * starter project that behaves differently from real content, which is rule 1.
 */
export function createStarterProject(t: Catalog): StarterProject {
  const s = useStore.getState()
  const st = t.starter

  const projectId = s.createProject({
    name: st.project.name,
    description: st.project.description,
    icon: '🧭',
    starred: true,
  })

  const assetId = nid('asset')
  const svg = markSvg()
  const blob = new Blob([svg], { type: 'image/svg+xml' })
  const asset: AssetDoc = {
    id: assetId,
    name: `${st.project.name}.svg`,
    kind: 'image',
    ext: 'svg',
    mime: 'image/svg+xml',
    size: blob.size,
    originalName: `${st.project.name}.svg`,
    importedAt: Date.now(),
    assetPath: `assets/${assetId}.svg`,
    importPath: `imports/${st.project.name}.svg`,
    projectId,
    altText: st.doc.imageAlt,
  }
  void storage.putBlob(assetId, blob).catch(console.error)
  // Drawn from memory until the write lands, so the card never asks the vault too early.
  primeAssetUrl(assetId, blob)
  s.addAsset(asset)

  const noteId = s.createNote({
    title: st.note.title,
    content: st.note.content,
    tags: [st.note.tag],
    projectId,
  })

  const docId = s.createDoc({ title: st.doc.title, projectId })
  s.persistDocContent(docId, starterDocBody(t, assetId), { silent: true })

  const sheetId = s.createSheetDoc({ title: st.sheet.title, projectId })
  s.persistSheetBody(sheetId, { version: 1, sheets: [starterSheet(t)] })

  const codeId = s.createCode({
    title: st.code.title,
    language: 'typescript',
    projectId,
  })
  s.persistCodeContent(codeId, st.code.body, { silent: true })

  const presentId = s.createPresentDoc({ title: st.present.title, projectId })
  s.persistPresentBody(presentId, starterDeck(t))

  /**
   * The board is filled in place rather than through `addCard`, which acts on
   * whichever board is active — and the starter project is built without ever
   * making itself active, so that declining to open it leaves the user exactly
   * where they were.
   */
  const board = Object.values(useStore.getState().boards).find((b) => b.projectId === projectId)
  if (!board) return { projectId, boardId: '', docId }

  const cards = [
    card('richdoc', { docId, title: st.doc.title }),
    card('sheet', { sheetId, title: st.sheet.title }),
    card('code', { codeId, title: st.code.title }),
    card('presentation', { presentId, title: st.present.title }),
    card('note', { noteId, title: st.note.title }),
  ]

  const sectionId = nid('section')
  const section: BoardSection = {
    id: sectionId,
    title: st.board.sectionTitle,
    x: 20,
    y: 20,
    width: 1048,
    height: 598,
    color: 'gray',
    collapsed: false,
    childCardIds: cards.map((c) => c.id),
    metadata: {},
  }
  const sectionNode: BoardNode = {
    id: sectionId,
    type: 'section',
    position: { x: section.x, y: section.y },
    width: section.width,
    height: section.height,
    dragHandle: '.section-drag',
    data: { type: 'section', color: 'gray', section },
  } as BoardNode

  const edge = (from: string, to: string, label: string) => ({
    id: nid('edge'),
    source: from,
    target: to,
    label,
    markerEnd: { type: ARROW_CLOSED },
  })

  const filled: Board = {
    ...board,
    name: st.board.name,
    // sections live at the START of the array: rendered behind cards, and
    // React Flow requires parents to precede their children
    nodes: [sectionNode, ...cards],
    edges: [
      edge(cards[0].id, cards[1].id, st.board.edgeReads),
      edge(cards[0].id, cards[2].id, st.board.edgeReads),
      edge(cards[3].id, cards[0].id, st.board.edgeSummarises),
      edge(cards[4].id, cards[0].id, st.board.edgeAnswers),
    ],
  }
  useStore.setState((state) => ({ boards: { ...state.boards, [board.id]: filled } }))

  return { projectId, boardId: board.id, docId }
}
