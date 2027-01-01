import type { ComponentType, ReactNode } from 'react'
import type { MeasureUnit } from '../services/rulers'
import type { StatusSnapshot } from './statusBar'
import type { WorkMode } from './workMode'

/**
 * The workbench: how an environment's own surface plugs into the shell (26.1).
 *
 * Phase 25 built the shell and proved it against two stub environments whose
 * canvases the shell itself drew — which is fine for rectangles and clips, and
 * cannot be how a real engine works: Trace needs its own GPU surface, its own
 * overlay, its own context bar and the contents of the panels it publishes.
 * The Core still may not name an environment, so the seam is an interface.
 *
 * An environment that has a workbench supplies a lazily loaded React component
 * (registered on its mode definition as `loadWorkbench`). The shell keeps
 * everything it owns — the tool rail, the dock, the workspaces, the work-mode
 * cluster, the status bar — and gives the workbench the canvas area. The
 * workbench fills a **bridge** with what only it knows: how to draw a panel's
 * body, the facts for the status bar, and what a shell command such as *fit*
 * or *undo* means for its document.
 *
 * The bridge is a small store rather than props flowing up, because the shell
 * renders the panels and the status bar *beside* the workbench, not inside it.
 */

export interface WorkbenchContribution {
  /**
   * Set while none of the environment's documents is open: the commands that
   * still mean something, which are the ways to open one. The shell then draws
   * no tool, no panel and no status, and leaves every other key alone.
   */
  nothingOpen?: readonly string[]
  /** A panel body, or `undefined` to let the shell draw its default. */
  renderPanel?(panelId: string): ReactNode | undefined
  /**
   * What sits below the tools in the rail (26.18) — Trace's fill and stroke,
   * as every vector editor keeps them at the foot of its toolbar.
   */
  renderRailFooter?(): ReactNode
  /**
   * The environment's tool-options bar, drawn by the shell across the whole
   * width — above the rail and the docks — as the frames place it, rather than
   * inside the canvas column. The workbench re-publishes when what the bar
   * shows changes; the shell does not draw it for a workspace that owns its
   * own controls, nor in Present.
   */
  renderOptionsBar?(): ReactNode
  /** The bar of tools under the docks, in a workspace that has its tools there (`toolsBelow`). */
  renderToolbar?(): ReactNode
  /** Status-bar facts the environment knows and the shell does not. */
  status?: Partial<Pick<StatusSnapshot, 'zoomPercent' | 'colorMode' | 'health' | 'persistence' | 'mode'>>
  /** The document's measurement unit, for readouts. */
  unit?: MeasureUnit
  /**
   * Run a shell command against the document — `shell.fit`,
   * `shell.zoomToSelection`, `history.undo`, a mode command. Returns true when
   * it was handled; the shell handles the rest.
   */
  runCommand?(commandId: string): boolean
  /**
   * What an export reads (26.12): the document as it is now — a value, so an
   * export started from it is not changed by editing on — its name, the
   * target being worked in, and the objects selected, for asset export.
   */
  exportSource?(): ExportSource | null
}

export interface ExportSource {
  payload: unknown
  documentName: string
  /** The artboard or page being worked in, for "this one only". */
  activeTarget?: string | null
  /** The objects selected, for exporting each as an asset. */
  selection?: readonly string[]
}

export class WorkbenchBridge {
  private contribution: WorkbenchContribution = {}
  private readonly listeners = new Set<() => void>()
  private version = 0

  set(contribution: WorkbenchContribution): void {
    this.contribution = contribution
    this.version++
    for (const fn of this.listeners) fn()
  }

  get(): WorkbenchContribution {
    return this.contribution
  }

  /** A number that changes with every `set`, for `useSyncExternalStore`. */
  snapshot(): number {
    return this.version
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export interface CreativeWorkbenchProps {
  modeId: string
  projectId: string
  workspaceId?: string
  /** The work mode in force — the ACL-resolved one, not merely the chosen one. */
  workMode: WorkMode
  /** The tool the rail has selected. */
  activeTool: string
  setTool(toolId: string): void
  bridge: WorkbenchBridge
}

export type CreativeWorkbenchModule = { default: ComponentType<CreativeWorkbenchProps> }
