import type { WorkspacePreset } from '../../shell/workspaces'

/**
 * Flux's workspaces (30.1), from the owner's frames. The monitor is always in the
 * middle and the tools below; what is under and beside it is what the work at hand
 * needs. A panel that shares a place with another is a tab of it.
 */
const workspace = (id: string, left: readonly string[], right: readonly string[], bottom: readonly string[] = ['timeline']): WorkspacePreset => {
  const full = (names: readonly string[]) => names.map((n) => (n.includes('.') ? n : `flux.${n}`))
  const tabs = [left, right, bottom].flatMap((side) => full(side.slice(1)).map((panel) => [panel, full(side)[0]] as const))
  return { id, labelKey: `flux.workspace.${id}`, iconId: `flux.workspace.${id}`, left: full(left), right: full(right), bottom: full(bottom), tabs: Object.fromEntries(tabs), wideBottom: true, toolsBelow: true }
}

export const FLUX_WORKSPACES: readonly WorkspacePreset[] = [
  workspace('essentials', ['media', 'sequences', 'titles'], ['clip', 'effects', 'library', 'text', 'markers', 'core.comments', 'core.history']),
  workspace('edit', ['sequences', 'media'], ['trim', 'clip', 'effects', 'library', 'markers', 'core.comments']),
  workspace('motion', ['layers', 'titles', 'media'], ['clip', 'effects', 'library', 'text', 'swatches'], ['timeline', 'curves']),
  workspace('colour', ['media', 'layers'], ['scopes', 'library', 'effects', 'clip'], ['wheels', 'timeline']),
  workspace('audio', ['media'], ['loudness', 'effects', 'library', 'clip'], ['mixer', 'timeline']),
  workspace('titles', ['titles', 'media'], ['text', 'swatches', 'library', 'clip', 'effects']),
  workspace('export', ['sequences'], ['export', 'loudness'], ['queue', 'timeline']),
  workspace('generate', ['media'], ['generate', 'clip']),
]

/** The workspace with a source beside the program, and the trim said under them. */
export const EDIT_WORKSPACE = 'edit'
/** The ones where the timeline shows the keys of what is selected. */
export const KEYED_WORKSPACES: readonly string[] = ['motion', 'titles']
