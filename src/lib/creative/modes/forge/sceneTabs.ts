import { PRODUCT_WORKSPACE } from '@/lib/product3d/workspace'

/**
 * The rule between Forge's workspaces and its kinds of tab (28.16.2, #728).
 *
 * A Forge image opens in the raster workspaces; a 3D scene opens in the 3D
 * Studio, and a product of a publication (28.18) in the workspace made for it.
 * They stay in step, whichever moved:
 *
 * - **a scene's or a product's tab selected** while another workspace is shown
 *   → its own;
 * - **an image's tab selected** while one of those is shown → the raster
 *   workspace last used (Essentials the first time);
 * - **the workspace switched away from its own** with a scene's or a product's
 *   tab selected → the last image, or Forge's empty state when there is none;
 * - **the workspace switched to the 3D Studio, or to the products** with
 *   another tab (or none) selected → the last scene or product, or an empty
 *   state that offers one. That is each one's own to do, since it knows the
 *   project's (`Studio3D`, `ForgeProduct`), so it is not here.
 *
 * Pure: what changed between two looks at the pair, and what to do about it.
 */

export const STUDIO_3D_WORKSPACE = '3d-studio'
export { PRODUCT_WORKSPACE }
export const DEFAULT_RASTER_WORKSPACE = 'essentials'

/** Where each kind that is not a picture is shown. */
const HOME = { scene: STUDIO_3D_WORKSPACE, product: PRODUCT_WORKSPACE } as const
const isHome = (workspace: string): boolean => workspace === STUDIO_3D_WORKSPACE || workspace === PRODUCT_WORKSPACE

export interface ForgePlace {
  workspace: string
  /** The selected tab's kind, when it is one of Forge's; null otherwise. */
  kind: 'image' | 'scene' | 'product' | null
}

export type SceneTabAction = { type: 'workspace'; id: string } | { type: 'openLastImage' } | null

export function sceneTabRule(before: ForgePlace, now: ForgePlace, lastRaster: string = DEFAULT_RASTER_WORKSPACE): SceneTabAction {
  if (now.kind === 'scene' || now.kind === 'product') {
    const home = HOME[now.kind]
    if (now.workspace === home) return null
    // the workspace moved off its own while it was shown: it stays a tab, and what the new one shows is opened
    if (before.kind === now.kind && before.workspace === home) return isHome(now.workspace) ? null : { type: 'openLastImage' }
    return { type: 'workspace', id: home }
  }
  if (now.kind === 'image' && isHome(now.workspace) && before.kind !== 'image') return { type: 'workspace', id: isHome(lastRaster) ? DEFAULT_RASTER_WORKSPACE : lastRaster }
  return null
}

/** The raster workspace each project last showed, so an image's tab goes back to it. */
const lastRasterOf = new Map<string, string>()

export function rememberRasterWorkspace(projectId: string, workspace: string): void {
  if (workspace && !isHome(workspace)) lastRasterOf.set(projectId, workspace)
}

export function lastRasterWorkspace(projectId: string): string {
  return lastRasterOf.get(projectId) ?? DEFAULT_RASTER_WORKSPACE
}
