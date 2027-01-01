import { creativeIcon } from './icons'
import { creativeShortcuts, SHELL_SHORTCUTS, type ShortcutBinding } from './shortcuts'

/**
 * The canonical tool registry (25.3) — the single most effective guard against
 * four unrelated editors.
 *
 * The claim this file has to make good on is narrow and checkable: **the same
 * conceptual operation is literally the same registered thing in all four
 * environments.** Not "should be", not "by convention" — the same object, with
 * one id, one icon id, one terminology key, one default shortcut and one
 * described interaction. `toolRegistry.test.ts` asserts it for every tool more
 * than one environment implements, and `divergence.ts` is where an environment
 * that genuinely cannot share the semantics has to say so out loud.
 *
 * ## Why some of the twelve are not "tools"
 *
 * #139 names twelve: Move, Hand, Zoom, Eyedropper, Text, Transform, Align,
 * Color, Assets, History, Comments, Export. Six of those are modal tools you
 * pick up; six are surfaces or actions. They are all registered here anyway,
 * with a `kind`, because the property that matters is not "does it live in the
 * tool rail" but "is Export one word, one icon and one keystroke everywhere" —
 * and splitting the registry in two is how the answer becomes no for half
 * of them.
 */

export type CreativeToolKind =
  /** A modal tool: picking it changes what a click on the canvas does. */
  | 'tool'
  /** An action performed on the current selection. */
  | 'command'
  /** A surface the shell opens. */
  | 'panel'

/**
 * What a gesture means. Declared as data so the same sentence reaches the
 * tooltip, the shortcut reference and the divergence register — and so that
 * two environments implementing a tool differently is a diff, not a feeling.
 */
export interface ToolInteraction {
  click?: string
  drag?: string
  modifierDrag?: string
  doubleClick?: string
}

export interface CreativeTool {
  id: string
  kind: CreativeToolKind
  /** Icon id in the icon registry — never an imported component. */
  iconId: string
  /** i18n key for the name. One word, one key, four environments. */
  labelKey: string
  /** i18n key for the interaction hint shown in the tooltip. */
  hintKey: string
  /** Cursor id in `cursors.ts`, for the modal tools. */
  cursorId?: string
  /** The reserved default. An environment may not rebind it. */
  defaultShortcut?: string
  /** Interaction semantics, as declared above. */
  interaction: ToolInteraction
  /** Environment ids that implement it. Filled in at registration by the mode. */
  implementedBy: string[]
}

class CreativeToolRegistry {
  private readonly tools = new Map<string, CreativeTool>()
  /** The order each environment last claimed its tools in: its rail order. */
  private readonly order = new Map<string, string[]>()
  /** The tools each environment shows under one rail button, as a family (26.18). */
  private readonly families = new Map<string, string[][]>()

  reset(): void {
    this.tools.clear()
    this.order.clear()
    this.families.clear()
  }

  /**
   * Group an environment's tools into families (26.18): one rail button each,
   * the others of the family a long press, a right click or → away — as every
   * vector editor groups the rectangle with the ellipse and the polygon. A
   * tool in no family keeps its own button. Grouping is the environment's
   * choice of layout, not the tools' identity, which is why it is per mode.
   */
  setFamilies(modeId: string, families: readonly (readonly string[])[]): void {
    const seen = new Set<string>()
    for (const family of families) {
      for (const id of family) {
        if (seen.has(id)) throw new Error(`${modeId} puts ${id} in two tool families`)
        seen.add(id)
      }
    }
    this.families.set(
      modeId,
      families.filter((f) => f.length > 0).map((f) => [...f]),
    )
  }

  /**
   * The rail an environment shows: a slot per family or lone tool, in the
   * order the environment claimed its tools — a family where its first claimed
   * member is. Only modal tools, and only those the environment implements.
   */
  railFor(modeId: string): CreativeTool[][] {
    const tools = this.forMode(modeId).filter((t) => t.kind === 'tool')
    const offered = new Set(tools.map((t) => t.id))
    const families = (this.families.get(modeId) ?? []).map((f) => f.filter((id) => offered.has(id))).filter((f) => f.length > 0)
    const familyOf = new Map<string, string[]>()
    for (const f of families) for (const id of f) familyOf.set(id, f)
    const slots: CreativeTool[][] = []
    const placed = new Set<string[]>()
    for (const tool of tools) {
      const family = familyOf.get(tool.id)
      if (!family) slots.push([tool])
      else if (!placed.has(family)) {
        placed.add(family)
        slots.push(family.map((id) => this.tools.get(id)!))
      }
    }
    return slots
  }

  register(tool: Omit<CreativeTool, 'implementedBy'>): void {
    if (this.tools.has(tool.id)) {
      throw new Error(`creative tool already registered: ${tool.id}`)
    }
    // fail at registration rather than at first render: an icon id that does
    // not resolve is a blank square in a tool rail, which nobody reports
    creativeIcon(tool.iconId)
    this.tools.set(tool.id, { ...tool, implementedBy: [] })
    if (tool.defaultShortcut) {
      creativeShortcuts.register({
        combo: tool.defaultShortcut,
        commandId: tool.id,
        scope: 'shared',
        labelKey: tool.labelKey,
      })
    }
  }

  /** An environment declares which shared tools it implements. */
  claim(modeId: string, toolIds: readonly string[]): void {
    for (const id of toolIds) {
      const tool = this.tools.get(id)
      if (!tool) throw new Error(`${modeId} claims an unregistered tool: ${id}`)
      if (!tool.implementedBy.includes(modeId)) tool.implementedBy.push(modeId)
    }
    // the latest claim decides the order: an environment that loads its own
    // tools later claims its whole rail, so they sit where they belong rather
    // than after every shared one
    const previous = this.order.get(modeId) ?? []
    this.order.set(modeId, [...toolIds, ...previous.filter((id) => !toolIds.includes(id))])
  }

  get(id: string): CreativeTool | undefined {
    return this.tools.get(id)
  }

  all(): CreativeTool[] {
    return [...this.tools.values()]
  }

  /** The tools an environment offers, in the order it claimed them. */
  forMode(modeId: string): CreativeTool[] {
    const order = this.order.get(modeId) ?? []
    const rank = (id: string) => {
      const i = order.indexOf(id)
      return i < 0 ? order.length : i
    }
    return this.all()
      .filter((t) => t.implementedBy.includes(modeId))
      .sort((a, b) => rank(a.id) - rank(b.id))
  }

  /** Tools implemented by more than one environment — the identity assertion. */
  shared(): CreativeTool[] {
    return this.all().filter((t) => t.implementedBy.length > 1)
  }
}

export const creativeTools = new CreativeToolRegistry()

/** The twelve. Registered once, on import, before any environment loads. */
const SHARED_TOOLS: readonly Omit<CreativeTool, 'implementedBy'>[] = [
  {
    id: 'select',
    kind: 'tool',
    iconId: 'tool.select',
    labelKey: 'creative.tool.select',
    hintKey: 'creative.toolHint.select',
    cursorId: 'tool.select',
    defaultShortcut: 'v',
    interaction: {
      click: 'select the topmost object under the pointer',
      drag: 'marquee-select everything the rectangle touches',
      modifierDrag: 'shift adds to the selection, alt subtracts from it',
      doubleClick: 'enter the group under the pointer',
    },
  },
  {
    id: 'hand',
    kind: 'tool',
    iconId: 'tool.hand',
    labelKey: 'creative.tool.hand',
    hintKey: 'creative.toolHint.hand',
    cursorId: 'tool.hand',
    defaultShortcut: 'h',
    interaction: {
      drag: 'pan the viewport',
      modifierDrag: 'holding space temporarily switches to Hand from any tool',
    },
  },
  {
    id: 'zoom',
    kind: 'tool',
    iconId: 'tool.zoom',
    labelKey: 'creative.tool.zoom',
    hintKey: 'creative.toolHint.zoom',
    cursorId: 'tool.zoom.in',
    defaultShortcut: 'z',
    interaction: {
      click: 'zoom in one step about the pointer',
      drag: 'zoom to the dragged rectangle',
      modifierDrag: 'alt zooms out instead',
      doubleClick: 'zoom to 100%',
    },
  },
  {
    id: 'eyedropper',
    kind: 'tool',
    iconId: 'tool.eyedropper',
    labelKey: 'creative.tool.eyedropper',
    hintKey: 'creative.toolHint.eyedropper',
    cursorId: 'tool.eyedropper',
    defaultShortcut: 'i',
    interaction: {
      click: 'sample the color under the pointer into the current fill',
      drag: 'sample continuously while the pointer moves',
      modifierDrag: 'alt samples into the stroke instead of the fill',
    },
  },
  {
    id: 'text',
    kind: 'tool',
    iconId: 'tool.text',
    labelKey: 'creative.tool.text',
    hintKey: 'creative.toolHint.text',
    cursorId: 'tool.text',
    defaultShortcut: 't',
    interaction: {
      click: 'place a point text object and start editing',
      drag: 'draw a text area of the dragged size',
      doubleClick: 'edit the text object under the pointer',
    },
  },
  {
    id: 'transform',
    kind: 'tool',
    iconId: 'tool.transform',
    labelKey: 'creative.tool.transform',
    hintKey: 'creative.toolHint.transform',
    cursorId: 'tool.transform',
    defaultShortcut: 'e',
    interaction: {
      drag: 'scale the selection from the dragged handle',
      modifierDrag: 'shift constrains proportions, alt scales about the centre',
      doubleClick: 'reset the transform to the identity',
    },
  },
  {
    id: 'align',
    kind: 'command',
    iconId: 'tool.align',
    labelKey: 'creative.tool.align',
    hintKey: 'creative.toolHint.align',
    interaction: { click: 'align or distribute the selection on the chosen axis' },
  },
  {
    id: 'color',
    kind: 'panel',
    iconId: 'tool.color',
    labelKey: 'creative.tool.color',
    hintKey: 'creative.toolHint.color',
    interaction: { click: 'open the color of the selection and the project palette' },
  },
  {
    id: 'assets',
    kind: 'panel',
    iconId: 'tool.assets',
    labelKey: 'creative.tool.assets',
    hintKey: 'creative.toolHint.assets',
    interaction: {
      click: 'open the project asset library',
      drag: 'drag an asset onto the canvas to place it as a link',
    },
  },
  {
    id: 'history',
    kind: 'panel',
    iconId: 'tool.history',
    labelKey: 'creative.tool.history',
    hintKey: 'creative.toolHint.history',
    interaction: { click: 'open undo history and document versions' },
  },
  {
    id: 'comments',
    kind: 'panel',
    iconId: 'tool.comments',
    labelKey: 'creative.tool.comments',
    hintKey: 'creative.toolHint.comments',
    interaction: {
      click: 'open the comments anchored to the selection',
      doubleClick: 'start a new comment on the object under the pointer',
    },
  },
  {
    id: 'export',
    kind: 'command',
    iconId: 'tool.export',
    labelKey: 'creative.tool.export',
    hintKey: 'creative.toolHint.export',
    interaction: { click: 'open the export dialogue for the document or the selection' },
  },
]

let installed = false

/**
 * Install the shared tools and the shell shortcuts. Idempotent, and called
 * from the same place the environments register, so the tool registry and the
 * mode registry can never be half-populated with respect to each other.
 */
export function installSharedTools(): void {
  if (installed) return
  installed = true
  for (const tool of SHARED_TOOLS) creativeTools.register(tool)
  for (const binding of SHELL_SHORTCUTS) creativeShortcuts.register(binding)
}

export function resetSharedTools(): void {
  creativeTools.reset()
  creativeShortcuts.reset()
  installed = false
}

export const SHARED_TOOL_IDS: readonly string[] = SHARED_TOOLS.map((t) => t.id)

/** Every binding the shortcut reference sheet shows for an environment. */
export function shortcutReference(modeId: string | null): ShortcutBinding[] {
  return creativeShortcuts.listFor(modeId)
}
