import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { atLeast } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import { creativeModes, type CreativeModeDefinition } from '@/lib/creative/core/modeRegistry'
import {
  WorkbenchBridge,
  type CreativeWorkbenchModule,
  type CreativeWorkbenchProps,
  type ExportSource,
} from '@/lib/creative/shell/workbench'
import { installCreativeCore } from '@/lib/creative/shell/install'
import { creativePanels } from '@/lib/creative/shell/panelRegistry'
import { creativeText } from '@/lib/creative/tools/terminology'
import { creativeTools } from '@/lib/creative/tools/toolRegistry'
import { comboFromEvent, creativeShortcuts } from '@/lib/creative/tools/shortcuts'
import { creativeCommands, gate } from '@/lib/creative/shell/commandGate'
import { createViewport, fit, zoomPercent, zoomStep, type Viewport } from '@/lib/creative/shell/viewport'
import { openPanels } from '@/lib/creative/shell/panelModel'
import { onPanelRequest } from '@/lib/creative/shell/panelRequests'
import {
  deleteWorkspace,
  isDirty,
  renameWorkspace,
  resetWorkspace,
  saveWorkspaceNamed,
  selectWorkspace,
  presetById,
  presetsFor,
  workspaceBarFor,
  type WorkspaceState,
} from '@/lib/creative/shell/workspaces'
import { effectiveWorkMode, isMutable, type WorkMode } from '@/lib/creative/shell/workMode'
import type { StatusSnapshot } from '@/lib/creative/shell/statusBar'
import { creativeMemory } from '@/lib/creative/perf/memory'
import type { InspectorSchema } from '@/lib/creative/shell/inspectorSchema'
import { useCreativeShellStore, shellLayout, type ShellTarget } from '@/store/creativeShellStore'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { CrashNotice, ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { ToolRail } from './ToolRail'
import { FloatingPanels, PanelDropOverlay, PanelFrameProvider, PanelHost } from './PanelHost'
import { CreativeStatusBar } from './CreativeStatusBar'
import { WorkModeBanner, WorkModeCluster } from './WorkModeCluster'
import { CreativeCanvas, type CanvasContent } from './CreativeCanvas'
import { ShortcutReference } from './ShortcutReference'
import { ExportDialog } from './ExportDialog'
import { ExportJobsTray } from './ExportJobsTray'
import {
  DeclaredPanel,
  HistoryPanel,
  LayersPanel,
  LinksPanel,
  PanelCatalogue,
  PropertiesPanel,
} from './CreativePanels'
import { useCreativeDocument } from './useCreativeDocument'
import { useNoPageZoom } from './useCanvasWheel'
import { ManageWorkspacesDialog, SaveWorkspaceDialog, WorkspaceSwitcher } from './WorkspaceDialogs'
import { WorkspaceBar } from './WorkspaceBar'
import { ProjectNavigator } from './ProjectNavigator'
import { useReadOnly } from '@/lib/collab/useCollab'
import { takeForgeWorkspaceRequest } from '@/lib/photo/openPhotoStudio'
// creative documents on the project's CRDT room, and their presence (26.13): registered as the shell loads
import '@/lib/crdt/creativeDocs'

/**
 * The creative shell (25.2, 25.9, 25.10).
 *
 * A tool rail, a context bar, a canvas, dockable panels, workspaces, a
 * work-mode cluster and a document status bar — built once, in the Core, and
 * consumed by every environment. It lives *inside* the content area: the top
 * bar, sidebar, tab strip and call island are untouched, exactly as 25.2
 * requires.
 *
 * It renders from registries and knows no environment by name. What it draws
 * for Trace and what it draws for a stub differ only in what those registry
 * entries say.
 *
 * ## Below 768px it does not render at all
 *
 * #98 puts the floor there and `capabilityAt` already draws the same boundary
 * for every surface that needs a desktop. Collapsing four panels, a rail and a
 * canvas into a phone produces something that looks like the feature and
 * cannot be used; saying so is the honest option and the one
 * `docs/limitations.md` commits to.
 */
/**
 * Installing the Core is this module's own evaluation.
 *
 * The tool, panel, command and status registries are only needed by a creative
 * surface, so they live in the chunk this component is in rather than in the
 * first load (see `lib/creative/shell/install.ts`). Calling it at module scope
 * means they are populated before the first render, with no `await` and no
 * window in which the tool rail asks a registry that is not yet there.
 */
installCreativeCore()

export default function CreativeShell() {
  const t = useI18n()
  const tier = useViewportTier()
  const projectId = useStore((s) => s.activeProjectId)
  const modeId = useStore((s) => s.activeCreativeModeId)
  const setViewMode = useStore((s) => s.setViewMode)

  const definition = modeId ? creativeModes.get(modeId) : undefined

  // an environment that is not registered is not a place: leaving is the only
  // correct behaviour, and the URL resolver already refuses to produce this
  useEffect(() => {
    if (modeId && !definition) setViewMode('board')
  }, [modeId, definition, setViewMode])

  const workbench = useWorkbenchModule(definition)

  if (!modeId || !definition) return null
  // the `drawer` tier begins at exactly 768px, which is the floor #98 sets —
  // so the boundary is the tier model's, not a second number written here
  if (!atLeast(tier, 'drawer')) {
    return <Unavailable message={t.creative.shell.tooNarrow} />
  }
  // a chunk that did not load gets the reload that fetches it again (CrashNotice); anything else, the plain one
  if (workbench.state === 'error') {
    return (
      <CrashNotice
        title={t.crash.environment(creativeText(t, definition.labelKey))}
        body={t.creative.shell.workbenchFailed}
        error={workbench.error}
        detailLabel={t.crash.detail}
        actions={[{ label: t.crash.reload, run: () => window.location.reload() }]}
      />
    )
  }
  // an environment with its own surface registers its tools, panels and
  // preset contributions when its chunk loads, so the shell waits for it
  // before it lays out a workspace that would otherwise be missing them
  if (workbench.state === 'loading') return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />

  return <Shell modeId={modeId} projectId={projectId} Workbench={workbench.Component} />
}

type WorkbenchState =
  | { state: 'none'; Component: null }
  | { state: 'loading'; Component: null }
  | { state: 'ready'; Component: ComponentType<CreativeWorkbenchProps> }
  | { state: 'error'; Component: null; error: Error }

const WORKBENCH_MODULES = new Map<string, Promise<CreativeWorkbenchModule>>()

/** Load an environment's workbench once per session, and say how far it got. */
function useWorkbenchModule(definition: CreativeModeDefinition | undefined): WorkbenchState {
  const loader = definition?.kind === 'implemented' ? definition.loadWorkbench : undefined
  const id = definition?.id ?? ''
  const [loaded, setLoaded] = useState<{ id: string; Component: ComponentType<CreativeWorkbenchProps> } | null>(null)
  const [failed, setFailed] = useState<{ id: string; error: Error } | null>(null)
  useEffect(() => {
    if (!loader) return
    let cancelled = false
    let pending = WORKBENCH_MODULES.get(id)
    if (!pending) {
      pending = loader()
      WORKBENCH_MODULES.set(id, pending)
    }
    pending.then(
      (module) => {
        if (!cancelled) setLoaded({ id, Component: module.default })
      },
      (reason: unknown) => {
        WORKBENCH_MODULES.delete(id)
        if (!cancelled) setFailed({ id, error: reason instanceof Error ? reason : new Error(String(reason)) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [id, loader])
  if (!loader) return { state: 'none', Component: null }
  if (failed?.id === id) return { state: 'error', Component: null, error: failed.error }
  if (loaded?.id === id) return { state: 'ready', Component: loaded.Component }
  return { state: 'loading', Component: null }
}

function Unavailable({ message }: { message: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6">
      <p className="max-w-sm text-center text-xs leading-relaxed text-muted">{message}</p>
    </div>
  )
}

function Shell({
  modeId,
  projectId,
  Workbench,
}: {
  modeId: string
  projectId: string
  Workbench: ComponentType<CreativeWorkbenchProps> | null
}) {
  const t = useI18n()
  const definition = creativeModes.get(modeId)
  const availability = definition?.available() ?? { ok: false as const, reason: 'planned' as const, phase: 0 }
  // the environment's surface fills this with what only it knows — see
  // `lib/creative/shell/workbench.ts`; one bridge per open environment
  const bridge = useMemo(() => new WorkbenchBridge(), [modeId, projectId])
  useSyncExternalStore(
    (fn) => bridge.subscribe(fn),
    () => bridge.snapshot(),
  )
  const contribution = bridge.get()
  // none of its documents is open: only the ways to open one are drawn, and answer
  const nothingOpen = Workbench ? contribution.nothingOpen : undefined

  const store = useCreativeShellStore()
  const chosenMode = useCreativeShellStore((s) => s.workModes[`${modeId}:${projectId}`] ?? 'edit')
  const statusBarVisible = useCreativeShellStore((s) => s.statusBarVisible)

  // the ACL is authoritative; work mode is a self-imposed narrowing on top. The
  // role is the project's own (`permissions.ts`) — a viewer or a commenter is in
  // Review whatever they pick, in every environment, with no rule of its own (26.13)
  const roleReadOnly = useReadOnly()
  const canWrite = useStore((s) => !!s.projects[projectId]) && !roleReadOnly
  const workMode = effectiveWorkMode(chosenMode, { canWrite })
  const target: ShellTarget = useMemo(
    () => ({ modeId, projectId, workMode }),
    [modeId, projectId, workMode],
  )

  const workspace = store.workspaceFor(modeId, projectId, workMode)
  const workspaceBar = workspaceBarFor(modeId)
  const preset = presetById(workspace.activeId, modeId)
  const ownsControls = preset?.ownsControls === true
  // a workspace worked in its panels: no tool rail, no options bar (Photo develop)
  const panelsOnly = preset?.panelsOnly === true
  // the tools under everything, and the bottom dock from edge to edge
  const { wideBottom, toolsBelow } = preset ?? {}
  const layout = workspace.layout
  const setWorkspaceState = (next: WorkspaceState) => store.setWorkspace(modeId, projectId, workMode, next)
  const setWorkMode = (mode: WorkMode) => {
    const nextMode = effectiveWorkMode(mode, { canWrite })
    if (ownsControls && nextMode !== workMode) {
      const nextWorkspace = store.workspaceFor(modeId, projectId, nextMode)
      store.setWorkspace(modeId, projectId, nextMode, selectWorkspace(nextWorkspace, workspace.activeId, modeId))
    }
    store.setWorkMode(`${modeId}:${projectId}`, mode)
  }
  useEffect(() => {
    const requested = modeId === 'forge' ? takeForgeWorkspaceRequest(projectId) : null
    if (!requested) return
    const shell = useCreativeShellStore.getState()
    const current = shell.workspaceFor(modeId, projectId, workMode)
    shell.setWorkspace(modeId, projectId, workMode, selectWorkspace(current, requested, modeId))
  }, [modeId, projectId, workMode])
  const activeTool = store.toolFor(modeId)

  const [viewport, setViewport] = useState<Viewport>(() => createViewport(800, 600))
  const [selection, setSelection] = useState<string[]>([])
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const shellMenu = useMenu()
  // a saved workspace is named, renamed and deleted in a dialog of its own (36.19)
  const [workspaceDialog, setWorkspaceDialog] = useState<null | { kind: 'save' } | { kind: 'manage'; focusId?: string; confirmId?: string }>(null)
  // the export dialogue (26.12), open on what the environment hands it: the document as it is now
  const [exportSource, setExportSource] = useState<ExportSource | null>(null)
  // an environment with its own workbench owns its document; the shell only
  // opens one for the stubs it draws itself
  const doc = useCreativeDocument(modeId, projectId, availability.ok && !Workbench)

  // Ctrl+wheel anywhere here is never the page's zoom (26.15): the interface stays its size
  const rootRef = useRef<HTMLDivElement | null>(null)
  useNoPageZoom(rootRef)

  // the frame panels are laid out and dragged in: the shell's body, measured when a drag asks (26.15)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const panelFrame = useMemo(() => ({ element: () => bodyRef.current, target }), [target])

  const runCommand = useCallback(
    (commandId: string) => {
      const result = gate(commandId, workMode)
      if (!result.allowed) {
        announce(t.creative.workMode.blocked)
        return
      }
      const command = creativeCommands.get(commandId)
      if (!command) return
      // the environment answers first for what it owns — fit, undo, its own
      // commands; the shell keeps the ones that are about the shell
      if (Workbench && bridge.get().runCommand?.(commandId)) return
      if (commandId === 'shell.shortcuts') setShortcutsOpen((open) => !open)
      else if (commandId === 'export.open' || commandId === 'export') {
        const source = bridge.get().exportSource?.()
        if (source) setExportSource(source)
      }
      else if (commandId === 'shell.togglePanels') shellLayout.togglePanels(target)
      else if (commandId === 'shell.fit') setViewport((v) => fit(v, doc.bounds))
      else if (commandId === 'shell.zoomIn') setViewport((v) => zoomStep(v, 1))
      else if (commandId === 'shell.zoomOut') setViewport((v) => zoomStep(v, -1))
      else if (commandId === 'workMode.edit') store.setWorkMode(`${modeId}:${projectId}`, 'edit')
      else if (commandId === 'workMode.review') store.setWorkMode(`${modeId}:${projectId}`, 'review')
      else if (commandId === 'workMode.present') store.setWorkMode(`${modeId}:${projectId}`, 'present')
      else if (creativeTools.get(commandId)?.kind === 'tool') store.setTool(modeId, commandId)
    },
    [Workbench, bridge, doc.bounds, modeId, projectId, store, t, target, workMode],
  )

  /**
   * Tab hides the panels for a hand on the mouse, and moves the focus for a
   * hand on the keyboard. It used to do only the first, wherever focus was:
   * nobody could leave the first control they reached, or reach a second.
   */
  const pointing = useRef(true)
  useEffect(() => {
    const focused = document.activeElement
    pointing.current = !focused || focused === document.body
    const onDown = (e: PointerEvent) => {
      pointing.current = !!rootRef.current?.contains(e.target as Node | null)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [])

  // one keyboard listener for the whole shell, resolving through the shortcut
  // registry — so a key cannot mean two things and cannot bypass the gate
  useEffect(() => {
    if (ownsControls) return
    const onKey = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null
      const typing =
        !!el &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT')
      // the browser's page zoom — Ctrl or ⌘ with plus, minus, zero — is never the
      // interface's here, as the wheel is not (26.15): not from a text field
      // either, where those keys mean nothing and are the next thing pressed after
      // a value is typed. They zoom the drawing instead
      const pageZoom = (event.ctrlKey || event.metaKey) && !event.altKey && ['=', '+', '-', '_', '0'].includes(event.key)
      if (pageZoom) event.preventDefault()
      if (event.key === 'Tab') {
        if (event.defaultPrevented) return
        if (typing || event.shiftKey || (el instanceof Element && el.closest('[role="dialog"], [role="alertdialog"], [role="menu"]'))) pointing.current = false
        if (!pointing.current) return
      }
      if (typing && !pageZoom) return
      const binding = creativeShortcuts.resolve(comboFromEvent(event), modeId)
      if (!binding) return
      const here = bridge.get().nothingOpen
      if (here && !here.includes(binding.commandId)) return
      event.preventDefault()
      runCommand(binding.commandId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bridge, modeId, ownsControls, runCommand])

  // a panel asks for another — Links for Assets (36.25), a layer's row for its properties: the shell opens it in this workspace, or brings it to the front where it is open
  useEffect(() => onPanelRequest((request) => shellLayout.reveal(target, request.panelId, request.beside)), [target])

  // the degradation policy, applied while a creative environment is open (26.14)
  useEffect(() => creativeMemory.watch(), [])
  const memory = useSyncExternalStore(creativeMemory.subscribe, () => creativeMemory.pressure)

  const schemas: InspectorSchema[] = selection
    .map((id) => doc.inspect(id))
    .filter((s): s is InspectorSchema => !!s)

  const snapshot: StatusSnapshot = {
    zoomPercent: zoomPercent(viewport),
    colorMode: 'sRGB',
    health: doc.health,
    persistence: doc.persistence,
    memory,
    mode: {},
    ...(Workbench ? contribution.status : {}),
  }

  /*
   * Each panel is a boundary of its own (36.18): one that fails says so where
   * it was, and can be reopened, while the drawing and every other panel go
   * on. A dialog a panel opens is inside it — React's tree decides, not the
   * DOM's — so a portalled picker that fails is its panel's failure.
   */
  const renderPanel = (panelId: string) => {
    const declared = creativePanels.get(panelId)
    const name = declared ? creativeText(t, declared.labelKey) : panelId
    return (
      <ErrorBoundary
        key={panelId}
        where={`panel ${panelId}`}
        resetKeys={[modeId, projectId]}
        fallback={(error, reset) => (
          <CrashNotice
            compact
            title={t.crash.panel(name)}
            error={error}
            detailLabel={t.crash.detail}
            actions={[{ label: t.crash.reopen, run: reset }]}
          />
        )}
      >
        {renderPanelBody(panelId)}
      </ErrorBoundary>
    )
  }

  const renderPanelBody = (panelId: string) => {
    const fromWorkbench = Workbench ? contribution.renderPanel?.(panelId) : undefined
    if (fromWorkbench !== undefined) return fromWorkbench
    switch (panelId) {
      case 'core.layers':
        return (
          <LayersPanel
            rows={doc.layers}
            selection={selection}
            onSelect={(id, additive) =>
              setSelection((current) =>
                additive
                  ? current.includes(id)
                    ? current.filter((x) => x !== id)
                    : [...current, id]
                  : [id],
              )
            }
          />
        )
      case 'core.properties':
        return <PropertiesPanel schemas={schemas} />
      case 'core.history':
        return <HistoryPanel entries={doc.history} origin={doc.origin} />
      case 'core.links':
        return <LinksPanel rows={doc.links} />
      case 'core.navigator':
        // 36.26: the project's tree; an environment with a workbench adds its document's parts
        return <ProjectNavigator projectId={projectId} />
      default: {
        // An environment's own panel (26.9's Symbols) can be in a layout saved
        // earlier and restored before that environment's chunk has loaded: it
        // is not registered yet, and its words are not either. It is empty
        // until the environment arrives and fills it — never a key that throws.
        const panel = creativePanels.get(panelId)
        if (!panel || panel.scope === 'mode') return null
        return <DeclaredPanel labelKey={panel.labelKey} />
      }
    }
  }

  // under the canvas, or under the docks beside it too, as the workspace has it
  const bottomDock = !nothingOpen && workMode !== 'present' && <PanelHost target={target} layout={layout} side="bottom" renderPanel={renderPanel} />

  const content: CanvasContent = doc.content

  /**
   * A right click where nothing has a menu of its own — the rail, a dock's
   * background, the status bar, the bars above the canvas (26.20): the
   * environment's, never the browser's page menu. Text a person can edit keeps
   * the browser's menu, where cut, copy and paste are; a link keeps its own.
   */
  const shellMenuEntries = (): MenuEntry[] => {
    const allowed = (id: string) => gate(id, workMode).allowed
    return [
      { id: 'undo', label: t.creative.history.undo, disabled: !allowed('history.undo'), disabledReason: allowed('history.undo') ? undefined : t.creative.workMode.blocked, onSelect: () => runCommand('history.undo') },
      { id: 'redo', label: t.creative.history.redo, disabled: !allowed('history.redo'), disabledReason: allowed('history.redo') ? undefined : t.creative.workMode.blocked, onSelect: () => runCommand('history.redo') },
      { id: 'sep-panels', separator: true },
      { id: 'panels', label: t.creative.shell.togglePanels, checked: !layout.panelsHidden, toggle: true, shortcut: 'Tab', onSelect: () => shellLayout.togglePanels(target) },
      {
        id: 'status',
        label: statusBarVisible ? t.creative.status.hide : t.creative.status.show,
        onSelect: () => store.setStatusBarVisible(!statusBarVisible),
      },
      { id: 'sep-workspace', separator: true },
      {
        id: 'workspace',
        label: t.creative.workspace.label,
        submenu: [
          ...presetsFor(modeId).map((preset) => ({
            id: preset.id,
            label: creativeText(t, preset.labelKey),
            checked: workspace.activeId === preset.id,
            onSelect: () => store.setWorkspace(modeId, projectId, workMode, selectWorkspace(workspace, preset.id, modeId)),
          })),
          ...(workspace.custom.length ? [{ id: 'sep-saved', separator: true as const }] : []),
          ...workspace.custom.map((saved) => ({
            id: saved.id,
            label: saved.name ?? saved.id,
            checked: workspace.activeId === saved.id,
            onSelect: () => setWorkspaceState(selectWorkspace(workspace, saved.id, modeId)),
          })),
          { id: 'sep-reset', separator: true },
          { id: 'reset', label: t.creative.workspace.reset, onSelect: () => store.setWorkspace(modeId, projectId, workMode, resetWorkspace(workspace, modeId)) },
          { id: 'save', label: t.creative.workspace.save, onSelect: () => setWorkspaceDialog({ kind: 'save' }) },
          { id: 'manage', label: t.creative.workspace.manage, onSelect: () => setWorkspaceDialog({ kind: 'manage' }) },
        ],
      },
      { id: 'shortcuts', label: t.creative.shell.shortcutsTitle, onSelect: () => setShortcutsOpen(true) },
    ]
  }

  return (
    <div
      ref={rootRef}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onContextMenu={(e) => {
        const at = e.target as HTMLElement | null
        // editable text and links keep the browser's menu; a dialog is a world of its own
        if (at?.closest('input, textarea, select, [contenteditable="true"], a[href], [role="dialog"], [role="alertdialog"]')) return
        if (nothingOpen) e.preventDefault()
        else shellMenu.onContextMenu(e)
      }}
      // 37.22: a file let go where nothing here takes it — a panel, the rail, a
      // bar — is refused, and never left to the browser, which opens it in a tab
      // of its own. The canvas takes files, and says so before this hears of them
      onDragOver={(e) => {
        if (e.isDefaultPrevented() || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'none'
      }}
      onDrop={(e) => {
        if (!e.isDefaultPrevented() && e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
    >
      {/* over the panels' own headings, which are a level below it */}
      <h2 className="sr-only">{definition ? creativeText(t, definition.labelKey) : modeId}</h2>
      <ContextMenu menu={shellMenu} label={t.creative.shell.menu} entries={shellMenuEntries()} />
      {nothingOpen && (!workspaceBar || workspaceBar.tabs === 'work-modes') ? null : workspaceBar ? (
        // an environment that asked for its workspaces as a bar of tabs gets that bar (the frames' "Workspace switcher")
        <WorkspaceBar
          modeId={modeId}
          spec={workspaceBar}
          workspace={workspace}
          dirty={isDirty(workspace, modeId)}
          workMode={chosenMode}
          canWrite={canWrite}
          ownsControls={ownsControls}
          onlyWorkspaces={!!nothingOpen}
          shortcutsOpen={shortcutsOpen}
          openPanelIds={openPanels(workspace.layout)}
          onShortcuts={() => setShortcutsOpen((open) => !open)}
          onWorkMode={setWorkMode}
          onWorkspace={(id) =>
            store.setWorkspace(modeId, projectId, workMode, selectWorkspace(workspace, id, modeId))
          }
          onOpenPanel={(panelId) => shellLayout.open(target, panelId)}
          onExport={() => runCommand('export.open')}
          onSaveWorkspace={() => setWorkspaceDialog({ kind: 'save' })}
          onManageWorkspaces={(on) =>
            setWorkspaceDialog({ kind: 'manage', focusId: on?.action === 'rename' ? on.id : undefined, confirmId: on?.action === 'delete' ? on.id : undefined })
          }
          onResetWorkspace={() =>
            store.setWorkspace(modeId, projectId, workMode, resetWorkspace(workspace, modeId))
          }
        />
      ) : (
        <CreativeBar
          modeId={modeId}
          workMode={chosenMode}
          canWrite={canWrite}
          shortcutsOpen={shortcutsOpen}
          onShortcuts={() => setShortcutsOpen((open) => !open)}
          workspaceId={workspace.activeId}
          workspaceDirty={isDirty(workspace, modeId)}
          onWorkMode={setWorkMode}
          onWorkspace={(id) =>
            store.setWorkspace(modeId, projectId, workMode, selectWorkspace(workspace, id, modeId))
          }
          workspace={workspace}
          ownsControls={ownsControls}
          onSaveWorkspace={() => setWorkspaceDialog({ kind: 'save' })}
          onManageWorkspaces={(on) =>
            setWorkspaceDialog({ kind: 'manage', focusId: on?.action === 'rename' ? on.id : undefined, confirmId: on?.action === 'delete' ? on.id : undefined })
          }
          onResetWorkspace={() =>
            store.setWorkspace(modeId, projectId, workMode, resetWorkspace(workspace, modeId))
          }
        />
      )}
      {/* the environment's tool options, across the whole width as the frames place them: never over a workspace that owns its controls, nor in Present */}
      {Workbench && !ownsControls && !panelsOnly && workMode !== 'present' && contribution.renderOptionsBar && (
        <ErrorBoundary
          where={`options bar ${modeId}`}
          resetKeys={[modeId, projectId]}
          fallback={(error, reset) => (
            <CrashNotice
              compact
              title={t.crash.panel(t.creative.shell.contextBar)}
              error={error}
              detailLabel={t.crash.detail}
              actions={[{ label: t.crash.reopen, run: reset }]}
            />
          )}
        >
          {contribution.renderOptionsBar()}
        </ErrorBoundary>
      )}
      <WorkModeBanner
        mode={chosenMode}
        ctx={{ canWrite }}
        onEdit={() => setWorkMode('edit')}
      />

      <PanelFrameProvider frame={panelFrame}>
      <div ref={bodyRef} className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        {!nothingOpen && !ownsControls && !panelsOnly && !toolsBelow && workMode !== 'present' && (
          <ToolRail
            modeId={modeId}
            activeTool={activeTool}
            onSelect={(id) => runCommand(id)}
            footer={contribution.renderRailFooter?.()}
            disabledIds={
              isMutable(workMode)
                ? undefined
                : new Set(
                    creativeTools
                      .forMode(modeId)
                      .filter((tool) => creativeCommands.get(tool.id)?.mutates)
                      .map((tool) => tool.id),
                  )
            }
          />
        )}

        {!nothingOpen && !ownsControls && workMode !== 'present' && (
          <PanelHost
            target={target}
            layout={layout}
            side="left"
            renderPanel={renderPanel}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {Workbench ? (
            // the canvas is a boundary of its own (36.18): the panels outlive it
            <ErrorBoundary
              where={`environment ${modeId}`}
              resetKeys={[modeId, projectId, workspace.activeId]}
              fallback={(error, reset) => (
                <CrashNotice
                  title={t.crash.environment(definition ? creativeText(t, definition.labelKey) : modeId)}
                  body={t.crash.environmentBody}
                  error={error}
                  detailLabel={t.crash.detail}
                  actions={[
                    { label: t.crash.retry, run: reset },
                    { label: t.crash.reload, run: () => window.location.reload() },
                  ]}
                />
              )}
            >
              <Workbench
                modeId={modeId}
                projectId={projectId}
                workspaceId={workspace.activeId}
                workMode={workMode}
                activeTool={activeTool}
                setTool={(toolId) => runCommand(toolId)}
                bridge={bridge}
              />
            </ErrorBoundary>
          ) : (
            <>
              <ContextBar modeId={modeId} activeTool={activeTool} selection={selection} />
              <CreativeCanvas
                surface={doc.surface}
                viewport={viewport}
                onViewport={setViewport}
                activeTool={activeTool}
                content={content}
                onPointer={(event, point) => {
                  if (event.type !== 'pointerdown' || !isMutable(workMode)) return
                  setSelection(doc.hitTest(point))
                }}
              />
            </>
          )}
          {!wideBottom && bottomDock}
        </div>

        {!nothingOpen && !ownsControls && workMode !== 'present' && (
          <PanelHost
            target={target}
            layout={layout}
            side="right"
            renderPanel={renderPanel}
          />
        )}
      </div>
        {wideBottom && bottomDock}
        {Workbench && toolsBelow && !ownsControls && workMode !== 'present' && contribution.renderToolbar?.()}

        {!nothingOpen && !ownsControls && <FloatingPanels target={target} layout={layout} renderPanel={renderPanel} />}
        <PanelDropOverlay />

        {/* exports carry on in the background, whatever the person does next (26.12) */}
        <ExportJobsTray />

        {!nothingOpen && !ownsControls && layout.panelsHidden && workMode !== 'present' && (
          <p className="pointer-events-none absolute right-3 bottom-3 rounded-md border border-bord bg-panel px-2 py-1 text-[10px] text-muted">
            {t.creative.shell.panelsHidden}
          </p>
        )}
      </div>
      </PanelFrameProvider>

      {exportSource && <ExportDialog modeId={modeId} projectId={projectId} source={exportSource} onClose={() => setExportSource(null)} />}

      {workspaceDialog?.kind === 'save' && (
        <SaveWorkspaceDialog
          modeId={modeId}
          state={workspace}
          onClose={() => setWorkspaceDialog(null)}
          onSave={(name) => {
            setWorkspaceState(saveWorkspaceNamed(workspace, name))
            announce(t.creative.workspace.announceSaved(name))
            setWorkspaceDialog(null)
          }}
        />
      )}
      {workspaceDialog?.kind === 'manage' && (
        <ManageWorkspacesDialog
          modeId={modeId}
          state={workspace}
          focusId={workspaceDialog.focusId}
          confirmId={workspaceDialog.confirmId}
          onRename={(id, name) => setWorkspaceState(renameWorkspace(workspace, id, name))}
          // the active one deleted, the environment's own preset takes its place
          onDelete={(id) => setWorkspaceState(deleteWorkspace(workspace, id, modeId, definition?.defaultWorkspace))}
          onClose={() => setWorkspaceDialog(null)}
        />
      )}

      {!nothingOpen && !ownsControls && statusBarVisible && (
        <CreativeStatusBar
          modeId={modeId}
          snapshot={snapshot}
          unit={(Workbench ? contribution.unit : undefined) ?? doc.unit}
          onOpen={(what) => {
            if (what.startsWith('panel.')) shellLayout.open(target, what.slice('panel.'.length))
          }}
          onHide={() => store.setStatusBarVisible(false)}
        />
      )}
      {!nothingOpen && !ownsControls && !statusBarVisible && (
        <button
          type="button"
          onClick={() => store.setStatusBarVisible(true)}
          className="h-5 flex-none cursor-pointer border-t border-bord bg-panel2 text-[10px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {t.creative.status.show}
        </button>
      )}
    </div>
  )
}

/**
 * The creative bar: the work-mode cluster, the workspace menu and the panel
 * catalogue. The environment switcher itself stays in the top bar, where the
 * section switcher already is — #98 settles that the creative cluster
 * *replaces* the section cluster rather than joining it, so it belongs to the
 * bar that owns that decision, not to this one.
 */
function CreativeBar({
  modeId,
  workMode,
  canWrite,
  workspaceId,
  workspaceDirty,
  ownsControls,
  shortcutsOpen,
  onShortcuts,
  onWorkMode,
  onWorkspace,
  workspace,
  onSaveWorkspace,
  onManageWorkspaces,
  onResetWorkspace,
}: {
  modeId: string
  workMode: WorkMode
  canWrite: boolean
  workspaceId: string
  workspaceDirty: boolean
  ownsControls: boolean
  shortcutsOpen: boolean
  onShortcuts: () => void
  onWorkMode: (mode: WorkMode) => void
  onWorkspace: (id: string) => void
  workspace: WorkspaceState
  onSaveWorkspace: () => void
  onManageWorkspaces: (on?: { id: string; action: 'rename' | 'delete' }) => void
  onResetWorkspace: () => void
}) {
  const t = useI18n()
  const [catalogueOpen, setCatalogueOpen] = useState(false)
  const projectId = useStore((s) => s.activeProjectId)

  return (
    <div className="relative flex flex-none items-center gap-2 border-b border-bord bg-panel px-2 py-1">
      <WorkModeCluster mode={workMode} ctx={{ canWrite }} onChange={onWorkMode} />

      {/* a menu, not a native list: a saved workspace has a menu of its own (36.19) */}
      <WorkspaceSwitcher
        modeId={modeId}
        state={{ ...workspace, activeId: workspaceId }}
        dirty={workspaceDirty}
        onSelect={onWorkspace}
        onSave={onSaveWorkspace}
        allowSave={!ownsControls}
        onManage={onManageWorkspaces}
        onReset={onResetWorkspace}
      />

      <button
        hidden={ownsControls}
        type="button"
        onClick={onSaveWorkspace}
        className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {t.creative.workspace.save}
      </button>
      {/* reset is always available, because a broken layout is otherwise a dead end */}
      <button
        type="button"
        onClick={onResetWorkspace}
        className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {t.creative.workspace.reset}
      </button>

      <span className="flex-1" />

      <button
        hidden={ownsControls}
        type="button"
        aria-expanded={shortcutsOpen}
        onClick={onShortcuts}
        title={t.creative.shell.shortcutsTitle}
        className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {t.creative.shell.shortcutsTitle}
      </button>
      {!ownsControls && shortcutsOpen && <ShortcutReference modeId={modeId} onClose={onShortcuts} />}

      <button
        hidden={ownsControls}
        type="button"
        aria-expanded={catalogueOpen}
        onClick={() => setCatalogueOpen((open) => !open)}
        className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {t.creative.panel.addPanel}
      </button>
      {!ownsControls && catalogueOpen && (
        <div className="absolute top-full right-2 z-30 mt-1 w-56 rounded-lg border border-bord bg-panel p-1 shadow-xl">
          <PanelCatalogue
            modeId={modeId}
            openIds={openPanels(workspace.layout)}
            onOpen={(panelId) => {
              shellLayout.open({ modeId, projectId, workMode }, panelId)
              setCatalogueOpen(false)
            }}
          />
        </div>
      )}
    </div>
  )
}

/**
 * The context bar above the canvas.
 *
 * It varies with the active tool **and** the selection type — the prototype's
 * richer version of "contextual tool options", and the right one: node mode
 * offers different operations from a live shape, and a bar that only watched
 * the tool would show the same six buttons for both.
 *
 * The options themselves are declared by the tool, never coded here.
 */
function ContextBar({
  modeId,
  activeTool,
  selection,
}: {
  modeId: string
  activeTool: string
  selection: readonly string[]
}) {
  const t = useI18n()
  const tool = creativeTools.get(activeTool)
  const divergence = tool ? creativeTools.forMode(modeId).find((x) => x.id === tool.id) : undefined
  if (!tool) return null
  return (
    <div
      className="flex h-7 flex-none items-center gap-2 border-b border-bord bg-panel2 px-2 text-[11px] text-muted"
      role="toolbar"
      aria-label={t.creative.shell.contextBar}
    >
      <span className="font-medium text-ink">{creativeText(t, tool.labelKey)}</span>
      <span>{creativeText(t, tool.hintKey)}</span>
      {selection.length > 0 && (
        <span className="ml-auto">{`${selection.length}`}</span>
      )}
      {!divergence && <span className="ml-auto">{t.creative.workMode.blocked}</span>}
    </div>
  )
}
