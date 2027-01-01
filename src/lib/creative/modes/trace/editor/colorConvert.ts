import { colorEquals, convert, srgb, type CreativeColor } from '../../../services/color'
import {
  deltaE2000,
  engineFor,
  GAMUT_TOLERANCE,
  iccProfiles,
  type ColorEngine,
  type ConversionKind,
  type ConversionPlan,
  type DocumentColor,
  type ProfileRegistry,
} from '../../../services/colorManagement'
import type { Gradient } from '../../../services/gradients'
import { profileTransform } from '../../../services/icc'
import type { TextSpan } from '../../../services/richText'
import type { TypeStyles } from '../../../services/typeStyles'
import type { TracePatch } from '../model/patch'
import type {
  Appearance,
  AppearanceItem,
  Effect,
  EffectOverride,
  GraphicStyle,
  ItemOverride,
  Paint,
  SymbolOverride,
  TraceDomain,
  TraceObject,
  TracePattern,
  TracePayload,
  TraceSymbol,
} from '../model/types'

/**
 * Changing a document's colour (26.11): its mode, or its CMYK profile — by
 * conversion, which changes the numbers to keep the look, or by assignment,
 * which keeps the numbers and changes what they mean.
 *
 * Every colour the document holds is reached: object paints (fills, strokes,
 * gradient stops, freeform points), effects' colours, characters coloured in
 * a text, character and paragraph styles, graphic styles, patterns' artwork,
 * symbol definitions and the paints instances override. Two things are left
 * as they are, and counted, so the plan can say so:
 *
 * - **spot inks** — a conversion never turns an ink into a process build;
 * - **project swatches** — a colour that comes from the project palette is
 *   the project's, shared with other documents; converting this document
 *   does not change it behind them. It is converted in the Swatches panel.
 *
 * A change is planned first (`planColorChange`): counted, compared, put into
 * words for the person; applied only when they agree — one undoable step.
 */

/** How one colour changes: the same object back when it does not. */
export type ColorMap = (color: CreativeColor) => CreativeColor

interface MapResult<T> {
  value: T
  changed: boolean
}

interface Tally {
  /** Each distinct colour that changed, before and after. */
  pairs: Map<string, { from: CreativeColor; to: CreativeColor }>
  uses: number
  spots: number
  swatches: number
}

const keyOf = (c: CreativeColor) => `${c.space}:${c.components.join(',')}:${c.alpha}`

function mapColor(color: CreativeColor, fn: ColorMap, tally: Tally): CreativeColor {
  const next = fn(color)
  if (next === color || colorEquals(next, color, 1e-9)) return color
  tally.uses++
  const k = keyOf(color)
  if (!tally.pairs.has(k)) tally.pairs.set(k, { from: color, to: next })
  return next
}

function mapGradient(g: Gradient, fn: ColorMap, tally: Tally): MapResult<Gradient> {
  let changed = false
  const stops = g.stops.map((s) => {
    const color = mapColor(s.color, fn, tally)
    if (color === s.color) return s
    changed = true
    return { ...s, color }
  })
  const points = g.points?.map((p) => {
    const color = mapColor(p.color, fn, tally)
    if (color === p.color) return p
    changed = true
    return { ...p, color }
  })
  return changed ? { value: { ...g, stops, ...(points ? { points } : {}) }, changed } : { value: g, changed }
}

function mapPaint(paint: Paint, fn: ColorMap, tally: Tally): MapResult<Paint> {
  if (paint.type === 'solid') {
    if (paint.spot) {
      tally.spots++
      return { value: paint, changed: false }
    }
    if (paint.swatchId) {
      tally.swatches++
      return { value: paint, changed: false }
    }
    const color = mapColor(paint.color, fn, tally)
    return color === paint.color ? { value: paint, changed: false } : { value: { ...paint, color }, changed: true }
  }
  if (paint.type === 'gradient') {
    if (paint.swatchId) {
      tally.swatches++
      return { value: paint, changed: false }
    }
    const g = mapGradient(paint.gradient, fn, tally)
    return g.changed ? { value: { ...paint, gradient: g.value }, changed: true } : { value: paint, changed: false }
  }
  return { value: paint, changed: false }
}

function mapEffects(effects: Effect[] | undefined, fn: ColorMap, tally: Tally): MapResult<Effect[] | undefined> {
  if (!effects?.length) return { value: effects, changed: false }
  let changed = false
  const out = effects.map((e) => {
    if (!('color' in e) || !e.color) return e
    const color = mapColor(e.color, fn, tally)
    if (color === e.color) return e
    changed = true
    return { ...e, color } as Effect
  })
  return { value: changed ? out : effects, changed }
}

function mapItem(item: AppearanceItem, fn: ColorMap, tally: Tally): MapResult<AppearanceItem> {
  const paint = mapPaint(item.paint, fn, tally)
  const effects = mapEffects(item.effects, fn, tally)
  if (!paint.changed && !effects.changed) return { value: item, changed: false }
  return { value: { ...item, paint: paint.value, ...(effects.value ? { effects: effects.value } : {}) } as AppearanceItem, changed: true }
}

function mapAppearance(a: Appearance, fn: ColorMap, tally: Tally): MapResult<Appearance> {
  let changed = false
  const items = a.items.map((i) => {
    const r = mapItem(i, fn, tally)
    changed ||= r.changed
    return r.value
  })
  const effects = mapEffects(a.effects, fn, tally)
  changed ||= effects.changed
  return changed ? { value: { ...a, items, ...(effects.value ? { effects: effects.value } : {}) }, changed } : { value: a, changed }
}

function mapSpans(spans: readonly TextSpan[], fn: ColorMap, tally: Tally): MapResult<TextSpan[]> {
  let changed = false
  const out = spans.map((s) => {
    const color = s.attributes?.color
    if (!color) return s
    const next = mapColor(color, fn, tally)
    if (next === color) return s
    changed = true
    return { ...s, attributes: { ...s.attributes, color: next } }
  })
  return { value: changed ? out : (spans as TextSpan[]), changed }
}

function mapOverride(o: SymbolOverride, fn: ColorMap, tally: Tally): MapResult<SymbolOverride> {
  let changed = false
  const next: SymbolOverride = { ...o }
  if (o.fill) {
    const r = mapPaint(o.fill, fn, tally)
    if (r.changed) {
      next.fill = r.value
      changed = true
    }
  }
  if (o.stroke) {
    const r = mapPaint(o.stroke, fn, tally)
    if (r.changed) {
      next.stroke = r.value
      changed = true
    }
  }
  if (o.content) {
    const r = mapSpans(o.content, fn, tally)
    if (r.changed) {
      next.content = r.value
      changed = true
    }
  }
  // 37.11: every fill's and stroke's paint, every effect's colour, the type's colour
  if (o.items) {
    let any = false
    const items: Record<string, ItemOverride> = {}
    for (const [id, io] of Object.entries(o.items)) {
      const r = io.paint ? mapPaint(io.paint, fn, tally) : null
      items[id] = r?.changed ? { ...io, paint: r.value } : io
      any ||= !!r?.changed
    }
    if (any) {
      next.items = items
      changed = true
    }
  }
  if (o.effects) {
    let any = false
    const effects: Record<string, EffectOverride> = {}
    for (const [id, eo] of Object.entries(o.effects)) {
      const color = eo.color as CreativeColor | undefined
      const mapped = color && typeof color === 'object' && Array.isArray(color.components) ? mapColor(color, fn, tally) : color
      effects[id] = mapped !== color ? { ...eo, color: mapped } : eo
      any ||= mapped !== color
    }
    if (any) {
      next.effects = effects
      changed = true
    }
  }
  if (o.character?.color) {
    const color = mapColor(o.character.color, fn, tally)
    if (color !== o.character.color) {
      next.character = { ...o.character, color }
      changed = true
    }
  }
  return { value: changed ? next : o, changed }
}

function mapDomain(d: TraceDomain, fn: ColorMap, tally: Tally): MapResult<TraceDomain> {
  if (d.type === 'trace.path') {
    const a = mapAppearance(d.appearance, fn, tally)
    return a.changed ? { value: { ...d, appearance: a.value }, changed: true } : { value: d, changed: false }
  }
  if (d.type === 'trace.text') {
    const a = mapAppearance(d.appearance, fn, tally)
    const c = mapSpans(d.content, fn, tally)
    return a.changed || c.changed ? { value: { ...d, appearance: a.value, content: c.value }, changed: true } : { value: d, changed: false }
  }
  if (d.type === 'trace.group' && d.appearance) {
    const a = mapAppearance(d.appearance, fn, tally)
    return a.changed ? { value: { ...d, appearance: a.value }, changed: true } : { value: d, changed: false }
  }
  if (d.type === 'trace.instance' && d.overrides) {
    let changed = false
    const overrides: Record<string, SymbolOverride> = {}
    for (const [path, o] of Object.entries(d.overrides)) {
      const r = mapOverride(o, fn, tally)
      overrides[path] = r.value
      changed ||= r.changed
    }
    return changed ? { value: { ...d, overrides }, changed: true } : { value: d, changed: false }
  }
  return { value: d, changed: false }
}

function mapObjects(objects: readonly TraceObject[], fn: ColorMap, tally: Tally): MapResult<TraceObject[]> {
  let changed = false
  const out = objects.map((o) => {
    const r = mapDomain(o.domain, fn, tally)
    if (!r.changed) return o
    changed = true
    return { ...o, domain: r.value } as TraceObject
  })
  return { value: changed ? out : (objects as TraceObject[]), changed }
}

function mapTypeStyles(styles: TypeStyles | undefined, fn: ColorMap, tally: Tally): MapResult<TypeStyles | undefined> {
  if (!styles) return { value: styles, changed: false }
  let changed = false
  const character = styles.character.map((s) => {
    const c = s.attributes.color
    if (!c) return s
    const next = mapColor(c, fn, tally)
    if (next === c) return s
    changed = true
    return { ...s, attributes: { ...s.attributes, color: next } }
  })
  const paragraph = styles.paragraph.map((s) => {
    const c = s.character.color
    if (!c) return s
    const next = mapColor(c, fn, tally)
    if (next === c) return s
    changed = true
    return { ...s, character: { ...s.character, color: next } }
  })
  return changed ? { value: { character, paragraph }, changed } : { value: styles, changed }
}

/**
 * Every colour in the document through `fn`: the patch that makes the change
 * (null when nothing changes), and what changed — before anything does.
 */
export function mapDocumentColors(payload: TracePayload, fn: ColorMap): { patch: TracePatch | null; tally: Tally } {
  const tally: Tally = { pairs: new Map(), uses: 0, spots: 0, swatches: 0 }
  const steps: TracePatch[] = []
  const entries: { id: string; domain: TraceDomain }[] = []
  for (const o of Object.values(payload.tree.objects)) {
    const r = mapDomain(o.domain, fn, tally)
    if (r.changed) entries.push({ id: o.id, domain: r.value })
  }
  if (entries.length) steps.push({ op: 'setDomain', entries })
  if (payload.patterns?.length) {
    let changed = false
    const patterns: TracePattern[] = payload.patterns.map((p) => {
      let any = false
      const art = p.art.map((a) => {
        const r = mapAppearance(a.appearance, fn, tally)
        if (!r.changed) return a
        any = true
        return { ...a, appearance: r.value }
      })
      if (!any) return p
      changed = true
      return { ...p, art }
    })
    if (changed) steps.push({ op: 'setPatterns', patterns })
  }
  if (payload.styles?.length) {
    let changed = false
    const styles: GraphicStyle[] = payload.styles.map((s) => {
      const r = mapAppearance(s.appearance, fn, tally)
      if (!r.changed) return s
      changed = true
      return { ...s, appearance: r.value }
    })
    if (changed) steps.push({ op: 'setStyles', styles })
  }
  const types = mapTypeStyles(payload.typeStyles, fn, tally)
  if (types.changed && types.value) steps.push({ op: 'setTypeStyles', typeStyles: types.value })
  if (payload.symbols?.length) {
    let changed = false
    const symbols: TraceSymbol[] = payload.symbols.map((s) => {
      const r = mapObjects(s.objects, fn, tally)
      if (!r.changed) return s
      changed = true
      return { ...s, objects: r.value, updatedAt: Date.now() }
    })
    if (changed) steps.push({ op: 'setSymbols', symbols })
  }
  return { patch: steps.length === 0 ? null : steps.length === 1 ? steps[0] : { op: 'batch', patches: steps }, tally }
}

/* ------------------------------------------------------------------ */
/* Plans                                                               */
/* ------------------------------------------------------------------ */

export type ColorRefusal =
  /** Converting to or from CMYK needs the document's CMYK profile. */
  | 'needsCmykProfile'
  /** The document names a profile this window has not got. */
  | 'profileMissing'

export interface ColorChange {
  plan: ConversionPlan
  /** The new settings, and the patch that converts the colours; null when no colour changes. */
  settings: DocumentColor
  patch: TracePatch | null
}

const label = (c: DocumentColor, registry: ProfileRegistry) => {
  if (c.mode === 'cmyk') return c.cmyk ? (registry.get(c.cmyk.id)?.name ?? c.cmyk.name) : 'CMYK'
  if (c.mode === 'gray') return c.gray ? (registry.get(c.gray.id)?.name ?? c.gray.name) : 'Grey'
  return c.rgb === 'display-p3' ? 'Display P3' : 'sRGB'
}

function plan(kind: ConversionKind, before: DocumentColor, after: DocumentColor, tally: Tally, differs: (from: CreativeColor, to: CreativeColor) => boolean, registry: ProfileRegistry): ConversionPlan {
  let outOfGamut = 0
  for (const { from: a, to: b } of tally.pairs.values()) if (differs(a, b)) outOfGamut++
  return {
    kind,
    from: label(before, registry),
    to: label(after, registry),
    intent: after.intent,
    bpc: after.bpc,
    colors: tally.pairs.size,
    uses: tally.uses,
    outOfGamut,
    spots: tally.spots,
    swatches: tally.swatches,
  }
}

/** How many project swatches a change leaves alone — for the plan's words. */
export function swatchesLeft(payload: TracePayload, fn: ColorMap): number {
  return mapDocumentColors(payload, fn).tally.swatches
}

/**
 * Plan a change to the document's colour. `assign` keeps CMYK numbers and
 * changes the profile that reads them; anything else converts.
 *
 * - **to CMYK**: every colour that is not CMYK becomes CMYK through the new
 *   profile, with the document's intent — grey as black ink;
 * - **to RGB**: CMYK and grey become the working RGB space;
 * - **to grey**: everything becomes grey ink, by its lightness;
 * - **a new CMYK profile, converting**: CMYK numbers move from the old
 *   profile to the new, the look kept as far as the new press allows.
 */
export function planColorChange(
  payload: TracePayload,
  next: DocumentColor,
  options: { assign?: boolean; registry?: ProfileRegistry } = {},
): ColorChange | { refused: ColorRefusal } {
  const registry = options.registry ?? iccProfiles
  const before = payload.settings.color ?? engineFor(undefined, registry).settings
  const oldEngine = engineFor(before, registry)
  const newEngine = engineFor(next, registry)
  // "will look different": on the way to a press, what the press cannot print — its gamut, judged
  // as the gamut warning judges it; otherwise, what the screen will show differently
  const screenLab = (c: CreativeColor, e: ColorEngine) => {
    const d = e.display(c)
    return convert(srgb(d.r, d.g, d.b), 'lab').components
  }
  const looksDifferent = (a: CreativeColor, b: CreativeColor) => deltaE2000(screenLab(a, oldEngine), screenLab(b, newEngine)) > GAMUT_TOLERANCE
  const unprintable = (a: CreativeColor) => {
    const lab = oldEngine.lab(a)
    return !!lab && newEngine.gamut({ space: 'lab', components: lab, alpha: 1 })?.inGamut === false
  }
  const missing = [...oldEngine.missing(), ...newEngine.missing()]
  const hasCmyk = (e: ColorEngine) => !!e.cmykProfile

  let fn: ColorMap
  let kind: ConversionKind
  if (options.assign) {
    // the numbers stay: nothing to convert, but say how many colours will look different
    kind = 'assign'
    fn = (c) => c
    const tally: Tally = { pairs: new Map(), uses: 0, spots: 0, swatches: 0 }
    const probe = mapDocumentColors(payload, (c) => {
      if (c.space === 'cmyk' || (c.space === 'gray' && (before.gray?.id ?? null) !== (next.gray?.id ?? null))) {
        tally.uses++
        tally.pairs.set(keyOf(c), { from: c, to: c })
      }
      return c
    })
    tally.spots = probe.tally.spots
    tally.swatches = probe.tally.swatches
    return { plan: plan(kind, before, next, tally, looksDifferent, registry), settings: next, patch: null }
  }
  if (next.mode === 'cmyk' && (before.mode !== 'cmyk' || before.cmyk?.id !== next.cmyk?.id)) {
    if (!hasCmyk(newEngine)) return { refused: missing.length ? 'profileMissing' : 'needsCmykProfile' }
    kind = before.mode === 'cmyk' ? 'convert' : 'mode'
    const between = before.mode === 'cmyk' && oldEngine.cmykProfile ? profileTransform(oldEngine.cmykProfile, newEngine.cmykProfile!, { intent: next.intent, bpc: next.bpc }) : null
    if (before.mode === 'cmyk' && before.cmyk && !between) return { refused: 'profileMissing' }
    fn = (c) => {
      if (c.space === 'cmyk') return between ? { ...c, components: between(c.components) } : c
      return newEngine.convert(c, 'cmyk')
    }
  } else if (next.mode === 'rgb' && before.mode !== 'rgb') {
    kind = 'mode'
    // a CMYK colour without its profile cannot be converted, only guessed at
    let cmykWithout = false
    fn = (c) => {
      if (c.space === 'cmyk' && !hasCmyk(oldEngine)) {
        cmykWithout = true
        return c
      }
      return c.space === 'cmyk' || c.space === 'gray' ? oldEngine.convert(c, next.rgb) : c
    }
    const trial = mapDocumentColors(payload, fn)
    if (cmykWithout) return { refused: missing.length ? 'profileMissing' : 'needsCmykProfile' }
    return { plan: plan(kind, before, next, trial.tally, looksDifferent, registry), settings: next, patch: trial.patch }
  } else if (next.mode === 'gray' && before.mode !== 'gray') {
    kind = 'mode'
    const both = engineFor({ ...before, gray: next.gray }, registry)
    let cmykWithout = false
    fn = (c) => {
      if (c.space === 'gray') return c
      if (c.space === 'cmyk' && !hasCmyk(both)) {
        cmykWithout = true
        return c
      }
      return both.convert(c, 'gray')
    }
    const trial = mapDocumentColors(payload, fn)
    if (cmykWithout) return { refused: missing.length ? 'profileMissing' : 'needsCmykProfile' }
    return { plan: plan(kind, before, next, trial.tally, looksDifferent, registry), settings: next, patch: trial.patch }
  } else {
    // nothing that changes numbers: a setting
    kind = 'convert'
    fn = (c) => c
  }
  let result: ReturnType<typeof mapDocumentColors>
  try {
    result = mapDocumentColors(payload, fn)
  } catch {
    return { refused: missing.length ? 'profileMissing' : 'needsCmykProfile' }
  }
  return { plan: plan(kind, before, next, result.tally, next.mode === 'cmyk' ? (a) => unprintable(a) : looksDifferent, registry), settings: next, patch: result.patch }
}

/** The settings and the colours together, as the one step a change is. */
export function colorChangePatch(change: ColorChange, payload: TracePayload): TracePatch {
  const settings: TracePatch = { op: 'setSettings', settings: { ...payload.settings, color: change.settings } }
  return change.patch ? { op: 'batch', patches: [change.patch, settings] } : settings
}
