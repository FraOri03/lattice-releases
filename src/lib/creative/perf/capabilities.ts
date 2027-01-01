import type { CreativeRuntimeRequirement } from '../core/capabilities'

/**
 * Capability detection for the creative surface (25.7).
 *
 * The rendering baseline, settled: **WebGL2 is the floor, WebGPU is the
 * upgrade, and neither is an honest unavailable state — never a silent
 * fallback to a renderer that cannot meet the budget.**
 *
 * The reason to write that down rather than "detect and cope" is in the
 * repository already. `#11` recorded a performance failure of exactly this
 * shape: three.js in the main bundle with no board virtualisation, shipped
 * because nothing in the code said what the ceiling was. A creative
 * environment that quietly falls back to a Canvas 2D path when WebGL2 is
 * missing does not fail — it just becomes unusable at the document size it
 * advertises, on a machine whose owner is never told why.
 *
 * ## Why detection is cached but re-runnable
 *
 * Creating a probe context is not free and the answer does not change while a
 * tab is open — except when it does: a GPU process crash, a driver reset or a
 * headless run with a software rasteriser all change it under us. So the
 * result is memoised and `resetCreativeCapabilities()` exists, which is also
 * how the tests get a deterministic answer without a GPU.
 */

export interface CreativeCapabilitySet {
  webgl2: boolean
  webgpu: boolean
  offscreenCanvas: boolean
  wasm: boolean
  /** The renderer an environment should build. See the module comment. */
  renderer: 'webgpu' | 'webgl2' | 'none'
}

let cached: CreativeCapabilitySet | null = null

function detectWebgl2(): boolean {
  if (typeof document === 'undefined') return false
  // The constructor check comes first and is not an optimisation: jsdom has no
  // canvas implementation and reports every `getContext` call as an
  // unimplemented feature on its virtual console. `npm test` treats a reported
  // error as a failure (see `scripts/run-tests.mjs`), so probing a context that
  // provably cannot exist would make capability detection fail the suite.
  if (typeof WebGL2RenderingContext === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return !!canvas.getContext('webgl2')
  } catch {
    return false
  }
}

function detectWebgpu(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

function detectOffscreen(): boolean {
  return typeof OffscreenCanvas !== 'undefined'
}

function detectWasm(): boolean {
  return typeof WebAssembly !== 'undefined' && typeof WebAssembly.instantiate === 'function'
}

export function detectCreativeCapabilities(): CreativeCapabilitySet {
  if (cached) return cached
  const webgl2 = detectWebgl2()
  const webgpu = detectWebgpu()
  cached = {
    webgl2,
    webgpu,
    offscreenCanvas: detectOffscreen(),
    wasm: detectWasm(),
    renderer: webgpu ? 'webgpu' : webgl2 ? 'webgl2' : 'none',
  }
  return cached
}

/** Force a capability set. Tests and the honest-degradation dev switch use it. */
export function setCreativeCapabilities(set: Partial<CreativeCapabilitySet>): void {
  const base = cached ?? detectCreativeCapabilities()
  const merged = { ...base, ...set }
  cached = {
    ...merged,
    renderer: merged.webgpu ? 'webgpu' : merged.webgl2 ? 'webgl2' : 'none',
  }
}

export function resetCreativeCapabilities(): void {
  cached = null
}

/** Does this machine satisfy a requirement declared by a mode? */
export function hasCapability(cap: CreativeRuntimeRequirement): boolean {
  const set = detectCreativeCapabilities()
  switch (cap) {
    case 'webgl2':
      return set.webgl2
    case 'webgpu':
      return set.webgpu
    case 'offscreen-canvas':
      return set.offscreenCanvas
    case 'wasm':
      return set.wasm
  }
}

/** The width of the window, or 0 where there is no window (worker, test). */
export function viewportWidth(): number {
  return typeof window === 'undefined' ? 0 : window.innerWidth
}
