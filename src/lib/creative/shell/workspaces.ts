import {
  dock,
  EMPTY_LAYOUT,
  openPanels,
  sanitizeLayout,
  type PanelLayout,
} from './panelModel'
import { creativePanels } from './panelRegistry'
import type { WorkMode } from './workMode'

/**
 * Workspaces (25.2) — named panel layouts, per environment and per project.
 *
 * ## The presets are disciplines, not sizes
 *
 * Essentials · Branding · Illustration · Typography · Print and prepress ·
 * UI and icon design. Adopted from the Trace prototype, and the reason its
 * choice is better than the obvious "Default / Compact" is that each of these
 * names a *job*: it says which panels a real piece of work needs, so choosing
 * one is a decision about what you are doing rather than about how much screen
 * you have.
 *
 * The presets are declared as panel *ids*, so an environment inherits every
 * one of them by publishing panels with those ids — and a preset that names a
 * panel the environment does not publish simply skips it rather than
 * producing an empty dock.
 *
 * ## Persistence scope: per user, per environment, per project
 *
 * The prototype stores one global `localStorage` key, and its own menu already
 * says the layout is "per user and per mode". This extends that to the
 * project, because #98 requires the active environment and its layout to live
 * in the **project tab session**: project A left in one environment and
 * project B in another is the whole point of the switching contract, and a
 * single global layout key makes it impossible.
 *
 * Workspace state is deliberately **outside the document model and outside
 * document undo**. That is the prototype's position and it is the right one:
 * Ctrl+Z after moving a panel must undo the last thing you drew, not the last
 * thing you docked.
 */

export interface WorkspacePreset {
  id: string
  labelKey: string
  /** The workbench supplies the editor controls for this preset. */
  ownsControls?: boolean
  /**
   * The work is done in the panels: the shell shows the docks but no tool
   * rail and no options bar beside the image (Forge's Photo develop, as a
   * photo developer is laid out — the picture, and the sliders beside it).
   */
  panelsOnly?: boolean
  /**
   * The bottom dock runs under both side docks, for the width of the window:
   * what is along time is read from end to end (30.3).
   */
  wideBottom?: boolean
  /** The tools are a bar under everything, which the workbench draws (`renderToolbar`), and not a rail at the side. */
  toolsBelow?: boolean
  /** The icon this workspace's tab draws, when its environment shows its workspaces as a bar of tabs. */
  iconId?: string
  /** Panel ids, in the order they are docked. */
  left: readonly string[]
  right: readonly string[]
  bottom: readonly string[]
  /**
   * Panels docked as a tab of another's group rather than a group of their
   * own (36.24): `{ 'core.swatches': 'core.colors' }` puts Swatches behind
   * Color, as Illustrator groups them. The group's first panel stays in front.
   */
  tabs?: Readonly<Record<string, string>>
}

/** The six built-in presets. */
export const WORKSPACE_PRESETS: readonly WorkspacePreset[] = [
  {
    id: 'essentials',
    labelKey: 'creative.workspace.essentials',
    // 36.26: the project's tree in front, the creative library a tab behind it
    left: ['core.navigator', 'core.assets'],
    // 36.24: Swatches beside Color, as Illustrator's Essentials has them
    right: ['core.properties', 'core.layers', 'core.colors', 'core.swatches'],
    bottom: [],
    tabs: { 'core.swatches': 'core.colors', 'core.assets': 'core.navigator' },
  },
  {
    id: 'branding',
    labelKey: 'creative.workspace.branding',
    left: ['core.assets'],
    right: ['core.properties', 'core.swatches', 'core.colors', 'core.layers'],
    bottom: ['core.links'],
  },
  {
    id: 'illustration',
    labelKey: 'creative.workspace.illustration',
    left: [],
    right: ['core.properties', 'core.layers', 'core.colors', 'core.swatches'],
    bottom: [],
    tabs: { 'core.swatches': 'core.colors' },
  },
  {
    id: 'typography',
    labelKey: 'creative.workspace.typography',
    left: [],
    right: ['core.typography', 'core.properties', 'core.swatches'],
    bottom: [],
  },
  {
    id: 'prepress',
    labelKey: 'creative.workspace.prepress',
    left: ['core.assets'],
    right: ['core.properties', 'core.colors', 'core.layers'],
    bottom: ['core.links'],
  },
  {
    id: 'ui',
    labelKey: 'creative.workspace.ui',
    left: ['core.assets'],
    right: ['core.properties', 'core.layers', 'core.swatches'],
    bottom: [],
  },
]

/**
 * An environment's own workspaces (28.0).
 *
 * The six above are Trace's disciplines, and they are the default because Trace
 * was first. An environment whose jobs are different says so by registering its
 * own list — Forge's are Essentials, Develop, Painting, Compositing, 3D Studio
 * and Photo Studio — and then *that* list is what its switcher, its saved
 * workspaces and its reset see. An environment that registers none keeps the
 * six, so nothing already built changes.
 *
 * The Core still names no environment: ids and label keys are the
 * registering environment's own data.
 */
const MODE_PRESETS = new Map<string, readonly WorkspacePreset[]>()

/**
 * How an environment asks to have its workspaces drawn as a bar of tabs — its
 * mark and name, then one tab per workspace — instead of the Core's single
 * workspace menu. The mark and the name are the environment's own definition
 * (`iconId`, `labelKey`); all it adds is the two colours it draws them in, as
 * CSS values: the mark's, and the name's, which is lighter where the mark's
 * own colour cannot carry 12 px text at 4.5:1. The Core draws the bar, so
 * nothing here names an environment.
 */
export interface WorkspaceBarSpec {
  brandMark: string
  brandInk: string
  /**
   * What the tabs are. `workspaces` (the default) is one tab for each of the
   * environment's workspaces — Forge's six jobs. `work-modes` is for an
   * environment whose workspaces are disciplines you pick from a menu, as
   * Trace's are: the workspace in force is the first tab, and the tabs after
   * it are the work modes — Edit, Review, Present — which a person moves
   * between all the time.
   */
  tabs?: 'workspaces' | 'work-modes'
  /** The glyph of each work mode's tab, by icon id, when `tabs` is `work-modes`. */
  modeIcons?: Partial<Record<WorkMode, string>>
}

const MODE_BARS = new Map<string, WorkspaceBarSpec>()

export function registerModePresets(modeId: string, presets: readonly WorkspacePreset[], bar?: WorkspaceBarSpec): void {
  if (!presets.length) throw new Error(`${modeId} registers no workspaces`)
  const ids = new Set<string>()
  for (const p of presets) {
    if (ids.has(p.id)) throw new Error(`${modeId} registers workspace ${p.id} twice`)
    ids.add(p.id)
  }
  MODE_PRESETS.set(modeId, presets)
  if (bar) MODE_BARS.set(modeId, bar)
  else MODE_BARS.delete(modeId)
}

export function resetModePresets(): void {
  MODE_PRESETS.clear()
  MODE_BARS.clear()
}

/** The bar of workspace tabs an environment asked for, or `undefined` for the Core's own bar. */
export function workspaceBarFor(modeId: string): WorkspaceBarSpec | undefined {
  return MODE_BARS.get(modeId)
}

/** The workspaces an environment offers: its own list, else the Core's six. */
export function presetsFor(modeId: string): readonly WorkspacePreset[] {
  return MODE_PRESETS.get(modeId) ?? WORKSPACE_PRESETS
}

/**
 * Panels an environment adds to a preset (26.1).
 *
 * The presets name *core* panels, because they are shared by every
 * environment. But "Illustration" in a vector environment means its Stroke and
 * Gradient panels too, and those are the environment's own — the Core may not
 * name them. So an environment contributes them, per preset and per side, when
 * it loads; the preset stays one list, and each environment's version of it is
 * that list plus what the environment said.
 */
const CONTRIBUTIONS = new Map<string, { side: 'left' | 'right' | 'bottom'; panels: readonly string[]; tabbed?: boolean }[]>()

export function contributeToPreset(
  modeId: string,
  presetId: string,
  side: 'left' | 'right' | 'bottom',
  panels: readonly string[],
  /** The panels as tabs of one group, the first in front, instead of a group each. */
  options: { tabbed?: boolean } = {},
): void {
  const key = `${modeId}:${presetId}`
  const list = CONTRIBUTIONS.get(key) ?? []
  if (!list.some((c) => c.side === side && c.panels.join() === panels.join())) list.push({ side, panels, ...options })
  CONTRIBUTIONS.set(key, list)
}

export function resetPresetContributions(): void {
  CONTRIBUTIONS.clear()
}

/** A layout built from a preset, skipping panels the environment lacks. */
export function layoutFromPreset(preset: WorkspacePreset, modeId: string): PanelLayout {
  const available = new Set(creativePanels.catalogueFor(modeId).map((p) => p.id))
  let layout = EMPTY_LAYOUT
  const extra = CONTRIBUTIONS.get(`${modeId}:${preset.id}`) ?? []
  const tabs: Record<string, string> = { ...preset.tabs }
  for (const c of extra) if (c.tabbed) for (const id of c.panels.slice(1)) tabs[id] = c.panels[0]
  for (const side of ['left', 'right', 'bottom'] as const) {
    const ids = [...preset[side], ...extra.filter((c) => c.side === side).flatMap((c) => c.panels)]
    for (const id of ids) {
      if (!available.has(id)) continue
      // a tab of another's group, where that group is on this side (36.24)
      const host = tabs[id]
      const group = host ? layout.docks[side].find((g) => g.panels.includes(host)) : undefined
      if (group) {
        const front = group.active
        layout = dock(layout, id, side, { groupId: group.id })
        layout = { ...layout, docks: { ...layout.docks, [side]: layout.docks[side].map((g) => (g.id === group.id ? { ...g, active: front } : g)) } }
      } else layout = dock(layout, id, side)
    }
  }
  return layout
}

/** A preset by id, in the environment's own list when `modeId` is given. */
export function presetById(id: string, modeId?: string): WorkspacePreset | undefined {
  return (modeId ? presetsFor(modeId) : WORKSPACE_PRESETS).find((p) => p.id === id)
}

/** A workspace the user saved. Custom ones carry a name, not a key. */
export interface SavedWorkspace {
  id: string
  /** Present for a custom workspace; built-ins use `labelKey` instead. */
  name?: string
  labelKey?: string
  builtIn: boolean
  layout: PanelLayout
}

export interface WorkspaceState {
  /** Which workspace is selected. */
  activeId: string
  /** Custom workspaces, by id. Built-ins are rebuilt from the presets. */
  custom: SavedWorkspace[]
  /** The live layout, which may have drifted from the selected workspace. */
  layout: PanelLayout
}

export function initialWorkspaceState(modeId: string, presetId: string): WorkspaceState {
  const preset = presetById(presetId, modeId) ?? presetsFor(modeId)[0]
  return { activeId: preset.id, custom: [], layout: layoutFromPreset(preset, modeId) }
}

/** Has the live layout drifted from the workspace it was loaded from? */
export function isDirty(state: WorkspaceState, modeId: string): boolean {
  const saved = state.custom.find((w) => w.id === state.activeId)
  const base = saved
    ? saved.layout
    : layoutFromPreset(presetById(state.activeId, modeId) ?? presetsFor(modeId)[0], modeId)
  return signature(base) !== signature(state.layout)
}

/**
 * A layout's identity for the dirty check: what is open, where, and in what
 * order — but not the pixel sizes. Nudging a splitter by three pixels is not
 * a workspace change worth marking, and treating it as one makes the dirty dot
 * permanently on.
 */
function signature(layout: PanelLayout): string {
  // a group's column is where it is (26.19), like its dock
  const side = (groups: PanelLayout['docks']['left']) =>
    groups.map((g) => `${g.column ? `${g.column}:` : ''}${g.panels.join(',')}${g.collapsed ? '!' : ''}`).join('|')
  // a dock — a column — collapsed to icons is a posture, like a collapsed group (26.15, 26.19); a width is a nudge
  const iconic = [
    ...(['left', 'right', 'bottom'] as const).filter((s) => layout.iconic?.[s]),
    ...(['left', 'right'] as const).flatMap((s) => (layout.moreColumns?.[s] ?? []).map((c, i) => (c.iconic ? `${s}${i + 1}` : '')).filter(Boolean)),
  ].join(',')
  return [
    side(layout.docks.left),
    side(layout.docks.right),
    side(layout.docks.bottom),
    layout.floating.map((g) => g.panels.join(',')).join('|'),
    iconic,
  ].join('/')
}

export function selectWorkspace(
  state: WorkspaceState,
  id: string,
  modeId: string,
): WorkspaceState {
  const saved = state.custom.find((w) => w.id === id)
  if (saved) return { ...state, activeId: id, layout: saved.layout }
  const preset = presetById(id, modeId)
  if (!preset) return state
  return { ...state, activeId: id, layout: layoutFromPreset(preset, modeId) }
}

export function saveWorkspaceAs(state: WorkspaceState, name: string): WorkspaceState {
  // the first number no saved workspace's id has: counting the list made a second
  // "B" after a delete take the id of the first one (36.19)
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const taken = new Set(state.custom.map((w) => w.id))
  let n = state.custom.length + 1
  while (taken.has(`ws_${slug}_${n}`)) n++
  const id = `ws_${slug}_${n}`
  const saved: SavedWorkspace = { id, name: name.trim(), builtIn: false, layout: state.layout }
  return { ...state, activeId: id, custom: [...state.custom, saved] }
}

/** Names compare as people read them: case and the spaces around them do not count. */
const nameKey = (name: string) => name.trim().toLocaleLowerCase()

/** The saved workspace called `name`, if there is one. */
export function savedNamed(state: WorkspaceState, name: string): SavedWorkspace | undefined {
  const key = nameKey(name)
  return state.custom.find((w) => nameKey(w.name ?? '') === key)
}

/** Why a name cannot be a saved workspace's (36.19), or null when it can. */
export type WorkspaceNameProblem = 'empty' | 'preset' | 'taken'

/**
 * Whether `name` can be given to a saved workspace: not empty, not a preset's
 * name as the reader sees it — two "Essentials" in one list is one too many —
 * and, unless it is `exceptId`'s own, no other saved workspace's. Saving under
 * a taken name is allowed: it replaces that workspace, and the dialog says so.
 */
export function workspaceNameProblem(
  state: WorkspaceState,
  name: string,
  presetNames: readonly string[],
  exceptId?: string,
): WorkspaceNameProblem | null {
  const key = nameKey(name)
  if (!key) return 'empty'
  if (presetNames.some((p) => nameKey(p) === key)) return 'preset'
  const other = savedNamed(state, name)
  if (other && other.id !== exceptId) return 'taken'
  return null
}

/** "Workspace N", for the first N no saved workspace is called. */
export function nextWorkspaceName(state: WorkspaceState, named: (n: number) => string): string {
  for (let n = 1; ; n++) {
    const name = named(n)
    if (!savedNamed(state, name)) return name
  }
}

/**
 * Save the live layout under a name (36.19): a new saved workspace, or — when
 * one already has that name — that one, replaced with what is on screen now
 * and selected, as Illustrator's *New Workspace* does once it is told to.
 */
export function saveWorkspaceNamed(state: WorkspaceState, name: string): WorkspaceState {
  const existing = savedNamed(state, name)
  if (!existing) return saveWorkspaceAs(state, name)
  return {
    ...state,
    activeId: existing.id,
    custom: state.custom.map((w) => (w.id === existing.id ? { ...w, layout: state.layout } : w)),
  }
}

export function renameWorkspace(
  state: WorkspaceState,
  id: string,
  name: string,
): WorkspaceState {
  return {
    ...state,
    custom: state.custom.map((w) => (w.id === id ? { ...w, name: name.trim() } : w)),
  }
}

export function duplicateWorkspace(state: WorkspaceState, id: string): WorkspaceState {
  const source = state.custom.find((w) => w.id === id)
  const layout = source?.layout ?? state.layout
  const name = source?.name ? `${source.name} 2` : 'Workspace 2'
  return saveWorkspaceAs({ ...state, layout }, name)
}

/**
 * Delete a custom workspace. If it was selected, the selection falls back to
 * a preset — the environment's own when it is given (36.19), else the first —
 * never to nothing, because a shell with no workspace selected has no defined
 * layout to render.
 */
export function deleteWorkspace(
  state: WorkspaceState,
  id: string,
  modeId: string,
  fallbackId: string = presetsFor(modeId)[0].id,
): WorkspaceState {
  const custom = state.custom.filter((w) => w.id !== id)
  if (state.activeId !== id) return { ...state, custom }
  return selectWorkspace({ ...state, custom }, presetById(fallbackId, modeId) ? fallbackId : presetsFor(modeId)[0].id, modeId)
}

/** Reset to the selected workspace as saved. One click, always available. */
export function resetWorkspace(state: WorkspaceState, modeId: string): WorkspaceState {
  return selectWorkspace(state, state.activeId, modeId)
}

/** Update the workspace record itself from the live layout. */
export function commitWorkspace(state: WorkspaceState): WorkspaceState {
  return {
    ...state,
    custom: state.custom.map((w) =>
      w.id === state.activeId ? { ...w, layout: state.layout } : w,
    ),
  }
}

/** The serialisable half — what goes into the project tab session. */
export interface PersistedWorkspaces {
  activeId: string
  custom: { id: string; name: string; layout: PanelLayout }[]
  layout: PanelLayout
}

export function toPersisted(state: WorkspaceState): PersistedWorkspaces {
  return {
    activeId: state.activeId,
    custom: state.custom.map((w) => ({ id: w.id, name: w.name ?? w.id, layout: w.layout })),
    layout: state.layout,
  }
}

/**
 * Read a persisted workspace back, falling back to the environment's default
 * preset whenever anything about it fails to validate. A corrupt layout is a
 * layout the user cannot fix from inside the app, so it never survives.
 */
export function fromPersisted(
  raw: unknown,
  modeId: string,
  defaultPreset: string,
): WorkspaceState {
  const fallback = initialWorkspaceState(modeId, defaultPreset)
  if (!raw || typeof raw !== 'object') return fallback
  const value = raw as Partial<PersistedWorkspaces>
  const layout = sanitizeLayout(value.layout)
  if (!layout) return fallback
  const custom: SavedWorkspace[] = []
  for (const entry of Array.isArray(value.custom) ? value.custom : []) {
    const saved = sanitizeLayout(entry?.layout)
    if (saved && typeof entry.id === 'string') {
      custom.push({ id: entry.id, name: entry.name, builtIn: false, layout: saved })
    }
  }
  const activeId =
    typeof value.activeId === 'string' &&
    (presetById(value.activeId, modeId) || custom.some((w) => w.id === value.activeId))
      ? value.activeId
      : fallback.activeId
  // a layout that validated but ended up with nothing open is not a layout
  return openPanels(layout).length ? { activeId, custom, layout } : { ...fallback, custom }
}
