import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { IcChevronDown, IcChevronLeft, IcChevronRight, IcGrip, IcMore, IcX } from '@/components/Icons'
import { IcAppWindow, IcMonitor } from '@/components/IconsCreative'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { creativeText } from '@/lib/creative/tools/terminology'
import { creativePanels } from '@/lib/creative/shell/panelRegistry'
import {
  DOCK_LIMITS,
  FLOATING_MIN,
  ICON_STRIP,
  columnCount,
  columnOf,
  columnWidth,
  dockSizeOf,
  dockWidth,
  dropIndicator,
  dropTargetAt,
  isColumnIconic,
  isIconic,
  type DockSide,
  type DropTarget,
  type FloatingGroup,
  type PanelGroup,
  type PanelLayout,
  type ShellGeometry,
} from '@/lib/creative/shell/panelModel'
import { useI18n } from '@/lib/i18n'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { shellLayout, useCreativeShellStore, type ShellTarget } from '@/store/creativeShellStore'

/**
 * The panel system's renderer (25.2; moved, sized and collapsed as in
 * Illustrator since 26.15).
 *
 * The *model* is in `lib/creative/shell/panelModel.ts` and is pure. This turns
 * it into DOM and turns pointer gestures back into calls on it. Keeping the
 * split means every layout transition is testable without a browser, and the
 * component below has no state worth losing.
 *
 * ## What a person can do with a panel
 *
 *  - **drag a tab** out of its group — onto another group to join it as a tab,
 *    onto a dock's edge to make a group of its own there, or anywhere else to
 *    float it; **drag a group by its grip** to move all of its tabs at once, and
 *    a floating window by its title bar, docking it where it is let go;
 *  - **resize** a dock from its inner edge, the groups stacked in a dock from the
 *    line between them, and a floating window from its sides and corner — every
 *    one of these a separator the keyboard moves with the arrows;
 *  - **collapse** a group to its tabs (the chevron, or a double click on a
 *    floating window's title), and a dock's column to a **strip of icons**, each
 *    of which opens its panel beside the strip, as Illustrator's "Collapse to
 *    icons";
 *  - **arrange columns** (26.19): a side dock holds several columns side by
 *    side, as Illustrator's does — each open or as icons, each its own width. A
 *    panel or a group dragged to the line beside a column opens a new column
 *    there, and **a blue strip** shows where before the release; between two
 *    groups of a column a blue line shows where it would go; over a group, the
 *    group lights to say it would join it. Icons drag as tabs do.
 *
 * ## The drag does not use a drag library
 *
 * #138 warns against reaching for a general-purpose one without first checking
 * it against React Flow and Monaco, which capture pointer events aggressively.
 * The answer here is not to need one: a press on a tab or a grip starts
 * listening to the window; only a move past a few pixels makes it a drag, so a
 * click is still a click; each move asks the model where a drop would land
 * (`dropTargetAt`, pure) and the overlay shows that; the release applies it.
 * The preview and the drop use the same function, which is what makes the
 * preview honest rather than decorative. Until 26.15 the preview was asked
 * with the page's coordinates against a frame measured from the shell's own
 * corner, and a dock that was never measured — and every drop missed.
 *
 * ## Nothing can be lost by closing a panel
 *
 * The close button removes a panel from the layout and never from the
 * catalogue, and the catalogue is one click away in every dock header.
 */

/** The frame panels are laid out in: the shell's body, measured when asked. */
export interface PanelFrame {
  element: () => HTMLElement | null
  target: ShellTarget
}

const FrameContext = createContext<PanelFrame | null>(null)

export function PanelFrameProvider({ frame, children }: { frame: PanelFrame; children: ReactNode }) {
  return <FrameContext.Provider value={frame}>{children}</FrameContext.Provider>
}

/** A panel, a group or a floating window being dragged. */
export interface PanelDrag {
  /** One tab, or a whole group by its grip or its title bar. */
  kind: 'panel' | 'group'
  panelId: string | null
  groupId: string
  from: DockSide | 'floating'
  /** The pointer, in the frame's coordinates. */
  x: number
  y: number
  /** Where in the dragged thing the pointer took hold. */
  grabX: number
  grabY: number
  width: number
  height: number
}

interface DragState {
  drag: PanelDrag | null
  drop: DropTarget | null
}

export const usePanelDrag = create<DragState>(() => ({ drag: null, drop: null }))

/** How far a press must move before it is a drag rather than a click. */
const DRAG_THRESHOLD = 4

function layoutOf(target: ShellTarget): PanelLayout {
  return useCreativeShellStore.getState().workspaceFor(target.modeId, target.projectId, target.workMode).layout
}

/**
 * The frame's geometry as the drop target reads it: the docks as they are
 * drawn. Given the frame's element, what only the page knows is measured as
 * well — where the left dock begins (the tool rail is between it and the
 * frame's edge) and where each docked group is, top to bottom.
 */
export function frameGeometry(layout: PanelLayout, rect: { width: number; height: number }, element?: HTMLElement | null): ShellGeometry {
  // every column as it is drawn, open or as icons (26.19)
  const across = (side: DockSide) => dockWidth(layout, side)
  const geometry: ShellGeometry = {
    width: rect.width,
    height: rect.height,
    leftWidth: across('left'),
    rightWidth: across('right'),
    bottomHeight: across('bottom'),
  }
  if (!element) return geometry
  const frame = element.getBoundingClientRect()
  const left = element.querySelector('[data-panel-dock="left"]')
  const rail = element.querySelector('[data-tool-rail]')
  if (left) geometry.leftStart = left.getBoundingClientRect().left - frame.left
  else if (rail) geometry.leftStart = rail.getBoundingClientRect().right - frame.left
  const spans: Record<string, { top: number; bottom: number }> = {}
  for (const el of element.querySelectorAll<HTMLElement>('[data-panel-dock] [data-panel-group]')) {
    const id = el.getAttribute('data-panel-group')
    if (!id) continue
    const r = el.getBoundingClientRect()
    spans[id] = { top: r.top - frame.top, bottom: r.bottom - frame.top }
  }
  geometry.groupSpans = spans
  return geometry
}

/** Keep a floating window's title bar inside the frame, whatever was dragged where. */
function inside(x: number, y: number, width: number, rect: { width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.round(Math.max(-width + 64, Math.min(rect.width - 64, x))),
    y: Math.round(Math.max(0, Math.min(rect.height - 28, y))),
  }
}

/**
 * Start listening for a drag from a press. Returns nothing: the window's
 * listeners end with the release (or Escape), and nothing happens at all if
 * the pointer never moves past the threshold.
 */
function beginDrag(
  event: React.PointerEvent,
  frame: PanelFrame,
  what: Omit<PanelDrag, 'x' | 'y' | 'grabX' | 'grabY' | 'width' | 'height'>,
  box: { left: number; top: number; width: number; height: number },
): void {
  if (event.button !== 0) return
  const element = frame.element()
  if (!element) return
  const startX = event.clientX
  const startY = event.clientY
  let started = false
  const local = (e: PointerEvent) => {
    const rect = element.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, rect }
  }
  const move = (e: PointerEvent) => {
    if (!started) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD) return
      started = true
      document.body.style.userSelect = 'none'
    }
    const { x, y, rect } = local(e)
    const frameRect = element.getBoundingClientRect()
    const drag: PanelDrag = {
      ...what,
      x,
      y,
      grabX: startX - box.left,
      grabY: startY - box.top,
      width: box.width,
      height: box.height,
    }
    const layout = layoutOf(frame.target)
    let drop = dropTargetAt(layout, frameGeometry(layout, rect, element), { x, y })
    // a group cannot join itself
    if (drop.kind === 'group' && drop.groupId === what.groupId && what.kind === 'group') drop = { kind: 'float', x, y }
    // a floating window moves with the pointer, as a window does
    if (what.from === 'floating' && what.kind === 'group' && drop.kind === 'float') {
      const at = inside(x - drag.grabX, y - drag.grabY, box.width, frameRect)
      shellLayout.moveFloating(frame.target, what.groupId, at)
    }
    usePanelDrag.setState({ drag, drop })
  }
  const finish = (apply: boolean) => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    document.body.style.userSelect = ''
    const { drag, drop } = usePanelDrag.getState()
    usePanelDrag.setState({ drag: null, drop: null })
    if (!apply || !started || !drag || !drop) return
    // let go over the group it came from: nothing moves
    if (drop.kind === 'group' && drop.groupId === drag.groupId) return
    const rect = element.getBoundingClientRect()
    const target = frame.target
    if (drop.kind === 'float') {
      const at = inside(drag.x - drag.grabX, drag.y - drag.grabY, drag.width, rect)
      if (drag.kind === 'panel' && drag.panelId) shellLayout.float(target, drag.panelId, at)
      else if (drag.from !== 'floating') shellLayout.floatGroup(target, drag.groupId, { ...at, width: drag.width, height: drag.height })
      return
    }
    const at =
      drop.kind === 'group'
        ? { groupId: drop.groupId }
        : drop.kind === 'column'
          ? { newColumn: drop.column }
          : { index: drop.index, ...(drop.column !== undefined ? { column: drop.column } : {}) }
    if (drag.kind === 'panel' && drag.panelId) shellLayout.dock(target, drag.panelId, drop.side, at)
    else shellLayout.dockGroup(target, drag.groupId, drop.side, at)
  }
  const up = () => finish(true)
  const cancel = () => finish(false)
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !started) return
    e.preventDefault()
    e.stopPropagation()
    finish(false)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}

function boxOf(element: Element | null, frame: PanelFrame) {
  const rect = element?.getBoundingClientRect()
  const origin = frame.element()?.getBoundingClientRect()
  if (!rect || !origin) return { left: 0, top: 0, width: 260, height: 320 }
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

/* ------------------------------------------------------------------ */
/* Separators                                                          */
/* ------------------------------------------------------------------ */

/**
 * A line to drag — the edge of a dock, the boundary between two groups, a
 * floating window's side — that the keyboard moves too: a separator with its
 * value, as WAI-ARIA's window splitter. `onDelta` is called with the pixels
 * the line moved since the last call; Home and End set the value itself, to
 * its least and its most, through `onValue`.
 */
function Separator({
  orientation,
  label,
  value,
  min,
  max,
  className,
  onDelta,
  onValue,
}: {
  /** Of the line itself: a vertical line is dragged sideways. */
  orientation: 'vertical' | 'horizontal'
  label: string
  /** Where the line is, in pixels: a splitter that can be focused has to say. */
  value: number
  min: number
  max: number
  className: string
  onDelta: (delta: number) => void
  onValue?: (value: number) => void
}) {
  const [active, setActive] = useState(false)
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      className={`${className} z-10 touch-none bg-transparent transition-colors hover:bg-accent/40 focus-visible:bg-accent/60 focus-visible:outline-none ${
        active ? 'bg-accent/60' : ''
      } ${orientation === 'vertical' ? 'cursor-col-resize' : 'cursor-row-resize'}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        let last = orientation === 'vertical' ? event.clientX : event.clientY
        setActive(true)
        const move = (e: PointerEvent) => {
          const now = orientation === 'vertical' ? e.clientX : e.clientY
          if (now !== last) onDelta(now - last)
          last = now
        }
        const end = () => {
          setActive(false)
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', end)
          window.removeEventListener('pointercancel', end)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 64 : 16
        const back = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp'
        const forward = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown'
        if (event.key === back) onDelta(-step)
        else if (event.key === forward) onDelta(step)
        else if (event.key === 'Home' && onValue) onValue(min)
        else if (event.key === 'End' && onValue) onValue(max)
        else return
        event.preventDefault()
      }}
    />
  )
}

/** Two chevrons: Illustrator's sign for collapsing a dock to icons, and for expanding it. */
function DoubleChevron({ pointing }: { pointing: 'left' | 'right' }) {
  const Ic = pointing === 'left' ? IcChevronLeft : IcChevronRight
  return (
    <span aria-hidden className="flex">
      <Ic size={10} />
      <Ic size={10} className="-ml-1.5" />
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Docks                                                               */
/* ------------------------------------------------------------------ */

export function PanelHost({
  target,
  layout,
  side,
  renderPanel,
}: {
  target: ShellTarget
  layout: PanelLayout
  side: DockSide
  renderPanel: (panelId: string) => ReactNode
  /** Measured at drag time now (26.15); kept so older callers still compile. */
  geometry?: ShellGeometry
}) {
  const frame = useContext(FrameContext) ?? { element: () => null, target }
  const groups = layout.docks[side]

  if (layout.panelsHidden || !groups.length) return null

  if (side === 'bottom') {
    if (isIconic(layout, side)) return <IconStrip frame={frame} target={target} layout={layout} side={side} column={0} renderPanel={renderPanel} />
    return <DockColumnView frame={frame} target={target} layout={layout} side={side} column={0} renderPanel={renderPanel} />
  }

  // a side dock's columns, left to right — each open or as icons (26.19)
  const columns = Array.from({ length: columnCount(layout, side) }, (_, c) => c)
  return (
    <div data-panel-dock={side} className="relative flex flex-none flex-row gap-px bg-bord">
      {columns.map((c) =>
        isColumnIconic(layout, side, c) ? (
          <IconStrip key={c} frame={frame} target={target} layout={layout} side={side} column={c} renderPanel={renderPanel} />
        ) : (
          <DockColumnView key={c} frame={frame} target={target} layout={layout} side={side} column={c} renderPanel={renderPanel} />
        ),
      )}
    </div>
  )
}

/** One open column of a dock — the bottom dock's one row — its groups stacked, its width its own. */
function DockColumnView({
  frame,
  target,
  layout,
  side,
  column,
  renderPanel,
}: {
  frame: PanelFrame
  target: ShellTarget
  layout: PanelLayout
  side: DockSide
  column: number
  renderPanel: (panelId: string) => ReactNode
}) {
  const t = useI18n()
  const p = t.creative.panel
  const dragging = usePanelDrag((s) => s.drag)
  const drop = usePanelDrag((s) => s.drop)
  const dockRef = useRef<HTMLDivElement | null>(null)
  const all = layout.docks[side]
  const groups = all.filter((g) => columnOf(g) === column)
  const vertical = side !== 'bottom'
  const size = vertical ? columnWidth(layout, side, column) : dockSizeOf(layout, side)
  const highlighted = !!dragging && drop?.kind === 'dock' && drop.side === side && drop.column === undefined
  // the edge that sizes a column: the one toward the canvas, or the next column
  const sizeEdge = side === 'left' ? 'right' : side === 'right' ? 'left' : 'top'

  return (
    <div
      ref={dockRef}
      data-panel-dock={vertical ? undefined : side}
      data-panel-column={vertical ? column : undefined}
      className={`relative flex flex-none gap-px bg-bord ${vertical ? 'flex-col' : 'w-full flex-row'} ${highlighted ? 'ring-2 ring-inset ring-accent' : ''}`}
      style={vertical ? { width: size } : { height: size }}
    >
      {vertical && (
        <div className="flex h-6 flex-none items-center justify-end bg-panel2">
          <button
            type="button"
            className="flex h-6 w-8 cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            aria-label={p.collapseDock}
            title={p.collapseDock}
            onClick={() => shellLayout.toggleIconic(target, side, column)}
          >
            <DoubleChevron pointing={side === 'left' ? 'left' : 'right'} />
          </button>
        </div>
      )}
      {/* a panel keeps enough height to be read: when they do not all fit, the column scrolls */}
      <div className={vertical ? 'flex min-h-0 flex-1 flex-col gap-px overflow-x-hidden overflow-y-auto' : 'contents'}>
      {groups.map((group, index) => (
        <div
          key={group.id}
          className={`relative flex min-w-0 flex-col ${group.collapsed ? 'min-h-0 flex-none' : vertical ? 'min-h-32' : 'min-h-0'}`}
          style={group.collapsed ? undefined : { flex: `${group.size} 1 0` }}
        >
          <PanelGroupView frame={frame} target={target} side={side} group={group} renderPanel={renderPanel} />
          {vertical && index < groups.length - 1 && !group.collapsed && !groups[index + 1].collapsed && (
            <Separator
              orientation="horizontal"
              label={p.resizeGroups}
              // how much of the two groups' height the upper one has
              value={(group.size / (group.size + groups[index + 1].size || 1)) * 100}
              min={0}
              max={100}
              className="absolute right-0 -bottom-1 left-0 h-2"
              onDelta={(delta) => {
                const length = dockRef.current?.getBoundingClientRect().height ?? 600
                shellLayout.resizeBetween(target, side, all.indexOf(group), delta, length)
              }}
            />
          )}
        </div>
      ))}
      </div>
      {highlighted && <div aria-hidden className="pointer-events-none absolute inset-x-1 bottom-1 h-8 rounded-md border-2 border-dashed border-accent bg-accent/10" />}
      <Separator
        orientation={vertical ? 'vertical' : 'horizontal'}
        label={p.resizeDock}
        value={size}
        min={DOCK_LIMITS[side].min}
        max={DOCK_LIMITS[side].max}
        className={sizeEdge === 'right' ? 'absolute top-0 -right-1 bottom-0 w-2' : sizeEdge === 'left' ? 'absolute top-0 bottom-0 -left-1 w-2' : 'absolute -top-1 right-0 left-0 h-2'}
        onDelta={(delta) => {
          const now = layoutOf(target)
          const current = vertical ? columnWidth(now, side, column) : dockSizeOf(now, side)
          shellLayout.resizeColumn(target, side, column, current + (side === 'left' ? delta : -delta))
        }}
        onValue={(value) => shellLayout.resizeColumn(target, side, column, value)}
      />
    </div>
  )
}

function PanelGroupView({
  frame,
  target,
  side,
  group,
  renderPanel,
  floating,
}: {
  frame: PanelFrame
  target: ShellTarget
  side: DockSide | 'floating'
  group: PanelGroup
  renderPanel: (panelId: string) => ReactNode
  floating?: boolean
}) {
  const t = useI18n()
  const p = t.creative.panel
  const [menuOpen, setMenuOpen] = useState(false)
  const sectionRef = useRef<HTMLElement | null>(null)
  // 26.20: a right click on the tabs is the panel's menu, as Illustrator's tab menu
  const panelMenu = useMenu()
  const [menuPanel, setMenuPanel] = useState<string | null>(null)
  const drag = usePanelDrag((s) => s.drag)
  const drop = usePanelDrag((s) => s.drop)
  const active = group.panels.includes(group.active) ? group.active : group.panels[0]
  const joining = !!drag && drop?.kind === 'group' && drop.groupId === group.id

  const startGroupDrag = (event: React.PointerEvent) =>
    beginDrag(event, frame, { kind: 'group', panelId: null, groupId: group.id, from: side }, boxOf(sectionRef.current, frame))

  const panelMenuEntries = (panelId: string): MenuEntry[] => {
    const panel = creativePanels.get(panelId)
    const name = panel ? creativeText(t, panel.labelKey) : p.close
    return [
      { id: 'close', label: `${p.close} — ${name}`, onSelect: () => shellLayout.close(target, panelId) },
      ...(group.panels.length > 1 ? [{ id: 'closeGroup', label: p.closeGroup, onSelect: () => group.panels.forEach((id) => shellLayout.close(target, id)) }] : []),
      { id: 'collapse', label: group.collapsed ? p.expand : p.collapse, onSelect: () => shellLayout.toggleCollapsed(target, group.id) },
      { id: 'sep-place', separator: true },
      ...(
        [
          ['floating', p.float],
          ['left', p.dockLeft],
          ['right', p.dockRight],
          ['bottom', p.dockBottom],
        ] as const
      )
        .filter(([where]) => where !== side)
        .map(([where, label]) => ({ id: where, label, onSelect: () => moveTo(where) })),
      ...(side === 'left' || side === 'right'
        ? [{ id: 'sep-icons', separator: true } as MenuEntry, { id: 'icons', label: p.collapseDock, onSelect: () => shellLayout.toggleIconic(target, side, columnOf(group)) }]
        : []),
    ]
  }

  const moveTo = (where: DockSide | 'floating') => {
    setMenuOpen(false)
    if (where === 'floating') {
      const rect = frame.element()?.getBoundingClientRect()
      const at = { x: Math.max(16, (rect?.width ?? 800) / 2 - 140), y: 48 }
      shellLayout.floatGroup(target, group.id, at)
    } else shellLayout.dockGroup(target, group.id, where)
  }

  return (
    <section
      ref={sectionRef}
      data-panel-group={group.id}
      className={`flex min-h-0 flex-1 flex-col bg-panel ${joining ? 'ring-2 ring-inset ring-accent' : ''}`}
      aria-label={creativeText(t, creativePanels.get(active)?.labelKey ?? 'creative.panel.catalogue')}
    >
      <header
        className={`flex items-center border-b border-bord px-0.5 py-0.5 ${floating ? 'cursor-move' : ''}`}
        onPointerDown={floating ? startGroupDrag : undefined}
        onDoubleClick={floating ? () => shellLayout.toggleCollapsed(target, group.id) : undefined}
        onContextMenu={(e) => {
          // the tab under the pointer, or the one on top
          const tab = (e.target as HTMLElement).closest('[data-panel-tab]')
          setMenuPanel(tab?.getAttribute('data-panel-tab') ?? active)
          panelMenu.onContextMenu(e)
        }}
      >
        {!floating && (
          <span
            role="button"
            tabIndex={-1}
            aria-label={p.moveGroup}
            title={p.moveGroup}
            className="flex h-6 w-6 flex-none cursor-grab items-center justify-center rounded text-muted hover:text-ink"
            onPointerDown={startGroupDrag}
          >
            <IcGrip size={11} />
          </span>
        )}
        <button
          type="button"
          className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          aria-expanded={!group.collapsed}
          aria-label={group.collapsed ? p.expand : p.collapse}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => shellLayout.toggleCollapsed(target, group.id)}
        >
          {group.collapsed ? <IcChevronRight size={12} /> : <IcChevronDown size={12} />}
        </button>
        <div role="tablist" aria-label={p.catalogue} aria-orientation="horizontal" className="flex min-w-0 flex-1 gap-0.5">
          {group.panels.map((panelId) => {
            const panel = creativePanels.get(panelId)
            if (!panel) return null
            const selected = panelId === active
            return (
              <button
                key={panelId}
                role="tab"
                type="button"
                data-panel-tab={panelId}
                aria-selected={selected}
                // the drag handle IS the tab: no separate grip to discover
                onPointerDown={(event) => {
                  event.stopPropagation()
                  beginDrag(event, frame, { kind: 'panel', panelId, groupId: group.id, from: side }, boxOf(sectionRef.current, frame))
                }}
                onClick={() => shellLayout.activate(target, group.id, panelId)}
                title={`${creativeText(t, panel.labelKey)} — ${panel.scope === 'core' ? p.core : p.modeSpecific}`}
                className={`flex h-6 min-w-6 cursor-grab items-center gap-1 rounded px-1.5 text-[11px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  selected ? 'bg-panel2 text-ink' : 'text-muted hover:text-ink'
                } ${drag?.panelId === panelId ? 'opacity-50' : ''}`}
              >
                <CreativeIcon id={panel.iconId} size={11} className="flex-none" />
                {/* three names do not fit a column: the ones behind are their icons, not "S…" */}
                <span className={!selected && group.panels.length > 2 && (side === 'left' || side === 'right') ? 'sr-only' : 'truncate'}>{creativeText(t, panel.labelKey)}</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          aria-label={p.arrange}
          aria-expanded={menuOpen}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <IcMore size={12} />
        </button>
        <button
          type="button"
          className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          aria-label={p.close}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => shellLayout.close(target, active)}
        >
          <IcX size={12} />
        </button>
      </header>

      {menuOpen && (
        // 37.6: as the v3 frames draw it — each place a framed row, its glyph on a tile
        <div className="flex flex-col gap-1 border-b border-bord bg-bg px-3 py-2 text-[11px]" role="group" aria-label={p.arrange}>
          {(
            [
              ['floating', p.float],
              ['left', p.dockLeft],
              ['right', p.dockRight],
              ['bottom', p.dockBottom],
            ] as const
          )
            .filter(([where]) => where !== side)
            .map(([where, label]) => (
              <button
                key={where}
                type="button"
                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-bord bg-panel px-2.5 text-left text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                onClick={() => moveTo(where)}
              >
                <span aria-hidden className="flex size-5 flex-none items-center justify-center rounded-md bg-panel2 text-muted">
                  {where === 'floating' ? <IcAppWindow size={12} /> : <IcMonitor size={12} />}
                </span>
                {label}
              </button>
            ))}
        </div>
      )}

      <ContextMenu menu={panelMenu} label={p.menu} entries={panelMenuEntries(menuPanel ?? active)} />

      {joining && (
        <div className="border-b-2 border-dashed border-accent px-2 py-1 text-[10px] text-accent">{p.group}</div>
      )}

      {!group.collapsed && (
        // relative: a visually-hidden label inside a panel (an sr-only legend is
        // positioned absolutely) is clipped here, not lengthening the page — which
        // a focus would then scroll, moving the canvas from under the pointer
        <div role="tabpanel" className={`relative min-h-0 flex-1 text-xs ${creativePanels.get(active)?.flush ? 'flex flex-col overflow-hidden' : 'overflow-auto p-2'}`}>
          {renderPanel(active)}
        </div>
      )}
    </section>
  )
}

/**
 * A dock's column collapsed to icons (26.15; a column of its own since 26.19):
 * one button per panel, grouped as the column groups them, each group with a
 * grip to drag it by; a press opens that panel beside the strip, and Escape, a
 * press elsewhere or the same button closes it again. An icon drags as a tab
 * does — moved a few pixels, it is a panel being placed, not a press.
 */
function IconStrip({
  frame,
  target,
  layout,
  side,
  column,
  renderPanel,
}: {
  frame: PanelFrame
  target: ShellTarget
  layout: PanelLayout
  side: DockSide
  column: number
  renderPanel: (panelId: string) => ReactNode
}) {
  const t = useI18n()
  const p = t.creative.panel
  const [open, setOpen] = useState<{ panelId: string; top: number } | null>(null)
  const stripRef = useRef<HTMLDivElement | null>(null)
  const flyoutRef = useRef<HTMLDivElement | null>(null)
  // where the flyout is drawn, measured once it is: from an icon low in the
  // column it rises until its foot is inside the strip, and it is never taller
  // than the strip — its lower part was out of the window, out of reach
  const [placed, setPlaced] = useState<{ top: number; maxHeight: number } | null>(null)
  const drag = usePanelDrag((s) => s.drag)
  const drop = usePanelDrag((s) => s.drop)
  const groups = layout.docks[side].filter((g) => side === 'bottom' || columnOf(g) === column)
  const vertical = side !== 'bottom'

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      const at = e.target as Node
      if (flyoutRef.current?.contains(at) || stripRef.current?.contains(at)) return
      setOpen(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null)
    }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  useLayoutEffect(() => {
    const fly = flyoutRef.current
    const strip = stripRef.current
    if (!open || !vertical || !fly || !strip || strip.clientHeight <= 0) {
      setPlaced(null)
      return
    }
    const room = strip.clientHeight
    const maxHeight = Math.min(room - 8, window.innerHeight * 0.7)
    const height = Math.min(fly.offsetHeight, maxHeight)
    setPlaced({ top: Math.max(4, Math.min(open.top - 4, room - height - 4)), maxHeight })
  }, [open, vertical])

  const width = vertical ? columnWidth(layout, side, column) : dockSizeOf(layout, side)
  const at = placed ? { top: placed.top, maxHeight: placed.maxHeight } : { top: Math.max(0, (open?.top ?? 0) - 4) }
  return (
    <div
      ref={stripRef}
      data-panel-dock={vertical ? undefined : side}
      data-panel-column={vertical ? column : undefined}
      className={`relative flex flex-none gap-0.5 border-bord bg-panel2 p-1 ${vertical ? `flex-col ${side === 'left' ? 'border-r' : 'border-l'}` : 'w-full flex-row border-t'}`}
      style={vertical ? { width: ICON_STRIP } : { height: ICON_STRIP }}
      role="toolbar"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={p.iconStrip}
    >
      <button
        type="button"
        className="flex h-6 min-w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        aria-label={p.expandDock}
        title={p.expandDock}
        onClick={() => shellLayout.toggleIconic(target, side, column)}
      >
        <DoubleChevron pointing={side === 'left' ? 'right' : 'left'} />
      </button>
      {groups.map((group) => {
        const joining = !!drag && drop?.kind === 'group' && drop.groupId === group.id
        return (
          <div
            key={group.id}
            data-panel-group={group.id}
            className={`flex gap-0.5 rounded ${vertical ? 'flex-col border-t border-bord pt-0.5' : 'flex-row border-l border-bord pl-0.5'} ${joining ? 'ring-2 ring-accent' : ''}`}
          >
            {/* the group's grip, as Illustrator's: the whole group moves by it */}
            <span
              role="button"
              tabIndex={-1}
              aria-label={p.moveGroup}
              title={p.moveGroup}
              className={`flex cursor-grab items-center justify-center rounded text-muted hover:text-ink ${vertical ? 'h-2' : 'w-2'}`}
              onPointerDown={(event) =>
                beginDrag(event, frame, { kind: 'group', panelId: null, groupId: group.id, from: side }, boxOf(event.currentTarget.parentElement, frame))
              }
            >
              <span aria-hidden className={`rounded-full bg-current opacity-50 ${vertical ? 'h-px w-4' : 'h-4 w-px'}`} />
            </span>
            {group.panels.map((panelId) => {
              const panel = creativePanels.get(panelId)
              if (!panel) return null
              const label = creativeText(t, panel.labelKey)
              const pressed = open?.panelId === panelId
              return (
                <button
                  key={panelId}
                  type="button"
                  aria-label={label}
                  aria-pressed={pressed}
                  title={label}
                  className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                    pressed ? 'bg-panel text-ink' : 'text-muted hover:text-ink'
                  } ${drag?.panelId === panelId ? 'opacity-50' : ''}`}
                  onPointerDown={(event) =>
                    beginDrag(event, frame, { kind: 'panel', panelId, groupId: group.id, from: side }, { ...boxOf(event.currentTarget, frame), width: Math.max(220, width), height: 320 })
                  }
                  onClick={(event) => {
                    const top = (event.currentTarget as HTMLElement).offsetTop
                    setOpen(pressed ? null : { panelId, top })
                  }}
                >
                  <CreativeIcon id={panel.iconId} size={14} />
                </button>
              )
            })}
          </div>
        )
      })}
      {open && (
        <div
          ref={flyoutRef}
          role="dialog"
          aria-label={creativeText(t, creativePanels.get(open.panelId)?.labelKey ?? 'creative.panel.catalogue')}
          className="absolute z-30 flex max-h-[70vh] flex-col overflow-hidden rounded-md border border-bord bg-panel shadow-xl"
          style={
            side === 'left'
              ? { left: ICON_STRIP + 4, ...at, width }
              : side === 'right'
                ? { right: ICON_STRIP + 4, ...at, width }
                : { bottom: ICON_STRIP + 4, left: 4, width: Math.max(280, width) }
          }
        >
          <header className="flex items-center gap-1 border-b border-bord px-2 py-1 text-[11px] font-medium">
            <CreativeIcon id={creativePanels.get(open.panelId)?.iconId ?? 'tool.select'} size={11} />
            <span className="min-w-0 flex-1 truncate">{creativeText(t, creativePanels.get(open.panelId)?.labelKey ?? 'creative.panel.catalogue')}</span>
            <button
              type="button"
              aria-label={p.closeFlyout}
              className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              onClick={() => setOpen(null)}
            >
              <IcX size={11} />
            </button>
          </header>
          <div className={`relative min-h-0 flex-1 text-xs ${creativePanels.get(open.panelId)?.flush ? 'flex flex-col overflow-hidden' : 'overflow-auto p-2'}`}>{renderPanel(open.panelId)}</div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Floating windows                                                    */
/* ------------------------------------------------------------------ */

/**
 * Floating panels. Kept in the same file as the docked ones so the two cannot
 * grow different chrome — a floating Layers panel that looks unlike the docked
 * Layers panel is the first sign a panel system has become two. Since 26.15 a
 * floating window has the docked group's tabs and menu, moves by its title bar,
 * collapses on a double click, and is sized from its sides and corner.
 */
export function FloatingPanels({
  target,
  layout,
  renderPanel,
}: {
  target: ShellTarget
  layout: PanelLayout
  renderPanel: (panelId: string) => ReactNode
}) {
  const frame = useContext(FrameContext) ?? { element: () => null, target }
  if (layout.panelsHidden) return null
  return (
    <>
      {layout.floating.map((group) => (
        <FloatingWindow key={group.id} frame={frame} target={target} group={group} renderPanel={renderPanel} />
      ))}
    </>
  )
}

function FloatingWindow({
  frame,
  target,
  group,
  renderPanel,
}: {
  frame: PanelFrame
  target: ShellTarget
  group: FloatingGroup
  renderPanel: (panelId: string) => ReactNode
}) {
  const t = useI18n()
  const p = t.creative.panel
  const resize = (dx: number, dy: number, from: { left?: boolean }) => {
    const current = layoutOf(target).floating.find((g) => g.id === group.id)
    if (!current) return
    const width = Math.max(FLOATING_MIN.width, current.width + (from.left ? -dx : dx))
    const height = Math.max(FLOATING_MIN.height, current.height + dy)
    const x = from.left ? current.x + (current.width - width) : current.x
    shellLayout.resizeFloating(target, group.id, { x, width, height })
  }
  return (
    <div
      data-panel-floating={group.id}
      className="absolute z-20 flex flex-col overflow-hidden rounded-lg border border-bord bg-panel shadow-xl"
      style={{ left: group.x, top: group.y, width: group.width, height: group.collapsed ? undefined : group.height }}
    >
      <PanelGroupView frame={frame} target={target} side="floating" group={group} renderPanel={renderPanel} floating />
      {!group.collapsed && (
        <>
          <Separator
            orientation="vertical"
            label={p.resizePanel}
            value={group.width}
            min={FLOATING_MIN.width}
            max={Math.max(group.width, window.innerWidth)}
            className="absolute top-6 -right-0.5 bottom-2 w-1.5"
            onDelta={(d) => resize(d, 0, {})}
          />
          <Separator
            orientation="vertical"
            label={p.resizePanel}
            value={group.width}
            min={FLOATING_MIN.width}
            max={Math.max(group.width, window.innerWidth)}
            className="absolute top-6 bottom-2 -left-0.5 w-1.5"
            onDelta={(d) => resize(d, 0, { left: true })}
          />
          <Separator
            orientation="horizontal"
            label={p.resizePanelHeight}
            value={group.height}
            min={FLOATING_MIN.height}
            max={Math.max(group.height, window.innerHeight)}
            className="absolute right-2 -bottom-0.5 left-2 h-1.5"
            onDelta={(d) => resize(0, d, {})}
          />
          <CornerHandle label={p.resizePanel} onDelta={(dx, dy) => resize(dx, dy, {})} />
        </>
      )}
    </div>
  )
}

/** The corner of a floating window: both ways at once. Its sides are the keyboard's way to size it. */
function CornerHandle({ label, onDelta }: { label: string; onDelta: (dx: number, dy: number) => void }) {
  return (
    <div
      aria-hidden
      title={label}
      className="absolute -right-0.5 -bottom-0.5 z-10 h-3 w-3 cursor-nwse-resize touch-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        let lx = event.clientX
        let ly = event.clientY
        const move = (e: PointerEvent) => {
          onDelta(e.clientX - lx, e.clientY - ly)
          lx = e.clientX
          ly = e.clientY
        }
        const end = () => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', end)
          window.removeEventListener('pointercancel', end)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
      }}
    />
  )
}

/**
 * Where a dragged panel would go, drawn over the shell while it is dragged
 * (26.15; columns 26.19): **a blue strip** where a new column would open, a
 * blue line between two groups where a new group would go, a dock's edge lit
 * where it would dock, a floating outline where it would float — a group it
 * would join lights itself. Read from `dropIndicator`, the same model the drop
 * applies, so what is shown is what happens.
 */
export function PanelDropOverlay() {
  const drag = usePanelDrag((s) => s.drag)
  const drop = usePanelDrag((s) => s.drop)
  const frame = useContext(FrameContext)
  if (!drag || !drop) return null
  const element = frame?.element()
  if (drop.kind === 'column' || drop.kind === 'dock') {
    const rect = element?.getBoundingClientRect()
    const layout = frame ? layoutOf(frame.target) : null
    const box = layout && rect ? dropIndicator(layout, frameGeometry(layout, rect, element), drop) : null
    if (!box) return null
    if (box.kind === 'edge') return <div aria-hidden className="pointer-events-none absolute z-40 border-2 border-accent bg-accent/15" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} />
    return <div aria-hidden data-drop-indicator={box.kind} className="pointer-events-none absolute z-40 rounded-full bg-accent shadow-[0_0_0_1px_rgba(255,255,255,0.6)]" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} />
  }
  // a floating window moves itself; a tab or a docked group shows where it would land
  if (drop.kind === 'float' && !(drag.from === 'floating' && drag.kind === 'group')) {
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute z-40 rounded-lg border-2 border-dashed border-accent bg-accent/10"
        style={{ left: drag.x - drag.grabX, top: drag.y - drag.grabY, width: drag.width, height: Math.min(drag.height, 320) }}
      />
    )
  }
  return null
}
