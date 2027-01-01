import type { Board, BoardNode, Locale, NoteDoc, Project } from '@/types/model'
import type { Edge } from '@xyflow/react'
import { ARROW_CLOSED } from '@/lib/board/flowChanges'
import { newProjectId } from '@/lib/collab/claimStore'
import { LEGACY_STARTER_ID } from '@/lib/storage/starterRekey'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { messages } from '@/lib/i18n/catalogs'

/**
 * The vault a fresh install starts from (33.7).
 *
 * Everything a user reads here is a function of the locale, because this is
 * the FIRST content anybody sees inside the product and it used to arrive in
 * English underneath a fully translated Italian shell — beside an onboarding
 * tour phase 23 wrote in both languages.
 *
 * The **ids** are not: `starterOffer` decides whether a vault is empty by asking
 * what the seed made (23.4), and {@link isSeedId} answers from the shape of the
 * id. They differ from vault to vault (40.4). The starter project used to be
 * `proj_default` everywhere, which made one realtime room out of everybody's;
 * the notes and boards in it carry the same suffix, so that two starters in one
 * vault — a shared one, another device's — do not overwrite each other.
 *
 * Imported from `@/lib/i18n/messages` rather than `@/lib/i18n`, which reads
 * the store — and the store is what imports this file.
 */

const now = Date.now()

/**
 * The id this vault's starter project takes. Kept, so that two tabs opened on a
 * vault nobody has saved yet start from the same one.
 */
function mintStarterId(): string {
  try {
    const kept = vaultLocal.getItem(vaultKey(SEED_KEY))
    if (kept) return kept
    const id = newProjectId()
    vaultLocal.setItem(vaultKey(SEED_KEY), id)
    return id
  } catch {
    return newProjectId()
  }
}

const SEED_KEY = 'lattice-starter-seed'

/** The project that owns a fresh install's content. */
export const STARTER_PROJECT_ID = mintStarterId()

const suffix = STARTER_PROJECT_ID.slice(-10)
const own = (id: string) => `${id}_${suffix}`

/** Did the seed make this note or board? True of the ids before 40.4 too. */
export function isSeedId(id: string): boolean {
  return /^(n_(welcome|canvas|roadmap|ideas)|b_(welcome|scratch))(_|$)/.test(id)
}

/** Is this the project a vault started from? */
export function isStarterProject(p: { id?: string; starter?: boolean }): boolean {
  return p.starter === true || p.id === LEGACY_STARTER_ID
}

const copy = (locale: Locale) => messages[locale].seed

export function makeDefaultProject(locale: Locale = 'en'): Project {
  const t = copy(locale)
  return {
    id: STARTER_PROJECT_ID,
    name: t.project.name,
    description: t.project.description,
    icon: '🗂️',
    color: 'blue',
    createdAt: now,
    updatedAt: now,
    archived: false,
    starred: true,
    starter: true,
    storageRoot: `projects/${STARTER_PROJECT_ID}`,
    settings: {},
  }
}

export function seedProjects(locale: Locale = 'en'): Record<string, Project> {
  return { [STARTER_PROJECT_ID]: makeDefaultProject(locale) }
}

const note = (id: string, title: string, content: string, tags: string[] = []): NoteDoc => ({
  id,
  title,
  content,
  tags,
  createdAt: now,
  updatedAt: now,
  projectId: STARTER_PROJECT_ID,
})

export function seedNotes(locale: Locale = 'en'): Record<string, NoteDoc> {
  const t = copy(locale)
  return {
    [own('n_welcome')]: note(own('n_welcome'), t.notes.welcomeTitle, t.notes.welcomeBody, [t.tags.howto]),
    [own('n_canvas')]: note(own('n_canvas'), t.notes.canvasTitle, t.notes.canvasBody, [t.tags.howto]),
    /**
     * `n_roadmap` by id and no longer a roadmap by content: this repository's
     * roadmap lives in GitHub issues, and the note that used to be here listed
     * work that shipped in phases 8–15 under the heading "Shipped in this
     * prototype". The id stays because 23.4 reads ids, not titles.
     */
    [own('n_roadmap')]: note(own('n_roadmap'), t.notes.projectTitle, t.notes.projectBody, [t.tags.howto]),
    [own('n_ideas')]: note(own('n_ideas'), t.notes.inboxTitle, t.notes.inboxBody, [
      t.tags.research,
      t.tags.moodboard,
    ]),
  }
}

const seedImage = (hint: string) => {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='640' height='420'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#0d99ff'/><stop offset='1' stop-color='#9747ff'/></linearGradient></defs><rect width='640' height='420' fill='url(#g)'/><g fill='none' stroke='rgba(255,255,255,0.5)' stroke-width='2'><circle cx='140' cy='120' r='9' fill='rgba(255,255,255,0.9)' stroke='none'/><circle cx='330' cy='210' r='9' fill='rgba(255,255,255,0.9)' stroke='none'/><circle cx='500' cy='110' r='9' fill='rgba(255,255,255,0.9)' stroke='none'/><circle cx='450' cy='330' r='9' fill='rgba(255,255,255,0.9)' stroke='none'/><circle cx='180' cy='320' r='9' fill='rgba(255,255,255,0.9)' stroke='none'/><path d='M140 120 330 210 500 110M330 210 450 330M330 210 180 320'/></g><text x='32' y='390' font-family='sans-serif' font-size='20' fill='rgba(255,255,255,0.85)'>${hint}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

const card = (
  id: string,
  type: BoardNode['data']['type'],
  x: number,
  y: number,
  w: number,
  h: number,
  data: Partial<BoardNode['data']> = {},
): BoardNode => ({
  id,
  type,
  position: { x, y },
  width: w,
  height: h,
  dragHandle: '.drag-handle',
  data: { color: 'gray', ...data, type },
})

function seedNodes(locale: Locale): BoardNode[] {
  const t = copy(locale)
  return [
    card('c_welcome', 'note', 0, 0, 340, 320, { noteId: own('n_welcome'), color: 'blue' }),
    card('c_canvas', 'note', 470, -60, 320, 280, { noteId: own('n_canvas'), color: 'purple' }),
    card('c_roadmap', 'note', 470, 290, 320, 260, { noteId: own('n_roadmap'), color: 'green' }),
    card('c_image', 'image', -420, -40, 340, 250, {
      src: seedImage(t.board.imageHint),
      // A filename, not a sentence: the same in every locale.
      title: 'moodboard.svg',
      caption: t.board.imageCaption,
      color: 'purple',
    }),
    card('c_video', 'video', -420, 280, 360, 250, {
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      title: 'Big Buck Bunny', // a proper noun
      color: 'red',
    }),
    card('c_3d', 'embed3d', 60, 400, 320, 260, { title: t.board.embed3d, color: 'orange' }),
    /**
     * Was a link to Obsidian, labelled "inspiration" — a comparison the
     * product moved off, seeded into every new vault as its one example link.
     * The public repository is the honest version: the code of this very product.
     */
    card('c_link', 'link', 60, 720, 300, 100, {
      url: 'https://github.com/FraOri03/lattice-releases',
      title: t.board.repoTitle,
      color: 'yellow',
    }),
  ]
}

const edge = (id: string, source: string, target: string, label?: string): Edge => ({
  id,
  source,
  target,
  label,
  type: 'default',
  markerEnd: { type: ARROW_CLOSED, width: 16, height: 16 },
})

export const SEED_BOARD_ID = own('b_welcome')
const SCRATCH_BOARD_ID = own('b_scratch')

export function seedBoards(locale: Locale = 'en'): Record<string, Board> {
  const t = copy(locale)
  return {
    [SEED_BOARD_ID]: {
      id: SEED_BOARD_ID,
      name: t.boards.welcome,
      nodes: seedNodes(locale),
      edges: [
        edge('e_w_c', 'c_welcome', 'c_canvas', t.board.edgeHowItWorks),
        edge('e_w_r', 'c_welcome', 'c_roadmap'),
        edge('e_w_3d', 'c_welcome', 'c_3d', t.board.edge3d),
      ],
      projectId: STARTER_PROJECT_ID,
    },
    [SCRATCH_BOARD_ID]: {
      id: SCRATCH_BOARD_ID,
      name: t.boards.scratch,
      nodes: [],
      edges: [],
      projectId: STARTER_PROJECT_ID,
    },
  }
}

export const seedBoardOrder = [SEED_BOARD_ID, SCRATCH_BOARD_ID]
