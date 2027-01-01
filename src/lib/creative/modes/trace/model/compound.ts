import { childrenOf } from '../../../object/tree'
import { booleanOp, type Operand } from '../geometry/boolean'
import { transformGeometry, type FillRule, type PathGeometry } from '../geometry/path'
import type { Appearance, TraceObject, TraceTree } from './types'
import { textShapeIn } from './text'

/**
 * What an object paints (26.4): a path paints its own geometry; a compound
 * shape — a group with a boolean operation — paints the result of that
 * operation on its children, with the appearance of its topmost child, and
 * its children paint nothing of their own.
 *
 * The scene, the display list, hit testing and bounds all ask here, so a
 * compound shape is one object everywhere it is looked at, and its operands
 * stay editable underneath — the non-destructive boolean #148 asks for.
 *
 * The result is computed in the group's own space and cached per group by the
 * identity of its children: moving the group reuses it; editing an operand
 * (which replaces that child object) recomputes it.
 */

export interface Painted {
  geometry: PathGeometry
  fillRule: FillRule
  appearance: Appearance
}

interface Cached {
  /** Every object the result was computed from — children, and inside group operands theirs. */
  deps: readonly TraceObject[]
  result: Painted | null
}

/**
 * What a compound shape's result depends on: its children and, through group
 * operands and nested compound shapes, all of theirs. Comparing only the
 * direct children missed an edit to a path inside a nested operand — the
 * nested object keeps its identity when one of its own children changes.
 */
function dependencies(tree: TraceTree, group: TraceObject): TraceObject[] {
  const out: TraceObject[] = []
  const visit = (id: string) => {
    for (const c of childrenOf(tree, id)) {
      out.push(c)
      if (c.domain.type === 'trace.group') visit(c.id)
    }
  }
  visit(group.id)
  return out
}

const CACHE = new WeakMap<TraceObject, Cached>()

export function isCompoundShape(o: TraceObject | undefined): boolean {
  return !!o && o.domain.type === 'trace.group' && !!o.domain.boolean
}

/** An operand of a compound shape, in the group's space. */
function operandOf(tree: TraceTree, child: TraceObject): { operand: Operand; appearance: Appearance } | null {
  if (child.flags.hidden) return null
  const d = child.domain
  if (d.type === 'trace.path') {
    return {
      operand: { geometry: transformGeometry(d.geometry, child.transform), rule: d.fillRule },
      appearance: d.appearance,
    }
  }
  if (d.type === 'trace.group' && d.boolean) {
    const inner = compoundResult(tree, child)
    if (!inner) return null
    return { operand: { geometry: transformGeometry(inner.geometry, child.transform), rule: 'nonzero' }, appearance: inner.appearance }
  }
  if (d.type === 'trace.group') {
    // a group is the union of what it holds (26.7); a clipping group, that
    // union inside its clipping path; a masked group's mask is paint, not shape
    const kids = childrenOf(tree, child.id)
    const special = d.clip || d.mask ? kids[kids.length - 1] : undefined
    const parts = kids
      .filter((k) => k !== special)
      .map((k) => operandOf(tree, k))
      .filter((x): x is NonNullable<typeof x> => !!x)
    if (!parts.length) return null
    let geometry = booleanOp(
      parts.map((p) => p.operand),
      'union',
    )
    if (d.clip && special) {
      const clip = operandOf(tree, special)
      if (clip) geometry = booleanOp([{ geometry, rule: 'nonzero' }, clip.operand], 'intersect')
    }
    return { operand: { geometry: transformGeometry(geometry, child.transform), rule: 'nonzero' }, appearance: parts[parts.length - 1].appearance }
  }
  return null
}

/** The boolean result a compound shape paints, or null when it has nothing to combine. */
export function compoundResult(tree: TraceTree, group: TraceObject): Painted | null {
  const d = group.domain
  if (d.type !== 'trace.group' || !d.boolean) return null
  const children = childrenOf(tree, group.id)
  const deps = dependencies(tree, group)
  const cached = CACHE.get(group)
  if (cached && cached.deps.length === deps.length && cached.deps.every((c, i) => c === deps[i])) {
    return cached.result
  }
  const operands = children.map((c) => operandOf(tree, c)).filter((x): x is NonNullable<typeof x> => !!x)
  const result: Painted | null = operands.length
    ? {
        geometry: booleanOp(
          operands.map((o) => o.operand),
          d.boolean,
        ),
        fillRule: 'nonzero',
        // the topmost operand's paint, as every editor with compound shapes does
        appearance: operands[operands.length - 1].appearance,
      }
    : null
  CACHE.set(group, { deps, result })
  return result
}

/** What an object paints: its own geometry, a compound shape's result, or nothing. */
export function painted(tree: TraceTree, object: TraceObject): Painted | null {
  const d = object.domain
  if (d.type === 'trace.path') return { geometry: d.geometry, fillRule: d.fillRule, appearance: d.appearance }
  if (d.type === 'trace.text') {
    // a text paints its glyphs' outlines (26.8) — the coloured runs too, for
    // everything that asks what it covers
    const shape = textShapeIn(tree, d)
    const geometry = shape.colored.length ? { subpaths: [...shape.geometry.subpaths, ...shape.colored.flatMap((c) => c.geometry.subpaths)] } : shape.geometry
    return { geometry, fillRule: 'nonzero', appearance: d.appearance }
  }
  if (d.type === 'trace.group' && d.boolean) return compoundResult(tree, object)
  return null
}
