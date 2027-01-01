/**
 * The shared cursor set (25.3).
 *
 * One cursor per tool and per modifier state, hit-point accurate, with a
 * high-contrast variant — and, where a cursor carries meaning rather than
 * decoration, a non-visual affordance beside it.
 *
 * ## Why the cursors are drawn here rather than named
 *
 * `cursor: crosshair` is free and wrong: a native cursor is whatever the
 * platform decides, its hotspot is unknowable, and the Zoom cursor cannot
 * carry the plus or minus that says which way the next click goes. A creative
 * tool whose cursor does not state its own state is a tool you have to click
 * to find out about — and #139 asks specifically for "the pen's current state
 * shown in the cursor before the click".
 *
 * ## The hotspot is data, not a guess
 *
 * Every cursor declares the pixel that is actually the point. The Eyedropper
 * samples at the tip of its pipette, not at the middle of a 24px square, and
 * an off-by-six-pixel hotspot on a colour sampler is the difference between
 * picking a colour and picking the one next to it.
 *
 * ## High contrast
 *
 * Each drawing is a black shape with a white outline (or the reverse in the
 * high-contrast variant), so it survives both a white artboard and a dark
 * canvas. That is the same reason the app's own `contrast` appearance setting
 * exists, and this reads it rather than inventing a second switch.
 */

export interface CursorSpec {
  id: string
  /** SVG source, 24x24, drawn dark-on-light. */
  svg: string
  /** The pixel inside the 24x24 box that is the actual point. */
  hotspot: { x: number; y: number }
  /** Native cursor to fall back to if the data URL cannot be applied. */
  fallback: string
  /**
   * A cursor that carries meaning needs a second channel. When set, the shell
   * mirrors it into the context bar so the state is not cursor-only — the
   * a11y half of "tool state is never colour-only".
   */
  meaningKey?: string
}

const ink = (path: string, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
  `<g fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">${path}</g>` +
  `<g fill="none" stroke="#000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${path}</g>` +
  `${extra}</svg>`

const ARROW = '<path d="M5 3l12 9-5.2.8L14 19l-2.2.9-2.4-5.6L5 18z"/>'
const CROSS = '<path d="M12 3v18M3 12h18"/>'
const HAND = '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-1V5.5a1.5 1.5 0 0 1 3 0V11m0-.5a1.5 1.5 0 0 1 3 0V16a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5v-3.5a1.5 1.5 0 0 1 3 0"/>'
const PIPETTE = '<path d="M4 20l3-1 10-10-2-2L5 17z"/><path d="M15 5l4 4"/>'
const LENS = '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6"/>'
const TURN = '<path d="M6 13a6 6 0 1 0 2-5.2"/><path d="M4.5 4.5 8 7.8l-3.6 1"/>'

/**
 * The shared cursors. Ids match tool ids where a tool owns one, plus the
 * modifier states that are shared behaviour rather than per-tool behaviour.
 */
export const CURSORS: Record<string, CursorSpec> = {
  'tool.select': { id: 'tool.select', svg: ink(ARROW), hotspot: { x: 5, y: 3 }, fallback: 'default' },
  'tool.hand': { id: 'tool.hand', svg: ink(HAND), hotspot: { x: 12, y: 12 }, fallback: 'grab' },
  'tool.hand.dragging': {
    id: 'tool.hand.dragging',
    svg: ink(HAND),
    hotspot: { x: 12, y: 12 },
    fallback: 'grabbing',
  },
  'tool.zoom.in': {
    id: 'tool.zoom.in',
    svg: ink(LENS, '<path d="M10.5 7.5v6M7.5 10.5h6" stroke="#000" stroke-width="1.5"/>'),
    hotspot: { x: 10, y: 10 },
    fallback: 'zoom-in',
    meaningKey: 'creative.status.zoomIn',
  },
  'tool.zoom.out': {
    id: 'tool.zoom.out',
    svg: ink(LENS, '<path d="M7.5 10.5h6" stroke="#000" stroke-width="1.5"/>'),
    hotspot: { x: 10, y: 10 },
    fallback: 'zoom-out',
    meaningKey: 'creative.status.zoomOut',
  },
  'tool.eyedropper': {
    id: 'tool.eyedropper',
    svg: ink(PIPETTE),
    // the tip of the pipette, not the middle of the box
    hotspot: { x: 4, y: 20 },
    fallback: 'crosshair',
  },
  'tool.text': { id: 'tool.text', svg: ink(CROSS), hotspot: { x: 12, y: 12 }, fallback: 'text' },
  'tool.transform': {
    id: 'tool.transform',
    svg: ink(ARROW),
    hotspot: { x: 5, y: 3 },
    fallback: 'move',
  },
  /**
   * Rotating a selection by dragging outside a corner (26.2). Shared: every
   * environment with a transform frame rotates the same way, and there is no
   * native cursor for it.
   */
  'transform.rotate': {
    id: 'transform.rotate',
    svg: ink(TURN),
    hotspot: { x: 12, y: 12 },
    fallback: 'crosshair',
  },
}

/**
 * A cursor an environment adds for a tool of its own (26.2).
 *
 * The drawing is passed as path *data* — the `d` of each path — and wrapped
 * here, in the one file allowed to write SVG markup, with the same two-tone
 * ink as every shared cursor. So an environment's cursor is legible on a white
 * artboard and a dark canvas, has a declared hotspot and a native fallback,
 * and the environment module never contains markup the icon guard would have
 * to exempt.
 */
export function registerCursor(input: {
  id: string
  paths: readonly string[]
  hotspot: { x: number; y: number }
  fallback: string
  meaningKey?: string
}): CursorSpec {
  for (const d of input.paths) {
    if (!/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(d)) throw new Error(`cursor ${input.id}: not path data`)
  }
  const spec: CursorSpec = {
    id: input.id,
    svg: ink(input.paths.map((d) => `<path d="${d}"/>`).join('')),
    hotspot: input.hotspot,
    fallback: input.fallback,
    meaningKey: input.meaningKey,
  }
  const existing = CURSORS[input.id]
  if (existing && existing.svg !== spec.svg) throw new Error(`cursor ${input.id} is already registered to a different drawing`)
  CURSORS[input.id] = spec
  return spec
}

/** Percent-encode an SVG for a `url()` without base64 (smaller and readable). */
function encodeSvg(svg: string): string {
  return svg
    .replace(/"/g, "'")
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/#/g, '%23')
    .replace(/\s+/g, ' ')
}

/**
 * The CSS `cursor` value for a spec, with its hotspot and its native fallback.
 * The fallback matters: a data-URL cursor is refused in some hardened
 * configurations, and a tool with no cursor at all is worse than a generic one.
 */
export function cursorCss(spec: CursorSpec, highContrast = false): string {
  // a three-step swap, because replacing #fff with #000 and then #000 with
  // #fff paints the whole cursor white and looks like nothing at all
  const svg = highContrast
    ? spec.svg.replace(/#fff/g, '#swap').replace(/#000/g, '#fff').replace(/#swap/g, '#000')
    : spec.svg
  return `url("data:image/svg+xml,${encodeSvg(svg)}") ${spec.hotspot.x} ${spec.hotspot.y}, ${spec.fallback}`
}

/** The cursor for a tool, given the modifiers currently held. */
export function cursorFor(
  toolId: string,
  modifiers: { alt?: boolean; dragging?: boolean } = {},
): CursorSpec | undefined {
  if (toolId === 'zoom') return CURSORS[modifiers.alt ? 'tool.zoom.out' : 'tool.zoom.in']
  if (toolId === 'hand') return CURSORS[modifiers.dragging ? 'tool.hand.dragging' : 'tool.hand']
  return CURSORS[`tool.${toolId}`]
}
