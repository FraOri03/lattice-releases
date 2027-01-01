import type { CreativeRuntimeRequirement, CreativeModeRuntime } from './capabilities'
import type { CreativeDocumentKind, CreativeModeId } from './ids'
import type { CreativeWorkbenchModule } from '../shell/workbench'

/**
 * The mode registry (25.1) — one entry per creative environment, and the only
 * list of environments in the product.
 *
 * The toolbar, the command palette, the New menu, the dashboard and the URL
 * resolver all read from here. That is the whole point: `docs/architecture/
 * creative-suite.md` sets the phase's definition of done as *"an environment
 * can be added without touching the Core"*, and a hard-coded list of four
 * anywhere makes that false the day somebody adds a fifth.
 *
 * ## Planned and implemented are different shapes
 *
 * An environment whose engine has not been built cannot supply a runtime, and
 * pretending otherwise means every consumer handles a loader that always
 * rejects. The definition is a discriminated union instead: a `planned` entry
 * carries the phase that builds it — which is exactly what the disabled
 * switcher tab has been rendering since 20.2, now as data rather than as a
 * literal in `src/types/workspace.ts` — and has no loader at all.
 *
 * ## Availability is a question, not a field
 *
 * `available()` is called, not read. Whether an environment can run depends on
 * the machine (WebGL2, OffscreenCanvas — 25.7) and on the viewport (#98 puts
 * the floor at 768 px), and both change while the app is open. A boolean
 * captured at registration is a boolean that is wrong after a window resize.
 */

/** Why an environment cannot be entered right now. */
export type CreativeUnavailable =
  /** Its engine is a later phase. The tooltip names the phase, never "soon". */
  | { reason: 'planned'; phase: number }
  /** The machine cannot run it — see {@link CreativeRuntimeRequirement}. */
  | { reason: 'capability'; missing: readonly CreativeRuntimeRequirement[] }
  /** The window is too narrow for a creative shell (#98: 768 px floor). */
  | { reason: 'viewport'; minWidth: number }

export type CreativeAvailability = { ok: true } | ({ ok: false } & CreativeUnavailable)

export const AVAILABLE: CreativeAvailability = { ok: true }

/** The domain an environment works in. Drives grouping and nothing else. */
export type CreativeDomain = 'vector' | 'raster' | 'layout' | 'time' | 'test'

interface CreativeModeCommon {
  id: CreativeModeId
  /** The document kind it owns — see {@link CreativeDocumentKind}. */
  documentKind: CreativeDocumentKind
  domain: CreativeDomain
  /** Icon id in the shared icon registry (25.3). Never an imported component. */
  iconId: string
  /**
   * Key into the creative i18n catalogue. Trace/Forge/Folio/Flux are proper
   * nouns and do not translate, but their *domain* line does, and a mode that
   * carried an English literal here would be the first untranslated surface
   * of four (see `npm run check:i18n`).
   */
  labelKey: string
  /** Its other kinds of document that can be placed (28.18). They open in workspaces of their own, never through `load`. */
  alsoOwns?: readonly CreativeDocumentKind[]
  /** Workspace preset id the shell opens with (25.2). */
  defaultWorkspace: string
  /** Panels this environment publishes to the shell catalogue (25.2). */
  panels: readonly string[]
  /** Tools it implements, by shared tool id (25.3). */
  tools: readonly string[]
  /** What it needs from the machine (25.7). */
  requires: readonly CreativeRuntimeRequirement[]
  /**
   * Whether it appears in the product switcher. The stub environments the
   * Core is proven against are registered and excluded here: they are how
   * 25.1–25.10 are tested, not a fifth and sixth thing to sell.
   */
  listed: boolean
  available(): CreativeAvailability
}

export type CreativeModeDefinition<P = unknown> =
  | (CreativeModeCommon & { kind: 'planned'; phase: number })
  | (CreativeModeCommon & {
      kind: 'implemented'
      /** Lazy entry point. Every engine is its own chunk (25.7). */
      load(): Promise<CreativeModeRuntime<P>>
      /**
       * The environment's own surface (26.1), lazily loaded — see
       * `shell/workbench.ts`. Absent for an environment the shell draws itself,
       * which is what the two stub environments are.
       */
      loadWorkbench?(): Promise<CreativeWorkbenchModule>
    })

class CreativeModeRegistry {
  private readonly modes = new Map<CreativeModeId, CreativeModeDefinition>()
  private readonly byKind = new Map<CreativeDocumentKind, CreativeModeId>()
  private readonly runtimes = new Map<CreativeModeId, Promise<CreativeModeRuntime>>()

  /**
   * Register an environment. Registering the same id twice is a programming
   * error and throws: the alternative is last-one-wins, which is how two
   * icon systems came to exist for one surface without anybody noticing.
   */
  register<P>(def: CreativeModeDefinition<P>): void {
    if (this.modes.has(def.id)) {
      throw new Error(`creative mode already registered: ${def.id}`)
    }
    const owner = this.byKind.get(def.documentKind)
    if (owner) {
      throw new Error(
        `document kind ${def.documentKind} is already owned by ${owner}; ` +
          `${def.id} must declare its own`,
      )
    }
    this.modes.set(def.id, def as CreativeModeDefinition)
    this.byKind.set(def.documentKind, def.id)
    for (const kind of def.alsoOwns ?? []) this.byKind.set(kind, def.id)
  }

  /** Test-only reset. Registration is module-level, so a suite needs a way back. */
  reset(): void {
    this.modes.clear()
    this.byKind.clear()
    this.runtimes.clear()
  }

  get(id: CreativeModeId): CreativeModeDefinition | undefined {
    return this.modes.get(id)
  }

  has(id: CreativeModeId): boolean {
    return this.modes.has(id)
  }

  /** Every registered environment, in registration order. */
  all(): CreativeModeDefinition[] {
    return [...this.modes.values()]
  }

  /** The environments the switcher shows. */
  listed(): CreativeModeDefinition[] {
    return this.all().filter((m) => m.listed)
  }

  /** Which environment owns a document kind — the only dispatch table here. */
  ownerOf(kind: CreativeDocumentKind): CreativeModeDefinition | undefined {
    const id = this.byKind.get(kind)
    return id ? this.modes.get(id) : undefined
  }

  /**
   * Load an environment runtime, once. The promise is cached rather than the
   * runtime, so two near-simultaneous switches share one dynamic import
   * instead of racing to build two engines over the same document.
   */
  async runtime(id: CreativeModeId): Promise<CreativeModeRuntime> {
    const def = this.modes.get(id)
    if (!def) throw new Error(`unknown creative mode: ${id}`)
    if (def.kind === 'planned') {
      throw new Error(`creative mode ${id} has no engine yet (phase ${def.phase})`)
    }
    let pending = this.runtimes.get(id)
    if (!pending) {
      pending = def.load().then((rt) => {
        if (rt.modeId !== id) {
          throw new Error(`creative mode ${id} loaded a runtime claiming to be ${rt.modeId}`)
        }
        return rt
      })
      this.runtimes.set(id, pending)
    }
    return pending
  }

  /** Drop a cached runtime — used when a mode is disposed for good. */
  releaseRuntime(id: CreativeModeId): void {
    this.runtimes.delete(id)
  }
}

/** The single registry. Environments register themselves on import. */
export const creativeModes = new CreativeModeRegistry()

/**
 * The width below which a creative environment is not offered (#98).
 *
 * Not a guess: it is the same 768 px the layout tiers already use as the
 * boundary below which the sidebar stops being a column and becomes a drawer.
 * A tool rail, a canvas, an inspector and a status bar do not fit beside each
 * other under it, and overlapping them onto the canvas is worse than saying so.
 */
export const CREATIVE_MIN_WIDTH = 768

/**
 * Availability built from the two conditions the Core can answer on its own:
 * the capabilities of the machine and the width of the window. An environment
 * composes this with anything it knows that the Core does not.
 */
export function availabilityFor(
  requires: readonly CreativeRuntimeRequirement[],
  ctx: { has(cap: CreativeRuntimeRequirement): boolean; viewportWidth: number },
  minWidth = CREATIVE_MIN_WIDTH,
): CreativeAvailability {
  if (ctx.viewportWidth > 0 && ctx.viewportWidth < minWidth) {
    return { ok: false, reason: 'viewport', minWidth }
  }
  const missing = requires.filter((r) => !ctx.has(r))
  if (missing.length) return { ok: false, reason: 'capability', missing }
  return AVAILABLE
}
