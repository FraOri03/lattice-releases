/**
 * The panel catalogue (25.2).
 *
 * Every panel declares whether it belongs to the whole suite or to one
 * environment. That tag is adopted straight from the Trace prototype, where
 * each panel is marked `core` or `trace` — and the prototype's README is right
 * about why it matters: it is *"the phase 25.5 shared/specialised matrix,
 * expressed in data rather than in prose"*. A `core` panel is inherited by
 * every environment for free; a `mode` panel is one environment's business and
 * appears nowhere else.
 *
 * The catalogue is also the recovery path. #138 requires that a closed panel
 * is always recoverable, because a panel that can be lost by closing it is a
 * dead end for the person who closed it. Closing a panel removes it from the
 * layout and never from here.
 */

export type PanelScope = 'core' | 'mode'

/** Where a panel prefers to live when a workspace does not say. */
export type PanelHome = 'left' | 'right' | 'bottom' | 'floating'

export interface CreativePanel {
  id: string
  scope: PanelScope
  /** For a `mode` panel, which environment publishes it. */
  modeId?: string
  /** i18n key — the panel title. Never an English literal. */
  labelKey: string
  iconId: string
  home: PanelHome
  /** Preferred size along the dock axis, in px. */
  defaultSize: number
  /** Smallest size at which the panel is still usable. */
  minSize: number
  /**
   * Whether the panel keeps working while the document cannot be edited
   * (25.9). Comments and History do; a colour picker does not.
   */
  availableInReview?: boolean
  /** The panel fills its body to the edges and scrolls by itself: a timeline, not a column of fields. */
  flush?: boolean
}

class PanelRegistry {
  private readonly panels = new Map<string, CreativePanel>()

  register(panel: CreativePanel): void {
    if (this.panels.has(panel.id)) {
      throw new Error(`creative panel already registered: ${panel.id}`)
    }
    if (panel.scope === 'mode' && !panel.modeId) {
      throw new Error(`panel ${panel.id} is mode-scoped but names no environment`)
    }
    if (panel.scope === 'core' && panel.modeId) {
      throw new Error(`panel ${panel.id} is core-scoped and may not name an environment`)
    }
    this.panels.set(panel.id, panel)
  }

  reset(): void {
    this.panels.clear()
  }

  get(id: string): CreativePanel | undefined {
    return this.panels.get(id)
  }

  all(): CreativePanel[] {
    return [...this.panels.values()]
  }

  /** What an environment may show: every core panel plus its own. */
  catalogueFor(modeId: string): CreativePanel[] {
    return this.all().filter((p) => p.scope === 'core' || p.modeId === modeId)
  }

  core(): CreativePanel[] {
    return this.all().filter((p) => p.scope === 'core')
  }
}

export const creativePanels = new PanelRegistry()

/**
 * The core panel set. Nine panels, and the count is deliberate: the
 * prototype's own note is that *"panel count stays low"* because the
 * Properties panel is contextual rather than one panel per object type. A
 * suite that adds a panel per feature ends with a catalogue nobody reads.
 */
const CORE_PANELS: readonly CreativePanel[] = [
  { id: 'core.layers', scope: 'core', labelKey: 'creative.panel.layers', iconId: 'ui.layers', home: 'right', defaultSize: 280, minSize: 200, availableInReview: true },
  { id: 'core.properties', scope: 'core', labelKey: 'creative.panel.properties', iconId: 'ui.properties', home: 'right', defaultSize: 280, minSize: 220, availableInReview: true },
  { id: 'core.colors', scope: 'core', labelKey: 'creative.panel.colors', iconId: 'tool.color', home: 'right', defaultSize: 280, minSize: 220 },
  { id: 'core.swatches', scope: 'core', labelKey: 'creative.panel.swatches', iconId: 'tool.color', home: 'right', defaultSize: 280, minSize: 200 },
  { id: 'core.typography', scope: 'core', labelKey: 'creative.panel.typography', iconId: 'tool.text', home: 'right', defaultSize: 300, minSize: 240 },
  { id: 'core.assets', scope: 'core', labelKey: 'creative.panel.assets', iconId: 'tool.assets', home: 'left', defaultSize: 260, minSize: 200, availableInReview: true },
  { id: 'core.links', scope: 'core', labelKey: 'creative.panel.links', iconId: 'ui.links', home: 'bottom', defaultSize: 200, minSize: 140, availableInReview: true },
  { id: 'core.history', scope: 'core', labelKey: 'creative.panel.history', iconId: 'tool.history', home: 'right', defaultSize: 280, minSize: 200, availableInReview: true },
  { id: 'core.comments', scope: 'core', labelKey: 'creative.panel.comments', iconId: 'tool.comments', home: 'right', defaultSize: 300, minSize: 240, availableInReview: true },
  // 36.26: the project's tree, so the rest of the project is a panel away rather than an environment away
  { id: 'core.navigator', scope: 'core', labelKey: 'creative.panel.navigator', iconId: 'ui.navigator', home: 'left', defaultSize: 260, minSize: 200, availableInReview: true },
]

export const CORE_PANEL_IDS: readonly string[] = CORE_PANELS.map((p) => p.id)

export function installCorePanels(): void {
  if (creativePanels.core().length) return
  for (const panel of CORE_PANELS) creativePanels.register(panel)
}

export function resetCorePanels(): void {
  creativePanels.reset()
}
