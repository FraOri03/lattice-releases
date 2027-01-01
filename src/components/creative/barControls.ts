/**
 * The control the bars above a creative canvas are made of, as the frames draw
 * it ("Control / …"): 32 px high, 8 px of padding and 8 px between the icon and
 * the words, 12/18 medium, the radius the rest of the shell uses. The same
 * control is in the workspace bar and in an environment's tool-options bar, so
 * it is written once.
 *
 * Every control carries a transparent border, so the one that is the current
 * choice can take the accent's without its neighbours moving a pixel.
 */
export const BAR_CONTROL =
  'flex h-8 flex-none cursor-pointer items-center gap-2 rounded-md border border-transparent p-2 text-[12px] leading-[18px] font-medium whitespace-nowrap text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 aria-expanded:bg-panel2'

/** The current choice: a workspace's tab, the layer being edited. */
export const BAR_CONTROL_CURRENT = 'border-accent bg-panel2'

/** A tab that is in force without being the workspace: a work mode. Quieter than the current choice, and still not colour alone: it is raised and bordered. */
export const BAR_CONTROL_SELECTED = 'border-bord bg-panel2'

/** The icon in a control: the frames draw it in the muted grey, and in the accent where the control is the current choice. */
export const BAR_ICON = 'flex-none text-muted'
export const BAR_ICON_CURRENT = 'flex-none text-accent'

/** A control that is a square — undo, redo. */
export const BAR_CONTROL_SQUARE = 'w-8 justify-center'

/**
 * Where the bar is narrower than the frames' 2,087 px, the words of Panels, AI
 * and Export give way to their icons — their names stay for a screen reader and
 * a voice command, and the tooltip says them — so the tabs keep the room.
 */
export const NARROW_HIDES = '@max-[1440px]:sr-only'
