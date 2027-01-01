import { orderKeysAfter } from '../../../object/node'
import { childrenOf } from '../../../object/tree'
import { srgb } from '../../../services/color'
import { corner, ellipseGeometry, rectGeometry, subpathFrom, type PathGeometry } from '../geometry/path'
import { basicAppearance } from '../model/appearance'
import { layersOf, pathObject } from '../model/document'
import type { TracePatch } from '../model/patch'
import type { TraceObject, TracePayload } from '../model/types'

/**
 * The 25.7 vector benchmark scene: a document at the target of 50,000 paths
 * (26.1, measured again by 26.14).
 *
 * Built to look like the thing the target was chosen for — "a detailed map or
 * a full icon library": a dense grid of small shapes of four kinds, each with
 * its own fill and a thin stroke, mostly not overlapping their neighbours.
 * Deterministic, so two measurements of the same build measure the same
 * document.
 */

export const BENCHMARK_PATHS = 50_000

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function star(cx: number, cy: number, r: number, points: number): PathGeometry {
  const anchors = []
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points
    const rr = i % 2 ? r * 0.45 : r
    anchors.push(corner(cx + rr * Math.cos(a), cy + rr * Math.sin(a)))
  }
  return { subpaths: [subpathFrom(anchors, true)] }
}

/** The objects of the benchmark scene, placed into the payload's first layer. */
export function benchmarkObjects(payload: TracePayload, count = BENCHMARK_PATHS, seed = 26): TraceObject[] {
  const layer = layersOf(payload.tree)[0]
  if (!layer) return []
  const r = rng(seed)
  const columns = Math.ceil(Math.sqrt(count * 1.6))
  const cell = 24
  const objects: TraceObject[] = []
  const siblings = childrenOf(payload.tree, layer.id)
  const orders = orderKeysAfter(siblings.length ? siblings[siblings.length - 1].order : null, count)
  for (let i = 0; i < count; i++) {
    const order = orders[i]
    const cx = (i % columns) * cell + cell / 2
    const cy = Math.floor(i / columns) * cell + cell / 2
    const size = 6 + r() * 8
    const kind = Math.floor(r() * 4)
    const geometry =
      kind === 0
        ? rectGeometry(cx - size, cy - size, size * 2, size * 2)
        : kind === 1
          ? ellipseGeometry(cx, cy, size, size * (0.6 + r() * 0.4))
          : kind === 2
            ? star(cx, cy, size, 5)
            : star(cx, cy, size, 3 + Math.floor(r() * 5))
    objects.push(
      pathObject({
        parentId: layer.id,
        order,
        name: `Shape ${i + 1}`,
        geometry,
        appearance: basicAppearance(srgb(r(), r(), r()), srgb(0.1, 0.1, 0.12), { width: 0.75 }),
      }),
    )
  }
  return objects
}

export function benchmarkPatch(payload: TracePayload, count = BENCHMARK_PATHS): TracePatch {
  return { op: 'insert', objects: benchmarkObjects(payload, count) }
}
