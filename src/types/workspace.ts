import type { ViewMode } from './model.js'
import { CREATIVE_ENVIRONMENTS } from '@/lib/creative/modes/environments'

/**
 * Workspace information-architecture model (call-and-toolbar IA refactor).
 *
 * Three concepts that the old single `ViewMode` enum used to conflate are
 * now separated:
 *
 *  - WorkspaceSection — WHAT you are working on (board, document, …). This is
 *    a real, distinct workspace surface. Notes and assets are edited inside
 *    the Document section (there is no separate `note` surface in the app),
 *    so they are intentionally not listed as their own sections.
 *  - ContentView — HOW the active content is shown: the native `editor`, or
 *    the alternative `graph` relationship browser.
 *  - WorkspaceLayout — the pane geometry: a `single` pane, or a `split` with
 *    a primary and a secondary pane. Split is a layout toggle, never a
 *    section.
 *
 * The store still keeps the legacy `ViewMode` as its engine (persisted value,
 * URL token, hundreds of call sites). This module is the bridge: the UI reads
 * these separated concepts while the engine stays back-compatible. `split` is
 * no longer a `ViewMode` — it lives in the workspace layout store; `graph`
 * remains a `ViewMode` (the primary pane can show the graph) but is presented
 * as a ContentView, never as a section.
 */

export type WorkspaceSection =
  | 'board'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'photo'
  /**
   * The ComfyUI workflow editor. A section rather than a panel because a node
   * graph is the thing you are working on while you are in it, not something
   * you glance at over a document — the opposite of the case that made the AI
   * surface a popover.
   */
  | 'comfy'

export type ContentView = 'editor' | 'graph'

export interface PaneState {
  section: WorkspaceSection
  entityId?: string
  view: ContentView
}

export type SplitDirection = 'horizontal' | 'vertical'

export type WorkspaceLayout =
  | { type: 'single'; primary: PaneState }
  | {
      type: 'split'
      direction: SplitDirection
      primary: PaneState
      secondary: PaneState
      ratio: number
    }

/**
 * ViewMode values that map 1:1 to a real section.
 *
 * Two are excluded, for two different reasons. `graph` is a content VIEW of
 * whatever section is underneath. `creative` is an ENVIRONMENT: it has its own
 * switcher, its own shell and its own work-mode axis, and the phase-25 Core
 * addresses it by registry id rather than by section — so folding it into the
 * section model would give it a second identity that the two halves would
 * eventually disagree about.
 */
export type SectionViewMode = Exclude<ViewMode, 'graph' | 'creative' | 'storage'>

const SECTION_TO_MODE: Record<WorkspaceSection, SectionViewMode> = {
  board: 'board',
  document: 'doc',
  spreadsheet: 'sheet',
  presentation: 'presentation',
  code: 'code',
  photo: 'photo',
  comfy: 'comfy',
}

const MODE_TO_SECTION: Record<SectionViewMode, WorkspaceSection> = {
  board: 'board',
  doc: 'document',
  sheet: 'spreadsheet',
  presentation: 'presentation',
  code: 'code',
  photo: 'photo',
  comfy: 'comfy',
}

/** The section's underlying (legacy) ViewMode value. */
export function sectionToViewMode(section: WorkspaceSection): SectionViewMode {
  return SECTION_TO_MODE[section]
}

/**
 * The section a ViewMode belongs to. `graph` is a view, not a section, so it
 * has no section of its own — callers pass the section it overlays.
 */
export function viewModeToSection(mode: ViewMode): WorkspaceSection | null {
  if (mode === 'graph' || mode === 'creative' || mode === 'storage') return null
  return MODE_TO_SECTION[mode]
}

export interface SectionMeta {
  section: WorkspaceSection
  /** legacy ViewMode value the section switches to */
  mode: SectionViewMode
}

/**
 * The sections the SectionSwitcher offers, in order. Single source of truth so
 * tests can assert ordering — and the absence of Split/Graph — without a DOM.
 * Split is a layout toggle and Graph is a view; neither is a section, so
 * neither appears here. What each is called is the catalogue's (`modes`).
 */
export const SECTION_METAS: SectionMeta[] = (Object.keys(SECTION_TO_MODE) as WorkspaceSection[]).map((section) => ({ section, mode: SECTION_TO_MODE[section] }))

/**
 * Environments that are in the switcher with nothing behind them yet: the
 * Creative suite (phases 26 and 28–30, on the phase-25 Creative Core).
 *
 * They are in the switcher, disabled, on purpose. The alternative — adding
 * them the day each one ships — is how a toolbar gets re-laid-out six times
 * and how the bar's width budget becomes a surprise six times. Here the space
 * they will occupy is spent now, and every tooltip says what is missing
 * rather than pretending the tab is one click from working.
 *
 * Two names have left this list, and both left the same way: replaced in the
 * space they were already occupying, so the bar was not re-laid-out to make
 * room. `aiDashboard` went in 21.3. `comfyui` has now gone too — it was the
 * awkward member, a placeholder for the *editor* of graphs whose *engine* had
 * shipped, and the tab beside it was already running them. It is a section
 * now (`comfy`), and `PlannedMeta.phase` went back to being a number because
 * it was the only surface that could not name one.
 */
export type PlannedSurface = 'trace' | 'forge' | 'folio' | 'flux'

export interface PlannedMeta {
  id: PlannedSurface
  /**
   * The roadmap phase that builds it, quoted in the tooltip. A tab that names
   * a phase is making a promise about when, so it may only name its own — a
   * borrowed number is exactly how ComfyUI came to advertise an unbuilt phase
   * 21 while the AI panel was running jobs on the phase-21 engine.
   */
  phase: number
}

/**
 * One tab of the section switcher. Split and Graph are deliberately NOT here:
 * a layout and a content view are not sections (see the header of this file),
 * and both carry behaviour no list can express — SectionTabs codes them.
 */
export type SwitcherItem =
  | { kind: 'section'; section: WorkspaceSection }
  | { kind: 'planned'; planned: PlannedMeta }
  /**
   * The AI surface (21.3). Not a section: it does not replace what is on
   * screen, it opens a panel over it — a generation is something you start
   * while working on something else, and a section switch would take away
   * the thing you were generating for.
   */
  | { kind: 'ai' }
  /**
   * The generation queue: the same jobs the AI panel lists, given their own
   * handle because they outlive the panel. A generation runs for a minute
   * while its owner works somewhere else, and "how far along is it, and
   * where is it going to land" is a question asked from that somewhere
   * else — reopening the surface you launched from to read a clock is the
   * arrangement this tab exists to remove.
   */
  | { kind: 'ai-queue' }

const asSection = (section: WorkspaceSection): SwitcherItem => ({ kind: 'section', section })
/**
 * A planned tab, with its phase read from the creative registry's own list
 * rather than written next to the icon.
 *
 * That number used to live here as a literal, the icon lived in
 * `SectionTabs.tsx`, and the environment list lived in a union above — three
 * files that had to agree and no mechanism making them. Phase 25 gives the
 * environments one home (`lib/creative/modes/environments.ts`), and this reads
 * it. A phase that slips is now one edit rather than a search.
 */
const asPlanned = (id: PlannedSurface): SwitcherItem => {
  const env = CREATIVE_ENVIRONMENTS.find((e) => e.id === id)
  if (!env) throw new Error(`no creative environment registered as ${id}`)
  return { kind: 'planned', planned: { id, phase: env.phase } }
}
/**
 * The switcher's clusters after [Split] and [Board · Remote storage · Graph],
 * in bar order. Single source of truth so the grouping is assertable without a
 * DOM.
 *
 * The creative cluster is the suite and only the suite (39.1). Photo sat in its
 * middle from 2026-08 — a working section between placeholders — until the
 * owner folded its function into Forge, reworked; the section is still built
 * and the palette still goes there, but the bar no longer offers it, so the
 * cluster reads as the frame draws it: four environments, four marks.
 *
 * The AI suite closes the bar rather than sitting between the editors and the
 * creative one. It is not a sixth kind of document: it is what you point AT
 * whatever is already open — a board, a shot, an image — and a surface that
 * acts on all of the others belongs after all of them rather than in the
 * middle of the list it operates on.
 */
export const SWITCHER_CLUSTERS: SwitcherItem[][] = [
  // documents — the four editors that produce a file you read
  [
    asSection('document'),
    asSection('spreadsheet'),
    asSection('presentation'),
    asSection('code'),
  ],
  // creative — the suite: phases 26 and 28–30
  [asPlanned('trace'), asPlanned('forge'), asPlanned('folio'), asPlanned('flux')],
  // AI — the panel that runs an action, the section that edits the graph
  // behind it, and the queue the two of them fill. Three live tabs and no
  // placeholder: the engine shipped in 21, the editor that used to be this
  // cluster's odd placeholder is the `comfy` section, and the clock is over
  // both of them.
  [{ kind: 'ai' }, asSection('comfy'), { kind: 'ai-queue' }],
]
