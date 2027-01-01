import type { CreativeModeRuntime } from '../../core/capabilities'

/**
 * Folio's two dynamic imports (29.1), one step away from the environment's
 * registration: Vite writes the names of everything an import preloads into the
 * chunk that holds it, and the registration is in the first load.
 */
export const runtime = () => import('./model/runtime').then((m) => m.folioRuntime as CreativeModeRuntime<unknown>)
export const workbench = () => import('@/components/creative/folio/FolioWorkbench')
