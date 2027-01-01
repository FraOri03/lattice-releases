/**
 * Where a clone reads from (28.7).
 *
 * A clone maps every destination point to a source point through an
 * **anchor** — the source point the person set (Alt-click) and the point
 * where the stroke that used it began — and a rotation and a scale about
 * them. The cloned content is turned by `rotation` and scaled by `scale` as it
 * is painted: a destination point `p` reads the source at
 *
 *     q = S + R(−θ) · (p − D) / s
 *
 * "Aligned" keeps the first stroke's anchor for every later stroke, so the
 * source moves with the brush however many times the pen lifts; not aligned,
 * each stroke starts again from the source point. Five sources can be kept at
 * once, as in the reference editors.
 */

export interface Pt {
  x: number
  y: number
}

export interface CloneAnchor {
  /** The source point. */
  sx: number
  sy: number
  /** The destination point it was paired with: where a stroke began. */
  dx: number
  dy: number
}

export interface CloneSlot {
  /** Set by Alt-click; null until then. */
  source: Pt | null
  /** The pairing an aligned clone keeps; null until the first stroke from this source. */
  anchor: CloneAnchor | null
  /** Degrees. */
  rotation: number
  /** 1 = 100 %. */
  scale: number
}

export const CLONE_SLOTS = 5

export function emptySlot(): CloneSlot {
  return { source: null, anchor: null, rotation: 0, scale: 1 }
}

export interface CloneMap extends CloneAnchor {
  rotation: number
  scale: number
}

/** The source point a destination point reads. */
export function sourcePoint(m: CloneMap, x: number, y: number): Pt {
  const t = (-m.rotation * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const k = 1 / (m.scale || 1)
  const ux = (x - m.dx) * k
  const uy = (y - m.dy) * k
  return { x: m.sx + ux * c - uy * s, y: m.sy + ux * s + uy * c }
}

/** The destination point that reads a source point: the inverse of {@link sourcePoint}. */
export function destPoint(m: CloneMap, x: number, y: number): Pt {
  const t = (m.rotation * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const k = m.scale || 1
  const ux = (x - m.sx) * k
  const uy = (y - m.sy) * k
  return { x: m.dx + ux * c - uy * s, y: m.dy + ux * s + uy * c }
}

/**
 * The map a stroke beginning at `start` clones through, and the slot as it
 * is after the stroke (an aligned clone remembers its anchor). Null without a
 * source.
 */
export function strokeMap(slot: CloneSlot, start: Pt, aligned: boolean): { map: CloneMap; slot: CloneSlot } | null {
  if (!slot.source) return null
  const anchor = aligned && slot.anchor ? slot.anchor : { sx: slot.source.x, sy: slot.source.y, dx: start.x, dy: start.y }
  return { map: { ...anchor, rotation: slot.rotation, scale: slot.scale }, slot: { ...slot, anchor: aligned ? anchor : null } }
}

/**
 * The map the source preview shows before a stroke: an aligned clone with an
 * anchor shows where the next stroke will read; otherwise the source point
 * sits under the pointer, which is where a stroke starting here would begin.
 */
export function previewMap(slot: CloneSlot, pointer: Pt, aligned: boolean): CloneMap | null {
  if (!slot.source) return null
  const anchor = aligned && slot.anchor ? slot.anchor : { sx: slot.source.x, sy: slot.source.y, dx: pointer.x, dy: pointer.y }
  return { ...anchor, rotation: slot.rotation, scale: slot.scale }
}

/** The offset an anchor holds: source minus destination, what the panel shows and edits. */
export function anchorOffset(anchor: CloneAnchor | null): Pt | null {
  return anchor ? { x: anchor.sx - anchor.dx, y: anchor.sy - anchor.dy } : null
}

/** An anchor with its offset changed, the destination end kept. */
export function withOffset(anchor: CloneAnchor, offset: Pt): CloneAnchor {
  return { ...anchor, sx: anchor.dx + offset.x, sy: anchor.dy + offset.y }
}
