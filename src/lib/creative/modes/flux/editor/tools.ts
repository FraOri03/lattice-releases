/** What a press on the timeline does (30.5). */
export const FLUX_TOOLS = ['select', 'ripple', 'roll', 'slip', 'slide', 'blade', 'hand', 'zoom'] as const
export type FluxTool = (typeof FLUX_TOOLS)[number]

/** The id each has in the shared registry: the suite's own where it has one. */
export const TOOL_ID: Readonly<Record<FluxTool, string>> = { select: 'select', ripple: 'flux.ripple', roll: 'flux.roll', slip: 'flux.slip', slide: 'flux.slide', blade: 'flux.blade', hand: 'hand', zoom: 'zoom' }
/** Its letter: the frames'. Roll is `n` there and so is Snap: the trim keeps it, and Snap is `s`. */
export const TOOL_KEY: Readonly<Record<FluxTool, string>> = { select: 'v', ripple: 'b', roll: 'n', slip: 'y', slide: 'u', blade: 'c', hand: 'h', zoom: 'z' }
const BY_ID = new Map(FLUX_TOOLS.map((t) => [TOOL_ID[t], t]))
export const toolOf = (id: string): FluxTool | undefined => BY_ID.get(id)
