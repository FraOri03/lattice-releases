import { nid } from '@/lib/id'
import { ancestorsOf, childrenOf, nextOrderIn, worldTransform } from '../../../object/tree'
import { orderBetween } from '../../../object/node'
import { applyToPoint } from '../../../object/transform'
import { formatMeasure, fromUnit } from '../../../services/rulers'
import {
  analyzeSelection,
  boardOf,
  captureAnchors,
  constructionDrawing,
  copyModel,
  decide,
  foundIn,
  geometrizeSelection,
  preflight as census,
  reviewOf,
  reviewOverlay,
  reviewParts,
  startReview,
  type ConstructionConfig,
  type ConstructionDrawing,
  type ConstructionModel,
  type ConstructionStyle,
  type Decision,
  type DrawLayer,
  type GeometrizeSettings,
  type Pt,
  type ReviewOverlay,
  type ReviewSession,
  type SublayerId,
} from '../../../services/construction'
import type { BoardState, ConstructionHost, HostFailure, HostGeometrize, ReviewState } from '../../../services/construction/host'
import { constructionWords, partMeasure, partName, strengthWord, type ConstructionCatalog } from '../../../services/constructionMessages'
import { anchorAt, anchorCount } from '../geometry/path'
import { compoundResult } from '../model/compound'
import { boardLayer, boardObjects, constructionRole, constructionSources, geometrizedObjects, madeOf, markedOf, up, vectorItems, withinOf, type Reading } from '../model/construction'
import { layerObject } from '../model/document'
import { applyTracePatch, batch, type TracePatch } from '../model/patch'
import { objectSelection, touchedObjects } from '../model/selection'
import type { TraceObject, TracePayload } from '../model/types'
import { touchesLocked } from './structure'
import type { TraceEditor } from './editor'

/**
 * Construction in Trace (26.17, 26.21): the Core's construction analysis and
 * its geometrizer on a Trace drawing.
 *
 * ## Coordinates
 *
 * The engine reasons y up, as Illustrator does; a Trace drawing is y down. So
 * every point goes in as `(x, −y)` in document space — each object's world
 * transform applied, groups and compound paths walked as the plugin walked
 * them, a compound shape read as the one shape it paints (37.24) — and comes
 * back out the same way. A reflection is an isometry: every
 * distance, radius, tolerance and test of the plugin holds unchanged, and a
 * board drawn above the mark in Illustrator is above it here.
 *
 * ## What is written, and how it is found again
 *
 * Every operation is one step to undo. A board is a layer of sublayers at the
 * top of the drawing — the plugin's "LC Construction" — and a geometrized copy
 * a layer of copies under it. Both are marked in their metadata
 * (`lattice.construction`) rather than recognised by name, so renaming one
 * does not lose it and a layer that happens to be called "Construction" is
 * never removed. Each says what artwork it was made of: made again, it takes
 * the place of that one and leaves every other mark's alone.
 *
 * ## The board follows the settings
 *
 * In Illustrator a panel could only draw a board again. Here what was found is
 * kept (`Drawn`), so a shape turned on or off, a color or a width changes the
 * board that is there (`redraw`), inside the step that drew it. If the artwork
 * was edited since, the board is left as it was and the panel says so.
 *
 * ## The guided review is not in the drawing
 *
 * The plugin drew its candidates on a review layer, the only place a panel
 * could draw in Illustrator. Here they are an overlay the canvas draws
 * (`TraceEditor.constructionReview`) and rows in the panel: preparing,
 * deciding and cancelling a review change nothing anybody else sees and leave
 * nothing to undo; applying it is one step, like geometrizing.
 */

/* ------------------------------------------------------------------ */
/* The review, as the canvas draws it                                 */
/* ------------------------------------------------------------------ */

/** What the canvas draws of a guided review (26.17), in the engine's coordinates — the canvas flips them. */
export interface ConstructionReviewView {
  overlay: ReviewOverlay
  /** The part in focus, by its id. */
  highlight: string | null
  style: ConstructionStyle
  /** The words beside the part in focus: its name and how it stands. */
  label: (id: string) => string
}

/* ------------------------------------------------------------------ */
/* The host                                                            */
/* ------------------------------------------------------------------ */

interface ActiveReview {
  session: ReviewSession
  /** The reviewed artwork: the roots the review was prepared on. */
  sources: string[]
  highlight: string | null
  style: ConstructionStyle
  words: ConstructionCatalog
}

/** The board last drawn here, and what it takes to draw it differently. */
interface Drawn {
  /** The board's layer, and its sublayers as they were last written. */
  root: string
  layers: Map<SublayerId, { id: string; print: string }>
  /** Everything found in the artwork, at this detail; `at` finds it at another. */
  all: ConstructionModel
  density: ConstructionConfig['density']
  at: (cfg: ConstructionConfig) => ConstructionModel | null
  /** The artwork it is of, as it was. */
  roots: string[]
  print: unknown[]
  /** What a copy was made of; null for a board of the artwork itself. */
  from: string[] | null
  /** The history's key of the step that drew it. */
  key: string
}

/** How many boards still answer to the panel; an older one is drawn again. */
const BOARDS_KEPT = 12

const printOfLayer = (layer: DrawLayer, style: ConstructionStyle): string => JSON.stringify([layer, style.colorPrimary, style.colorSecondary, style.colorAccent])

const markBoard = (made: ReturnType<typeof boardObjects>, of: readonly string[]): TraceObject[] =>
  made.objects.map((o) => (o === made.root ? { ...o, metadata: markedOf(o, 'board', of) } : o)) as TraceObject[]

/**
 * The Construction panel's host for one Trace editor: the selection in, one
 * commit out per operation. Created once per editor (`traceConstruction`).
 */
export class TraceConstruction implements ConstructionHost {
  private active: ActiveReview | null = null
  private readonly listeners = new Set<() => void>()
  private v = 0
  /** The boards drawn here, the latest last — an undone one too, for it may be redone. */
  private boards: Drawn[] = []

  constructor(readonly editor: TraceEditor) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  version(): number {
    return this.v
  }

  private changed(): void {
    this.v++
    const a = this.active
    this.editor.setConstructionReview(
      a
        ? {
            overlay: reviewOverlay(a.session),
            highlight: a.highlight,
            style: a.style,
            label: (id) => {
              const part = reviewParts(a.session).find((p) => p.id === id)
              return part ? `${partName(a.words, part)} · ${partMeasure(part) || a.words.review.states[part.state]}` : ''
            },
          }
        : null,
    )
    for (const fn of this.listeners) fn()
  }

  private get writable(): HostFailure | null {
    if (!this.editor.payload) return { ok: false, code: 'READ_ONLY' }
    return null
  }

  private reading: Reading = {
    measure: (id) => this.editor.scene?.get(id)?.geometric ?? null,
    painted: (o) => compoundResult(this.editor.payload!.tree, o as TraceObject),
  }

  private selectionRoots(): string[] {
    const payload = this.editor.payload
    if (!payload) return []
    const sel = this.editor.selection
    return constructionSources(payload, sel.objects.length ? sel.objects : touchedObjects(sel))
  }

  formatLength(value: number): string {
    return formatMeasure(value, this.editor.payload?.settings.unit ?? 'px', { decimals: 2 })
  }

  preflight() {
    const payload = this.editor.payload
    const roots = this.selectionRoots()
    if (!payload || !roots.length) return { ok: false as const, code: 'NO_SELECTION' as const }
    return { ok: true as const, ...census(vectorItems(payload.tree, roots, this.reading)) }
  }

  /**
   * Commit `make(payload)` as one step: locked boards and copies being
   * replaced are unlocked first, folded into the same step — the plugin
   * unlocked its own layers before removing them, and so does this. Refused
   * when anything else in the way is locked.
   */
  private commitWith(
    label: string,
    unlockFirst: readonly TraceObject[],
    make: (payload: TracePayload) => TracePatch | null,
    selection: (() => string[]) | null,
    coalesce?: string,
  ): boolean {
    const editor = this.editor
    const before = editor.payload
    if (!before) return false
    const unlock: TracePatch | null = unlockFirst.length ? { op: 'setMeta', entries: unlockFirst.map((o) => ({ id: o.id, flags: { ...o.flags, locked: false } })) } : null
    const opened = unlock ? applyTracePatch(before, unlock) : before
    const patch = make(opened)
    if (!patch || touchesLocked(opened, patch)) return false
    const key = coalesce ?? `construction:${nid('op')}`
    if (unlock && !editor.commit(unlock, label, { coalesce: key })) return false
    return editor.commit(patch, label, { coalesce: key, ...(selection ? { selection: objectSelection(selection()) } : {}) })
  }

  private generated(role: 'board' | 'geometrized'): TraceObject[] {
    const tree = this.editor.payload?.tree
    if (!tree) return []
    return Object.values(tree.objects).filter((o) => constructionRole(o) === role && o.domain.type === 'trace.layer')
  }

  /* ---------------------------------------------------------------- */
  /* The board the settings answer to                                 */
  /* ---------------------------------------------------------------- */

  /** What a drawing of these roots depends on: their outlines, where they stand, what of them is hidden. */
  private printOf(roots: readonly string[]): unknown[] {
    const tree = this.editor.payload!.tree
    return roots.flatMap((id) => [...ancestorsOf(tree, id).map((o) => o.transform), ...withinOf(tree, id).flatMap((o) => [o.domain, o.transform, o.flags.hidden])])
  }

  private unchanged(roots: readonly string[], print: readonly unknown[]): boolean {
    const now = this.printOf(roots)
    // what was not edited is the same object; a shared drawing may have read it again
    return now.length === print.length && now.every((v, i) => v === print[i] || JSON.stringify(v) === JSON.stringify(print[i]))
  }

  /** The board of what is selected — the artwork, its copy, a part of either; the latest when nothing is. */
  private get drawn(): Drawn | null {
    const tree = this.editor.payload?.tree
    if (!tree) return null
    const there = this.boards.filter((d) => tree.objects[d.root])
    const roots = this.selectionRoots()
    if (!roots.length) return there.at(-1) ?? null
    const line = new Set(roots.flatMap((id) => [id, ...ancestorsOf(tree, id).map((o) => o.id)]))
    return there.filter((d) => [...d.roots, ...(d.from ?? [])].some((id) => line.has(id) || ancestorsOf(tree, id).some((o) => roots.includes(o.id)))).at(-1) ?? null
  }

  /** The last copy made here, if it is what is selected and nobody touched it since. */
  private ownCopy(roots: readonly string[]): Drawn | null {
    const d = this.drawn
    return d?.from && roots.length === d.roots.length && roots.every((id) => d.roots.includes(id)) && this.unchanged(d.roots, d.print) ? d : null
  }

  board(): BoardState | null {
    const d = this.drawn
    if (!d) return null
    return { found: foundIn(d.all), stale: !this.unchanged(d.roots, d.print) }
  }

  /**
   * A setting changed: the board follows, in the step that drew it. Only the
   * sublayers that come out different are written — a grid of a few thousand
   * squares stays where it is while the circles over it go — and each keeps
   * whether it was hidden or locked in the layers.
   */
  redraw(cfg: ConstructionConfig, words: ConstructionCatalog): void {
    const d = this.drawn
    const state = this.board()
    if (!d || !state || state.stale || this.writable) return
    if (d.density !== cfg.density) {
      const again = d.at(cfg)
      if (!again) return
      d.all = again
      d.density = cfg.density
    }
    const { model, draw } = boardOf(d.all, cfg)
    const drawing = constructionDrawing(model, draw, constructionWords(words))
    const tree = this.editor.payload!.tree
    const root = tree.objects[d.root]
    const there = childrenOf(tree, d.root).filter((o) => o.domain.type === 'trace.layer')
    // an undo of a later step, or a hand in the layers: then all of it is drawn again
    const known = there.length === d.layers.size && there.every((o) => [...d.layers.values()].some((l) => l.id === o.id))
    const layers: Drawn['layers'] = new Map()
    const insert: TraceObject[] = []
    const keep = new Set<string>()
    for (const layer of drawing.layers) {
      const old = d.layers.get(layer.id)
      const print = printOfLayer(layer, cfg.style)
      if (known && old?.print === print) {
        layers.set(layer.id, old)
        keep.add(old.id)
      }
    }
    let below: string | null = null
    drawing.layers.forEach((layer, i) => {
      const kept = layers.get(layer.id)
      if (kept) {
        below = tree.objects[kept.id].order
        return
      }
      const above = drawing.layers.slice(i + 1).map((l) => layers.get(l.id)).find((l) => l && keep.has(l.id))
      const order = orderBetween(below, above ? tree.objects[above.id].order : null)
      const [sub, ...rest] = boardLayer(layer, cfg.style, constructionWords(words), d.root, order)
      const was = tree.objects[d.layers.get(layer.id)?.id ?? '']
      insert.push({ ...sub, ...(was ? { flags: was.flags } : {}) } as TraceObject, ...(rest as TraceObject[]))
      layers.set(layer.id, { id: sub.id, print: printOfLayer(layer, cfg.style) })
      below = order
    })
    const gone = there.filter((o) => !keep.has(o.id))
    const lock = cfg.output.lockBoard
    if (!gone.length && !insert.length && root.flags.locked === lock) return
    const ok = this.commitWith(
      words.history.analyze,
      [root, ...gone].filter((o) => o.flags.locked),
      () =>
        batch([
          gone.length ? { op: 'remove', ids: gone.map((o) => o.id) } : null,
          insert.length ? { op: 'insert', objects: insert } : null,
          lock || !root.flags.locked ? { op: 'setMeta', entries: [{ id: root.id, flags: { ...root.flags, locked: lock } }] } : null,
        ]),
      null,
      d.key,
    )
    if (ok) d.layers = layers
  }

  /** The boards and the copies made of this artwork: of what is selected, of what it is a copy of, or of a part or the whole of it. */
  private madeFrom(role: 'board' | 'geometrized', ids: readonly string[]): TraceObject[] {
    const tree = this.editor.payload!.tree
    const line = (id: string) => [id, ...ancestorsOf(tree, id).map((o) => o.id)]
    return this.generated(role).filter((o) => {
      const of = madeOf(o)
      // one drawn before this was written down replaces as all of them did
      return !of.length || of.some((a) => ids.some((b) => line(a).includes(b) || line(b).includes(a)))
    })
  }

  /** The selection, and what it was geometrized from if it is a copy. */
  private artworkIds(roots: readonly string[]): string[] {
    const tree = this.editor.payload!.tree
    return [...new Set(roots.flatMap((id) => [id, ...[tree.objects[id], ...ancestorsOf(tree, id)].filter((o) => constructionRole(o) === 'geometrized').flatMap(madeOf)]))]
  }

  analyze(cfg: ConstructionConfig, words: ConstructionCatalog) {
    const refused = this.writable
    if (refused) return refused
    const payload = this.editor.payload!
    const roots = this.selectionRoots()
    const items = vectorItems(payload.tree, roots, this.reading)
    // a copy made here is known: nothing is looked for in it
    const copy = this.ownCopy(roots)
    const result = copy ? null : analyzeSelection(items, cfg)
    if (result && !result.ok) return result
    const all = result ? result.all : copy!.at(cfg)!
    const at = copy
      ? copy.at
      : (next: ConstructionConfig) => {
          const again = analyzeSelection(items, next)
          return again.ok ? again.all : null
        }
    const { model, draw } = boardOf(all, cfg)
    const drawing = constructionDrawing(model, draw, constructionWords(words))
    const of = this.artworkIds(roots)
    const old = this.madeFrom('board', of)
    const key = `construction:${nid('a')}`
    let made: ReturnType<typeof boardObjects> | null = null
    const ok = this.commitWith(
      words.history.analyze,
      old.filter((o) => o.flags.locked),
      (p) => {
        made = boardObjects(drawing, cfg.style, constructionWords(words), { name: this.boardName(p, words, old), order: nextOrderIn(p.tree, null), lock: cfg.output.lockBoard })
        return batch([old.length ? { op: 'remove', ids: old.map((o) => o.id) } : null, { op: 'insert', objects: markBoard(made, of) }])
      },
      null,
      key,
    )
    if (!ok || !made) return { ok: false as const, code: 'REFUSED' as const }
    this.drew(made, drawing, { all, at, density: cfg.density, roots, from: copy?.from ?? null, key }, cfg.style)
    const counted = result ? result.snapshot : { ...census(items), skipped: undefined, truncated: false }
    return {
      ok: true as const,
      stats: drawing.stats,
      points: 'pointCount' in counted ? counted.pointCount : counted.points,
      paths: 'pathCount' in counted ? counted.pathCount : counted.paths,
      skipped: counted.skipped,
      truncated: counted.truncated,
    }
  }

  private drew(made: ReturnType<typeof boardObjects>, drawing: ConstructionDrawing, of: Omit<Drawn, 'root' | 'layers' | 'print'>, style: ConstructionStyle): void {
    const board: Drawn = {
      ...of,
      root: made.root.id,
      layers: new Map(drawing.layers.map((l, i) => [l.id, { id: made.layers[i], print: printOfLayer(l, style) }])),
      print: this.printOf(of.roots),
    }
    this.boards = [...this.boards, board].slice(-BOARDS_KEPT)
    for (const fn of this.listeners) fn()
  }

  /** The board's name: the plugin's, numbered when an earlier board stays. */
  private boardName(payload: TracePayload, words: ConstructionCatalog, replacing: readonly TraceObject[]): string {
    const base = words.board.layers.root
    const gone = new Set(replacing.map((o) => o.id))
    const taken = new Set(
      Object.values(payload.tree.objects)
        .filter((o) => o.parentId === null && !gone.has(o.id))
        .map((o) => o.name),
    )
    if (!taken.has(base)) return base
    for (let n = 2; n < 100; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`
    return `${base} ${Date.now()}`
  }

  geometrize(cfg: ConstructionConfig, settings: GeometrizeSettings, words: ConstructionCatalog) {
    return this.makeCopy(cfg, this.inUnits(settings), words, null)
  }

  /** The settings, with what one unit of this document is: a module near a whole number of them becomes one. */
  private inUnits(settings: GeometrizeSettings): GeometrizeSettings {
    return { ...settings, unit: fromUnit(1, this.editor.payload?.settings.unit ?? 'px') }
  }

  private makeCopy(cfg: ConstructionConfig, settings: GeometrizeSettings, words: ConstructionCatalog, review: ActiveReview | null): HostGeometrize | HostFailure {
    const refused = this.writable
    if (refused) return refused
    const payload = this.editor.payload!
    const selected = review ? review.sources : this.selectionRoots()
    // the copy is selected once it is made: making it again, with other rules, starts from what it was made of
    const again = review ? null : this.ownCopy(selected)?.from
    const roots = again && again.every((id) => payload.tree.objects[id]) ? again : selected
    if (review && roots.some((id) => !payload.tree.objects[id])) return { ok: false, code: 'REVIEW_GONE' }
    const items = vectorItems(payload.tree, roots, this.reading)
    if (review && !reviewOf(review.session, items)) return { ok: false, code: 'REVIEW_GONE' }
    const result = geometrizeSelection(items, cfg, settings, review?.session ?? null)
    if (!result.ok) return result
    const drawing = constructionDrawing(result.resultModel, result.draw, constructionWords(words))
    const of = this.artworkIds(roots)
    const oldBoards = this.madeFrom('board', of)
    const oldCopies = cfg.output.keepCopies ? [] : this.madeFrom('geometrized', of)
    const key = `construction:${nid('op')}`
    let made: ReturnType<typeof boardObjects> | null = null
    const layerName = words.geometrizedLayer(strengthWord(words, settings.strength))
    let copyRoots: string[] = []
    const ok = this.commitWith(
      review ? words.history.review : words.history.geometrize,
      [...oldBoards, ...oldCopies].filter((o) => o.flags.locked),
      (p) => {
        const layerOrder = nextOrderIn(p.tree, null)
        const base = layerObject(layerName, layerOrder, cfg.style.colorAccent.toLowerCase())
        const layer: TraceObject = { ...base, metadata: markedOf(base, 'geometrized', of) }
        const copies = geometrizedObjects(p.tree, roots, items, result.copies, layer.id, this.reading.painted)
        copyRoots = copies.roots
        // the board of the copy goes above it, in place of any other of the same artwork
        made = boardObjects(drawing, cfg.style, constructionWords(words), { name: this.boardName(p, words, oldBoards), order: orderBetween(layerOrder, null), lock: cfg.output.lockBoard })
        return batch([
          oldBoards.length || oldCopies.length ? { op: 'remove', ids: [...oldBoards, ...oldCopies].map((o) => o.id) } : null,
          { op: 'insert', objects: [layer, ...copies.objects] },
          { op: 'insert', objects: markBoard(made, of) },
        ])
      },
      // the copy is what is selected afterwards, as the plugin left it
      () => copyRoots,
      key,
    )
    if (!ok || !made) return { ok: false, code: 'REFUSED' }
    this.drew(made, drawing, { all: result.all, at: (next) => copyModel(result.copies, result.result, next), density: cfg.density, roots: copyRoots, from: roots, key }, cfg.style)
    return { ok: true, stats: result.stats, layer: layerName }
  }

  reviewStart(cfg: ConstructionConfig, settings: GeometrizeSettings, words: ConstructionCatalog) {
    const payload = this.editor.payload
    if (!payload) return { ok: false as const, code: 'READ_ONLY' as const }
    const roots = this.selectionRoots()
    const result = startReview(vectorItems(payload.tree, roots, this.reading), cfg, this.inUnits(settings))
    if (!result.ok) return result
    this.active = { session: result.session, sources: roots, highlight: null, style: cfg.style, words }
    this.changed()
    const parts = reviewParts(result.session)
    return { ok: true as const, parts: parts.length, free: parts.filter((p) => p.state === 'free').length }
  }

  review(): ReviewState | null {
    const a = this.active
    if (!a) return null
    return {
      parts: reviewParts(a.session),
      protectedPoints: a.session.protectedPoints.length,
      forcedPoints: a.session.forcedPoints.length,
      highlight: a.highlight,
    }
  }

  reviewDecide(id: string, decision: Decision | null): void {
    if (this.active && decide(this.active.session, id, decision)) this.changed()
  }

  reviewHighlight(id: string | null): void {
    const a = this.active
    if (!a || a.highlight === id) return
    a.highlight = id
    this.changed()
  }

  reviewCapture(mode: 'protect' | 'force') {
    const a = this.active
    const payload = this.editor.payload
    if (!a || !payload) return { ok: false as const, code: 'NO_REVIEW' as const }
    // only the reviewed artwork's anchors: never a stray selection elsewhere
    const tree = payload.tree
    const reviewed = (id: string) => a.sources.includes(id) || ancestorsOf(tree, id).some((o) => a.sources.includes(o.id))
    const selected: Pt[] = []
    for (const [id, parts] of Object.entries(this.editor.selection.parts)) {
      const o = tree.objects[id]
      if (!o || o.domain.type !== 'trace.path' || !reviewed(id)) continue
      const world = worldTransform(tree, id)
      for (const part of parts) {
        if (part.kind !== 'anchor') continue
        const sp = o.domain.geometry.subpaths[part.subpath]
        if (!sp || part.index >= anchorCount(sp)) continue
        selected.push(up(applyToPoint(world, anchorAt(sp, part.index))))
      }
    }
    if (!selected.length) return { ok: false as const, code: 'NO_ANCHOR_SELECTION' as const }
    const added = captureAnchors(a.session, mode, selected)
    this.changed()
    return { ok: true as const, added, protectedPoints: a.session.protectedPoints.length, forcedPoints: a.session.forcedPoints.length }
  }

  reviewApply(cfg: ConstructionConfig, words: ConstructionCatalog): HostGeometrize | HostFailure {
    const a = this.active
    if (!a) return { ok: false, code: 'NO_REVIEW' }
    const result = this.makeCopy(cfg, a.session.settings, words, a)
    if (result.ok) {
      this.active = null
      this.changed()
    }
    return result
  }

  reviewCancel(): void {
    if (!this.active) return
    this.active = null
    this.changed()
  }

  made() {
    return { boards: this.generated('board').length, copies: this.generated('geometrized').length }
  }

  clear(what: 'boards' | 'copies', words: ConstructionCatalog) {
    const refused = this.writable
    if (refused) return refused
    const copies = what === 'copies' ? this.generated('geometrized') : []
    const boards = what === 'boards' ? this.generated('board') : copies.length ? this.madeFrom('board', copies.flatMap(madeOf)) : []
    const all = [...boards, ...copies]
    const removed = what === 'boards' ? boards.length : copies.length
    if (!removed) return { ok: true as const, removed }
    const ok = this.commitWith(
      what === 'boards' ? words.history.clear : words.history.clearCopies,
      all.filter((o) => o.flags.locked),
      () => ({ op: 'remove', ids: all.map((o) => o.id) }),
      null,
    )
    return ok ? { ok: true as const, removed } : { ok: false as const, code: 'REFUSED' as const }
  }
}

const HOSTS = new WeakMap<TraceEditor, TraceConstruction>()

/** The Construction host of an editor, made once. */
export function traceConstruction(editor: TraceEditor): TraceConstruction {
  let host = HOSTS.get(editor)
  if (!host) HOSTS.set(editor, (host = new TraceConstruction(editor)))
  return host
}
