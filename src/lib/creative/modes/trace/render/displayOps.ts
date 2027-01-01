import type { Rect } from '../../../object/bounds'
import type { Matrix } from '../../../object/transform'
import type { TracePattern } from '../model/types'
import type { DisplayNode, DrawOp } from './displayList'

/**
 * What the renderers ask of a display list (26.1), apart from what makes one:
 * making one brings text and pathfinding with it, which a worker that only
 * draws (28.18) neither needs nor can load.
 */

/** Every draw operation in a display list, depth first — for counting and batching. */
export function flattenOps(nodes: readonly DisplayNode[], out: DrawOp[] = []): DrawOp[] {
  for (const n of nodes) {
    if (n.kind === 'draw') out.push(n)
    else flattenOps(n.children, out)
  }
  return out
}

/**
 * The document-space rectangle of pattern tiles that can show inside `bounds`:
 * the tile indices, for a pattern drawn with `toDocument`. The renderers draw
 * exactly these tiles, each shifted by the tiling's brick offset.
 */
export function tilesCovering(
  pattern: TracePattern,
  toPattern: Matrix,
  bounds: Rect,
): { c0: number; c1: number; r0: number; r1: number } {
  const corners = [
    [bounds.x, bounds.y],
    [bounds.x + bounds.width, bounds.y],
    [bounds.x, bounds.y + bounds.height],
    [bounds.x + bounds.width, bounds.y + bounds.height],
  ].map(([x, y]) => ({ x: toPattern[0] * x + toPattern[2] * y + toPattern[4], y: toPattern[1] * x + toPattern[3] * y + toPattern[5] }))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  // one tile of margin each way: artwork may reach into its neighbours, and a
  // brick row is shifted by half a tile
  return {
    c0: Math.floor(Math.min(...xs) / pattern.width) - 1,
    c1: Math.floor(Math.max(...xs) / pattern.width) + 1,
    r0: Math.floor(Math.min(...ys) / pattern.height) - 1,
    r1: Math.floor(Math.max(...ys) / pattern.height) + 1,
  }
}

/** Where tile `(c, r)` sits in pattern space, brick offset included. */
export function tileOffset(pattern: TracePattern, c: number, r: number): { x: number; y: number } {
  const odd = (n: number) => ((n % 2) + 2) % 2 === 1
  let x = c * pattern.width
  let y = r * pattern.height
  if (pattern.tiling === 'brick-rows' && odd(r)) x += pattern.width / 2
  if (pattern.tiling === 'brick-columns' && odd(c)) y += pattern.height / 2
  return { x, y }
}
