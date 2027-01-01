import type { WorkspacePreset } from '../../shell/workspaces'
import { PRODUCT_WORKSPACE } from '@/lib/product3d/workspace'

/**
 * Folio's workspaces (29.1), from the owner's frames: Layout, Typography,
 * Book (29.11), Prepress (29.12) and Review (29.14). The first keeps the id
 * every environment's default has.
 */
export const FOLIO_WORKSPACES: readonly WorkspacePreset[] = [
  {
    id: 'essentials',
    labelKey: 'folio.workspace.essentials',
    iconId: 'folio.workspace.essentials',
    left: ['folio.pages', 'core.layers', 'core.navigator', 'core.assets'],
    right: ['folio.frame', 'core.typography', 'folio.styles', 'folio.masters', 'folio.margins', 'folio.guides', 'folio.document', 'folio.table', 'folio.checks', 'core.links', 'folio.place'],
    bottom: [],
    tabs: { 'folio.styles': 'core.typography', 'core.navigator': 'core.layers', 'core.assets': 'core.layers', 'core.links': 'folio.margins', 'folio.place': 'folio.margins', 'folio.masters': 'core.typography', 'folio.guides': 'folio.margins', 'folio.document': 'folio.margins', 'folio.table': 'folio.margins', 'folio.checks': 'folio.margins' },
  },
  {
    id: 'typography',
    labelKey: 'folio.workspace.typography',
    iconId: 'folio.workspace.typography',
    left: ['folio.pages'],
    right: ['core.typography', 'folio.styles', 'folio.tableStyles', 'folio.grids', 'folio.frame', 'folio.table'],
    bottom: [],
    tabs: { 'folio.styles': 'core.typography', 'folio.tableStyles': 'core.typography', 'folio.frame': 'folio.grids', 'folio.table': 'folio.grids' },
  },
  {
    id: 'book',
    labelKey: 'folio.workspace.book',
    iconId: 'folio.workspace.book',
    left: ['folio.book', 'folio.pages'],
    right: ['folio.contents', 'folio.index', 'folio.find', 'folio.notes', 'folio.references', 'folio.variables', 'folio.conditions', 'folio.checks'],
    bottom: [],
    tabs: { 'folio.index': 'folio.contents', 'folio.find': 'folio.contents', 'folio.references': 'folio.notes', 'folio.variables': 'folio.notes', 'folio.conditions': 'folio.notes', 'folio.checks': 'folio.notes' },
  },
  {
    id: 'prepress',
    labelKey: 'folio.workspace.prepress',
    iconId: 'folio.workspace.prepress',
    left: ['folio.pages', 'core.layers'],
    right: ['folio.separations', 'folio.inks', 'folio.colour', 'folio.flattener', 'folio.checks', 'folio.printProfile', 'folio.marks', 'folio.pdf', 'folio.attributes', 'folio.swatches', 'core.links'],
    bottom: [],
    tabs: { 'folio.inks': 'folio.separations', 'folio.colour': 'folio.separations', 'folio.flattener': 'folio.separations', 'folio.printProfile': 'folio.checks', 'folio.marks': 'folio.checks', 'folio.pdf': 'folio.checks', 'folio.attributes': 'folio.checks', 'folio.swatches': 'folio.checks', 'core.links': 'folio.checks' },
  },
  {
    id: 'review',
    labelKey: 'folio.workspace.review',
    iconId: 'folio.workspace.review',
    left: ['folio.pages', 'core.layers'],
    right: ['core.comments', 'folio.changes', 'core.history'],
    bottom: [],
    tabs: { 'folio.changes': 'core.comments' },
  },
  {
    // 28.18: what is made of a publication, and its mockup in 3D: one desk for both environments
    id: PRODUCT_WORKSPACE,
    labelKey: 'folio.workspace.product',
    iconId: 'folio.workspace.product',
    ownsControls: true,
    left: [],
    right: [],
    bottom: [],
  },
]
