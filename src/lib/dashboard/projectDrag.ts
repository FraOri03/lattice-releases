import { create } from 'zustand'
import type { PointerEvent as ReactPointerEvent } from 'react'

/**
 * Dragging a project onto a workspace (24.8).
 *
 * 24.3 gave *Move to workspace* a menu; this gives it a gesture. Neither is
 * the primary and neither is a shortcut for the other — the menu is precise
 * and reachable, the drag is fast and physical, and the rule this phase keeps
 * is that both exist. Which is also why the keyboard story here is a sentence
 * rather than a feature: **the menu path is the keyboard path**, and that is
 * exactly why 24.3 was built first.
 *
 * ## Why pointer capture rather than HTML5 drag-and-drop
 *
 * `draggable` + `dragstart` is less code and cannot do two of the things this
 * needs. It has no touch story at all on mobile browsers, and it fires its
 * events on whatever is under the pointer — which, during a drag, would have
 * to be the portalled workspace menu, whose rows are rendered by a component
 * that knows nothing about projects. Pointer capture keeps every event on the
 * element that started the gesture, so drop targets declare themselves with a
 * `data-drop-target` attribute and this module resolves them by hit-testing.
 * Nothing global is registered, which matters: the board canvas has drag
 * behaviour of its own and a document-level handler would reach it.
 *
 * ## Spring-loading
 *
 * The workspace list lives behind a menu, and a menu cannot be opened with a
 * card already in your hand. So hovering the switcher *during* a drag opens
 * it, the way a Finder folder opens under a dragged file. That is also what
 * keeps this clear of `useDismissLayer`: the menu opens after the gesture's
 * one and only `mousedown`, so nothing dismisses it mid-drag.
 */

/** Held long enough that a tap, or a scroll that starts on a card, is neither. */
const LONG_PRESS_MS = 450
/** How far a finger may stray during the press before it counts as a scroll. */
const SLOP = 10
/** Mouse: how far the pointer travels before a click becomes a drag. */
const THRESHOLD = 5
/** How long a target is hovered before it springs open. */
const SPRING_MS = 550

export interface ProjectDragState {
  projectId: string | null
  projectName: string
  /** Where it came from, so Undo can put it back exactly. */
  fromWorkspaceId: string | null
  /** Viewport coordinates of the pointer, for the drag layer. */
  point: { x: number; y: number } | null
  /** The `data-drop-target` under the pointer, if any. */
  over: string | null
  /** A `data-drop-springload` under the pointer that has been held long enough. */
  sprung: string | null
}

const IDLE: ProjectDragState = {
  projectId: null,
  projectName: '',
  fromWorkspaceId: null,
  point: null,
  over: null,
  sprung: null,
}

export const useProjectDrag = create<ProjectDragState>()(() => IDLE)

/** True for the workspace under the pointer right now. */
export function useIsDropTarget(id: string): boolean {
  return useProjectDrag((s) => s.projectId !== null && s.over === id)
}

/** True while any project is being dragged — targets use it to show they are one. */
export function useDragging(): boolean {
  return useProjectDrag((s) => s.projectId !== null)
}

function resolve(x: number, y: number): { over: string | null; spring: string | null } {
  const el = document.elementFromPoint(x, y)
  return {
    over: el?.closest<HTMLElement>('[data-drop-target]')?.dataset.dropTarget ?? null,
    spring: el?.closest<HTMLElement>('[data-drop-springload]')?.dataset.dropSpringload ?? null,
  }
}

/**
 * Begin a drag from a project's card or row.
 *
 * Call it from `onPointerDown`. It decides for itself whether the gesture is
 * a drag at all: a mouse has to travel, a finger has to be held still. A tap,
 * a click and a scroll that happens to start on a card all end here doing
 * nothing.
 */
export function startProjectDrag({
  event,
  projectId,
  projectName,
  fromWorkspaceId,
  onDrop,
  onSpring,
}: {
  event: ReactPointerEvent
  projectId: string
  projectName: string
  fromWorkspaceId: string | null
  /** Called with the workspace that was dropped on. Never called otherwise. */
  onDrop: (workspaceId: string) => void
  /** Called when a spring-loaded target has been hovered long enough. */
  onSpring?: (id: string) => void
}): void {
  // secondary buttons open menus; they do not move things
  if (event.pointerType === 'mouse' && event.button !== 0) return
  // controls inside the card keep their own gestures — the star and the ⋯
  if ((event.target as HTMLElement).closest('[data-no-drag]')) return

  const el = event.currentTarget as HTMLElement
  // the card's own menu is drawn in a portal: React hands its presses to the
  // card, whose DOM never sees the release, and the drag would never end
  if (!el.contains(event.target as Node)) return
  const pointerId = event.pointerId
  const origin = { x: event.clientX, y: event.clientY }
  const touch = event.pointerType === 'touch'

  let armed = !touch
  let dragging = false
  let press = 0
  let spring = 0
  let sprungOver: string | null = null

  const stop = () => {
    window.clearTimeout(press)
    window.clearTimeout(spring)
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey, true)
    if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId)
    if (dragging) useProjectDrag.setState(IDLE)
  }

  const begin = (x: number, y: number) => {
    dragging = true
    el.setPointerCapture(pointerId)
    useProjectDrag.setState({
      projectId,
      projectName,
      fromWorkspaceId,
      point: { x, y },
      ...resolveState(x, y),
    })
  }

  const resolveState = (x: number, y: number) => {
    const { over, spring: springId } = resolve(x, y)
    // a target only springs open after it has been held: crossing it on the
    // way somewhere else must not open a menu under the pointer
    if (springId && springId !== sprungOver) {
      window.clearTimeout(spring)
      sprungOver = springId
      spring = window.setTimeout(() => {
        useProjectDrag.setState({ sprung: springId })
        onSpring?.(springId)
      }, SPRING_MS)
    } else if (!springId && sprungOver) {
      window.clearTimeout(spring)
      sprungOver = null
    }
    return { over }
  }

  function onMove(e: PointerEvent) {
    if (e.pointerId !== pointerId) return
    const dx = e.clientX - origin.x
    const dy = e.clientY - origin.y
    if (!dragging) {
      const far = Math.hypot(dx, dy)
      // a finger that wanders during the press was scrolling, not dragging
      if (touch && !armed) {
        if (far > SLOP) stop()
        return
      }
      if (far < THRESHOLD) return
      begin(e.clientX, e.clientY)
      return
    }
    useProjectDrag.setState({
      point: { x: e.clientX, y: e.clientY },
      ...resolveState(e.clientX, e.clientY),
    })
  }

  function onUp(e: PointerEvent) {
    if (e.pointerId !== pointerId) return
    const target = dragging ? useProjectDrag.getState().over : null
    stop()
    // a drag that ends anywhere else is a no-op: no toast, no state change
    if (target) onDrop(target)
  }

  function onCancel() {
    stop()
  }

  function onKey(e: KeyboardEvent) {
    // the only window listener, and it exists only for the length of a drag
    if (e.key === 'Escape') {
      e.stopPropagation()
      stop()
    }
  }

  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey, true)

  if (touch) {
    press = window.setTimeout(() => {
      armed = true
      begin(origin.x, origin.y)
    }, LONG_PRESS_MS)
  }
}
