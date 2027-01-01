/**
 * The performance targets (25.7), as data.
 *
 * #143 asks for explicit per-domain document sizes and per-interaction latency
 * budgets — *"not 'should be fast'"* — written down and referenced by each
 * environment's hardening subphase. They are here rather than only in the
 * document so that a benchmark can assert against them, and so that "we met
 * the target" is a test result rather than an opinion.
 *
 * The numbers are **commitments, not measurements**. Nothing has been measured
 * against them yet because no engine exists; that is the point of settling
 * them before the engines are written rather than after. Each one is the size
 * at which the corresponding professional tool is still usable, which is the
 * only defensible way to pick them — a target chosen from what the first
 * prototype happens to manage is a target that ratifies whatever was built.
 *
 * Latency budgets follow the same rule and are stated as the 95th percentile,
 * because a median frame time hides exactly the stalls people notice.
 */

export type CreativeDomainId = 'vector' | 'raster' | 'layout' | 'time'

export interface ScaleTarget {
  domain: CreativeDomainId
  /** What is being counted, in a form a benchmark can build. */
  metricKey: string
  target: number
  /** One line on why this number and not another. */
  rationale: string
}

export const SCALE_TARGETS: readonly ScaleTarget[] = [
  {
    domain: 'vector',
    metricKey: 'paths',
    target: 50_000,
    rationale:
      'a detailed map or a full icon library; the size at which a DOM or SVG ' +
      'renderer stops being viable, which is why the floor is a GPU one',
  },
  {
    domain: 'raster',
    metricKey: 'megapixelsTimesLayers',
    target: 8000 * 8000 * 24,
    rationale:
      'an 8000x8000 composite with 24 layers: a poster at 300dpi with a normal ' +
      'retouching stack, and the point at which tiling and eviction stop being optional',
  },
  {
    domain: 'layout',
    metricKey: 'pagesWithLinkedContent',
    target: 500,
    rationale:
      'a book, with linked images on most spreads; the size at which page ' +
      'virtualisation and a linked-source cache have to already exist',
  },
  {
    domain: 'time',
    metricKey: 'hdTrackSeconds',
    target: 8 * 60 * 8,
    rationale:
      'eight HD tracks over eight minutes; proxies and a frame cache are the ' +
      'only way this plays back, so they are architecture rather than optimisation',
  },
]

export interface LatencyBudget {
  id: string
  labelKey: string
  /** 95th-percentile milliseconds. */
  p95Ms: number
  rationale: string
}

export const LATENCY_BUDGETS: readonly LatencyBudget[] = [
  {
    id: 'pan-zoom',
    labelKey: 'creative.shell.canvas',
    p95Ms: 16,
    rationale: 'one frame at 60Hz: below this the view tracks the pointer, above it, it drags',
  },
  {
    id: 'pointer-to-mark',
    labelKey: 'creative.tool.select',
    p95Ms: 30,
    rationale:
      'the delay at which a drawn stroke stops feeling attached to the stylus; ' +
      'measured from pointer event to the mark being on screen',
  },
  {
    id: 'selection',
    labelKey: 'creative.tool.select',
    p95Ms: 50,
    rationale: 'a click that takes longer than this reads as a click that was missed',
  },
  {
    id: 'tool-switch',
    labelKey: 'creative.shell.toolRail',
    p95Ms: 100,
    rationale: 'the point at which a person presses the key again',
  },
  {
    id: 'document-open',
    labelKey: 'creative.status.persistence',
    p95Ms: 2000,
    rationale:
      'first meaningful paint of a document at its domain target; beyond this a ' +
      'progress indicator is required rather than optional',
  },
  {
    id: 'mode-switch',
    labelKey: 'creative.workspace.label',
    p95Ms: 400,
    rationale:
      'switching environments with both documents retained; the promise in #98 is ' +
      'that state survives, and a switch this slow makes people stop switching',
  },
]

export function scaleTarget(domain: CreativeDomainId): ScaleTarget | undefined {
  return SCALE_TARGETS.find((t) => t.domain === domain)
}

export function latencyBudget(id: string): LatencyBudget | undefined {
  return LATENCY_BUDGETS.find((b) => b.id === id)
}

/**
 * A measured sample against its budget. `over` is what a benchmark reports and
 * what a hardening subphase is held to — a number, not a verdict, so a
 * regression is visible before it is a failure.
 */
export interface BudgetCheck {
  id: string
  p95Ms: number
  budgetMs: number
  over: boolean
}

export function checkBudget(id: string, samples: readonly number[]): BudgetCheck | null {
  const budget = latencyBudget(id)
  if (!budget || !samples.length) return null
  const sorted = [...samples].sort((a, b) => a - b)
  // nearest-rank p95: with 20 samples the 19th is the answer, and no
  // interpolation invents a value that was never measured
  const index = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)
  const p95 = sorted[index]
  return { id, p95Ms: p95, budgetMs: budget.p95Ms, over: p95 > budget.p95Ms }
}
