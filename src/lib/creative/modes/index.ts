import type { CreativeModeRuntime, CreativeRuntimeRequirement } from '../core/capabilities'
import { availabilityFor, creativeModes } from '../core/modeRegistry'
import type { CreativeWorkbenchModule } from '../shell/workbench'
import { hasCapability, viewportWidth } from '../perf/capabilities'
import './modeIcons'
import { PRODUCT_DOCUMENT_KIND } from '@/lib/product3d/workspace'
import { CREATIVE_ENVIRONMENTS } from './environments'

/**
 * Where the creative environments are registered (25.1).
 *
 * This module is the *only* place that names Trace, Forge, Folio and Flux.
 * Before it, that list lived as a `PlannedSurface` union in
 * `src/types/workspace.ts` plus an icon map plus a tooltip in
 * `SectionTabs.tsx`; adding the fifth environment meant editing three files
 * in two directories and remembering the third. Now the list is
 * `./environments`, which the portal reads as well, and the registry built
 * from it here is what the switcher, the URL resolver
 * (`lib/nav/useUrlHistory.ts`) and the Board's artboard cards read. Graph
 * navigation opens a creative node in the environment the node names, which
 * the shell then resolves through the registry. The command palette and the
 * New menu do not list the environments.
 *
 * ## Planned until there is an engine, and then only as far as it goes
 *
 * Phase 25 built the Creative Core and shipped no engine, so all four were
 * `planned` — a registry entry that claimed otherwise would put a clickable tab
 * in front of an empty shell and make the maturity ladder a lie at its first
 * rung. Each entry carries the phase that builds it, which is what the
 * disabled tab renders.
 *
 * Trace has had an engine since 26.1 (see `ENGINES` below). It is registered as
 * `implemented`, loadable and testable everywhere, and *offered* according to
 * its `released` flag: in a development build and a Vercel preview deployment
 * as soon as the engine exists, in production once an author can make
 * something with it — which, for Trace, the release (36.16, #456) decided.
 * Forge has had an engine since 28.1 — a tiled raster document composited on
 * the GPU. Folio has had one since 29.1 — pages, masters, frames and threaded
 * text — and Flux since 30.1 — sequences, clips and the operations of a cut.
 * The owner released the three on 2026-11-14, 2026-12-23 and 2026-12-25. A mode
 * with no engine would still be `planned`: none is left.
 *
 * ## Why this module stops at environments
 *
 * It registers the environments and their icons, and nothing else. The tools,
 * panels, commands, status slots and divergence register live in
 * `shell/install.ts`, which only a creative shell imports. That split is a
 * bundle boundary rather than a preference — see that file.
 *
 * ## Why the stubs are registered too
 *
 * `listed: false`. They are how the Core is proven — every "…for two stub
 * modes" acceptance criterion in this phase runs against them — and they are
 * reachable by hand in a dev build, because a shell nobody can open is a shell
 * nobody checks. In a production build they are registered and unreachable:
 * the switcher does not list them and no URL resolves to them.
 */

/** True in `vite dev`. The stub environments are openable only there. */
const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV

/** True in a Vercel preview deployment (see `isPreviewDeploy`). */
const PREVIEW = typeof __APP_PREVIEW__ === 'boolean' && __APP_PREVIEW__

/**
 * Whether an engine is offered in this build. A released engine is offered
 * everywhere. An unreleased one is offered in a development build, where it
 * is built and checked, and in a Vercel preview deployment, so the owner can
 * try it on a real deploy; production keeps naming its phase until its
 * release flips `released`, as 36.16 (#456) did for Trace.
 */
export function engineOffered(
  released: boolean,
  build: { dev: boolean; preview: boolean },
): boolean {
  return released || build.dev || build.preview
}

/** Whether an environment's engine is released: offered in a production build too (36.16). */
export function isReleased(id: string): boolean {
  return ENGINES[id]?.released ?? false
}

const machine = () => ({ has: hasCapability, viewportWidth: viewportWidth() })

/**
 * The environments that have an engine (26.1 onwards), and how to reach it.
 *
 * Every entry is two dynamic imports and nothing else: the runtime (the
 * document model, which a test or another environment's placement can load
 * without a renderer) and the workbench (the surface, with WebGL and React).
 * Neither is in the first load, which is the 25.7 rule this file exists to
 * keep.
 *
 * `released` is the maturity ladder, applied at the door. An engine that
 * renders and persists but cannot yet be used to *make* anything is
 * functional in the narrow sense and not in the one a person means, so until
 * its authoring subphases land it is openable in a development build — where
 * it can be checked — and in a Vercel preview deployment, and still `planned`
 * in production, naming its phase.
 */
interface Engine {
  load(): Promise<CreativeModeRuntime<unknown>>
  loadWorkbench(): Promise<CreativeWorkbenchModule>
  tools: readonly string[]
  panels: readonly string[]
  requires: readonly CreativeRuntimeRequirement[]
  released: boolean
  /** Its other kinds that can be placed: see `CreativeModeCommon.alsoOwns`. */
  alsoOwns?: readonly string[]
}

const folio = () => import('./folio/entry')
const flux = () => import('./flux/entry')

const ENGINES: Readonly<Record<string, Engine>> = {
  trace: {
    load: () => import('./trace/model/runtime').then((m) => m.traceRuntime as CreativeModeRuntime<unknown>),
    loadWorkbench: () => import('@/components/creative/trace/TraceWorkbench'),
    tools: ['select', 'hand', 'zoom'],
    panels: ['core.layers', 'core.properties', 'core.colors', 'core.swatches', 'core.history'],
    requires: ['webgl2'],
    // 36.16 (#456): offered in production. The open budget (#441), the
    // screen-reader walk (#442), the live backend (#443) and real GPUs (#444)
    // were deferred past the release by the owner, and limitations.md says so
    released: true,
  },
  // 28.1: the tiled raster engine. WebGL2 is its floor (25.7): without it the
  // environment says so rather than falling back to a renderer that cannot cope
  forge: {
    load: () => import('./forge/model/runtime').then((m) => m.forgeRuntime as CreativeModeRuntime<unknown>),
    loadWorkbench: () => import('@/components/creative/forge/ForgeWorkbench'),
    tools: ['select', 'hand', 'zoom', 'eyedropper'],
    panels: ['core.layers', 'core.properties', 'core.colors', 'core.swatches', 'core.history'],
    requires: ['webgl2'],
    // 28.18: a product is drawn for whoever places a picture of it
    alsoOwns: [PRODUCT_DOCUMENT_KIND],
    // The owner's call, 2026-11-14: offered in production. Until then a
    // production build said "phase 28, not yet built" about an engine that
    // opens, paints, selects, retouches, adjusts, filters and exports. The
    // production gate's open bars (the time budgets, the screen-reader walk,
    // a real camera file on a real GPU) are written down in `limitations.md`
    // and `creative-testing.md`, as Trace's were when it was released (36.16)
    released: true,
  },
  // 29.1: the page and document engine. It draws with the 2D canvas, so it asks
  // nothing of the machine that the rest of the app does not
  folio: {
    load: () => folio().then((m) => m.runtime()),
    loadWorkbench: () => folio().then((m) => m.workbench()),
    tools: ['select', 'hand', 'zoom', 'text', 'eyedropper'],
    panels: ['core.layers', 'core.properties', 'core.typography', 'core.history'],
    requires: [],
    // The owner's call, 2026-12-23: offered in production, with the landing page
    // that presents it. Built to 29.15, the production gate; what is open there is
    // by hand (a printer's own check of a PDF, a screen reader, two accounts at
    // once) and written down in `limitations.md` and `creative-testing.md`
    released: true,
  },
  // 30.1: time, sequences and the cut. Frames are drawn with the 2D canvas; whether
  // the browser can decode film is asked when there is a film, and said in the monitor
  flux: {
    load: () => flux().then((m) => m.runtime()),
    loadWorkbench: () => flux().then((m) => m.workbench()),
    tools: ['select', 'hand', 'zoom'],
    panels: ['core.history'],
    requires: [],
    // The owner's call, 2026-12-25: offered in production. Six of the seven conditions
    // of its gate (30.16) are met; the walks by hand (a screen reader, by ear, by eye)
    // are open, and written down in `limitations.md` and `creative-testing.md`
    released: true,
  },
}

let registered = false

/**
 * Register every environment. Idempotent, because the app calls it on boot and
 * the tests call it per file — and `register` throws on a duplicate id on
 * purpose, so the guard belongs here rather than as a softened registry.
 */
export function registerCreativeModes(): void {
  if (registered) return
  registered = true

  for (const env of CREATIVE_ENVIRONMENTS) {
    const engine = ENGINES[env.id]
    const common = {
      id: env.id,
      documentKind: `${env.id}.document`,
      domain: env.domain,
      iconId: env.iconId,
      labelKey: `creative.mode.${env.id}`,
      defaultWorkspace: 'essentials',
      listed: true,
    }
    if (!engine) {
      creativeModes.register({
        ...common,
        kind: 'planned',
        phase: env.phase,
        panels: [],
        tools: [],
        requires: ['webgl2'],
        available: () => ({ ok: false, reason: 'planned', phase: env.phase }),
      })
      continue
    }
    creativeModes.register({
      ...common,
      kind: 'implemented',
      panels: engine.panels,
      tools: engine.tools,
      requires: engine.requires,
      alsoOwns: engine.alsoOwns,
      available: () =>
        engineOffered(engine.released, { dev: DEV, preview: PREVIEW })
          ? availabilityFor(engine.requires, machine())
          : { ok: false, reason: 'planned', phase: env.phase },
      load: engine.load,
      loadWorkbench: engine.loadWorkbench,
    })
  }

  creativeModes.register({
    kind: 'implemented',
    id: 'stub-geo',
    documentKind: 'stub.geo.document',
    domain: 'test',
    iconId: 'mode.stubGeo',
    labelKey: 'creative.mode.stubGeo',
    defaultWorkspace: 'essentials',
    panels: [
      'core.layers',
      'core.properties',
      'core.colors',
      'core.history',
      'core.assets',
      'stub-geo.shapes',
    ],
    tools: ['select', 'hand', 'zoom', 'text', 'transform', 'eyedropper'],
    requires: [],
    listed: false,
    available: () => (DEV ? availabilityFor([], machine()) : { ok: false, reason: 'planned', phase: 25 }),
    load: () => import('./stubGeo').then((m) => m.runtime),
  })

  creativeModes.register({
    kind: 'implemented',
    id: 'stub-time',
    documentKind: 'stub.time.document',
    domain: 'test',
    iconId: 'mode.stubTime',
    labelKey: 'creative.mode.stubTime',
    defaultWorkspace: 'essentials',
    panels: ['core.layers', 'core.properties', 'core.history', 'stub-time.timeline'],
    tools: ['select', 'hand', 'zoom', 'transform'],
    requires: [],
    listed: false,
    available: () => (DEV ? availabilityFor([], machine()) : { ok: false, reason: 'planned', phase: 25 }),
    load: () => import('./stubTime').then((m) => m.runtime),
  })
}

/** Test-only: drop every registration so a suite can start from nothing. */
export function resetCreativeModes(): void {
  creativeModes.reset()
  registered = false
}
