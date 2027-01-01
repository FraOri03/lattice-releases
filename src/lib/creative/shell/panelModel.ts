import { creativePanels } from './panelRegistry'

/**
 * The panel layout, as pure data (25.2).
 *
 * Docking, floating, grouping, resizing, collapsing, closing and reopening are
 * transitions on a value — not state inside a component tree. Three reasons,
 * all of them from the issue:
 *
 *  1. **A panel must be renderable when its environment is inactive but
 *     retained** (#98: switching must not destroy state). Layout that lives in
 *     component state dies with the unmount; layout that is data does not.
 *  2. **It has to survive a reload**, be versioned, and be resettable.
 *  3. **It has to be testable without a DOM.** Every transition below is a
 *     function from layout to layout, so "drag panel A onto dock B" is an
 *     assertion about a value rather than a simulated pointer sequence.
 *
 * ## What is deliberately not here
 *
 * No drag library, no measurement, no pointer handling. `PanelHost` translates
 * a pointer gesture into one of these calls and renders the result. The one
 * warning #138 gives — do not reach for a general-purpose drag library without
 * checking it against React Flow and Monaco, which capture pointer events
 * aggressively — is answered by not needing one: the drop target is computed
 * from the layout and the pointer position, and the shell's own listeners do
 * the rest.
 */

/** Bumped when the shape below changes. A layout at another version is reset. */
export const PANEL_LAYOUT_VERSION = 1

export type DockSide = 'left' | 'right' | 'bottom'

/** A tabbed group of panels occupying one slot in a dock. */
export interface PanelGroup {
  id: string
  panels: string[]
  /** Which tab is on top. Always one of `panels`. */
  active: string
  collapsed: boolean
  /** Size along the dock axis, in px. */
  size: number
  /**
   * The column of a side dock the group is in (26.19), counted left to right;
   * absent is the first — every layout written before 26.19 has one column.
   */
  column?: number
}

/** A side dock's column (26.19): how wide it is, and whether it is collapsed to icons. */
export interface DockColumn {
  size?: number
  iconic?: boolean
}

export interface FloatingGroup extends PanelGroup {
  x: number
  y: number
  width: number
  height: number
}

export interface PanelLayout {
  version: number
  docks: Record<DockSide, PanelGroup[]>
  floating: FloatingGroup[]
  /** Panels the user closed. They stay in the catalogue and come back from it. */
  closed: string[]
  /** `Tab` hides every panel at once, and remembers that it did. */
  panelsHidden: boolean
  /**
   * A dock's own size across the canvas (26.15): the width of the left and
   * right docks, the height of the bottom one. Absent, it is the dock's first
   * group's size — as every layout written before 26.15 had it.
   */
  dockSize?: Partial<Record<DockSide, number>>
  /**
   * A dock collapsed to a strip of icons (26.15), as Illustrator's "Collapse to
   * icons": each panel a button that opens it beside the strip.
   */
  iconic?: Partial<Record<DockSide, boolean>>
  /**
   * The columns of a side dock after its first (26.19), left to right: a dock
   * holds several, as Illustrator's does — some collapsed to icons, others
   * open. The first column's width and icons are `dockSize` and `iconic`, as
   * they were when a dock was one column, so a layout from before reads as it
   * did; `columnsOf` reads them all as one list.
   */
  moreColumns?: Partial<Record<'left' | 'right', DockColumn[]>>
}

/** How narrow and how wide a dock may be made — the bottom dock's height likewise (26.15). */
export const DOCK_LIMITS: Record<DockSide, { min: number; max: number }> = {
  left: { min: 180, max: 640 },
  right: { min: 180, max: 640 },
  bottom: { min: 96, max: 560 },
}

/** The smallest a floating panel may be made: its header, and a little of what it holds. */
export const FLOATING_MIN = { width: 180, height: 96 }

/** The width of a dock collapsed to icons. */
export const ICON_STRIP = 36

export const EMPTY_LAYOUT: PanelLayout = {
  version: PANEL_LAYOUT_VERSION,
  docks: { left: [], right: [], bottom: [] },
  floating: [],
  closed: [],
  panelsHidden: false,
}

let groupSeq = 0
/** Group ids are layout-local and are never persisted across a reset. */
export function newGroupId(): string {
  groupSeq += 1
  return `grp${groupSeq}`
}

function clone(layout: PanelLayout): PanelLayout {
  return {
    ...layout,
    docks: {
      left: layout.docks.left.map((g) => ({ ...g, panels: [...g.panels] })),
      right: layout.docks.right.map((g) => ({ ...g, panels: [...g.panels] })),
      bottom: layout.docks.bottom.map((g) => ({ ...g, panels: [...g.panels] })),
    },
    floating: layout.floating.map((g) => ({ ...g, panels: [...g.panels] })),
    closed: [...layout.closed],
    ...(layout.dockSize ? { dockSize: { ...layout.dockSize } } : {}),
    ...(layout.iconic ? { iconic: { ...layout.iconic } } : {}),
    ...(layout.moreColumns
      ? {
          moreColumns: {
            ...(layout.moreColumns.left ? { left: layout.moreColumns.left.map((c) => ({ ...c })) } : {}),
            ...(layout.moreColumns.right ? { right: layout.moreColumns.right.map((c) => ({ ...c })) } : {}),
          },
        }
      : {}),
  }
}

const SIDES: DockSide[] = ['left', 'right', 'bottom']

/* ------------------------------------------------------------------ */
/* Columns (26.19)                                                     */
/* ------------------------------------------------------------------ */

export type SideDock = 'left' | 'right'

const isSideDock = (side: DockSide): side is SideDock => side !== 'bottom'

/** The column a docked group is in — 0 for the bottom dock, which is one row. */
export function columnOf(group: Pick<PanelGroup, 'column'>): number {
  return Number.isInteger(group.column) && (group.column ?? 0) > 0 ? (group.column as number) : 0
}

/** How many columns a dock has: as many as its groups are in, none when it is empty. */
export function columnCount(layout: PanelLayout, side: DockSide): number {
  const groups = layout.docks[side]
  if (!groups.length) return 0
  if (!isSideDock(side)) return 1
  return Math.max(...groups.map(columnOf)) + 1
}

/** A dock's columns, left to right, as one list — the first from the 26.15 fields, the rest from `moreColumns`. */
export function columnsOf(layout: PanelLayout, side: DockSide): DockColumn[] {
  const count = Math.max(1, columnCount(layout, side))
  const first: DockColumn = {
    ...(layout.dockSize?.[side] !== undefined ? { size: layout.dockSize[side] } : {}),
    ...(layout.iconic?.[side] ? { iconic: true } : {}),
  }
  const more = isSideDock(side) ? (layout.moreColumns?.[side] ?? []) : []
  const out: DockColumn[] = [first]
  for (let c = 1; c < count; c++) out.push({ ...(more[c - 1] ?? {}) })
  return out
}

/** Write a dock's columns back: the first to the 26.15 fields, the rest to `moreColumns`. */
function writeColumns(next: PanelLayout, side: DockSide, columns: readonly DockColumn[]): void {
  const [first, ...rest] = columns.length ? columns : [{}]
  const dockSize = { ...next.dockSize }
  if (first.size !== undefined) dockSize[side] = first.size
  else delete dockSize[side]
  next.dockSize = dockSize
  const iconic = { ...next.iconic }
  if (first.iconic) iconic[side] = true
  else delete iconic[side]
  next.iconic = iconic
  if (!isSideDock(side)) return
  const more = { ...next.moreColumns }
  if (rest.length) more[side] = rest.map((c) => ({ ...c }))
  else delete more[side]
  next.moreColumns = more
}

/** A column's width when it is open, within the dock's limits. */
export function columnWidth(layout: PanelLayout, side: DockSide, column: number): number {
  if (column === 0) return dockSizeOf(layout, side)
  const settings = columnsOf(layout, side)[column]
  const fallback = layout.docks[side].find((g) => columnOf(g) === column)?.size ?? 280
  return clampDock(side, settings?.size ?? fallback)
}

export function isColumnIconic(layout: PanelLayout, side: DockSide, column: number): boolean {
  return !!columnsOf(layout, side)[column]?.iconic
}

/** How much of the window a dock takes across, as it is drawn: each column open or as icons. */
export function dockWidth(layout: PanelLayout, side: DockSide): number {
  if (layout.panelsHidden || !layout.docks[side].length) return 0
  if (!isSideDock(side)) return isIconic(layout, side) ? ICON_STRIP : dockSizeOf(layout, side)
  let width = 0
  for (let c = 0; c < columnCount(layout, side); c++) width += isColumnIconic(layout, side, c) ? ICON_STRIP : columnWidth(layout, side, c)
  return width
}

/** Make room for a new column at `at`: every column from there moves one right. */
function insertColumnAt(next: PanelLayout, side: SideDock, at: number): void {
  const columns = columnsOf(next, side)
  const count = columnCount(next, side)
  const where = Math.max(0, Math.min(at, count))
  for (const g of next.docks[side]) if (columnOf(g) >= where) g.column = columnOf(g) + 1
  const list = count ? columns : []
  list.splice(where, 0, {})
  writeColumns(next, side, list)
}

/** Drop the columns no group is in any more, closing the gaps. */
function compactColumns(next: PanelLayout, side: DockSide): void {
  if (!isSideDock(side)) return
  const used = [...new Set(next.docks[side].map(columnOf))].sort((a, b) => a - b)
  const columns = columnsOf(next, side)
  const kept = used.map((c) => columns[c] ?? {})
  for (const g of next.docks[side]) {
    const c = used.indexOf(columnOf(g))
    if (c > 0) g.column = c
    else delete g.column
  }
  // groups are kept in column order, so a dock reads its columns left to right
  next.docks[side].sort((a, b) => columnOf(a) - columnOf(b))
  writeColumns(next, side, kept.length ? kept : [columns[0] ?? {}])
}

/** Put a group into column `column` at `index` among that column's groups. */
function placeInColumn(groups: PanelGroup[], group: PanelGroup, column: number, index: number | undefined): void {
  if (column > 0) group.column = column
  else delete group.column
  const inColumn = groups.map((g, i) => ({ g, i })).filter(({ g }) => columnOf(g) === column)
  let at: number
  if (inColumn.length === 0) {
    // after every group of an earlier column
    const before = groups.filter((g) => columnOf(g) < column).length
    at = before
  } else if (index === undefined || index >= inColumn.length) at = inColumn[inColumn.length - 1].i + 1
  else at = inColumn[Math.max(0, index)].i
  groups.splice(at, 0, group)
}

function allGroups(layout: PanelLayout): (PanelGroup | FloatingGroup)[] {
  return [...SIDES.flatMap((s) => layout.docks[s]), ...layout.floating]
}

/** Where a panel currently is, or `null` if it is closed. */
export function locate(
  layout: PanelLayout,
  panelId: string,
): { where: DockSide | 'floating'; groupId: string } | null {
  for (const side of SIDES) {
    const group = layout.docks[side].find((g) => g.panels.includes(panelId))
    if (group) return { where: side, groupId: group.id }
  }
  const floating = layout.floating.find((g) => g.panels.includes(panelId))
  return floating ? { where: 'floating', groupId: floating.id } : null
}

export function isOpen(layout: PanelLayout, panelId: string): boolean {
  return locate(layout, panelId) !== null
}

/** Remove a panel from wherever it is, dropping any group it emptied. */
function detach(layout: PanelLayout, panelId: string): PanelLayout {
  const next = clone(layout)
  const prune = <G extends PanelGroup>(groups: G[]): G[] =>
    groups
      .map((g) => {
        if (!g.panels.includes(panelId)) return g
        const panels = g.panels.filter((p) => p !== panelId)
        return { ...g, panels, active: panels.includes(g.active) ? g.active : panels[0] }
      })
      .filter((g) => g.panels.length > 0)
  for (const side of SIDES) next.docks[side] = prune(next.docks[side])
  next.floating = prune(next.floating)
  for (const side of SIDES) compactColumns(next, side)
  return next
}

/**
 * Dock a panel into `side`. With `groupId`, it joins that group as a tab; with
 * `index`, it becomes a new group at that position.
 */
export interface DockTarget {
  /** Join this group as a tab. */
  groupId?: string
  /** A new group at this place among the column's groups. */
  index?: number
  /** The column of a side dock, left to right (26.19). */
  column?: number
  /** A new column at this place, the panel its first group (26.19). */
  newColumn?: number
}

export function dock(layout: PanelLayout, panelId: string, side: DockSide, target: DockTarget = {}): PanelLayout {
  const panel = creativePanels.get(panelId)
  if (!panel) throw new Error(`unknown panel: ${panelId}`)
  // a panel alone in its group takes the group with it: the target is read past it
  const home = layout.docks[side].find((g) => g.panels.length === 1 && g.panels[0] === panelId)
  if (home) {
    const moved = target.groupId === home.id ? null : targetWithout(layout, home.id, side, target)
    if (!moved) return layout
    target = moved
  }
  const next = detach(layout, panelId)
  next.closed = next.closed.filter((id) => id !== panelId)
  if (target.groupId) {
    const group = next.docks[side].find((g) => g.id === target.groupId)
    if (group) {
      group.panels.push(panelId)
      group.active = panelId
      group.collapsed = false
      return next
    }
  }
  const group: PanelGroup = {
    id: newGroupId(),
    panels: [panelId],
    active: panelId,
    collapsed: false,
    size: panel.defaultSize,
  }
  placeNewGroup(next, side, group, target)
  return next
}

/**
 * A drop target is read off the layout as it is drawn — the moving group
 * still in it — and applied once the group has left. Taking it out shifts
 * what came after it: a group below it in its column moves up one, and when
 * it was alone in its column, every column after it moves one toward the
 * first. This reads the target as it is without the group, so the drop lands
 * where the preview showed it; null when the drop would put the group back
 * where it is.
 */
function targetWithout(layout: PanelLayout, groupId: string, side: DockSide, target: DockTarget): DockTarget | null {
  if (target.groupId) return target
  const groups = layout.docks[side]
  const moving = groups.find((g) => g.id === groupId)
  if (!moving) return target
  const column = columnOf(moving)
  const inColumn = groups.filter((g) => columnOf(g) === column)
  const alone = inColumn.length === 1
  if (target.newColumn !== undefined && isSideDock(side)) {
    if (!alone) return target
    // a new column on either side of its own: where it already is
    if (target.newColumn === column || target.newColumn === column + 1) return null
    return { ...target, newColumn: target.newColumn > column ? target.newColumn - 1 : target.newColumn }
  }
  const into = isSideDock(side) ? Math.max(0, target.column ?? 0) : 0
  if (into === column) {
    const at = inColumn.indexOf(moving)
    const index = Math.max(0, Math.min(target.index ?? inColumn.length, inColumn.length))
    // just above itself or just below: it stays
    if (index === at || index === at + 1) return null
    return { ...target, index: index > at ? index - 1 : index }
  }
  if (alone && into > column) return { ...target, column: into - 1 }
  return target
}

/** A new group into a dock: a new column, a column at a place, or the end of the first column. */
function placeNewGroup(next: PanelLayout, side: DockSide, group: PanelGroup, target: DockTarget): void {
  if (isSideDock(side) && target.newColumn !== undefined && next.docks[side].length) {
    const at = Math.max(0, Math.min(target.newColumn, columnCount(next, side)))
    insertColumnAt(next, side, at)
    placeInColumn(next.docks[side], group, at, 0)
    return
  }
  const column = isSideDock(side) ? Math.max(0, Math.min(target.column ?? 0, Math.max(0, columnCount(next, side) - 1))) : 0
  placeInColumn(next.docks[side], group, column, target.index)
}

/** Pull a panel out of its dock into a floating window at (x, y). */
export function float(
  layout: PanelLayout,
  panelId: string,
  at: { x: number; y: number; width?: number; height?: number },
): PanelLayout {
  const panel = creativePanels.get(panelId)
  if (!panel) throw new Error(`unknown panel: ${panelId}`)
  const next = detach(layout, panelId)
  next.closed = next.closed.filter((id) => id !== panelId)
  next.floating.push({
    id: newGroupId(),
    panels: [panelId],
    active: panelId,
    collapsed: false,
    size: panel.defaultSize,
    x: at.x,
    y: at.y,
    width: at.width ?? panel.defaultSize,
    height: at.height ?? 320,
  })
  return next
}

export function moveFloating(
  layout: PanelLayout,
  groupId: string,
  at: { x: number; y: number },
): PanelLayout {
  const next = clone(layout)
  const group = next.floating.find((g) => g.id === groupId)
  if (group) {
    group.x = at.x
    group.y = at.y
  }
  return next
}

/** Resize a group along its dock axis, never below the panel's own minimum. */
export function resizeGroup(layout: PanelLayout, groupId: string, size: number): PanelLayout {
  const next = clone(layout)
  const group = allGroups(next).find((g) => g.id === groupId)
  if (!group) return next
  const min = Math.max(
    ...group.panels.map((id) => creativePanels.get(id)?.minSize ?? 160),
  )
  group.size = Math.max(min, Math.round(size))
  return next
}

export function setActiveTab(layout: PanelLayout, groupId: string, panelId: string): PanelLayout {
  const next = clone(layout)
  const group = allGroups(next).find((g) => g.id === groupId)
  if (group && group.panels.includes(panelId)) group.active = panelId
  return next
}

export function toggleCollapsed(layout: PanelLayout, groupId: string): PanelLayout {
  const next = clone(layout)
  const group = allGroups(next).find((g) => g.id === groupId)
  if (group) group.collapsed = !group.collapsed
  return next
}

/** Reorder a group within its dock. */
export function reorderGroup(
  layout: PanelLayout,
  side: DockSide,
  groupId: string,
  index: number,
): PanelLayout {
  const next = clone(layout)
  const groups = next.docks[side]
  const from = groups.findIndex((g) => g.id === groupId)
  if (from === -1) return next
  const [group] = groups.splice(from, 1)
  // within its own column (26.19): the index is among that column's groups, and the dock stays in column order
  placeInColumn(groups, group, columnOf(group), Math.max(0, index))
  return next
}

/**
 * Close a panel. It leaves the layout and joins `closed`, from where the panel
 * catalogue always brings it back — nothing can be lost by closing it.
 */
export function closePanel(layout: PanelLayout, panelId: string): PanelLayout {
  const next = detach(layout, panelId)
  if (!next.closed.includes(panelId)) next.closed.push(panelId)
  return next
}

/** Reopen a closed panel at the home its registration declares. */
export function openPanel(layout: PanelLayout, panelId: string): PanelLayout {
  const panel = creativePanels.get(panelId)
  if (!panel) throw new Error(`unknown panel: ${panelId}`)
  if (isOpen(layout, panelId)) return layout
  return panel.home === 'floating'
    ? float(layout, panelId, { x: 120, y: 120 })
    : dock(layout, panelId, panel.home)
}

/**
 * Put a panel in front of the person: open it if it was closed, and where it
 * is already open make it the tab on top of its group, with the group unfolded,
 * its dock out of the strip of icons and the panels shown. `openPanel` leaves
 * a panel that is open as it is — right for the catalogue, which brings back
 * what was closed — but a panel asked for by something the person did (a
 * double-click on a layer) has to be seen, not merely somewhere.
 *
 * An unknown panel is left alone rather than thrown at: the request came from
 * a surface that does not know which panels this environment registers.
 */
export function revealPanel(layout: PanelLayout, panelId: string, beside?: string): PanelLayout {
  if (!creativePanels.get(panelId)) return layout
  // opened from another panel it belongs with: a tab of that one's group (26.21)
  const host = beside && !locate(layout, panelId) ? locate(layout, beside) : null
  const opened = host && host.where !== 'floating' ? dock(layout, panelId, host.where, { groupId: host.groupId }) : openPanel(layout, panelId)
  const at = locate(opened, panelId)
  if (!at) return opened
  const next = clone(opened)
  const group = allGroups(next).find((g) => g.id === at.groupId)
  if (!group) return opened
  group.active = panelId
  group.collapsed = false
  next.panelsHidden = false
  if (at.where !== 'floating') {
    const column = columnOf(group)
    if (isColumnIconic(next, at.where, column)) return toggleIconic(next, at.where, column)
  }
  return next
}

export function togglePanels(layout: PanelLayout): PanelLayout {
  return { ...clone(layout), panelsHidden: !layout.panelsHidden }
}

/** How big a dock is across the canvas, in px — see `PanelLayout.dockSize` (26.15). */
export function dockSizeOf(layout: PanelLayout, side: DockSide): number {
  const size = layout.dockSize?.[side] ?? layout.docks[side][0]?.size ?? (side === 'bottom' ? 200 : 280)
  return clampDock(side, size)
}

function clampDock(side: DockSide, size: number): number {
  const { min, max } = DOCK_LIMITS[side]
  return Math.max(min, Math.min(max, Math.round(size)))
}

/** Make a dock wider or narrower (the bottom one taller or shorter), within its limits (26.15) — its first column. */
export function resizeDock(layout: PanelLayout, side: DockSide, size: number): PanelLayout {
  const next = clone(layout)
  next.dockSize = { ...next.dockSize, [side]: clampDock(side, size) }
  return next
}

/** Make one column of a side dock wider or narrower (26.19). */
export function resizeColumn(layout: PanelLayout, side: DockSide, column: number, size: number): PanelLayout {
  if (column === 0) return resizeDock(layout, side, size)
  const next = clone(layout)
  const columns = columnsOf(next, side)
  if (!columns[column]) return next
  columns[column] = { ...columns[column], size: clampDock(side, size) }
  writeColumns(next, side, columns)
  return next
}

/** Is a dock's first column — the dock, when it has one — collapsed to icons. */
export function isIconic(layout: PanelLayout, side: DockSide): boolean {
  return !!layout.iconic?.[side]
}

/** Collapse a dock's column to a strip of icons, or expand it back (26.15; a column of its own since 26.19). */
export function toggleIconic(layout: PanelLayout, side: DockSide, column = 0): PanelLayout {
  const next = clone(layout)
  if (column === 0) {
    next.iconic = { ...next.iconic, [side]: !layout.iconic?.[side] }
    return next
  }
  const columns = columnsOf(next, side)
  if (!columns[column]) return next
  columns[column] = { ...columns[column], iconic: !columns[column].iconic }
  writeColumns(next, side, columns)
  return next
}

/** Move and size a floating panel at once — what dragging one of its edges does (26.15). */
export function resizeFloating(
  layout: PanelLayout,
  groupId: string,
  rect: { x?: number; y?: number; width: number; height: number },
): PanelLayout {
  const next = clone(layout)
  const group = next.floating.find((g) => g.id === groupId)
  if (!group) return next
  group.width = Math.max(FLOATING_MIN.width, Math.round(rect.width))
  group.height = Math.max(FLOATING_MIN.height, Math.round(rect.height))
  if (rect.x !== undefined) group.x = Math.round(rect.x)
  if (rect.y !== undefined) group.y = Math.round(rect.y)
  return next
}

function findGroup(layout: PanelLayout, groupId: string): { group: PanelGroup | FloatingGroup; where: DockSide | 'floating' } | null {
  for (const side of SIDES) {
    const group = layout.docks[side].find((g) => g.id === groupId)
    if (group) return { group, where: side }
  }
  const floating = layout.floating.find((g) => g.id === groupId)
  return floating ? { group: floating, where: 'floating' } : null
}

function withoutGroup(layout: PanelLayout, groupId: string): PanelLayout {
  const next = clone(layout)
  for (const side of SIDES) next.docks[side] = next.docks[side].filter((g) => g.id !== groupId)
  next.floating = next.floating.filter((g) => g.id !== groupId)
  for (const side of SIDES) compactColumns(next, side)
  return next
}

/**
 * Dock a whole group — every tab of it — as Illustrator docks a panel group
 * dragged by its title bar (26.15). With `groupId`, its panels join that
 * group as tabs; otherwise it becomes a group of its own at `index`.
 */
export function dockGroup(layout: PanelLayout, groupId: string, side: DockSide, target: DockTarget = {}): PanelLayout {
  const found = findGroup(layout, groupId)
  if (!found || target.groupId === groupId) return layout
  if (found.where === side) {
    const moved = targetWithout(layout, groupId, side, target)
    if (!moved) return layout
    target = moved
  }
  const moving = found.group
  const next = withoutGroup(layout, groupId)
  if (target.groupId) {
    const into = next.docks[side].find((g) => g.id === target.groupId)
    if (into) {
      into.panels.push(...moving.panels)
      into.active = moving.active
      into.collapsed = false
      return next
    }
  }
  const group: PanelGroup = {
    id: moving.id,
    panels: [...moving.panels],
    active: moving.active,
    collapsed: false,
    size: moving.size,
  }
  placeNewGroup(next, side, group, target)
  return next
}

/** Tear a whole group out of its dock into a floating window, tabs and all (26.15). */
export function floatGroup(
  layout: PanelLayout,
  groupId: string,
  at: { x: number; y: number; width?: number; height?: number },
): PanelLayout {
  const found = findGroup(layout, groupId)
  if (!found) return layout
  if (found.where === 'floating') return moveFloating(layout, groupId, at)
  const moving = found.group
  const next = withoutGroup(layout, groupId)
  next.floating.push({
    id: moving.id,
    panels: [...moving.panels],
    active: moving.active,
    collapsed: false,
    size: moving.size,
    // a window is in no column
    x: Math.round(at.x),
    y: Math.round(at.y),
    width: Math.max(FLOATING_MIN.width, Math.round(at.width ?? 260)),
    height: Math.max(FLOATING_MIN.height, Math.round(at.height ?? 320)),
  })
  return next
}

/**
 * Move the boundary between two stacked groups of a dock (26.15). Group sizes
 * share the dock's length in proportion; `delta` is in pixels of a dock
 * `length` long, and neither group is left shorter than `minPx`.
 */
export function resizeBetween(
  layout: PanelLayout,
  side: DockSide,
  index: number,
  delta: number,
  length: number,
  minPx = 72,
): PanelLayout {
  const next = clone(layout)
  const groups = next.docks[side]
  const a = groups[index]
  // the line is between a group and the next one of its own column (26.19)
  const b = a ? groups.slice(index + 1).find((g) => columnOf(g) === columnOf(a)) : undefined
  if (!a || !b || length <= 0) return next
  const total = groups.filter((g) => columnOf(g) === columnOf(a)).reduce((sum, g) => sum + g.size, 0)
  const perPx = total / length
  const pair = a.size + b.size
  const min = minPx * perPx
  if (pair < min * 2) return next
  const sizeA = Math.max(min, Math.min(pair - min, a.size + delta * perPx))
  a.size = sizeA
  b.size = pair - sizeA
  return next
}

/** Every panel currently placed somewhere, in dock then floating order. */
export function openPanels(layout: PanelLayout): string[] {
  return allGroups(layout).flatMap((g) => g.panels)
}

/**
 * Validate a layout that came back from storage.
 *
 * A corrupt persisted layout falls back to the caller's default rather than
 * crashing: #138 asks for it, and the reason is that a layout is the one piece
 * of state a user cannot repair from inside the app once it stops rendering.
 * Panels that no longer exist (an environment removed one, or the layout was
 * written by a build that had more) are dropped rather than invalidating the
 * whole layout.
 */
export function sanitizeLayout(value: unknown): PanelLayout | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<PanelLayout>
  if (raw.version !== PANEL_LAYOUT_VERSION) return null
  if (!raw.docks || typeof raw.docks !== 'object') return null

  const seen = new Set<string>()
  const cleanGroup = <G extends PanelGroup>(g: G): G | null => {
    if (!g || !Array.isArray(g.panels)) return null
    const panels = g.panels.filter((id) => {
      if (typeof id !== 'string' || !creativePanels.get(id) || seen.has(id)) return false
      seen.add(id)
      return true
    })
    if (!panels.length) return null
    const { column, ...rest } = g
    return {
      ...rest,
      panels,
      active: panels.includes(g.active) ? g.active : panels[0],
      collapsed: !!g.collapsed,
      size: Number.isFinite(g.size) ? g.size : 280,
      // a side dock's column (26.19): a whole number, or the first
      ...(Number.isInteger(column) && (column as number) > 0 ? { column } : {}),
    } as G
  }

  const docks = { left: [], right: [], bottom: [] } as Record<DockSide, PanelGroup[]>
  for (const side of SIDES) {
    const groups = (raw.docks as Record<string, unknown>)[side]
    if (!Array.isArray(groups)) continue
    for (const g of groups) {
      const cleaned = cleanGroup(g as PanelGroup)
      if (cleaned) docks[side].push(cleaned)
    }
  }
  // the bottom dock is one row: a column there means nothing
  for (const g of docks.bottom) delete g.column
  const floating: FloatingGroup[] = []
  for (const g of Array.isArray(raw.floating) ? raw.floating : []) {
    const cleaned = cleanGroup(g as FloatingGroup)
    if (cleaned) {
      delete cleaned.column
      floating.push({
        ...cleaned,
        x: Number.isFinite(cleaned.x) ? cleaned.x : 120,
        y: Number.isFinite(cleaned.y) ? cleaned.y : 120,
        width: Number.isFinite(cleaned.width) ? cleaned.width : cleaned.size,
        height: Number.isFinite(cleaned.height) ? cleaned.height : 320,
      })
    }
  }
  // 26.15's dock sizes and icon strips: kept where they are numbers and booleans, dropped otherwise
  const dockSize: Partial<Record<DockSide, number>> = {}
  const iconic: Partial<Record<DockSide, boolean>> = {}
  for (const side of SIDES) {
    const size = (raw.dockSize as Record<string, unknown> | undefined)?.[side]
    if (typeof size === 'number' && Number.isFinite(size)) dockSize[side] = clampDock(side, size)
    if ((raw.iconic as Record<string, unknown> | undefined)?.[side] === true) iconic[side] = true
  }
  // 26.19's further columns: a width that is a number, icons that are true; the rest dropped
  const moreColumns: Partial<Record<SideDock, DockColumn[]>> = {}
  for (const side of ['left', 'right'] as const) {
    const list = (raw.moreColumns as Record<string, unknown> | undefined)?.[side]
    if (!Array.isArray(list)) continue
    moreColumns[side] = list.map((c) => {
      const column = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
      return {
        ...(typeof column.size === 'number' && Number.isFinite(column.size) ? { size: clampDock(side, column.size) } : {}),
        ...(column.iconic === true ? { iconic: true } : {}),
      }
    })
  }
  const layout: PanelLayout = {
    version: PANEL_LAYOUT_VERSION,
    docks,
    floating,
    closed: Array.isArray(raw.closed) ? raw.closed.filter((id) => typeof id === 'string') : [],
    panelsHidden: !!raw.panelsHidden,
    ...(Object.keys(dockSize).length ? { dockSize } : {}),
    ...(Object.keys(iconic).length ? { iconic } : {}),
    ...(Object.keys(moreColumns).length ? { moreColumns } : {}),
  }
  // columns no group is in are closed up, so a stored gap cannot leave an empty column
  for (const side of SIDES) compactColumns(layout, side)
  if (layout.dockSize && !Object.keys(layout.dockSize).length) delete layout.dockSize
  if (layout.iconic && !Object.keys(layout.iconic).length) delete layout.iconic
  if (layout.moreColumns && !Object.keys(layout.moreColumns).length) delete layout.moreColumns
  return layout
}

/**
 * The drop target a pointer at (x, y) is over, given the shell geometry.
 *
 * Pure, so "dragging a panel shows a drop preview before the drop" is a value
 * the shell renders rather than a behaviour it improvises: the same call
 * produces the preview during the drag and the layout change on release, which
 * is what makes the preview honest.
 */
export interface ShellGeometry {
  width: number
  height: number
  leftWidth: number
  rightWidth: number
  bottomHeight: number
  /**
   * Where the left dock begins across the frame. The tool rail is between it
   * and the frame's edge, so the left dock does not start at 0 — absent, it
   * does, as a frame without a rail has it.
   */
  leftStart?: number
  /**
   * Each docked group's top and bottom as drawn, measured: a column starts
   * under its own bar, a collapsed group is its header, a column of icons a
   * stack of buttons — none of them its size's share of the frame's height.
   * Absent, a column's groups share the height by their sizes.
   */
  groupSpans?: Readonly<Record<string, { top: number; bottom: number }>>
}

export type DropTarget =
  /** A new group at `index` among a column's groups — the first column when `column` is absent. */
  | { kind: 'dock'; side: DockSide; index: number; column?: number }
  /** A new column at `column`, left to right, between two columns or beside the canvas (26.19). */
  | { kind: 'column'; side: SideDock; column: number }
  | { kind: 'group'; side: DockSide; groupId: string }
  | { kind: 'float'; x: number; y: number }

/** How near a column's side a pointer has to be for a drop to make a new column there (26.19). */
export const COLUMN_STRIP = 12

/** A side dock's columns across the frame, left to right: where each starts and ends. */
export function columnSpans(layout: PanelLayout, side: SideDock, geometry: Pick<ShellGeometry, 'width' | 'leftStart'>): { column: number; x0: number; x1: number; iconic: boolean }[] {
  const out: { column: number; x0: number; x1: number; iconic: boolean }[] = []
  let x = side === 'left' ? (geometry.leftStart ?? 0) : geometry.width - dockWidth(layout, side)
  for (let c = 0; c < columnCount(layout, side); c++) {
    const iconic = isColumnIconic(layout, side, c)
    const w = iconic ? ICON_STRIP : columnWidth(layout, side, c)
    out.push({ column: c, x0: x, x1: x + w, iconic })
    x += w
  }
  return out
}

export function dropTargetAt(
  layout: PanelLayout,
  geometry: ShellGeometry,
  point: { x: number; y: number },
): DropTarget {
  const edge = 48
  if (point.x < 0 || point.y < 0 || point.x > geometry.width || point.y > geometry.height) {
    // outside the shell: a floating window where the pointer let go, kept inside on drop
    return { kind: 'float', x: point.x, y: point.y }
  }
  // the tool rail is between the frame's edge and the left dock
  const leftStart = geometry.leftStart ?? 0
  for (const side of ['left', 'right'] as const) {
    const near = side === 'left' ? point.x <= leftStart + Math.max(edge, geometry.leftWidth) + COLUMN_STRIP : point.x >= geometry.width - Math.max(edge, geometry.rightWidth) - COLUMN_STRIP
    if (!near) continue
    if (!layout.docks[side].length || layout.panelsHidden) {
      // an empty dock: its edge — the left one's beside the rail, the rail included
      if (side === 'left' ? point.x <= leftStart + edge : point.x >= geometry.width - edge) return { kind: 'dock', side, index: 0 }
      continue
    }
    const spans = columnSpans(layout, side, geometry)
    // over the rail, past the left dock's outer edge: its outer column
    const x = side === 'left' ? Math.max(point.x, spans[0].x0) : point.x
    // beside the canvas, a strip of its own: a new column there
    const inner = side === 'left' ? spans[spans.length - 1].x1 : spans[0].x0
    if (Math.abs(x - inner) <= COLUMN_STRIP) return { kind: 'column', side, column: side === 'left' ? spans.length : 0 }
    for (const span of spans) {
      if (x < span.x0 || x > span.x1) continue
      // the line between two columns: a new column between them
      if (span.column > 0 && x - span.x0 <= COLUMN_STRIP / 2) return { kind: 'column', side, column: span.column }
      if (span.column < spans.length - 1 && span.x1 - x <= COLUMN_STRIP / 2) return { kind: 'column', side, column: span.column + 1 }
      return groupAt(layout, side, span.column, point.y, geometry)
    }
  }
  if (point.y >= geometry.height - Math.max(edge, geometry.bottomHeight)) {
    return { kind: 'dock', side: 'bottom', index: layout.docks.bottom.length }
  }
  return { kind: 'float', x: point.x, y: point.y }
}

/** The groups of one column, in order. */
function columnGroups(layout: PanelLayout, side: DockSide, column: number): PanelGroup[] {
  return layout.docks[side].filter((g) => columnOf(g) === column)
}

/**
 * Where each group of a column is, top to bottom: as measured, where the
 * geometry has every one of them, else its size's share of the frame's height.
 */
function groupBands(layout: PanelLayout, side: DockSide, column: number, geometry: ShellGeometry): { top: number; bottom: number }[] {
  const groups = columnGroups(layout, side, column)
  const measured = geometry.groupSpans
  const spans = measured ? groups.map((g) => measured[g.id]) : []
  // trusted as a column draws them: every one there, each below the one before
  if (spans.length && spans.every((s, i) => !!s && s.bottom > s.top && (i === 0 || s.top >= spans[i - 1]!.bottom - 1))) return spans as { top: number; bottom: number }[]
  const total = groups.reduce((sum, g) => sum + g.size, 0) || 1
  let top = 0
  return groups.map((g) => {
    const band = { top, bottom: top + (g.size / total) * geometry.height }
    top = band.bottom
    return band
  })
}

function groupAt(layout: PanelLayout, side: DockSide, column: number, y: number, geometry: ShellGeometry): DropTarget {
  const groups = columnGroups(layout, side, column)
  const bands = groupBands(layout, side, column, geometry)
  for (let i = 0; i < groups.length; i++) {
    const { top, bottom } = bands[i]
    const height = Math.max(1, bottom - top)
    // the middle half of a group is "join it as a tab"; the outer quarters are
    // "a new group above or below it" — the line a drop preview draws there
    if (y < top + height * 0.25) return { kind: 'dock', side, index: i, column }
    if (y <= top + height * 0.75) return { kind: 'group', side, groupId: groups[i].id }
    if (y < bottom) return { kind: 'dock', side, index: i + 1, column }
  }
  return { kind: 'dock', side, index: groups.length, column }
}

/**
 * Where to draw what a drop would do (26.19), in the frame's coordinates: a
 * blue strip where a new column would open, a blue line where a new group
 * would go between two, the edge of an empty dock. A group to join lights
 * itself; a float is the outline of the window. Null for those.
 */
export function dropIndicator(layout: PanelLayout, geometry: ShellGeometry, drop: DropTarget): { x: number; y: number; width: number; height: number; kind: 'strip' | 'line' | 'edge' } | null {
  if (drop.kind === 'column') {
    const spans = columnSpans(layout, drop.side, geometry)
    const x = drop.column >= spans.length ? (spans[spans.length - 1]?.x1 ?? 0) : (spans[drop.column]?.x0 ?? 0)
    return { kind: 'strip', x: x - 2, y: 0, width: 4, height: geometry.height }
  }
  if (drop.kind === 'dock' && drop.column !== undefined && drop.side !== 'bottom') {
    const span = columnSpans(layout, drop.side, geometry)[drop.column]
    if (!span) return null
    // the line is where the groups are drawn: above the one the index names, or under the last
    const bands = groupBands(layout, drop.side, drop.column, geometry)
    const y = drop.index < bands.length ? bands[drop.index].top : (bands[bands.length - 1]?.bottom ?? 0)
    return { kind: 'line', x: span.x0, y: Math.max(0, Math.min(geometry.height - 3, y - 1.5)), width: span.x1 - span.x0, height: 3 }
  }
  if (drop.kind === 'dock') {
    if (drop.side === 'left') return { kind: 'edge', x: geometry.leftStart ?? 0, y: 0, width: 48, height: geometry.height }
    if (drop.side === 'right') return { kind: 'edge', x: geometry.width - 48, y: 0, width: 48, height: geometry.height }
    return { kind: 'edge', x: 0, y: geometry.height - 48, width: geometry.width, height: 48 }
  }
  return null
}
