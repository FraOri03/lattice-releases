import type { ShapeRole } from './drawing.js'

/** A board's words in English: the catalogue's, and what a board an agent makes is named with. Shared with the server. */

const names: Record<ShapeRole, string> = {
  axis: 'Axis',
  gridLine: 'Grid line',
  diagonal: 'Diagonal',
  circle: 'Circle',
  centre: 'Centre mark',
  ellipse: 'Ellipse',
  keyPoint: 'Key point',
  tangent: 'Tangent point',
  handle: 'Handle',
  ruler: 'Ruler',
  tick: 'Tick',
  moduleSquare: 'x square',
  sample: 'Module 1x × 1x',
  dimension: 'Dimension',
  box: 'Bounding box',
  cell: 'Cell',
}

export const BOARD_WORDS = {
  layers: {
    root: 'Construction',
    handles: 'Bézier handles',
    squares: (cols: number, rows: number) => `${cols} × ${rows} square grid`,
    boundary: 'Construction boundary',
    secondary: 'Secondary grid',
    primary: 'Primary grid',
    diagonals: 'Diagonals',
    circles: 'Circles and arcs',
    ellipses: 'Ellipses and elliptical arcs',
    points: 'Key points',
    module: 'x-unit squares and dimensions',
    notes: 'Annotations',
  },
  cells: (cols: number, rows: number) => `${cols} × ${rows} square cells`,
  row: (n: number) => `Row ${n}`,
  cell: (col: number, row: number) => `Cell ${col}, ${row}`,
  names,
  labels: {
    widthTotal: (v: string) => `W total ${v}`,
    heightTotal: (v: string) => `H total ${v}`,
    moduleSample: '1x × 1x = module',
    asc: 'Asc',
    desc: 'Desc',
    body: 'Body',
    symmetry: 'sym',
    family: (code: string, label: string, count: number, kind: 'width' | 'gap') => `${code} = ${label} (${count} ${kind === 'gap' ? 'gaps' : 'widths'})`,
  },
}
