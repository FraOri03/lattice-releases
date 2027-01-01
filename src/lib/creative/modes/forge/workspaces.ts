import type { WorkspacePreset } from '../../shell/workspaces'
import { PRODUCT_WORKSPACE } from '@/lib/product3d/workspace'
import { PHOTO_STUDIO_WORKSPACE } from '@/lib/photo/workspace'

/**
 * Forge's workspaces (28.0), from the owner's frames: Essentials, Painting,
 * Compositing and Photo develop, then Photo Studio and 3D Studio. Photo develop
 * keeps the id `develop` (saved layouts are keyed by it); the name is the label.
 *
 * Each names a *job*, like Trace's disciplines do, and says which panels the
 * job needs. The panels are declared by id; a workspace that names one this
 * build does not publish skips it (see `layoutFromPreset`).
 *
 * The Studios own their scene editors and controls.
 */
export const FORGE_WORKSPACES: readonly WorkspacePreset[] = [
  {
    id: 'essentials',
    labelKey: 'forge.workspace.essentials',
    iconId: 'forge.workspace.essentials',
    left: ['core.layers', 'core.colors', 'core.swatches'],
    right: ['core.properties', 'core.typography', 'forge.retouch', 'forge.document', 'forge.curves'],
    bottom: [],
    // 28.6: Swatches behind Colour, as the shared presets group them; 28.11: Typography behind Properties
    // 2026-12-31: visual panels need height, so what is used by turns shares a group: two on the right, not four
    tabs: { 'core.swatches': 'core.colors', 'core.typography': 'core.properties', 'forge.document': 'core.properties', 'forge.curves': 'forge.retouch' },
  },
  {
    id: 'painting',
    labelKey: 'forge.workspace.painting',
    iconId: 'forge.workspace.painting',
    left: ['forge.brushes', 'core.colors', 'core.swatches'],
    right: ['forge.brush', 'forge.dynamics', 'core.layers'],
    bottom: [],
    tabs: { 'core.swatches': 'core.colors' },
  },
  {
    id: 'compositing',
    labelKey: 'forge.workspace.compositing',
    iconId: 'forge.workspace.compositing',
    left: ['core.layers', 'core.assets'],
    right: ['core.properties', 'core.typography', 'forge.document', 'forge.filters', 'forge.styles', 'forge.comps', 'forge.proof', 'core.history'],
    bottom: [],
    tabs: { 'core.typography': 'core.properties', 'forge.document': 'core.properties', 'forge.styles': 'forge.filters', 'forge.comps': 'forge.filters', 'core.history': 'forge.proof' },
  },
  {
    id: 'develop',
    labelKey: 'forge.workspace.develop',
    iconId: 'forge.workspace.develop',
    // a photo developer's layout (owner, 2026-11-21: "più simile ad un adobe lightroom"):
    // the photo, the photographs, the sliders — no tool rail, no tool options, no artboard
    panelsOnly: true,
    // the project's photographs by folder get the whole left dock, the history one tab behind them;
    left: ['forge.photos', 'core.history'],
    // one group on the right, the developer in front: its histogram and its sliders take the whole height (2026-12-31)
    right: ['forge.develop', 'forge.curves', 'forge.retouch', 'forge.proof'],
    bottom: [],
    tabs: { 'core.history': 'forge.photos', 'forge.curves': 'forge.develop', 'forge.retouch': 'forge.develop', 'forge.proof': 'forge.develop' },
  },
  {
    id: PHOTO_STUDIO_WORKSPACE,
    labelKey: 'forge.workspace.photo-studio',
    iconId: 'forge.workspace.photo-studio',
    ownsControls: true,
    left: [],
    right: [],
    bottom: [],
  },
  {
    id: '3d-studio',
    labelKey: 'forge.workspace.3d-studio',
    iconId: 'forge.workspace.3d-studio',
    ownsControls: true,
    left: [],
    right: [],
    bottom: [],
  },
  {
    // 28.18: what is made of a publication, and its mockup in 3D: one desk for both environments
    id: PRODUCT_WORKSPACE,
    labelKey: 'forge.workspace.product',
    iconId: 'forge.workspace.product',
    ownsControls: true,
    left: [],
    right: [],
    bottom: [],
  },
]
