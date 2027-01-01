import { formatQuarterX, type ConstructionModel, type ConstructionShow, type QuoteMode } from './analyze.js'
import { clipLineToRect, lineEndpoints, type Pt } from './geom.js'
import { gridSquares, type ConstructionGrid } from './grid.js'
import type { Bounds } from './items.js'

/**
 * The construction board (26.17) — Logo Construction's `lc-draw.jsx`, as a
 * description rather than as DOM calls: which sublayers, and in them which
 * lines, circles, ellipses, rectangles and labels, in which of the three
 * construction colours, how wide, how opaque, how dashed.
 *
 * The plugin was the only module that wrote to Illustrator; here nothing
 * writes — an environment turns the description into its own objects
 * (Trace: `editor/construction.ts`), in one step. Coordinates are the
 * engine's, y up; sizes are the document's units; opacity is 0 – 100 as the
 * plugin's panel set it. The layout is the plugin's to the number: the lanes
 * it reserved so the x-unit ruler, the total height, the body metrics and the
 * width brackets never collide, and the sparse "Essential" choices.
 *
 * Words are the environment's (`ConstructionWords`), so the board is labelled
 * in the reader's language; numbers in x units (`2x`, `27 1/2x`) and ratios
 * (`1 : φ`) are notation and stay as they are.
 */

/** Which construction colour: primary (the structure), secondary (the grid), accent (curves). */
export type Ink = 'primary' | 'secondary' | 'accent'

export interface StrokeLook {
  ink: Ink
  width: number
  /** 0 – 100. */
  opacity: number
  dash: number[] | null
}

/** What a drawn shape is, for its name in the layers list. */
export type ShapeRole =
  | 'axis'
  | 'gridLine'
  | 'diagonal'
  | 'circle'
  | 'centre'
  | 'ellipse'
  | 'keyPoint'
  | 'tangent'
  | 'handle'
  | 'ruler'
  | 'tick'
  | 'moduleSquare'
  | 'sample'
  | 'dimension'
  | 'box'
  | 'cell'

export type DrawShape =
  | { kind: 'line'; role: ShapeRole; a: Pt; b: Pt; look: StrokeLook }
  | { kind: 'circle'; role: ShapeRole; cx: number; cy: number; r: number; look: StrokeLook }
  | { kind: 'ellipse'; role: ShapeRole; cx: number; cy: number; rx: number; ry: number; rotation: number; look: StrokeLook }
  /** Illustrator's rectangle: its top edge (y up), its left edge, its size. */
  | { kind: 'rect'; role: ShapeRole; top: number; left: number; width: number; height: number; look: StrokeLook; name?: string }
  /** Point text centred on `x`, its baseline at `y`. */
  | { kind: 'label'; text: string; x: number; y: number; size: number; ink: Ink }
  | { kind: 'group'; name: string; opacity: number; children: DrawShape[] }

export type SublayerId = 'handles' | 'reference' | 'secondary' | 'primary' | 'diagonals' | 'circles' | 'ellipses' | 'points' | 'module' | 'notes'

export interface DrawLayer {
  id: SublayerId
  /** The reference sublayer's name depends on what it holds. */
  name: string
  shapes: DrawShape[]
}

export interface DrawStats {
  vPrimary: number
  vSecondary: number
  hPrimary: number
  hSecondary: number
  diagonals: number
  circles: number
  ellipses: number
  tangents: number
  keyPoints: number
  proportions: number
  moduleSize: number
  moduleTicks: number
  moduleWidthLabel: string
  moduleCompact: boolean
  spacingLabels: number
  gridCols: number
  gridRows: number
  symmetry: 'both' | 'vertical' | 'horizontal' | 'none'
}

export interface ConstructionDrawing {
  /** Bottom first: the order they were created in, the order they stack in. */
  layers: DrawLayer[]
  stats: DrawStats
}

export interface ConstructionStyle {
  strokeWidth: number
  /** 10 – 100. */
  opacity: number
  dashedSecondary: boolean
  colorPrimary: string
  colorSecondary: string
  colorAccent: string
}

export interface DrawSettings {
  show: Pick<ConstructionShow, 'handles' | 'bbox'>
  style: ConstructionStyle
  quoteMode?: QuoteMode
}

export interface ConstructionWords {
  layers: {
    root: string
    handles: string
    squares: (cols: number, rows: number) => string
    boundary: string
    secondary: string
    primary: string
    diagonals: string
    circles: string
    ellipses: string
    points: string
    module: string
    notes: string
  }
  /** The square grid's group, its rows and its cells, as named in the layers list. */
  cells: (cols: number, rows: number) => string
  row: (n: number) => string
  cell: (col: number, row: number) => string
  /** The names of drawn shapes, by role. */
  names: Record<ShapeRole, string>
  labels: {
    widthTotal: (value: string) => string
    heightTotal: (value: string) => string
    moduleSample: string
    asc: string
    desc: string
    body: string
    symmetry: string
    family: (code: string, label: string, count: number, kind: 'width' | 'gap') => string
  }
}

/**
 * The square grid as the plugin drew it: the cells opaque inside one group,
 * the opacity once on the group so shared edges do not darken, a group per
 * row — 64 × 64 is 4,096 real squares.
 */
export function squareGridShapes(grid: ConstructionGrid, words: ConstructionWords, look: StrokeLook): DrawShape {
  const { squares } = gridSquares(grid)
  const rows: DrawShape[] = []
  for (let row = 0; row < grid.rows; row++) {
    const dy = -row * grid.step
    const cells: DrawShape[] = squares.map((sq, col) => ({
      kind: 'rect' as const,
      role: 'cell' as const,
      top: sq[0][1] + dy,
      left: sq[0][0],
      width: grid.step,
      height: grid.step,
      look: { ...look, opacity: 100 },
      name: words.cell(col + 1, row + 1),
    }))
    rows.push({ kind: 'group', name: words.row(row + 1), opacity: 100, children: cells })
  }
  return { kind: 'group', name: words.cells(grid.cols, grid.rows), opacity: look.opacity, children: rows }
}

/** The board for a model: Logo Construction's `render`, as data. */
export function constructionDrawing(model: ConstructionModel, cfg: DrawSettings, words: ConstructionWords): ConstructionDrawing {
  const b = model.bounds
  const ext = model.ext
  const sw = cfg.style.strokeWidth
  const op = cfg.style.opacity
  const dashSecondary = cfg.style.dashedSecondary ? [4, 2] : null
  const look = (ink: Ink, width: number, opacity: number, dash: number[] | null = null): StrokeLook => ({ ink, width, opacity, dash })

  const stats: DrawStats = {
    vPrimary: 0,
    vSecondary: 0,
    hPrimary: 0,
    hSecondary: 0,
    diagonals: 0,
    circles: 0,
    ellipses: 0,
    tangents: 0,
    keyPoints: 0,
    proportions: 0,
    moduleSize: 0,
    moduleTicks: 0,
    moduleWidthLabel: '',
    moduleCompact: false,
    spacingLabels: 0,
    gridCols: 0,
    gridRows: 0,
    symmetry: model.symmetry.v && model.symmetry.h ? 'both' : model.symmetry.v ? 'vertical' : model.symmetry.h ? 'horizontal' : 'none',
  }

  // sublayers, created bottom up so the stack reads: annotations, key points,
  // circles, diagonals, primary, secondary, handles
  const layers: DrawLayer[] = []
  const sub = (id: SublayerId, name: string): DrawLayer => {
    const layer: DrawLayer = { id, name, shapes: [] }
    layers.push(layer)
    return layer
  }
  const lyHandles = cfg.show.handles ? sub('handles', words.layers.handles) : null
  const referenceName = model.constructionSquares ? words.layers.squares(model.constructionSquares.cols, model.constructionSquares.rows) : words.layers.boundary
  const lyReference = model.constructionGrid || model.constructionSquares ? sub('reference', referenceName) : null
  const lySecondary = sub('secondary', words.layers.secondary)
  const lyPrimary = sub('primary', words.layers.primary)
  const lyDiagonals = model.diagonals.length > 0 ? sub('diagonals', words.layers.diagonals) : null
  const lyCircles = model.circles.length > 0 ? sub('circles', words.layers.circles) : null
  const lyEllipses = model.ellipses.length > 0 ? sub('ellipses', words.layers.ellipses) : null
  const lyPoints = model.keyPoints.length + model.tangents.length > 0 ? sub('points', words.layers.points) : null
  const hasStrip = (model.module && !model.moduleHidden) || (model.spacing && model.spacing.length > 0)
  const lyModule = hasStrip ? sub('module', words.layers.module) : null
  const lyNotes = sub('notes', words.layers.notes)

  const line = (layer: DrawLayer, role: ShapeRole, a: Pt, c: Pt, l: StrokeLook) => layer.shapes.push({ kind: 'line', role, a, b: c, look: l })
  const rect = (layer: DrawLayer, role: ShapeRole, top: number, left: number, width: number, height: number, l: StrokeLook) =>
    layer.shapes.push({ kind: 'rect', role, top, left, width, height, look: l })
  const circle = (layer: DrawLayer, role: ShapeRole, cx: number, cy: number, r: number, l: StrokeLook) => layer.shapes.push({ kind: 'circle', role, cx, cy, r, look: l })
  const dot = (layer: DrawLayer, role: ShapeRole, x: number, y: number, r: number, ink: Ink, width: number) => circle(layer, role, x, y, r, look(ink, width, 90))
  const cross = (layer: DrawLayer, x: number, y: number, s: number, ink: Ink, width: number, opacity = 90) => {
    line(layer, 'centre', [x - s, y], [x + s, y], look(ink, width, opacity))
    line(layer, 'centre', [x, y - s], [x, y + s], look(ink, width, opacity))
  }
  const label = (layer: DrawLayer, x: number, y: number, text: string, size: number, ink: Ink) => layer.shapes.push({ kind: 'label', text, x, y, size, ink })

  // a grid too fine for its squares: its lines, across the artwork both ways
  if (lyReference && model.constructionGrid) {
    const cg = model.constructionGrid
    const weight = (i: number, n: number) => {
      const major = i === 0 || i === n || i === n / 2
      const quarter = i % 2 === 0
      return look('secondary', sw * (major ? 1.0 : quarter ? 0.72 : 0.45), Math.min(major ? 65 : quarter ? 48 : 30, op * (major ? 0.9 : quarter ? 0.65 : 0.42)))
    }
    for (let i = 0; i <= cg.cols; i++) {
      const x = cg.x0 + i * cg.step
      line(lyReference, 'gridLine', [x, cg.y0], [x, cg.y1], weight(i, cg.cols))
    }
    for (let i = 0; i <= cg.rows; i++) {
      const y = cg.y0 + i * cg.step
      line(lyReference, 'gridLine', [cg.x0, y], [cg.x1, y], weight(i, cg.rows))
    }
    stats.gridCols = cg.cols
    stats.gridRows = cg.rows
  }
  if (lyReference && model.constructionSquares) {
    const gs = model.constructionSquares
    lyReference.shapes.push(squareGridShapes(gs, words, look('secondary', sw, op)))
    stats.gridCols = gs.cols
    stats.gridRows = gs.rows
  }

  // axes stay close to the mark: long overshoots make distinct systems read as one grid
  const primaryExt = ext * 0.42
  const secondaryExt = ext * 0.24
  for (const l of model.vLines.primary) {
    line(lyPrimary, 'axis', [l.val, b[1] + primaryExt], [l.val, b[3] - primaryExt], look('primary', sw, op))
    stats.vPrimary++
  }
  for (const l of model.hLines.primary) {
    line(lyPrimary, 'axis', [b[0] - primaryExt, l.val], [b[2] + primaryExt, l.val], look('primary', sw, op))
    stats.hPrimary++
  }
  for (const l of model.vLines.secondary) {
    line(lySecondary, 'axis', [l.val, b[1] + secondaryExt], [l.val, b[3] - secondaryExt], look('secondary', sw * 0.65, op * 0.52, dashSecondary))
    stats.vSecondary++
  }
  for (const l of model.hLines.secondary) {
    line(lySecondary, 'axis', [b[0] - secondaryExt, l.val], [b[2] + secondaryExt, l.val], look('secondary', sw * 0.65, op * 0.52, dashSecondary))
    stats.hSecondary++
  }

  if (lyDiagonals) {
    for (const dg of model.diagonals) {
      const localExt = model.diagonalClip ? model.diagonalClip.step * (dg.role === 'secondary' ? 0.45 : 0.2) : ext * 0.15
      const ep = model.diagonalClip && dg.drawMode === 'full' ? clipLineToRect(dg, model.diagonalClip) : lineEndpoints(dg, localExt)
      if (!ep) continue
      const width = dg.role === 'primary' ? sw : dg.role === 'secondary' ? sw * 0.72 : sw * 0.5
      const opacity = dg.role === 'primary' ? op : dg.role === 'secondary' ? op * 0.72 : op * 0.45
      const dash = dg.role === 'primary' ? [6, 3] : dg.role === 'secondary' ? [4, 3] : [2, 3]
      line(lyDiagonals, 'diagonal', ep[0], ep[1], look('primary', width, opacity, dash))
      stats.diagonals++
    }
  }

  // circles, arcs and ellipses, each with its centre marked
  const mk = Math.max(1.5, Math.min(6, model.diag * 0.008))
  if (lyCircles) {
    for (const c of model.circles) {
      const width = c.priority === 'primary' ? sw : c.priority === 'secondary' ? sw * 0.75 : sw * 0.55
      const opacity = c.priority === 'primary' ? Math.min(100, op + 10) : c.priority === 'secondary' ? op * 0.75 : op * 0.48
      circle(lyCircles, 'circle', c.cx, c.cy, c.r, look('accent', width, opacity, c.priority === 'local' ? [2, 2] : null))
      if (c.priority !== 'local') cross(lyCircles, c.cx, c.cy, mk, 'accent', width * 0.75, opacity)
      stats.circles++
    }
  }
  if (lyEllipses) {
    for (const el of model.ellipses) {
      lyEllipses.shapes.push({ kind: 'ellipse', role: 'ellipse', cx: el.cx, cy: el.cy, rx: el.rx, ry: el.ry, rotation: el.rotation || 0, look: look('accent', sw, op) })
      cross(lyEllipses, el.cx, el.cy, mk, 'accent', sw * 0.75, op)
      stats.ellipses++
    }
  }

  // a copy's radii, in squares of its grid, under the centre of each circle
  if (model.radii) {
    const size = Math.max(5, Math.min(11, model.diag * 0.016))
    for (const r of model.radii) label(lyNotes, r.at[0], r.at[1] - mk - size * 1.1, r.text, size, 'accent')
  }

  if (lyPoints) {
    const kr = Math.max(1.2, Math.min(5, model.diag * 0.006))
    for (const p of model.keyPoints) {
      dot(lyPoints, 'keyPoint', p[0], p[1], kr, 'primary', sw * 0.75)
      stats.keyPoints++
    }
    for (const t of model.tangents) {
      dot(lyPoints, 'tangent', t.x, t.y, kr * 0.8, 'accent', sw * 0.75)
      stats.tangents++
    }
  }

  // Bézier handles: off by default, a visual debugging aid
  if (lyHandles && model.handles) {
    for (const hp of model.handles) {
      line(lyHandles, 'handle', hp.a, hp.h, look('secondary', sw * 0.5, 45))
      dot(lyHandles, 'handle', hp.h[0], hp.h[1], sw * 1.5, 'secondary', sw * 0.4)
    }
  }

  // the x-unit rulers: across the top of the mark and down its left, leaving
  // the space beneath it for a few local dimensions
  const cells = model.constructionSquares ?? model.constructionGrid
  // on a copy they stand on its grid, which may reach past the mark: a ruler counts the squares beside it
  const f: Bounds = cells ? [Math.min(b[0], cells.x0), Math.max(b[1], cells.y1), Math.max(b[2], cells.x1), Math.min(b[3], cells.y0)] : b
  let rulerX: number | undefined
  if (lyModule) {
    const fsM = Math.max(6, Math.min(12, model.diag * 0.018))
    if (model.module && !model.moduleHidden) {
      const mod = model.module
      const topOffset = Math.max(fsM * 2.4, ext * 0.48)
      const rulerBaseY = f[1] + topOffset
      const rulerH = mod.compact ? Math.max(7, Math.min(18, model.diag * 0.022)) : mod.size
      const rulerTopY = rulerBaseY + rulerH
      const xEnd = mod.end || mod.origin + mod.ticks * mod.size
      if (mod.compact) {
        // one measured rectangle where 1x squares would be illegible; short
        // ticks keep the cadence without making it a dense grid again
        rect(lyModule, 'ruler', rulerTopY, mod.origin, xEnd - mod.origin, rulerH, look('primary', sw, op))
        const tickStride = Math.max(1, Math.ceil(mod.ticks / 34))
        for (let i = 0; i <= mod.ticks; i += tickStride) {
          const tx = mod.origin + i * mod.size
          const major = i === 0 || i >= mod.ticks || i % (tickStride * 5) === 0
          line(lyModule, 'tick', [tx, rulerTopY], [tx, rulerTopY - rulerH * (major ? 1 : 0.62)], look('primary', sw * (major ? 0.9 : 0.65), op * (major ? 0.95 : 0.72)))
        }
        line(lyModule, 'tick', [xEnd, rulerTopY], [xEnd, rulerBaseY], look('primary', sw * 0.9, op * 0.95))
      } else {
        // every readable unit its own square
        for (let i = 0; i < mod.ticks; i++) rect(lyModule, 'moduleSquare', rulerTopY, mod.origin + i * mod.size, mod.size, mod.size, look('primary', sw * 0.8, op * 0.9))
        if (mod.remainder > 0.01) {
          const start = mod.origin + mod.ticks * mod.size
          rect(lyModule, 'moduleSquare', rulerTopY, start, xEnd - start, mod.size, look('secondary', sw * 0.7, op * 0.68, [2, 2]))
        }
      }

      // the module itself, a real 1x by 1x square, on its own lane above, captioned once
      const sampleGap = fsM * 3.4
      const sampleTop = rulerTopY + sampleGap + mod.size
      rect(lyModule, 'sample', sampleTop, mod.origin, mod.size, mod.size, look('accent', sw * 1.15, Math.min(100, op + 10)))
      const sampleLegend = words.labels.moduleSample
      const sampleLegendHalf = sampleLegend.length * fsM * 0.27
      label(lyModule, mod.origin + mod.size + fsM * 0.9 + sampleLegendHalf, sampleTop - mod.size / 2 + fsM * 0.35, sampleLegend, fsM * 0.9, 'accent')

      // the overall width above the ruler: one dominant annotation
      label(lyModule, (mod.origin + xEnd) / 2, rulerTopY + fsM * 1.45, words.labels.widthTotal(mod.widthLabel || formatQuarterX(mod.widthUnits || mod.ticks)), fsM * 1.15, 'primary')

      // the overall height at the left, in the same unit
      const heightInX = (b[1] - b[3]) / mod.size
      const leftOffset = Math.max(fsM * 4.4, ext * 0.48)
      const rx = f[0] - leftOffset
      rulerX = rx
      const heightTicks = Math.floor((f[1] - f[3]) / mod.size + 0.001)
      const heightStride = Math.max(1, Math.ceil(heightTicks / 24))
      line(lyModule, 'ruler', [rx, f[3]], [rx, f[1]], look('primary', sw, op))
      for (let i = 0; i <= heightTicks; i += heightStride) {
        const ty = f[3] + i * mod.size
        if (ty > f[1]) break
        const major = i === 0 || i % (heightStride * 5) === 0
        line(lyModule, 'tick', [rx, ty], [rx + rulerH * (major ? 1 : 0.62), ty], look('primary', sw * (major ? 0.9 : 0.65), op * (major ? 0.95 : 0.72)))
      }
      line(lyModule, 'tick', [rx, f[1]], [rx + rulerH, f[1]], look('primary', sw * 0.9, op * 0.95))
      const verticalMetrics = model.verticalMetrics || []
      const totalMetric = verticalMetrics.filter((v) => v.kind === 'total').pop() ?? null
      // the total heads the ruler, clear of the body metrics in its middle
      label(lyModule, rx, f[1] + fsM * 2.15, words.labels.heightTotal(totalMetric ? totalMetric.label : formatQuarterX(heightInX)), fsM * 1.05, 'primary')
      const lanes: number[][] = [[], []]
      const claimLane = (centerY: number, textSize: number) => {
        const halfH = textSize * 0.68
        for (let laneIndex = 0; laneIndex < lanes.length; laneIndex++) {
          const occupied = lanes[laneIndex]
          if (occupied.every((o) => Math.abs(centerY - o) >= halfH * 2 + fsM * 0.35)) {
            occupied.push(centerY)
            return laneIndex
          }
        }
        return -1
      }
      for (const vm of verticalMetrics) {
        if (vm.kind === 'total') continue
        line(lyModule, 'dimension', [rx, vm.from], [rx + rulerH, vm.from], look('secondary', sw * 0.65, op * 0.68))
        line(lyModule, 'dimension', [rx, vm.to], [rx + rulerH, vm.to], look('secondary', sw * 0.65, op * 0.68))
        const textSize = fsM * 0.82
        const centerY = (vm.from + vm.to) / 2
        let lane = claimLane(centerY, textSize)
        // Essential stays sparse; Detailed may use a third column for dense marks
        if (lane < 0 && cfg.quoteMode === 'detailed') lane = 2
        if (lane >= 0) {
          const name = vm.kind === 'asc' ? words.labels.asc : vm.kind === 'desc' ? words.labels.desc : words.labels.body
          label(lyModule, rx - fsM * (2.8 + lane * 4.6), centerY, `${name} ${vm.label}`, textSize, 'secondary')
        }
      }

      stats.moduleTicks = mod.ticks
      stats.moduleWidthLabel = mod.widthLabel || formatQuarterX(mod.widthUnits || mod.ticks)
      stats.moduleSize = Math.round(mod.size * 10) / 10
      stats.moduleCompact = !!mod.compact
    }
    if (model.spacing && model.spacing.length > 0) {
      // widths and gaps on rows of their own; named families keep repeated
      // brackets meaningful while a legend gives the value once
      const rowStep = Math.max(fsM * 2.1, ext * 0.17)
      const yWidth = f[3] - rowStep
      const yGap = f[3] - rowStep * 2.15
      const tick2 = Math.max(1.5, Math.min(6, model.diag * 0.008))
      const usedWidth: [number, number][] = []
      const usedGap: [number, number][] = []
      const familySeen = new Set<string>()
      const familyLegend: string[] = []
      const canPlaceLabel = (used: [number, number][], center: number, text: string) => {
        const halfW = Math.max(fsM, text.length * fsM * 0.31)
        const left = center - halfW
        const right = center + halfW
        for (const u of used) if (left < u[1] + fsM * 0.5 && right > u[0] - fsM * 0.5) return false
        used.push([left, right])
        return true
      }
      for (const spn of model.spacing) {
        const ySp = spn.kind === 'gap' ? yGap : yWidth
        const text = spn.displayLabel || spn.label
        const centerX = (spn.from + spn.to) / 2
        // no orphan bracket: a quote that cannot be placed clear of the others is withheld whole
        if (!canPlaceLabel(spn.kind === 'gap' ? usedGap : usedWidth, centerX, text)) continue
        const opacity = spn.ambiguous ? op * 0.45 : op * 0.72
        line(lyModule, 'dimension', [spn.from, ySp], [spn.to, ySp], look('secondary', sw * 0.6, opacity, spn.ambiguous ? [2, 2] : null))
        line(lyModule, 'dimension', [spn.from, ySp - tick2], [spn.from, ySp + tick2], look('secondary', sw * 0.6, opacity))
        line(lyModule, 'dimension', [spn.to, ySp - tick2], [spn.to, ySp + tick2], look('secondary', sw * 0.6, opacity))
        label(lyModule, centerX, ySp + tick2 + 1, text, fsM, spn.ambiguous ? 'secondary' : 'primary')
        stats.spacingLabels++
        if (spn.familyCode && !familySeen.has(spn.familyCode)) {
          familySeen.add(spn.familyCode)
          familyLegend.push(words.labels.family(spn.familyCode, spn.label, spn.count ?? 0, spn.kind))
        }
      }
      if (familyLegend.length > 0) label(lyModule, (f[0] + f[2]) / 2, f[3] - rowStep * 3.15, familyLegend.join('  |  '), fsM * 0.88, 'primary')
    }
  }

  // the bounding box, the centre axes, symmetry and proportions
  const [cx, cy] = model.center
  if (cfg.show.bbox) {
    rect(lyNotes, 'box', b[1], b[0], b[2] - b[0], b[1] - b[3], look('secondary', sw * 0.75, op * 0.8, [2, 2]))
    const symV = model.symmetry.v
    const symH = model.symmetry.h
    line(lyNotes, 'axis', [cx, b[1] + ext], [cx, b[3] - ext], look(symV ? 'accent' : 'primary', sw, symV ? Math.min(100, op + 20) : op, [10, 3, 2, 3]))
    line(lyNotes, 'axis', [b[0] - ext, cy], [b[2] + ext, cy], look(symH ? 'accent' : 'primary', sw, symH ? Math.min(100, op + 20) : op, [10, 3, 2, 3]))
    const fs = Math.max(6, Math.min(14, model.diag * 0.02))
    if (symV) label(lyNotes, cx, b[1] + ext + fs * 0.5, words.labels.symmetry, fs, 'accent')
    if (symH) label(lyNotes, b[2] + ext + fs, cy, words.labels.symmetry, fs, 'accent')
  }

  if (model.proportions.length > 0) {
    const fs2 = Math.max(6, Math.min(14, model.diag * 0.02))
    const off = model.spacing && model.spacing.length > 0 ? Math.max(ext * 1.25, fs2 * 8) : ext * 0.72
    const tick = Math.max(2, Math.min(8, model.diag * 0.01))
    let xRatioIndex = 0
    let yRatioIndex = 0
    const dim = look('secondary', sw * 0.75, op)
    for (const pr of model.proportions) {
      if (pr.axis === 'x') {
        if (cfg.quoteMode !== 'detailed' && xRatioIndex >= 1) continue
        const y0 = Math.min(pr.edge, f[3]) - off - xRatioIndex * (fs2 + tick * 2)
        line(lyNotes, 'dimension', [pr.aFrom, y0], [pr.bTo, y0], dim)
        line(lyNotes, 'dimension', [pr.aFrom, y0 - tick], [pr.aFrom, y0 + tick], dim)
        line(lyNotes, 'dimension', [pr.aTo, y0 - tick], [pr.aTo, y0 + tick], dim)
        line(lyNotes, 'dimension', [pr.bTo, y0 - tick], [pr.bTo, y0 + tick], dim)
        label(lyNotes, (pr.aFrom + pr.bTo) / 2, y0 - tick - fs2, pr.label, fs2, 'secondary')
        xRatioIndex++
      } else {
        if (cfg.quoteMode !== 'detailed' && yRatioIndex >= 1) continue
        // the height ruler already says the essential vertical proportions:
        // Essential leaves the ratio out, Detailed moves it to an outer lane
        if (cfg.quoteMode !== 'detailed' && model.module && !model.moduleHidden) continue
        let x0 = Math.min(pr.edge, f[0]) - off - yRatioIndex * (fs2 + tick * 2)
        if (model.module && !model.moduleHidden && rulerX !== undefined) x0 = Math.min(x0, rulerX - fs2 * 10 - yRatioIndex * (fs2 + tick * 2))
        line(lyNotes, 'dimension', [x0, pr.aFrom], [x0, pr.bTo], dim)
        line(lyNotes, 'dimension', [x0 - tick, pr.aFrom], [x0 + tick, pr.aFrom], dim)
        line(lyNotes, 'dimension', [x0 - tick, pr.aTo], [x0 + tick, pr.aTo], dim)
        line(lyNotes, 'dimension', [x0 - tick, pr.bTo], [x0 + tick, pr.bTo], dim)
        label(lyNotes, x0, (pr.aFrom + pr.bTo) / 2, pr.label, fs2, 'secondary')
        yRatioIndex++
      }
      stats.proportions++
    }
  }

  return { layers, stats }
}
