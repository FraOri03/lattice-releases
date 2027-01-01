import { bezExtremaPoints, bezSamples, dist, type Pt, type StraightSeg } from './geom.js'

/**
 * What the construction engine reads and edits (26.17): vector items, and the
 * snapshot of them every analysis works on — Logo Construction's
 * `lc-collect.jsx`, ported.
 *
 * In Illustrator the plugin walked the selection's page items — paths,
 * compound paths, groups — once, and everything downstream read a plain
 * snapshot instead of the DOM. Here the page items are **vector items**, a
 * neutral tree an environment builds from its own document: points in
 * document space with **y up**, as the engine reasons, each with its absolute
 * handles (`left` comes in, `right` goes out, Illustrator's names). Whatever
 * the engine cannot read — text, images, symbols — is an `other` item, counted
 * and skipped as the plugin counted it.
 *
 * A geometrized copy is the same items with other points (`rebuild.ts`): an
 * environment builds them, lets the engine work, and writes back what changed.
 */

/** `[left, top, right, bottom]`, y up: top ≥ bottom — Illustrator's geometric bounds. */
export type Bounds = [number, number, number, number]

export interface VectorPoint {
  anchor: Pt
  /** The handle into the anchor, absolute. Retracted: equal to the anchor. */
  left: Pt
  /** The handle out of the anchor, absolute. */
  right: Pt
  /** The geometrizer's word on whether the outline passes here without a corner; absent on what was only read. */
  smooth?: boolean
}

/** What an item the engine cannot read is, for the sentence that says it was skipped. */
export type SkipKind = 'text' | 'raster' | 'symbol' | 'plugin' | 'mesh' | 'graph' | 'other'

interface ItemBase {
  /** The environment's identity for the item, handed back with what changed. */
  key: string
  hidden?: boolean
}

export interface VectorPath extends ItemBase {
  kind: 'path'
  points: VectorPoint[]
  closed: boolean
  /** A guide drawn as a path: never construction evidence. */
  guides?: boolean
  /** A clipping path: it shapes what shows, it is not artwork. */
  clipping?: boolean
}

/** Several paths filled as one — a letter with its counters. */
export interface VectorCompound extends ItemBase {
  kind: 'compound'
  paths: VectorPath[]
}

export interface VectorGroup extends ItemBase {
  kind: 'group'
  children: VectorItem[]
}

export interface VectorOther extends ItemBase {
  kind: 'other'
  what: SkipKind
  bounds: Bounds | null
  /** Where a rigid snap moved it, to be applied whole. */
  offset: Pt
}

export type VectorItem = VectorPath | VectorCompound | VectorGroup | VectorOther

/* ------------------------------------------------------------------ */
/* Bounds, moves, copies                                              */
/* ------------------------------------------------------------------ */

function grow(b: Bounds | null, x: number, y: number): Bounds {
  if (!b) return [x, y, x, y]
  if (x < b[0]) b[0] = x
  if (y > b[1]) b[1] = y
  if (x > b[2]) b[2] = x
  if (y < b[3]) b[3] = y
  return b
}

function unite(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!b) return a
  if (!a) return [b[0], b[1], b[2], b[3]]
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])]
}

/** A path's geometric bounds — of the curve, not of its handles, as Illustrator measures them. */
export function pathBounds(path: VectorPath): Bounds | null {
  const pp = path.points
  const n = pp.length
  if (!n) return null
  let b: Bounds | null = null
  for (const p of pp) b = grow(b, p.anchor[0], p.anchor[1])
  const segs = path.closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n
    for (const e of bezExtremaPoints(pp[i].anchor, pp[i].right, pp[j].left, pp[j].anchor)) b = grow(b, e[0], e[1])
  }
  return b
}

/** An item's geometric bounds, null when it has none. */
export function itemBounds(item: VectorItem): Bounds | null {
  switch (item.kind) {
    case 'path':
      return pathBounds(item)
    case 'compound': {
      let b: Bounds | null = null
      for (const p of item.paths) b = unite(b, pathBounds(p))
      return b
    }
    case 'group': {
      let b: Bounds | null = null
      for (const c of item.children) b = unite(b, itemBounds(c))
      return b
    }
    case 'other':
      return item.bounds ? [item.bounds[0] + item.offset[0], item.bounds[1] + item.offset[1], item.bounds[2] + item.offset[0], item.bounds[3] + item.offset[1]] : null
  }
}

/** Move an item rigidly — Illustrator's `translate`. */
export function translateItem(item: VectorItem, dx: number, dy: number): void {
  switch (item.kind) {
    case 'path':
      for (const p of item.points) {
        p.anchor = [p.anchor[0] + dx, p.anchor[1] + dy]
        p.left = [p.left[0] + dx, p.left[1] + dy]
        p.right = [p.right[0] + dx, p.right[1] + dy]
      }
      return
    case 'compound':
      for (const p of item.paths) translateItem(p, dx, dy)
      return
    case 'group':
      for (const c of item.children) translateItem(c, dx, dy)
      return
    case 'other':
      item.offset = [item.offset[0] + dx, item.offset[1] + dy]
  }
}

/** A deep copy: what changes while the source stays as it was. */
export function cloneItem<T extends VectorItem>(item: T): T {
  switch (item.kind) {
    case 'path':
      return {
        ...item,
        points: item.points.map((p) => ({ anchor: [p.anchor[0], p.anchor[1]], left: [p.left[0], p.left[1]], right: [p.right[0], p.right[1]], ...(p.smooth === undefined ? {} : { smooth: p.smooth }) })),
      } as T
    case 'compound':
      return { ...item, paths: item.paths.map((p) => cloneItem(p)) } as T
    case 'group':
      return { ...item, children: item.children.map((c) => cloneItem(c)) } as T
    case 'other':
      return { ...item, bounds: item.bounds ? [...item.bounds] : null, offset: [item.offset[0], item.offset[1]] } as T
  }
  return item
}

/* ------------------------------------------------------------------ */
/* The snapshot                                                        */
/* ------------------------------------------------------------------ */

export interface SnapshotLimits {
  maxPoints: number
  /** A handle shorter than this is retracted. Scale-relative: see `handleThreshold`. */
  handleThr: number
  /** Paths with more anchors than this are not sampled for arcs. */
  maxShapePtsForSampling: number
}

export interface Box {
  l: number
  t: number
  r: number
  b: number
}

export interface ComponentBox extends Box {
  id: number
  area: number
}

export interface CurveSeg {
  /** The segment's index along its path. */
  i: number
  p0: Pt
  h1: Pt
  h2: Pt
  p3: Pt
}

export interface CurvePath {
  closed: boolean
  nSegs: number
  segs: CurveSeg[]
  pathId?: number
  componentId?: number
}

export interface ShapeRecord {
  anchors: Pt[]
  left: Pt[]
  right: Pt[]
  curved: boolean[]
  /** Anchors and curve samples, for a whole-shape circle fit. */
  fitPts: Pt[]
  allCurved: boolean
  pathId?: number
  componentId?: number
}

export interface Skipped {
  text: number
  raster: number
  symbol: number
  plugin: number
  mesh: number
  graph: number
  other: number
  hidden: number
  guides: number
  clip: number
}

export interface Snapshot {
  /** Every anchor. */
  anchors: Pt[]
  /** Axis-aligned curve extrema, found analytically. */
  extrema: Pt[]
  /** Anchors with no handle out of them. */
  corners: Pt[]
  /** For the handles overlay. */
  handles: { a: Pt; h: Pt }[]
  /** Straight segments, for diagonals. */
  straightSegs: StraightSeg[]
  /** Closed paths. */
  shapes: ShapeRecord[]
  /** Per path, its curved segments' control points, for arcs. */
  curvePaths: CurvePath[]
  /** The logical units a designer reads — letters, marks — for the module. */
  unitBoxes: Box[]
  /** The selected items, kept apart. */
  componentBoxes: ComponentBox[]
  bounds: Bounds | null
  skipped: Skipped
  pointCount: number
  pathCount: number
  truncated: boolean
  limits: SnapshotLimits
}

/** Nested groups deeper than this are not walked: a safety the plugin had. */
const MAX_DEPTH = 24

export function emptySkipped(): Skipped {
  return { text: 0, raster: 0, symbol: 0, plugin: 0, mesh: 0, graph: 0, other: 0, hidden: 0, guides: 0, clip: 0 }
}

function newData(limits: SnapshotLimits): Snapshot {
  return {
    anchors: [],
    extrema: [],
    corners: [],
    handles: [],
    straightSegs: [],
    shapes: [],
    curvePaths: [],
    unitBoxes: [],
    componentBoxes: [],
    bounds: null,
    skipped: emptySkipped(),
    pointCount: 0,
    pathCount: 0,
    truncated: false,
    limits,
  }
}

function expandBounds(data: Snapshot, b: Bounds | null): void {
  if (!b) return
  if (data.bounds === null) {
    data.bounds = [b[0], b[1], b[2], b[3]]
    return
  }
  if (b[0] < data.bounds[0]) data.bounds[0] = b[0]
  if (b[1] > data.bounds[1]) data.bounds[1] = b[1]
  if (b[2] > data.bounds[2]) data.bounds[2] = b[2]
  if (b[3] < data.bounds[3]) data.bounds[3] = b[3]
}

function walk(items: readonly VectorItem[], data: Snapshot, depth: number, componentId: number): void {
  if (depth > MAX_DEPTH || data.truncated) return
  for (const it of items) {
    if (data.truncated) return
    if (it.hidden) {
      data.skipped.hidden++
      continue
    }
    if (it.kind === 'path') collectPath(it, data, componentId)
    else if (it.kind === 'compound') walk(it.paths, data, depth + 1, componentId)
    else if (it.kind === 'group') walk(it.children, data, depth + 1, componentId)
    else data.skipped[it.what]++
  }
}

function collectPath(p: VectorPath, data: Snapshot, componentId: number): void {
  if (p.guides) {
    data.skipped.guides++
    return
  }
  if (p.clipping) {
    data.skipped.clip++
    return
  }
  const n = p.points.length
  if (n === 0) return
  if (data.pointCount + n > data.limits.maxPoints) {
    data.truncated = true
    return
  }
  data.pointCount += n
  data.pathCount++
  const pathId = data.pathCount - 1

  expandBounds(data, pathBounds(p))

  const A: Pt[] = []
  const L: Pt[] = []
  const R: Pt[] = []
  for (const pt of p.points) {
    A.push([pt.anchor[0], pt.anchor[1]])
    L.push([pt.left[0], pt.left[1]])
    R.push([pt.right[0], pt.right[1]])
  }

  const handleThr = data.limits.handleThr
  const curved: boolean[] = []
  for (let i = 0; i < n; i++) {
    const dL = dist(A[i][0], A[i][1], L[i][0], L[i][1])
    const dR = dist(A[i][0], A[i][1], R[i][0], R[i][1])
    curved[i] = dL > handleThr || dR > handleThr
    data.anchors.push(A[i])
    if (!curved[i]) data.corners.push(A[i])
    if (dL > handleThr) data.handles.push({ a: A[i], h: L[i] })
    if (dR > handleThr) data.handles.push({ a: A[i], h: R[i] })
  }

  // segments i → i + 1, wrapping when the path is closed
  const closed = p.closed
  const segCount = closed ? n : n - 1
  // anchors and curve samples for the circle fit; the raw cubics for arcs
  const fitPts: Pt[] = A.slice(0)
  const curveSegs: CurveSeg[] = []

  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % n
    const p0 = A[i]
    const p3 = A[j]
    const h1 = R[i]
    const h2 = L[j]
    const straight = dist(p0[0], p0[1], h1[0], h1[1]) <= handleThr && dist(p3[0], p3[1], h2[0], h2[1]) <= handleThr
    if (straight) {
      if (dist(p0[0], p0[1], p3[0], p3[1]) > handleThr) {
        data.straightSegs.push({ x1: p0[0], y1: p0[1], x2: p3[0], y2: p3[1], pathId, componentId, segIndex: i })
      }
    } else {
      // analytic extrema feed the grid; a few mid-curve samples steady the circle fit
      for (const e of bezExtremaPoints(p0, h1, h2, p3)) data.extrema.push(e)
      if (n <= data.limits.maxShapePtsForSampling) {
        for (const s of bezSamples(p0, h1, h2, p3, 6)) fitPts.push(s)
        curveSegs.push({ i, p0, h1, h2, p3 })
      }
    }
  }

  if (curveSegs.length > 0) data.curvePaths.push({ closed, nSegs: segCount, segs: curveSegs, pathId, componentId })

  if (closed && n >= 3) {
    data.shapes.push({ anchors: A, left: L, right: R, curved, fitPts, allCurved: curved.every(Boolean), pathId, componentId })
  }
}

/**
 * What a unit measures: its bounds without what the snapshot skips — a hidden
 * part, a guide, a clipping path — at any depth. Now that a composite element
 * is one unit (37.24), a guide or a hidden path inside one must not widen it.
 */
function unitBounds(item: VectorItem): Bounds | null {
  if (item.hidden) return null
  switch (item.kind) {
    case 'path':
      return item.guides || item.clipping ? null : pathBounds(item)
    case 'compound': {
      let b: Bounds | null = null
      for (const p of item.paths) b = unite(b, unitBounds(p))
      return b
    }
    case 'group': {
      let b: Bounds | null = null
      for (const c of item.children) b = unite(b, unitBounds(c))
      return b
    }
    case 'other':
      return itemBounds(item)
  }
}

/**
 * The logical units of a selection, for the module: what a designer reads as
 * one element — a letter, a mark. Each selected item is one: a group, a
 * compound path or a compound shape is an element made of parts, and is
 * measured whole (37.24). The plugin let one of them selected alone stand for
 * its parts, which measured the pieces of a single mark as if they were
 * letters; a wordmark's letters are measured apart by selecting them. Units
 * whose x-intervals overlap with a real vertical overlap merge (counters,
 * accents and overlapping strokes are one unit); an arrowhead above another
 * part does not widen it.
 */
function computeUnitBoxes(sel: readonly VectorItem[]): Box[] {
  const boxes: Box[] = []
  for (let i = 0; i < sel.length && boxes.length < 64; i++) {
    const gb = unitBounds(sel[i])
    if (gb) boxes.push({ l: gb[0], t: gb[1], r: gb[2], b: gb[3] })
  }
  boxes.sort((a, b) => a.l - b.l)

  const belongsToSameUnit = (a: Box, b: Box) => {
    if (b.l > a.r) return false
    const overlapY = Math.min(a.t, b.t) - Math.max(a.b, b.b)
    const minH = Math.min(a.t - a.b, b.t - b.b)
    return overlapY > 0 && overlapY >= minH * 0.18
  }

  const merged: Box[] = []
  let cur: Box | null = null
  for (const box of boxes) {
    if (cur !== null && belongsToSameUnit(cur, box)) {
      if (box.r > cur.r) cur.r = box.r
      if (box.t > cur.t) cur.t = box.t
      if (box.b < cur.b) cur.b = box.b
    } else {
      cur = { l: box.l, t: box.t, r: box.r, b: box.b }
      merged.push(cur)
    }
  }
  return merged
}

/**
 * The parts a geometrized copy's grid is centred on (`robustGridFrame`): one
 * group selected alone still gives its parts here, unlike the units. This is
 * not what is measured but where the dominant mass is — a tiny detached
 * terminal must not drag the grid's centre.
 */
function computeComponentBoxes(sel: readonly VectorItem[]): ComponentBox[] {
  const units = sel.length === 1 && sel[0].kind === 'group' && sel[0].children.length > 1 ? sel[0].children : sel
  const out: ComponentBox[] = []
  units.forEach((u, i) => {
    const gb = itemBounds(u)
    if (gb) out.push({ l: gb[0], t: gb[1], r: gb[2], b: gb[3], id: i, area: Math.max(0, gb[2] - gb[0]) * Math.max(0, gb[1] - gb[3]) })
  })
  return out
}

/** The selection walked once into a snapshot. */
export function snapshot(sel: readonly VectorItem[], limits: SnapshotLimits): Snapshot {
  const data = newData(limits)
  const only = sel.length === 1 ? sel[0] : null
  if (only && only.kind === 'group' && only.children.length > 1) {
    only.children.forEach((c, i) => walk([c], data, 0, i))
  } else {
    sel.forEach((s, i) => walk([s], data, 0, i))
  }
  data.unitBoxes = computeUnitBoxes(sel)
  data.componentBoxes = computeComponentBoxes(sel)
  return data
}

export interface Preflight {
  paths: number
  points: number
  nonVector: number
}

/** A cheap census — points counted, nothing sampled — so a heavy analysis can be warned about first. */
export function preflight(sel: readonly VectorItem[]): Preflight {
  const acc: Preflight = { paths: 0, points: 0, nonVector: 0 }
  const visit = (items: readonly VectorItem[], depth: number) => {
    if (depth > MAX_DEPTH) return
    for (const it of items) {
      if (it.kind === 'path') {
        acc.paths++
        acc.points += it.points.length
      } else if (it.kind === 'compound') visit(it.paths, depth + 1)
      else if (it.kind === 'group') visit(it.children, depth + 1)
      else acc.nonVector++
    }
  }
  visit(sel, 0)
  return acc
}

/** The handle threshold the plugin derives from the selection's size: half a point to three, 0.2 % of its diagonal. */
export function handleThreshold(bounds: Bounds): number {
  const w = bounds[2] - bounds[0]
  const h = bounds[1] - bounds[3]
  return Math.max(0.5, Math.min(3, Math.sqrt(w * w + h * h) * 0.002))
}

/** The union of the selected items' bounds — the "rough bounds" the plugin measured before the snapshot. */
export function selectionBounds(sel: readonly VectorItem[]): Bounds | null {
  let b: Bounds | null = null
  for (const it of sel) b = unite(b, itemBounds(it))
  return b
}
