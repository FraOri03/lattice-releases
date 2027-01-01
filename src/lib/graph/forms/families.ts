import type { GraphEntityKind } from '../graphTypes'

/**
 * The colour families of the graph's 3D forms.
 *
 * The 2D map paints a node with its card colour, and six of those kinds are
 * grey: fine beside a glyph, useless on a surface made of colour. A form folds
 * the twenty-odd kinds into eight families — as many hues as stay apart — in a
 * fixed order, so a filter never repaints what is left. Both columns were run
 * through the palette validator against `--bg` in each theme (adjacent pairs:
 * CVD ΔE 10.1 dark, 8.0 light). Two light steps are under 3:1 there, which is
 * why a form always carries labels, a colour key with counts and the list view.
 */
export const GRAPH_FAMILIES = ['notes', 'documents', 'sheets', 'boards', 'presentations', 'code', 'drawings', 'files'] as const
export type GraphFamily = (typeof GRAPH_FAMILIES)[number]
/** Tags and hubs tie things together without being any of them. */
export type GraphFamilyOrNeutral = GraphFamily | 'neutral'

const DARK: Record<GraphFamily, string> = {
  notes: '#5e8fed',
  documents: '#e47b3f',
  sheets: '#3ab19b',
  boards: '#bd9625',
  presentations: '#d15d9a',
  code: '#6bac5c',
  drawings: '#9b74d9',
  files: '#df6768',
}
const LIGHT: Record<GraphFamily, string> = {
  notes: '#396ed6',
  documents: '#e1712d',
  sheets: '#0f9b89',
  boards: '#cd9c1f',
  presentations: '#cb478b',
  code: '#418e47',
  drawings: '#7849c1',
  files: '#d95256',
}

export function familyColor(family: GraphFamilyOrNeutral, theme: 'dark' | 'light'): string {
  if (family === 'neutral') return theme === 'dark' ? '#a8a8b2' : '#77777f'
  return (theme === 'dark' ? DARK : LIGHT)[family]
}

export function familyOf(kind: GraphEntityKind): GraphFamilyOrNeutral {
  switch (kind) {
    case 'note':
      return 'notes'
    case 'document':
      return 'documents'
    case 'spreadsheet':
      return 'sheets'
    case 'board':
    case 'section':
      return 'boards'
    case 'presentation':
      return 'presentations'
    case 'code':
    case 'github-file':
      return 'code'
    case 'creative-document':
    case 'symbol':
    case 'creative-asset':
      return 'drawings'
    case 'asset':
    case 'pdf':
    case 'image':
    case 'video':
    case 'audio':
    case 'model-3d':
    case 'web-embed':
    case 'external-file':
      return 'files'
    default:
      return 'neutral'
  }
}
