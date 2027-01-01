import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { toast } from '@/components/ui/Toaster'
import { navigateToNode } from '@/lib/graph/GraphNavigationService'
import { componentIds } from '@/lib/graph/GraphIndex'
import { defaultGraphSettings } from '@/lib/graph/GraphSettingsService'
import type { LatticeGraphData, LatticeGraphNode } from '@/lib/graph/graphTypes'
import { useGraphController } from './useGraphController'
import { GraphCanvas, type GraphCameraApi } from './GraphCanvas'
import { GraphToolbar } from './GraphToolbar'
import { GraphInspector } from './GraphInspector'
import { GraphEdgeInspector } from './GraphEdgeInspector'
import { GraphFilters } from './GraphFilters'
import { GraphSearch } from './GraphSearch'
import { GraphLegend } from './GraphLegend'
import { GraphMinimap } from './GraphMinimap'
import { GraphNodeTooltip } from './GraphNodeTooltip'
import { GraphEmptyState, type EmptyReason } from './GraphEmptyState'
import { GraphErrorState } from './GraphErrorState'
import { GraphListView } from './GraphListView'
import { GraphFormKey, GraphFormLegend, GraphFormSwitch, GraphMotionButton, GraphReachSwitch } from './GraphFormControls'
import { recentlyChanged } from '@/lib/graph/forms/types'
import { useWorkspaceGraph } from './useWorkspaceGraph'
import { useI18n } from '@/lib/i18n'
import { useGraphFormCopy } from '@/lib/i18n/graphFormMessages'
import { IcEye, IcFilter, IcGraph, IcInfo, IcKeyboard } from '@/components/Icons'

/** The 3D forms and three.js with them: fetched when one is first picked. */
const GraphScene = lazy(() => import('./scene/GraphScene'))

/**
 * Graph mode — the full-screen relationship browser. This is NOT another
 * editable board: it is an automatically generated view of the project's
 * real relationships, from which the user navigates into native workspaces.
 *
 * The layout stays static and precomputed — no continuous physics, no intro
 * animation. 19B adds one movement, the camera flight when you pick a search
 * result or focus a node, and that one checks `prefers-reduced-motion` for
 * itself: the guarantee is maintained now rather than inherent.
 *
 * The 3D forms are the second way to look at the same graph: one body, a
 * galaxy, or a timeline, of the project or of its whole workspace. They share
 * the selection, the inspector, the search and the keys with the map. They do
 * move, slowly, unless the reader asked for no motion, and a button stops it.
 */
export default function GraphWorkspace() {
  const projectId = useStore((s) => s.activeProjectId)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set())
  const [hovered, setHovered] = useState<{ id: string; screen: { x: number; y: number } } | null>(null)
  const [searchMatchIds, setSearchMatchIds] = useState<Set<string> | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const area = useRef<HTMLElement>(null)
  const filtersButton = useRef<HTMLButtonElement>(null)
  const legendButton = useRef<HTMLButtonElement>(null)
  /** Closing a panel from inside it leaves the focus on the button that opened it. */
  const closeFilters = () => {
    setFiltersOpen(false)
    filtersButton.current?.focus()
  }
  const closeLegend = () => {
    setLegendOpen(false)
    legendButton.current?.focus()
  }
  const [legendOpen, setLegendOpen] = useState(false)
  const [listView, setListView] = useState(false)
  const [cameraApi, setCameraApi] = useState<GraphCameraApi | null>(null)
  /**
   * 19B frame E: above 1440 the inspector is a docked column; below it, it
   * floats, because taking 316px out of the canvas re-lays-out every node just
   * because you clicked one.
   */
  const [wide, setWide] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1440)
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 1440)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const panelClass = wide
    ? 'flex h-full w-[19.75rem] flex-none flex-col border-l border-bord bg-panel'
    : 'side-panel-drawer absolute top-2 right-2 bottom-2 z-10 flex w-[18.75rem] flex-col rounded-xl border border-bord bg-panel shadow-xl'

  const controller = useGraphController(projectId, focusId, hiddenIds)
  const { status, error, positions, settings, layoutPending } = controller

  const t = useGraphFormCopy()
  const words = useI18n().inspector.graph
  const projects = useStore((s) => s.projects)
  const [no3d, setNo3d] = useState(false)
  const form = no3d ? 'map' : settings.form
  const wideReach = form !== 'map' && settings.reach === 'workspace'
  const whole = useWorkspaceGraph(projectId, wideReach, settings, focusId)
  const fullData = wideReach ? (whole?.data ?? null) : controller.fullData
  const wholeView = whole?.view
  const view = useMemo(() => {
    if (!wideReach || !wholeView) return controller.view
    const nodes = wholeView.nodes.filter((n) => !hiddenIds.has(n.id))
    const ids = new Set(nodes.map((n) => n.id))
    return { ...wholeView, nodes, edges: wholeView.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) }
  }, [wideReach, wholeView, controller.view, hiddenIds])
  const [keyHeight, setKeyHeight] = useState(0)
  const [emphasis, setEmphasis] = useState<ReadonlySet<string> | null>(null)
  const [motion, setMotion] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const recent = useMemo(() => recentlyChanged(view.nodes, Date.now()), [view.nodes])
  const onNo3d = useCallback(() => {
    setNo3d(true)
    toast.info(t.forms.map, t.noWebgl)
  }, [t])

  // reset transient selection when switching project
  useEffect(() => {
    setSelectedId(null)
    setSelectedEdgeId(null)
    setFocusId(null)
    setHiddenIds(new Set())
  }, [projectId])

  const nodeById = useMemo(() => new Map(view.nodes.map((n) => [n.id, n])), [view.nodes])
  // which cluster each node sits in, so a search result can say where it is
  const clusterOf = useMemo(() => componentIds(view.nodes, view.edges), [view.nodes, view.edges])
  const selectedNode = selectedId ? nodeById.get(selectedId) ?? null : null
  const selectedEdge = selectedEdgeId
    ? view.edges.find((e) => e.id === selectedEdgeId) ?? null
    : null
  const hoveredNode = hovered ? nodeById.get(hovered.id) ?? null : null

  const viewData: LatticeGraphData = useMemo(
    () =>
      fullData
        ? { ...fullData, nodes: view.nodes, edges: view.edges, statistics: view.statistics }
        : {
            schemaVersion: 1,
            projectId,
            nodes: [],
            edges: [],
            generatedAt: '',
            revision: '',
            statistics: view.statistics,
          },
    [fullData, view, projectId],
  )

  const openNode = useCallback((node: LatticeGraphNode, opts: { split: boolean }) => {
    // across a workspace the item may be another project's: go there first
    const s = useStore.getState()
    if (node.kind !== 'tag' && node.projectId !== s.activeProjectId && s.projects[node.projectId]) {
      s.setActiveProject(node.projectId)
      toast.info(node.label, t.otherProject(s.projects[node.projectId].name))
    }
    const result = navigateToNode(node, opts)
    if (result.kind === 'focus-local') {
      setFocusId(node.id)
      setSelectedId(node.id)
      controller.updateSettings({ scope: 'local' })
      toast.info(t.localGraph, t.focusedOn(node.label))
    } else if (result.kind === 'external') {
      window.open(result.url, '_blank', 'noopener,noreferrer')
    } else if (result.kind === 'none') {
      toast.info(t.nothingToOpen, t.cannotOpen[result.reason])
    }
    // 'opened' switches viewMode in the store, unmounting this workspace
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  const focusLocal = useCallback((node: LatticeGraphNode) => {
    setFocusId(node.id)
    setSelectedId(node.id)
    controller.updateSettings({ scope: 'local' })
    cameraApi?.centerOn(node.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraApi])

  const copyLink = useCallback((node: LatticeGraphNode) => {
    const wikilinkKinds = ['note', 'document', 'spreadsheet', 'code']
    const text = wikilinkKinds.includes(node.kind) ? `[[${node.label}]]` : node.label
    void navigator.clipboard?.writeText(text).then(
      () => toast.success(t.copied, text),
      () => toast.warning(t.copyFailed, t.noClipboard),
    )
  }, [t])

  const pickSearchResult = useCallback(
    (node: LatticeGraphNode) => {
      setSelectedId(node.id)
      cameraApi?.centerOn(node.id)
    },
    [cameraApi],
  )

  const resetFilters = useCallback(() => {
    controller.updateSettings({
      ...defaultGraphSettings(),
      form: settings.form,
      reach: settings.reach,
      pinnedPositions: settings.pinnedPositions,
    })
    setHiddenIds(new Set())
    setFocusId(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.pinnedPositions, settings.form, settings.reach])

  /**
   * Select a node and everything one hop from it (19B). Reading a graph is
   * mostly asking "what is around this?", and answering it by clicking each
   * neighbour in turn loses the shape of the answer.
   */
  const selectNeighbourhood = useCallback(
    (node: LatticeGraphNode) => {
      setSelectedId(node.id)
      setSelectedEdgeId(null)
      const around = new Set<string>([node.id])
      for (const e of view.edges) {
        if (e.source === node.id) around.add(e.target)
        if (e.target === node.id) around.add(e.source)
      }
      setSearchMatchIds(around.size > 1 ? around : null)
      toast.info(t.neighbourhood, t.neighbours(around.size - 1))
    },
    [view.edges, t],
  )

  const hideNode = useCallback((id: string) => {
    setHiddenIds((prev) => new Set(prev).add(id))
    setSelectedId((cur) => (cur === id ? null : cur))
  }, [])

  const emptyReason: EmptyReason | null =
    status === 'ready' && view.nodes.length === 0
      ? (fullData?.statistics.nodeCount ?? 0) === 0
        ? 'no-entities'
        : 'all-filtered'
      : null

  const loading =
    status === 'loading' ||
    (wideReach && !whole) ||
    (form === 'map' && status === 'ready' && view.nodes.length > 0 && Object.keys(positions).length === 0)

  return (
    <section ref={area} className="flex min-w-0 flex-1 flex-col bg-bg" aria-label={t.region}>
      {/* internal toolbar strip */}
      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-bord bg-panel px-3 py-1.5">
        <button
          ref={filtersButton}
          className={`btn ${filtersOpen ? '!border-accent !text-accent' : ''}`}
          aria-pressed={filtersOpen}
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <IcFilter size={13} /> {t.filters}
        </button>
        <GraphSearch
          nodes={view.nodes}
          clusterOf={clusterOf}
          onMatches={setSearchMatchIds}
          onPick={pickSearchResult}
        />

        <GraphFormSwitch
          value={form}
          onChange={(next) => {
            setNo3d(false)
            setHovered(null)
            controller.updateSettings({ form: next })
          }}
        />
        {form !== 'map' && <GraphReachSwitch value={settings.reach} onChange={(reach) => controller.updateSettings({ reach })} />}

        <div className="flex-1" />
        {form !== 'map' && !listView && <GraphMotionButton on={motion} onToggle={() => setMotion((v) => !v)} />}
        {view.needsFocus && (
          <span className="hidden items-center gap-1.5 text-[11px] text-muted md:flex">
            <IcInfo size={12} /> {t.pickFocus}
          </span>
        )}
        <button
          className={`btn ${listView ? '!border-accent !text-accent' : ''}`}
          aria-pressed={listView}
          title={t.listHint}
          onClick={() => setListView((v) => !v)}
        >
          <IcKeyboard size={13} /> <span className="hidden lg:inline">{t.list}</span>
        </button>
        <button
          ref={legendButton}
          className={`btn ${legendOpen ? '!border-accent !text-accent' : ''}`}
          aria-pressed={legendOpen}
          onClick={() => setLegendOpen((v) => !v)}
        >
          <IcEye size={13} /> <span className="hidden lg:inline">{t.legend}</span>
        </button>
      </div>

      {/* 19B frame C: one 30px bar carries the whole local-graph context —
          the way back, the root, the depth and how much you are looking at */}
      {settings.scope === 'local' && focusId && (
        <div className="flex h-[30px] flex-none items-center gap-2 border-b border-bord bg-panel2 px-3 text-[11px]">
          <button
            className="flex items-center gap-1 text-accent hover:underline"
            onClick={() => {
              setFocusId(null)
              controller.updateSettings({ scope: 'project' })
            }}
          >
            ← {t.toProject}
          </button>
          <span className="text-muted">/</span>
          <span className="min-w-0 flex-1 truncate font-semibold text-ink">
            {nodeById.get(focusId)?.label ?? fullData?.nodes.find((n) => n.id === focusId)?.label ?? t.localGraph}
          </span>
          <span className="flex items-center gap-1">
            <span className="text-muted">{t.depth}</span>
            <button
              className="icon-btn h-6 w-6"
              aria-label={t.lessDepth}
              disabled={settings.depth <= 1}
              onClick={() => controller.updateSettings({ depth: settings.depth - 1 })}
            >
              −
            </button>
            <span className="w-3 text-center tabular-nums">{settings.depth}</span>
            <button
              className="icon-btn h-6 w-6"
              aria-label={t.moreDepth}
              disabled={settings.depth >= 5}
              onClick={() => controller.updateSettings({ depth: settings.depth + 1 })}
            >
              +
            </button>
          </span>
          <span className="tabular-nums text-muted">
            {t.shownOf(view.statistics.nodeCount, fullData?.statistics.nodeCount ?? view.statistics.nodeCount)}
          </span>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {filtersOpen && (
          <GraphFilters
            settings={settings}
            update={controller.updateSettings}
            within={area}
            onClose={closeFilters}
          />
        )}

        <div className="relative min-w-0 flex-1">
          {status === 'error' ? (
            <GraphErrorState
              message={error || t.unknownError}
              onRetry={controller.rebuild}
              onOpenList={() => setListView(true)}
            />
          ) : listView ? (
            <GraphListView
              data={viewData}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onOpen={(n) => openNode(n, { split: false })}
            />
          ) : loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 bg-bg text-muted">
              <IcGraph size={30} className="animate-pulse" />
              <p className="text-[12px]">{t.building}</p>
              <p className="text-[10.5px]">
                {view.statistics.nodeCount > 0
                  ? `${view.statistics.nodeCount} ${words.nodeCount(view.statistics.nodeCount)} · ${t.links(view.statistics.edgeCount)}`
                  : t.indexing}
              </p>
            </div>
          ) : emptyReason ? (
            <GraphEmptyState reason={emptyReason} onResetFilters={resetFilters} />
          ) : (
            <>
              {form !== 'map' ? (
                <Suspense fallback={<p className="flex h-full items-center justify-center text-[12px] text-muted">{t.loading}</p>}>
                  <GraphScene
                    form={form}
                    reach={settings.reach}
                    seed={wideReach ? (whole?.workspaceId ?? projectId) : projectId}
                    nodes={view.nodes}
                    edges={view.edges}
                    settings={settings}
                    motion={motion}
                    selectedId={selectedId}
                    focusId={focusId}
                    hoveredId={hovered?.id ?? null}
                    searchMatchIds={searchMatchIds}
                    emphasis={emphasis}
                    keyHeight={keyHeight}
                    selectedEdgeId={selectedEdgeId}
                    onSelect={(id) => {
                      setSelectedId(id)
                      if (id) setSelectedEdgeId(null)
                    }}
                    onSelectEdge={setSelectedEdgeId}
                    onOpen={openNode}
                    onHover={(id, screen) => setHovered(id && screen ? { id, screen } : null)}
                    onKeyboardFocus={(node) => setSelectedId(node?.id ?? null)}
                    apiRef={setCameraApi}
                    onUnavailable={onNo3d}
                  />
                </Suspense>
              ) : (
                <GraphCanvas
                  nodes={view.nodes}
                  edges={view.edges}
                  positions={positions}
                  settings={settings}
                  selectedId={selectedId}
                  focusId={focusId}
                  hoveredId={hovered?.id ?? null}
                  searchMatchIds={searchMatchIds}
                  selectedEdgeId={selectedEdgeId}
                  onSelect={(id) => {
                    setSelectedId(id)
                    if (id) setSelectedEdgeId(null)
                  }}
                  onSelectEdge={setSelectedEdgeId}
                  onOpen={openNode}
                  onHover={(id, screen) => setHovered(id && screen ? { id, screen } : null)}
                  onPinNode={controller.pinNode}
                  onKeyboardFocus={(node) => setSelectedId(node?.id ?? null)}
                  apiRef={setCameraApi}
                />
              )}
              <GraphToolbar api={cameraApi} statistics={view.statistics} layoutPending={form === 'map' && layoutPending} />
              {form !== 'map' && (
                <GraphFormKey
                  key={`${form}:${settings.reach}`}
                  nodes={view.nodes}
                  projects={wideReach ? projects : null}
                  onEmphasis={setEmphasis}
                  onHeight={setKeyHeight}
                />
              )}
              {form === 'map' && view.nodes.length > 40 && <GraphMinimap nodes={view.nodes} positions={positions} />}
              {legendOpen &&
                (form === 'map' ? (
                  <GraphLegend nodes={view.nodes} within={area} onClose={closeLegend} />
                ) : (
                  <GraphFormLegend form={form} nodes={view.nodes} recent={recent} within={area} onClose={closeLegend} />
                ))}
              {hoveredNode && hovered && (
                <GraphNodeTooltip
                  node={hoveredNode}
                  degree={hoveredNode.degree ?? 0}
                  screen={hovered.screen}
                />
              )}
              {/* 19B frame D: the old positions stay on screen while the new
                  layout is computed, and the canvas says so rather than
                  blanking and re-appearing somewhere else */}
              {form === 'map' && layoutPending && (
                <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                  <div className="rounded-full border border-bord bg-panel/95 px-3 py-1 text-[11px] text-muted shadow">
                    {t.settling}
                  </div>
                </div>
              )}

              {view.needsFocus && !layoutPending && (
                <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                  <div className="rounded-full border border-bord bg-panel/95 px-3 py-1 text-[11px] text-muted shadow">
                    {t.pickFocus}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {selectedEdge && !listView && status !== 'error' && (
          <aside className={panelClass} aria-label={t.inspectorLabel}>
            <GraphEdgeInspector
              edge={selectedEdge}
              source={nodeById.get(selectedEdge.source) ?? null}
              target={nodeById.get(selectedEdge.target) ?? null}
              onSelectNode={(id) => {
                setSelectedEdgeId(null)
                setSelectedId(id)
              }}
              onClose={() => setSelectedEdgeId(null)}
            />
          </aside>
        )}

        {selectedNode && !selectedEdge && !listView && status !== 'error' && (
          <GraphInspector
            node={selectedNode}
            data={fullData ?? viewData}
            onOpen={openNode}
            onFocusLocal={focusLocal}
            onHide={hideNode}
            onSelectNode={(id) => setSelectedId(id)}
            onClose={() => setSelectedId(null)}
            onCopyLink={copyLink}
            className={panelClass}
            pinned={!!settings.pinnedPositions[selectedNode.id]}
            onTogglePin={
              form === 'map'
                ? () => {
                    const pos = positions[selectedNode.id]
                    if (settings.pinnedPositions[selectedNode.id]) controller.unpinNode(selectedNode.id)
                    else if (pos) controller.pinNode(selectedNode.id, pos)
                  }
                : undefined
            }
            onSelectNeighbourhood={() => selectNeighbourhood(selectedNode)}
          />
        )}
      </div>
    </section>
  )
}
