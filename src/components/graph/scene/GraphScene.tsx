import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useGraphFormCopy } from '@/lib/i18n/graphFormMessages'
import type { GraphReach, GraphViewSettings, LatticeGraphEdge, LatticeGraphNode } from '@/lib/graph/graphTypes'
import { capForForm, recentlyChanged } from '@/lib/graph/forms/types'
import { familyOf, type GraphFamilyOrNeutral } from '@/lib/graph/forms/families'
import type { GraphCameraApi } from '../GraphCanvas'
import { useGraphKeyboard } from '../useGraphKeyboard'
import { GraphSceneEngine, type SceneForm, type SceneTheme } from './engine'

/** A press that moved less than this is a click. */
const CLICK_PX = 4
/** Two clicks closer together than this are one double click. */
const DOUBLE_MS = 500

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

function readTheme(): SceneTheme {
  const s = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback
  return {
    mode: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    bg: v('--bg', '#1b1b1f'),
    ink: v('--ink', '#e8e8ea'),
    muted: v('--muted', '#97979f'),
    bord: v('--bord', '#38383e'),
    accent: v('--accent', '#0d99ff'),
  }
}

interface GraphSceneProps {
  form: SceneForm
  reach: GraphReach
  /** The project's or the workspace's id: what the shape is grown from. */
  seed: string
  nodes: LatticeGraphNode[]
  edges: LatticeGraphEdge[]
  settings: GraphViewSettings
  motion: boolean
  selectedId: string | null
  focusId: string | null
  hoveredId: string | null
  selectedEdgeId: string | null
  searchMatchIds: Set<string> | null
  /** The rows of the colour key being looked at: lit while nothing else is singled out. */
  emphasis: ReadonlySet<string> | null
  /** The height of the colour key, bottom left. */
  keyHeight: number
  onSelect: (id: string | null) => void
  onSelectEdge: (id: string | null) => void
  onOpen: (node: LatticeGraphNode, opts: { split: boolean }) => void
  onHover: (id: string | null, screen?: { x: number; y: number }) => void
  onKeyboardFocus: (node: LatticeGraphNode | null) => void
  apiRef: (api: GraphCameraApi | null) => void
  /** three.js could not start: the caller goes back to the map. */
  onUnavailable: () => void
}

/**
 * The graph as a three.js form (organism, galaxy, time).
 *
 * The same nodes, selection, inspector and keys as the 2D map: only the
 * drawing differs, and this component is the seam between React's props and
 * the engine that draws. Loaded with three.js the first time a form is picked.
 */
export default function GraphScene(props: GraphSceneProps) {
  const { form, reach, seed, settings, motion, selectedId, focusId, hoveredId, selectedEdgeId, searchMatchIds, emphasis, keyHeight } = props
  const { onSelect, onSelectEdge, onOpen, onHover, onKeyboardFocus, apiRef, onUnavailable } = props
  const t = useGraphFormCopy()
  const locale = useLocale()
  const projects = useStore((s) => s.projects)
  const wrap = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const engine = useRef<GraphSceneEngine | null>(null)
  const press = useRef<{ x: number; y: number } | null>(null)
  /** What the last click landed on. The first of two opens the inspector, which
      narrows the scene: the second is then over something else, and is not about it. */
  const clicked = useRef<{ node: LatticeGraphNode | null; x: number; y: number; at: number } | null>(null)
  const pointer = useRef(false)
  const [ready, setReady] = useState(false)

  // Read off the page once the theme is on it, not off the store: the app writes
  // the attribute after this component's own effects have run, so a scene keyed
  // on the setting would take the colours of the theme being left.
  const [theme, setTheme] = useState(readTheme)
  useEffect(() => {
    const watch = new MutationObserver(() => {
      const next = readTheme()
      // the scene is rebuilt for a new theme, so an attribute that changed nothing must not make one
      setTheme((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    })
    watch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-contrast', 'style'],
    })
    return () => watch.disconnect()
  }, [])

  const drawn = useMemo(() => capForForm(props.nodes, props.edges), [props.nodes, props.edges])
  const { nodes, edges } = drawn

  /* ---------- the engine: one per mount ---------- */
  useEffect(() => {
    let made: GraphSceneEngine
    try {
      made = new GraphSceneEngine(host.current!, overlay.current!)
    } catch {
      onUnavailable()
      return
    }
    engine.current = made
    made.setCalm(prefersReducedMotion())
    const box = wrap.current!
    const measure = () => made.resize(box.clientWidth, box.clientHeight)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(box)
    setReady(true)
    return () => {
      watch.disconnect()
      made.dispose()
      engine.current = null
      setReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------- what it draws ---------- */
  const projectName = useCallback((id: string) => projects[id]?.name ?? id, [projects])
  useEffect(() => {
    if (!ready) return
    const byProject = reach === 'workspace'
    engine.current?.setContent({
      form,
      seed,
      nodes,
      edges,
      theme,
      fixedSize: settings.nodeSizeMode === 'fixed',
      groupOf: (n) => (byProject ? n.projectId : familyOf(n.kind)),
      // in a galaxy the types mix, so their names would float over each other: colour says it
      markLabel: (id) => (byProject ? projectName(id) : form === 'galaxy' ? '' : t.families[id as GraphFamilyOrNeutral]),
      tickLabel: (at) =>
        new Date(at).toLocaleDateString(locale === 'it' ? 'it-IT' : 'en-GB', {
          day: 'numeric',
          month: 'short',
          year: '2-digit',
        }),
      describe: (n) =>
        `${n.kind === 'tag' ? 'Tag' : t.one[familyOf(n.kind)]} · ${byProject && n.kind !== 'tag' ? projectName(n.projectId) : t.links(n.degree ?? 0)}`,
      recent: nodes.length ? recentlyChanged(nodes, Date.now()) / nodes.length : 0,
    })
  }, [ready, form, reach, seed, nodes, edges, theme, settings.nodeSizeMode, projectName, t, locale])

  useEffect(() => {
    if (ready) engine.current?.setMotion(motion)
  }, [ready, motion])

  useEffect(() => {
    if (ready) engine.current?.setKeepClear(keyHeight)
  }, [ready, keyHeight])

  const keys = useGraphKeyboard({
    nodes,
    edges,
    onOpen,
    onSelect,
    onKeyboardFocus,
    reveal: (id) => engine.current?.centerOn(id, !prefersReducedMotion()),
    zoomBy: (f) => engine.current?.zoomBy(f),
    fit: () => engine.current?.fit(!prefersReducedMotion()),
  })
  const { kbdFocusId, setKbdFocusId, adjacency } = keys

  /* ---------- what is singled out ---------- */
  const activeId = hoveredId ?? selectedId ?? kbdFocusId ?? focusId
  useEffect(() => {
    if (!ready) return
    const known = activeId && adjacency.has(activeId) ? activeId : null
    engine.current?.setHighlight({
      near: known ? new Set([known, ...(adjacency.get(known) ?? [])]) : emphasis,
      activeId: known,
      selectedId,
      selectedEdgeId,
      matches: searchMatchIds,
      labels: settings.showLabels,
    })
    // `form`, `nodes` and `edges`: new content starts unlit
  }, [ready, activeId, emphasis, adjacency, selectedId, selectedEdgeId, searchMatchIds, settings.showLabels, form, nodes, edges])

  useEffect(() => {
    if (!ready) return
    apiRef({
      fit: () => engine.current?.fit(!prefersReducedMotion()),
      reset: () => engine.current?.fit(!prefersReducedMotion()),
      zoomBy: (f) => engine.current?.zoomBy(f),
      centerOn: (id) => engine.current?.centerOn(id, !prefersReducedMotion()),
    })
    return () => apiRef(null)
  }, [ready, apiRef])

  /* ---------- the pointer ---------- */
  const local = (e: React.MouseEvent) => {
    const r = host.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.buttons) {
      // turning the form is not pointing at anything
      if (hoveredId) onHover(null)
      return
    }
    const at = local(e)
    const hit = engine.current?.nodeAt(at.x, at.y) ?? null
    if (hit?.id !== hoveredId || hit) onHover(hit?.id ?? null, hit ? { x: e.clientX, y: e.clientY } : undefined)
    host.current!.style.cursor = hit ? 'pointer' : 'grab'
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const from = press.current
    press.current = null
    pointer.current = false
    if (!from || e.button !== 0 || Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_PX) return
    const was = clicked.current
    if (was && e.timeStamp - was.at < DOUBLE_MS && Math.hypot(e.clientX - was.x, e.clientY - was.y) <= CLICK_PX * 2) return
    const at = local(e)
    const node = engine.current?.nodeAt(at.x, at.y) ?? null
    clicked.current = { node, x: e.clientX, y: e.clientY, at: e.timeStamp }
    if (node) {
      setKbdFocusId(node.id)
      onSelect(node.id)
      onSelectEdge(null)
      return
    }
    // node, then link, then nothing — as on the map
    const edge = engine.current?.edgeAt(at.x, at.y)
    if (edge) onSelectEdge(edge.id)
    else {
      setKbdFocusId(null)
      onSelect(null)
      onSelectEdge(null)
    }
  }

  return (
    <div
      ref={wrap}
      className="relative h-full w-full overflow-hidden bg-bg"
      role="application"
      aria-label={t.aria(t.forms[form])}
      tabIndex={0}
      onKeyDown={keys.onKeyDown}
      onFocus={() => {
        // the keyboard starts at the first item; a press is about what it lands on
        if (!pointer.current) keys.onFocus()
      }}
      onPointerDownCapture={(e) => {
        pointer.current = true
        press.current = { x: e.clientX, y: e.clientY }
      }}
    >
      <div
        ref={host}
        className="h-full w-full cursor-grab"
        data-form={form}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null
          pointer.current = false
        }}
        onPointerLeave={() => onHover(null)}
        onDoubleClick={(e) => {
          const node = clicked.current?.node
          clicked.current = null
          if (node) onOpen(node, { split: e.ctrlKey || e.metaKey })
        }}
      />
      <canvas ref={overlay} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="sr-only" aria-live="polite">
        {keys.announce}
      </div>
    </div>
  )
}
