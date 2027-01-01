import type { CreativeModeRuntime } from '../../core/capabilities'

/** Flux's two dynamic imports (30.1), one step away from the registration, as Folio's are: the registration is in the first load. */
export const runtime = () => import('./model/runtime').then((m) => m.fluxRuntime as CreativeModeRuntime<unknown>)
export const workbench = () => import('@/components/creative/flux/FluxWorkbench')
