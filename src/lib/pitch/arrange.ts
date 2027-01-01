/**
 * Arranging components on a slide (after 43): align, distribute, fit to the
 * slide and crop — what the creative suite's Align panel and Figma's crop do,
 * in a scene's stage pixels.
 *
 * Pure geometry: the workspace reads the rectangles at the step on screen and
 * writes the results back through the same path a drag takes, so an arrange
 * is one undo step and, past a scene's first step, that step's patch.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
/**
 * What a selection aligns to, as the creative suite's Align panel: its own
 * bounds, a key object that stays still, or the slide (always the slide for
 * one object).
 */
export type AlignTo = 'selection' | 'key' | 'slide'
/** Distribute by an edge or a centre line, or make the gaps equal (`hspace`, `vspace`). */
export type DistributeKind = AlignEdge | 'hspace' | 'vspace'
/** fill: the whole slide; contain: as large as fits, proportions kept, centred; width / height: span one axis */
export type FitMode = 'fill' | 'contain' | 'width' | 'height'

export const ALIGN_EDGES: readonly AlignEdge[] = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom']
/** Vertical first, as Illustrator and the suite's panel lay them. */
export const DISTRIBUTE_ROW: readonly AlignEdge[] = ['top', 'vcenter', 'bottom', 'left', 'hcenter', 'right']

const round = (n: number) => Math.round(n)

export function boundsOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  const right = Math.max(...rects.map((r) => r.x + r.w))
  const bottom = Math.max(...rects.map((r) => r.y + r.h))
  return { x, y, w: right - x, h: bottom - y }
}

/** Where an edge or a centre line of a rectangle is, along its axis. */
export function lineOf(r: Rect, edge: AlignEdge): number {
  if (edge === 'left') return r.x
  if (edge === 'hcenter') return r.x + r.w / 2
  if (edge === 'right') return r.x + r.w
  if (edge === 'top') return r.y
  if (edge === 'vcenter') return r.y + r.h / 2
  return r.y + r.h
}

const horizontal = (k: DistributeKind) => k === 'left' || k === 'hcenter' || k === 'right' || k === 'hspace'

/** What an alignment measures against, and the object that stays still (a key object). */
export interface Reference {
  frame: Rect
  still: string | null
}

/**
 * The reference of an alignment: one object always aligns to the slide; a
 * key object, when it is one of the selection, stays put and the others
 * meet it; otherwise the selection's bounds. `all` holds every selected
 * rectangle, locked ones included — they bound the selection without moving.
 */
export function alignReference(all: Map<string, Rect>, stage: { w: number; h: number }, to: AlignTo, keyId?: string | null): Reference {
  const slide = { frame: { x: 0, y: 0, w: stage.w, h: stage.h }, still: null }
  if (all.size < 2 || to === 'slide') return slide
  const key = to === 'key' && keyId ? all.get(keyId) : undefined
  if (key) return { frame: key, still: keyId! }
  return { frame: boundsOf([...all.values()]), still: null }
}

/** New positions for an edge (or a centre line) of every rectangle on the reference's. */
export function alignRects(rects: Map<string, Rect>, edge: AlignEdge | 'center', ref: Reference): Map<string, Partial<Rect>> {
  const { frame, still } = ref
  const out = new Map<string, Partial<Rect>>()
  for (const [id, r] of rects) {
    if (id === still) continue
    const at: Partial<Rect> = {}
    if (edge === 'left') at.x = frame.x
    if (edge === 'right') at.x = frame.x + frame.w - r.w
    if (edge === 'hcenter' || edge === 'center') at.x = frame.x + (frame.w - r.w) / 2
    if (edge === 'top') at.y = frame.y
    if (edge === 'bottom') at.y = frame.y + frame.h - r.h
    if (edge === 'vcenter' || edge === 'center') at.y = frame.y + (frame.h - r.h) / 2
    for (const k of ['x', 'y'] as const) if (at[k] !== undefined) at[k] = round(at[k]!)
    if ((at.x === undefined || at.x === r.x) && (at.y === undefined || at.y === r.y)) continue
    out.set(id, at)
  }
  return out
}

/**
 * Distribute, as the creative suite does (Trace's `distributeSelection`):
 *
 * - by an edge or a centre line: that line spaced evenly, the outermost two
 *   staying put (three or more objects) or, to the slide, the outermost
 *   objects meeting its edges (two or more);
 * - by spacing (`hspace`, `vspace`): equal gaps within the span the objects
 *   cover, or the slide's; with `spacing`, that exact gap, from the key
 *   object if there is one, else from the first.
 */
export function distributeRects(
  rects: Map<string, Rect>,
  kind: DistributeKind,
  opts: { frame?: Rect; spacing?: number | null; keyId?: string | null } = {},
): Map<string, Partial<Rect>> {
  const out = new Map<string, Partial<Rect>>()
  const entries = [...rects]
  const pos = horizontal(kind) ? 'x' : 'y'
  const size = horizontal(kind) ? 'w' : 'h'
  const set = (id: string, r: Rect, at: number) => {
    const next = round(at)
    if (next !== r[pos]) out.set(id, { [pos]: next })
  }
  if (kind === 'hspace' || kind === 'vspace') {
    const exact = opts.spacing != null && Number.isFinite(opts.spacing)
    if (entries.length < 2 || (entries.length < 3 && !exact && !opts.frame)) return out
    const sorted = entries.sort(([ia, a], [ib, b]) => a[pos] - b[pos] || (ia < ib ? -1 : 1))
    if (exact) {
      const gap = opts.spacing!
      const anchor = Math.max(0, opts.keyId ? sorted.findIndex(([id]) => id === opts.keyId) : 0)
      const at = new Array<number>(sorted.length)
      at[anchor] = sorted[anchor][1][pos]
      for (let i = anchor + 1; i < sorted.length; i++) at[i] = at[i - 1] + sorted[i - 1][1][size] + gap
      for (let i = anchor - 1; i >= 0; i--) at[i] = at[i + 1] - gap - sorted[i][1][size]
      sorted.forEach(([id, r], i) => set(id, r, at[i]))
      return out
    }
    const span = opts.frame ?? boundsOf(sorted.map(([, r]) => r))
    const used = sorted.reduce((sum, [, r]) => sum + r[size], 0)
    const gap = (span[size] - used) / (sorted.length - 1)
    let cursor = span[pos]
    for (const [id, r] of sorted) {
      set(id, r, cursor)
      cursor += r[size] + gap
    }
    return out
  }
  const edge = kind
  if (entries.length < (opts.frame ? 2 : 3)) return out
  const sorted = entries.sort(([ia, a], [ib, b]) => lineOf(a, edge) - lineOf(b, edge) || (ia < ib ? -1 : 1))
  const head = sorted[0][1]
  const tail = sorted.at(-1)![1]
  // to the slide, the outermost objects meet its edges; else they stay
  const first = opts.frame ? lineOf({ ...head, [pos]: opts.frame[pos] }, edge) : lineOf(head, edge)
  const last = opts.frame ? lineOf({ ...tail, [pos]: opts.frame[pos] + opts.frame[size] - tail[size] }, edge) : lineOf(tail, edge)
  const step = (last - first) / (sorted.length - 1)
  sorted.forEach(([id, r], i) => set(id, r, r[pos] + first + step * i - lineOf(r, edge)))
  return out
}

/**
 * The same width, height or both for every rectangle: the key object's, or
 * the largest's. A resize keeps each object's top-left corner, as a resize
 * from the inspector does.
 */
export function matchSize(rects: Map<string, Rect>, dim: 'w' | 'h', keyId?: string | null): Map<string, Partial<Rect>> {
  const out = new Map<string, Partial<Rect>>()
  if (rects.size < 2) return out
  const key = keyId ? rects.get(keyId) : undefined
  const target = key ? key[dim] : Math.max(...[...rects.values()].map((r) => r[dim]))
  for (const [id, r] of rects) if (r[dim] !== target) out.set(id, { [dim]: round(target) })
  return out
}

/** A rectangle fitted to the slide. */
export function fitRect(r: Rect, stage: { w: number; h: number }, mode: FitMode): Rect {
  if (mode === 'fill') return { x: 0, y: 0, w: stage.w, h: stage.h }
  if (mode === 'width') return { ...r, x: 0, w: stage.w }
  if (mode === 'height') return { ...r, y: 0, h: stage.h }
  const k = Math.min(stage.w / Math.max(1, r.w), stage.h / Math.max(1, r.h))
  const w = round(r.w * k)
  const h = round(r.h * k)
  return { x: round((stage.w - w) / 2), y: round((stage.h - h) / 2), w, h }
}

/* ---------------- crop ---------------- */

/** The visible part of a picture, as 0..1 fractions of its source (`ImageComponent.crop`). */
export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

export const FULL_CROP: Crop = { x: 0, y: 0, w: 1, h: 1 }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Where the whole picture lies on the stage, for a box that shows `crop` of it. */
export function pictureRect(box: Rect, crop: Crop): Rect {
  const w = box.w / crop.w
  const h = box.h / crop.h
  return { x: box.x - crop.x * w, y: box.y - crop.y * h, w, h }
}

/**
 * The picture and crop that show what a box shows now, before any crop: a
 * covering picture's visible part around its focus, a contained one whole
 * (the box shrinks to it), a stretched one whole.
 */
export function startCrop(box: Rect, natural: { w: number; h: number }, fit: 'cover' | 'contain' | 'fill', focal = { x: 0.5, y: 0.5 }): { box: Rect; crop: Crop } {
  if (fit === 'fill' || natural.w <= 0 || natural.h <= 0) return { box, crop: FULL_CROP }
  if (fit === 'contain') {
    const k = Math.min(box.w / natural.w, box.h / natural.h)
    const w = natural.w * k
    const h = natural.h * k
    return { box: { x: round(box.x + (box.w - w) / 2), y: round(box.y + (box.h - h) / 2), w: round(w), h: round(h) }, crop: FULL_CROP }
  }
  const k = Math.max(box.w / natural.w, box.h / natural.h)
  const cw = clamp01(box.w / k / natural.w)
  const ch = clamp01(box.h / k / natural.h)
  return { box, crop: { x: (1 - cw) * clamp01(focal.x), y: (1 - ch) * clamp01(focal.y), w: cw, h: ch } }
}

/** Crop to a frame on the stage, kept inside the picture: the frame becomes the box. */
export function cropTo(picture: Rect, frame: Rect): { box: Rect; crop: Crop } {
  const x = Math.max(picture.x, frame.x)
  const y = Math.max(picture.y, frame.y)
  const right = Math.min(picture.x + picture.w, frame.x + frame.w)
  const bottom = Math.min(picture.y + picture.h, frame.y + frame.h)
  const w = Math.max(8, right - x)
  const h = Math.max(8, bottom - y)
  const crop = {
    x: clamp01((x - picture.x) / picture.w),
    y: clamp01((y - picture.y) / picture.h),
    w: clamp01(w / picture.w),
    h: clamp01(h / picture.h),
  }
  return { box: { x: round(x), y: round(y), w: round(w), h: round(h) }, crop }
}

/** Slide the picture under a fixed frame, never past its edges. */
export function panCrop(crop: Crop, dx: number, dy: number): Crop {
  return { ...crop, x: clamp01(Math.min(1 - crop.w, crop.x + dx)), y: clamp01(Math.min(1 - crop.h, crop.y + dy)) }
}

/**
 * A crop of a given aspect (width / height), as wide as the box, centred on
 * it and kept inside the picture: the box changes shape, not scale.
 */
export function cropToAspect(box: Rect, crop: Crop, aspect: number): { box: Rect; crop: Crop } {
  const picture = pictureRect(box, crop)
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  let w = box.w
  let h = w / aspect
  if (h > picture.h) {
    h = picture.h
    w = h * aspect
  }
  if (w > picture.w) {
    w = picture.w
    h = w / aspect
  }
  const x = Math.min(Math.max(picture.x, cx - w / 2), picture.x + picture.w - w)
  const y = Math.min(Math.max(picture.y, cy - h / 2), picture.y + picture.h - h)
  return cropTo(picture, { x, y, w, h })
}
