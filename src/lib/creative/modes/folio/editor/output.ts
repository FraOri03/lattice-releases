import { fillColors } from '../model/gradient'
import type { Rect } from '../../../object/bounds'
import type { Bleed } from '../../../services/bleed'
import { convert } from '../../../services/color'
import { engineFor, iccProfiles, type ColorEngine, type DocumentColor } from '../../../services/colorManagement'
import { creativeImages } from '../../../services/images'
import { printMarks, type PrintMarkSet } from '../../../services/printMarks'
import { coverageStats, totalInk, type CoverageStats } from '../../../services/separations'
import type { DisplayNode } from '../../trace/render/displayList'
import type { SeparationResult } from '../../trace/render/separations'
import { displayResolver } from '../../trace/render/paint'
import { colorsOf, inkPlan, NO_RULE, printBleed, spotsOf, type FolioPrint, type InkPlan, type InkRule, type PrintMarks, type SpotFound } from '../model/print'
import { sidesFor, type PlacedPage } from '../model/spreads'
import { isFrame, type FolioPayload, type FrameDomain, type FrameImage } from '../model/types'
import { pageFlatAreas, separatePage, type PlateRequest } from '../render/plates'
import { isPlainBlack, itemNodes, type FlatArea } from '../render/printList'
import type { FolioEditor } from './editor'
import { setFrames } from './frames'
import { printColour } from './placedPlates'

/** Looking at a publication as it prints, and setting how it does (29.12). */

export type OutputMode = 'off' | 'overprint' | 'separations' | 'flattened'

/** How it is looked at: nothing of the document. */
export interface OutputView {
  mode: OutputMode
  /** Plates not shown, by ink. */
  hidden: readonly string[]
  /** One plate alone is shown in grey. */
  grey: boolean
  /** Where there is more ink than the paper takes is hatched. */
  highlight: boolean
  /** The marks are drawn round the page. */
  marks: boolean
}

export const OUTPUT_OFF: OutputView = { mode: 'off', hidden: [], grey: false, highlight: true, marks: false }

export const setOutput = (e: FolioEditor, change: Partial<OutputView>): void => {
  e.output = { ...e.output, ...change }
  e.touch()
}

/* ------------------------------ what a preview needs ------------------------------ */

export const engineOf = (p: Pick<FolioPayload, 'color'>): ColorEngine => engineFor(p.color)
/** The plates can be trusted: there is a profile to convert with. */
export const hasPress = (p: Pick<FolioPayload, 'color'>): boolean => !!p.color.cmyk && iccProfiles.has(p.color.cmyk.id)

export const spots = (e: FolioEditor): SpotFound[] => (e.payload ? spotsOf(e.payload, e.platePictures.known) : [])

const PLANS = new WeakMap<FolioPayload, { version: number; plan: InkPlan }>()
export function planOf(p: FolioPayload, e?: Pick<FolioEditor, 'platePictures'>): InkPlan {
  const version = e?.platePictures.version ?? -1
  const have = PLANS.get(p)
  if (have?.version === version) return have.plan
  const plan = inkPlan(p.print, spotsOf(p, e?.platePictures.known))
  PLANS.set(p, { version, plan })
  return plan
}

export function plateRequest(e: FolioEditor, scale: number, region?: Rect): PlateRequest {
  const p = e.shown!
  const color = printColour(p)
  return { engine: engineOf(p), print: p.print, plan: planOf(p, e), scale, region, pixels: (image: FrameImage) => e.platePictures.get(image, scale, color) }
}

/** What decides how a page prints besides what is on it: when it moves, a page's plates are out of date. */
export const outputKey = (e: FolioEditor): string => {
  const p = e.shown!
  return `${JSON.stringify(p.color)}|${planOf(p, e).key}|${JSON.stringify(p.print.flattener)}|${iccProfiles.version}|${e.platePictures.version}`
}

export const plateSteps = (e: FolioEditor, placed: PlacedPage, scale: number, region?: Rect): Generator<void, SeparationResult> => separatePage(e.layout, placed, plateRequest(e, scale, region))
export function platesOf(e: FolioEditor, placed: PlacedPage, scale: number, region?: Rect): SeparationResult {
  const steps = plateSteps(e, placed, scale, region)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** The bleed of a page as the printed sheet reads it: top, right, bottom, left. */
export function bleedOf(p: FolioPayload, placed: Pick<PlacedPage, 'side'>): Bleed {
  const s = sidesFor(printBleed(p), placed.side)
  return [s.top, s.right, s.bottom, s.left]
}

export const flatAreasOf = (e: FolioEditor, placed: PlacedPage): FlatArea[] => {
  const [top, right, bottom, left] = bleedOf(e.shown!, placed)
  return pageFlatAreas(e.layout, placed, plateRequest(e, 1), { top, right, bottom, left })
}

/** The marks round a page, in its own coordinates. */
export const marksOf = (p: FolioPayload, placed: PlacedPage, plates: number): PrintMarkSet => printMarks({ x: 0, y: 0, width: placed.width, height: placed.height }, bleedOf(p, placed), p.print.marks, plates)

/** How much ink a page takes at the most, against what the paper does. */
export function inkOf(e: FolioEditor, placed: PlacedPage, scale = 0.5): CoverageStats & { approximate: boolean } {
  const sep = platesOf(e, placed, scale)
  return { ...coverageStats(totalInk(sep), e.payload!.print.limit), approximate: sep.approximate }
}

/* ------------------------------ setting ------------------------------ */

export function setPrint(e: FolioEditor, change: Partial<FolioPrint>, label: string, merge?: string): boolean {
  const p = e.payload
  if (!p) return false
  const next = { ...p.print, ...change }
  return JSON.stringify(next) !== JSON.stringify(p.print) && e.apply({ op: 'doc', before: { print: p.print }, after: { print: next } }, label, merge)
}

export const setMarks = (e: FolioEditor, change: Partial<PrintMarks>, label: string): boolean => !!e.payload && setPrint(e, { marks: { ...e.payload.print.marks, ...change } }, label)

/** Set how an ink is printed; a rule that says nothing is not kept. */
export function setInk(e: FolioEditor, name: string, change: Partial<InkRule>, label: string): boolean {
  const p = e.payload
  if (!p) return false
  const rule: InkRule = { ...(p.print.inks[name] ?? NO_RULE), ...change }
  const { [name]: _was, ...rest } = p.print.inks
  return setPrint(e, { inks: rule.alias || rule.process || rule.solidity ? { ...rest, [name]: rule } : rest }, label)
}

/** How many places an ink is used in: what a change to it touches, said before it is made. */
export function inkUses(p: FolioPayload, name: string): number {
  let n = 0
  for (const c of colorsOf(p)) if (c.spot?.name === name) n++
  for (const o of Object.values(p.tree.objects)) if (isFrame(o) && o.domain.image?.source.kind === 'document' && o.domain.image.source.spots.includes(name)) n++
  return n
}

export function setDocumentColor(e: FolioEditor, change: Partial<DocumentColor>, label: string): boolean {
  const p = e.payload
  if (!p) return false
  const color = { ...p.color, ...change }
  return JSON.stringify(color) !== JSON.stringify(p.color) && e.apply({ op: 'doc', before: { color: p.color }, after: { color } }, label)
}

/** What a change of the document's profiles touches: colours by the space they are kept in. None of them is rewritten. */
export function colorCount(p: FolioPayload): { rgb: number; cmyk: number; spot: number } {
  const seen = { rgb: new Set<string>(), cmyk: new Set<string>(), spot: new Set<string>() }
  for (const c of colorsOf(p)) seen[c.spot ? 'spot' : c.space === 'cmyk' ? 'cmyk' : 'rgb'].add(c.spot?.name ?? `${c.space}${c.components.join()}`)
  return { rgb: seen.rgb.size, cmyk: seen.cmyk.size, spot: seen.spot.size }
}

export const setPrintAttributes = (e: FolioEditor, change: { fill?: boolean; stroke?: boolean; nonprinting?: boolean }, label: string): boolean =>
  setFrames(e, (d: FrameDomain) => ({ ...(change.fill === undefined && change.stroke === undefined ? {} : { overprint: { fill: change.fill ?? d.overprint.fill, stroke: change.stroke ?? d.overprint.stroke } }), ...(change.nonprinting === undefined ? {} : { nonprinting: change.nonprinting }) }), label)

/* ------------------------------ the print profile ------------------------------ */

export type PrintProblemKind = 'tooMuchInk' | 'noBleed' | 'printResolution' | 'monoResolution' | 'whiteOverprint' | 'hairline' | 'rgbColour' | 'tooManySpots' | 'transparency' | 'noPress'

/** Look for them all, a slice at a time; what was found so far is on the editor as it goes. */
export async function runPrintChecks(e: FolioEditor, o: { ink: boolean; signal?: AbortSignal }): Promise<readonly PrintProblem[] | null> {
  const payload = e.payload
  if (!payload) return null
  // a look taken as the work goes on weighs no ink: what was found when it was weighed stays
  const list: PrintProblem[] = o.ink ? [] : (e.printed?.list.filter((x) => x.kind === 'tooMuchInk') ?? [])
  // a plate that waits for its picture would be weighed without it
  if (o.ink) {
    const color = printColour(payload)
    for (const x of Object.values(payload.tree.objects)) if (isFrame(x) && x.domain.image?.source.kind === 'document') e.platePictures.get(x.domain.image, 0.5, color)
    await e.platePictures.settled()
  }
  let since = performance.now()
  let steps = -1
  // a quick look, as the work goes on, does not blank what the last one found
  const tell = (done: boolean) => {
    if (!o.ink && !done) return
    e.printed = { payload, list: [...list], pages: Math.max(0, steps), done }
    e.touch()
  }
  tell(false)
  for (const found of printProblems(e, o)) {
    list.push(...found)
    steps++
    if (performance.now() - since < 24) continue
    tell(false)
    await new Promise((r) => setTimeout(r))
    since = performance.now()
    if (o.signal?.aborted || e.isDisposed || e.payload !== payload) {
      if (e.printed && !e.printed.done) e.printed = null
      e.touch()
      return null
    }
  }
  tell(true)
  return list
}

export interface PrintProblem {
  kind: PrintProblemKind
  severity: 'error' | 'warning'
  frameId: string | null
  detail: string
  pageId?: string
  page?: string
}

const isWhite = (d: FrameDomain['fill']) => !!d && !d.spot && (d.space === 'cmyk' ? d.components.every((v) => v < 1e-3) : d.space !== 'lab' && convert(d, 'srgb').components.every((v) => v > 0.998))
const strokesOf = (nodes: readonly DisplayNode[]): number[] => nodes.flatMap((n) => (n.kind === 'layer' ? strokesOf(n.children) : n.coverage === 'stroke' && n.stroke ? [n.stroke.width] : []))

/**
 * What the print profile finds: the checks that need no plate at once, page by
 * page, and the ink a page takes with `ink` — a page drawn four times over is for
 * when it is asked for. Yields so that a book is looked through without the
 * window stopping.
 */
export function* printProblems(e: FolioEditor, o: { ink: boolean }): Generator<PrintProblem[]> {
  const p = e.payload
  if (!p) return
  const { checks, colourPpi, monoPpi, hairline, spots: most } = p.print.profile
  const plan = planOf(p, e)
  const head: PrintProblem[] = []
  if (!hasPress(p)) head.push({ kind: 'noPress', severity: 'warning', frameId: null, detail: '' })
  const named = plan.inks.filter((i) => i.kind === 'spot')
  if (checks.spots && named.length > most) head.push({ kind: 'tooManySpots', severity: 'error', frameId: null, detail: named.map((i) => i.name).join(', ') })
  yield head
  const files = new Map<string, { ppi: number; name: string; mono: boolean; pageId: string }[]>()
  for (const { row, pictures } of e.files()) for (const q of pictures) files.set(q.pageId, [...(files.get(q.pageId) ?? []), { ppi: q.ppi, name: `${q.frameId}|${row.name ?? q.image.name}`, mono: false, pageId: q.pageId }])
  const paint = { color: displayResolver(engineOf(p)), pixels: () => null, textOnly: true }
  for (const placed of e.layout.pages.pages) {
    const out: PrintProblem[] = []
    const at = { pageId: placed.page.id, page: placed.label }
    const [top, right, bottom, left] = bleedOf(p, placed)
    for (const item of e.layout.items(placed)) {
      const { frame } = item
      const d = frame.domain
      if (frame.flags.hidden || d.nonprinting) continue
      const add = (kind: PrintProblemKind, severity: PrintProblem['severity'], detail = frame.name) => {
        // the parts of a divided table are one frame, with one thing wrong
        if (!out.some((q) => q.kind === kind && q.frameId === frame.id)) out.push({ kind, severity, frameId: frame.id, detail, ...at })
      }
      if (checks.whiteOverprint && ((d.overprint.fill && !d.gradient && isWhite(d.fill)) || (d.overprint.stroke && isWhite(d.stroke)))) add('whiteOverprint', 'error')
      if (checks.bleed && (d.fill || d.image || d.stroke) && (top || right || bottom || left)) {
        // it reaches the cut, and stops there or just past it
        const b = itemNodes(item, null, paint)[0]?.bounds
        const near = 0.5
        const short = (edge: number, inside: number, by: number) => by > 0 && edge <= near && edge > -by + near && inside > 0
        if (b && (short(b.x, b.x + b.width, left) || short(b.y, b.y + b.height, top) || short(placed.width - (b.x + b.width), placed.width - b.x, right) || short(placed.height - (b.y + b.height), placed.height - b.y, bottom))) add('noBleed', 'warning')
      }
      if (checks.rgb && [...fillColors(d), d.stroke].some((c) => c && !c.spot && c.space !== 'cmyk' && c.space !== 'gray' && !(p.print.pureBlack && isPlainBlack(c)))) add('rgbColour', 'warning')
      if (checks.hairline && strokesOf(itemNodes(item, e.layout.textOf(placed, item), paint)).some((w) => w > 0 && w < hairline - 1e-6)) add('hairline', 'warning', `${frame.name} · < ${hairline} pt`)
    }
    for (const f of files.get(placed.page.id) ?? []) {
      const [frameId, name] = [f.name.slice(0, f.name.indexOf('|')), f.name.slice(f.name.indexOf('|') + 1)]
      const source = p.tree.objects[frameId]
      const mono = isFrame(source) && source.domain.image?.source.kind !== 'document' && !!source.domain.image && creativeImages.info(source.domain.image.source.blobId)?.bitDepth === 1
      const least = mono ? monoPpi : colourPpi
      if ((mono ? checks.monoPpi : checks.colourPpi) && Math.round(f.ppi) < least) out.push({ kind: mono ? 'monoResolution' : 'printResolution', severity: 'warning', frameId, detail: `${name} · ${Math.round(f.ppi)} ppi < ${least}`, ...at })
    }
    if (checks.transparency) for (const a of flatAreasOf(e, placed)) out.push({ kind: 'transparency', severity: 'warning', frameId: a.frameId, detail: p.tree.objects[a.frameId]?.name ?? '', ...at })
    if (o.ink && checks.ink) {
      const ink = inkOf(e, placed)
      if (ink.over) out.push({ kind: 'tooMuchInk', severity: 'error', frameId: null, detail: `${Math.round(ink.max * 100)} % > ${Math.round(ink.limit * 100)} %`, ...at })
    }
    yield out
  }
}
