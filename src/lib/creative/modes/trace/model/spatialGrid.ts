import type { Rect } from '../../../object/bounds'

/**
 * A uniform-grid spatial index over object bounds (26.1).
 *
 * Culling, hit testing, marquee selection and snapping all start with the same
 * question — which objects are near this rectangle — and at the 25.7 vector
 * target of 50,000 paths a linear scan answers it too slowly for a 50 ms
 * selection budget, let alone a 16 ms frame. 26.10 names it explicitly:
 * "snapping candidate collection at target document scale needs spatial
 * indexing, not a linear scan".
 *
 * A uniform grid rather than an R-tree: vector artwork is dense and roughly
 * evenly sized (a map, an icon sheet, a pattern), the grid updates in place
 * when one object moves — the operation a drag performs sixty times a second —
 * and its behaviour is easy to state. Objects much larger than a cell (a
 * background rectangle) would otherwise be copied into thousands of cells, so
 * they are kept in a short "oversize" list that every query also returns.
 */

const MAX_CELLS_PER_OBJECT = 64

export class SpatialGrid {
  private readonly cells = new Map<string, Set<string>>()
  private readonly placed = new Map<string, string[] | 'oversize'>()
  private readonly oversize = new Set<string>()
  private readonly boxes = new Map<string, Rect>()

  constructor(readonly cellSize = 256) {}

  get size(): number {
    return this.placed.size
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`
  }

  private span(r: Rect): { x0: number; y0: number; x1: number; y1: number } {
    return {
      x0: Math.floor(r.x / this.cellSize),
      y0: Math.floor(r.y / this.cellSize),
      x1: Math.floor((r.x + r.width) / this.cellSize),
      y1: Math.floor((r.y + r.height) / this.cellSize),
    }
  }

  /** Insert or move `id` to `rect`. A rectangle with no area still has a position. */
  set(id: string, rect: Rect): void {
    const prev = this.boxes.get(id)
    if (
      prev &&
      prev.x === rect.x &&
      prev.y === rect.y &&
      prev.width === rect.width &&
      prev.height === rect.height
    ) {
      return
    }
    this.delete(id)
    if (!Number.isFinite(rect.x) || !Number.isFinite(rect.y)) return
    this.boxes.set(id, rect)
    const s = this.span(rect)
    const count = (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)
    if (count > MAX_CELLS_PER_OBJECT) {
      this.oversize.add(id)
      this.placed.set(id, 'oversize')
      return
    }
    const keys: string[] = []
    for (let cy = s.y0; cy <= s.y1; cy++) {
      for (let cx = s.x0; cx <= s.x1; cx++) {
        const k = this.key(cx, cy)
        let cell = this.cells.get(k)
        if (!cell) {
          cell = new Set()
          this.cells.set(k, cell)
        }
        cell.add(id)
        keys.push(k)
      }
    }
    this.placed.set(id, keys)
  }

  delete(id: string): void {
    const where = this.placed.get(id)
    if (!where) return
    if (where === 'oversize') this.oversize.delete(id)
    else {
      for (const k of where) {
        const cell = this.cells.get(k)
        if (!cell) continue
        cell.delete(id)
        if (!cell.size) this.cells.delete(k)
      }
    }
    this.placed.delete(id)
    this.boxes.delete(id)
  }

  has(id: string): boolean {
    return this.placed.has(id)
  }

  boundsOf(id: string): Rect | undefined {
    return this.boxes.get(id)
  }

  /**
   * Every id whose box intersects `rect` (boundaries included, so a
   * zero-width vertical line is found by a query that touches it).
   */
  query(rect: Rect): string[] {
    const out = new Set<string>()
    const s = this.span(rect)
    const cellCount = (s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)
    const test = (id: string) => {
      const b = this.boxes.get(id)
      if (!b) return
      if (
        b.x <= rect.x + rect.width &&
        rect.x <= b.x + b.width &&
        b.y <= rect.y + rect.height &&
        rect.y <= b.y + b.height
      ) {
        out.add(id)
      }
    }
    if (cellCount > this.cells.size) {
      // a query larger than the populated area: walking the cells that exist
      // is cheaper than walking the empty ones the rectangle covers
      for (const cell of this.cells.values()) for (const id of cell) test(id)
    } else {
      for (let cy = s.y0; cy <= s.y1; cy++) {
        for (let cx = s.x0; cx <= s.x1; cx++) {
          const cell = this.cells.get(this.key(cx, cy))
          if (cell) for (const id of cell) test(id)
        }
      }
    }
    for (const id of this.oversize) test(id)
    return [...out]
  }

  clear(): void {
    this.cells.clear()
    this.placed.clear()
    this.oversize.clear()
    this.boxes.clear()
  }
}
