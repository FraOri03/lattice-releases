import type { CreativeColor } from '../../../services/color'
import { PROCESS_INKS, REGISTRATION, type Ink } from '../../../services/separations'
import { bool, isObj, num, obj, oneOf, readSides, str, type Raw } from './reading'
import type { FolioFrame, FolioPayload, PageSides } from './types'
import { isFrame } from './types'

/**
 * How a publication is printed (29.12): its inks, how much of them the paper
 * takes, the marks round the page, what happens to transparency, and what is
 * looked for before it goes. Part of the document, because a printer's answer to
 * each is part of the job and not of the machine it was laid out on.
 *
 * ## Trapping is the printer's
 *
 * Lattice makes no traps. Neighbouring inks are written edge to edge, and the
 * file says it is not trapped, so the RIP that knows the press and its
 * registration spreads them. The panel says so too: a trap made here and again
 * there is worse than none.
 */

export interface InkRule {
  /** Printed with this other ink instead: two names for one ink become one plate. */
  alias: string | null
  /** Built of the four process inks instead of having a plate. */
  process: boolean
  /** How much of what is under it it hides, 0–1. */
  solidity: number
}

export const NO_RULE: InkRule = { alias: null, process: false, solidity: 0 }

export interface PrintMarks {
  crop: boolean
  registration: boolean
  bars: boolean
  info: boolean
  weight: number
  /** From the trim to where a mark starts; never inside the bleed. */
  offset: number
  /** The bleed printed; `null`: the document's. */
  bleed: PageSides | null
  slug: boolean
}

export interface Flattener {
  /** `live` keeps transparency for the printer's RIP (PDF/X-4); `flat` resolves it here (PDF/X-1a, X-3). */
  mode: 'live' | 'flat'
  /** Pixels an inch where text or lines are drawn into a flattened area. */
  linePpi: number
  /** And where it holds only pictures, shadows and tints. */
  tonePpi: number
  outlineText: boolean
  outlineStrokes: boolean
}

export type FlattenerPreset = 'live' | 'high' | 'medium' | 'low'
export const FLATTENER_PRESETS: Readonly<Record<FlattenerPreset, Flattener>> = {
  live: { mode: 'live', linePpi: 1200, tonePpi: 300, outlineText: false, outlineStrokes: false },
  high: { mode: 'flat', linePpi: 1200, tonePpi: 300, outlineText: false, outlineStrokes: false },
  medium: { mode: 'flat', linePpi: 600, tonePpi: 300, outlineText: false, outlineStrokes: false },
  low: { mode: 'flat', linePpi: 300, tonePpi: 150, outlineText: false, outlineStrokes: false },
}

export const presetOf = (f: Flattener): FlattenerPreset | null => (Object.keys(FLATTENER_PRESETS) as FlattenerPreset[]).find((k) => JSON.stringify(FLATTENER_PRESETS[k]) === JSON.stringify(f)) ?? null

/** What the print profile looks for, beside what is always looked for. */
export const PRINT_CHECKS = ['ink', 'bleed', 'colourPpi', 'monoPpi', 'whiteOverprint', 'hairline', 'rgb', 'spots', 'transparency'] as const
export type PrintCheck = (typeof PRINT_CHECKS)[number]

export interface PrintProfile {
  name: string
  /** Looked for as the work goes on, and not only when asked. */
  live: boolean
  checks: Readonly<Record<PrintCheck, boolean>>
  colourPpi: number
  monoPpi: number
  /** The thinnest line, in points. */
  hairline: number
  /** How many spot inks the job was priced for. */
  spots: number
}

export interface FolioPrint {
  inks: Readonly<Record<string, InkRule>>
  /** The most ink the paper takes, as a fraction: 3 is 300 %. */
  limit: number
  /** Text, lines and fills that are plain black are printed in black ink alone, on top of what is there. */
  pureBlack: boolean
  marks: PrintMarks
  flattener: Flattener
  profile: PrintProfile
}

export const DEFAULT_PRINT: FolioPrint = {
  inks: {},
  limit: 3,
  pureBlack: true,
  marks: { crop: true, registration: true, bars: false, info: true, weight: 0.25, offset: 4 * (72 / 25.4), bleed: null, slug: false },
  flattener: FLATTENER_PRESETS.live,
  profile: {
    name: '',
    live: false,
    checks: { ink: true, bleed: true, colourPpi: true, monoPpi: true, whiteOverprint: true, hairline: true, rgb: false, spots: false, transparency: false },
    colourPpi: 250,
    monoPpi: 800,
    hairline: 0.25,
    spots: 0,
  },
}

/* ------------------------------ reading ------------------------------ */

export function readPrint(v: unknown): FolioPrint {
  const d = DEFAULT_PRINT
  const r = obj(v)
  const m = obj(r.marks)
  const f = obj(r.flattener)
  const p = obj(r.profile)
  const checks = obj(p.checks)
  const inks: Record<string, InkRule> = {}
  for (const [name, rule] of Object.entries(obj(r.inks))) if (isObj(rule)) inks[name] = { alias: str((rule as Raw).alias) || null, process: bool((rule as Raw).process, false), solidity: num((rule as Raw).solidity, 0, 0, 1) }
  return {
    inks,
    limit: num(r.limit, d.limit, 0.5, 8),
    pureBlack: bool(r.pureBlack, d.pureBlack),
    marks: {
      crop: bool(m.crop, d.marks.crop),
      registration: bool(m.registration, d.marks.registration),
      bars: bool(m.bars, d.marks.bars),
      info: bool(m.info, d.marks.info),
      weight: num(m.weight, d.marks.weight, 0.05, 5),
      offset: num(m.offset, d.marks.offset, 0, 144),
      bleed: isObj(m.bleed) ? readSides(m.bleed, { top: 0, inside: 0, bottom: 0, outside: 0 }, 0) : null,
      slug: bool(m.slug, d.marks.slug),
    },
    flattener: {
      mode: oneOf(f.mode, ['live', 'flat'] as const, d.flattener.mode),
      linePpi: num(f.linePpi, d.flattener.linePpi, 72, 2400),
      tonePpi: num(f.tonePpi, d.flattener.tonePpi, 36, 1200),
      outlineText: bool(f.outlineText, false),
      outlineStrokes: bool(f.outlineStrokes, false),
    },
    profile: {
      name: str(p.name),
      live: bool(p.live, false),
      checks: Object.fromEntries(PRINT_CHECKS.map((k) => [k, bool(checks[k], d.profile.checks[k])])) as FolioPrint['profile']['checks'],
      colourPpi: num(p.colourPpi, d.profile.colourPpi, 1, 2400),
      monoPpi: num(p.monoPpi, d.profile.monoPpi, 1, 4800),
      hairline: num(p.hairline, d.profile.hairline, 0, 10),
      spots: Math.round(num(p.spots, d.profile.spots, 0, 32)),
    },
  }
}

/* ------------------------------ inks ------------------------------ */

/** A spot ink the publication names, and what it looks like. */
export interface SpotFound {
  name: string
  appearance: CreativeColor
  /** Where it comes from: colours of the publication's own, artwork placed in it, or both. */
  own: boolean
  placed: boolean
}

/** What an ink looks like when nothing here says: artwork placed names its inks before it is drawn. */
const UNKNOWN: CreativeColor = { space: 'cmyk', components: [0, 0, 0, 0.6], alpha: 1 }

/** Every colour in something stored, however deep: what a colour is does not depend on where it is kept. */
function eachColor(v: unknown, visit: (c: CreativeColor) => void): void {
  if (!v || typeof v !== 'object') return
  if (Array.isArray(v)) {
    if (typeof v[0] !== 'number') for (const x of v) eachColor(x, visit)
    return
  }
  if (Array.isArray((v as CreativeColor).components) && typeof (v as CreativeColor).space === 'string') return visit(v as CreativeColor)
  for (const x of Object.values(v)) if (x && typeof x === 'object') eachColor(x, visit)
}

const COLORS = new WeakMap<object, readonly CreativeColor[]>()
function colorsIn(v: object): readonly CreativeColor[] {
  let made = COLORS.get(v)
  if (!made) {
    const list: CreativeColor[] = []
    eachColor(v, (c) => list.push(c))
    COLORS.set(v, (made = list))
  }
  return made
}

/** The colours a publication uses: of its frames, its texts, its styles. */
export function* colorsOf(p: FolioPayload): Generator<CreativeColor> {
  for (const o of Object.values(p.tree.objects)) if (o.domain.type === 'folio.frame') yield* colorsIn(o.domain)
  for (const s of Object.values(p.stories)) {
    yield* colorsIn(s.content)
    if (s.table) yield* colorsIn(s.table)
  }
  for (const list of [p.styles, p.objectStyles, p.tableStyles, p.cellStyles]) yield* colorsIn(list)
}

/** The spot inks a publication names, in the order they are met; `known` is what artwork placed in it said its inks look like. */
export function spotsOf(p: FolioPayload, known: ReadonlyMap<string, CreativeColor> = new Map()): SpotFound[] {
  const out = new Map<string, SpotFound>()
  for (const { spot } of colorsOf(p)) {
    if (!spot || spot.name === REGISTRATION || out.has(spot.name)) continue
    out.set(spot.name, { name: spot.name, appearance: spot.alternate, own: true, placed: false })
  }
  for (const o of Object.values(p.tree.objects) as FolioFrame[]) {
    const source = isFrame(o) ? o.domain.image?.source : undefined
    if (source?.kind !== 'document') continue
    for (const name of source.spots) {
      const have = out.get(name)
      out.set(name, have ? { ...have, placed: true } : { name, appearance: known.get(name) ?? UNKNOWN, own: false, placed: true })
    }
  }
  return [...out.values()]
}

/** What the ink manager makes of the inks named: the plates printed, and which each name goes on. */
export interface InkPlan {
  inks: readonly Ink[]
  /** The plate a named ink is printed on, or `null` when it is built of the process inks. */
  plate(name: string): string | null
  key: string
}

export function inkPlan(print: FolioPrint, spots: readonly SpotFound[]): InkPlan {
  const byName = new Map(spots.map((s) => [s.name, s]))
  const goes = new Map<string, string | null>()
  const plate = (name: string): string | null => {
    const have = goes.get(name)
    if (have !== undefined) return have
    let at = name
    // through one alias after another, and out of a ring of them
    for (const seen = new Set([name]); ; seen.add(at)) {
      const next = print.inks[at]?.alias
      if (!next || seen.has(next) || !(byName.has(next) || PROCESS_INKS.some((i) => i.name === next))) break
      at = next
    }
    const out = print.inks[at]?.process ? null : at
    goes.set(name, out)
    return out
  }
  const inks: Ink[] = [...PROCESS_INKS]
  for (const s of spots) {
    const at = plate(s.name)
    if (at === null || inks.some((i) => i.name === at)) continue
    inks.push({ name: at, kind: 'spot', appearance: byName.get(at)!.appearance, solidity: print.inks[at]?.solidity ?? 0 })
  }
  return { inks, plate, key: JSON.stringify([print.inks, print.pureBlack, spots.map((s) => [s.name, s.appearance])]) }
}

/** The bleed a page is printed with. */
export const printBleed = (p: FolioPayload): PageSides => p.print.marks.bleed ?? p.setup.bleed
