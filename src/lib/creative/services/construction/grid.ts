import type { Pt } from './geom.js'
import type { Bounds } from './items.js'

/** The square grid a geometrized copy is laid out on, as its board draws it (26.17). */
export interface ConstructionGrid {
  step: number
  cols: number
  rows: number
  /** The lower left corner, and the upper right one: y up. */
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Squares a board draws one by one; a finer grid is drawn as its lines. */
export const MOST_SQUARES = 4096

/** One row of real squares, and where each row stands: the board repeats the first. */
export interface SquareBundle {
  /** The first row's squares, each its four corners. */
  squares: Pt[][]
  /** Every row, as `[left, top, right, bottom]`. */
  rows: Bounds[]
  grid: ConstructionGrid
}

export function gridSquares(grid: ConstructionGrid): SquareBundle {
  const squares: Pt[][] = []
  const top = grid.y1
  for (let col = 0; col < grid.cols; col++) {
    const left = grid.x0 + col * grid.step
    squares.push([
      [left, top],
      [left + grid.step, top],
      [left + grid.step, top - grid.step],
      [left, top - grid.step],
    ])
  }
  const rows: Bounds[] = []
  for (let row = 0; row < grid.rows; row++) {
    const dy = -row * grid.step
    rows.push([grid.x0, top + dy, grid.x0 + grid.cols * grid.step, top - grid.step + dy])
  }
  return { squares, rows, grid }
}
