import { isEase, isSurface, normalizeWorld } from './worldPlan.js'
import { isLook } from './runtime/mapStyle.js'
import { validBounds } from './geo.js'
import { nid } from '../id.js'
import {
  COMPONENT_TYPES,
  DEFAULT_TEXT_STYLE,
  DEFAULT_THEME,
  PITCH_APP,
  PITCH_BODY_VERSION,
  STAGE_H,
  STAGE_W,
  createPitchBody,
  createStep,
  plainDoc,
  type PitchAsset,
  type PitchAssetKind,
  type PitchBody,
  type PitchComponent,
  type PitchEasing,
  type PitchScene,
  type PitchSection,
  type PitchStep,
  type PitchTheme,
  type StepTrigger,
  type TextStyle,
} from './model.js'
import { EASINGS } from './kinds.js'

/**
 * Repair a Pitch body (43.1). Whatever storage returns, the result is a valid,
 * current-version body — and every field this build does not know is kept, at
 * every level, so a newer deck survives a round trip through an older build.
 */

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)
const id = (v: unknown, prefix: string): string => (typeof v === 'string' && v ? v : nid(prefix))

const ASSET_KINDS: PitchAssetKind[] = ['image', 'video', 'audio', 'font', 'data']
const TRIGGERS: StepTrigger[] = ['click', 'after-previous', 'with-previous']
const ALIGNS = ['left', 'center', 'right'] as const
const VALIGNS = ['top', 'middle', 'bottom'] as const

function sanitizeTheme(raw: unknown): PitchTheme {
  const t = isRec(raw) ? raw : {}
  const palette = Array.isArray(t.chartPalette) ? t.chartPalette.filter((c): c is string => typeof c === 'string') : []
  return {
    ...(t as object),
    bg: str(t.bg, DEFAULT_THEME.bg),
    surface: str(t.surface, DEFAULT_THEME.surface),
    text: str(t.text, DEFAULT_THEME.text),
    textMuted: str(t.textMuted, DEFAULT_THEME.textMuted),
    accent: str(t.accent, DEFAULT_THEME.accent),
    fontFamily: str(t.fontFamily, DEFAULT_THEME.fontFamily),
    radius: finite(t.radius, DEFAULT_THEME.radius),
    chartPalette: palette.length ? palette : [...DEFAULT_THEME.chartPalette],
  } as PitchTheme
}

function sanitizeAsset(key: string, raw: unknown): PitchAsset | null {
  if (!isRec(raw)) return null
  const kind = ASSET_KINDS.includes(raw.kind as PitchAssetKind) ? (raw.kind as PitchAssetKind) : null
  if (!kind) return null
  return {
    ...(raw as object),
    id: key,
    kind,
    mime: str(raw.mime, 'application/octet-stream'),
    name: str(raw.name, key),
  } as PitchAsset
}

function sanitizeTextStyle(raw: unknown): TextStyle {
  const s = isRec(raw) ? raw : {}
  return {
    ...(s as object),
    weight: Math.max(100, Math.min(900, finite(s.weight, DEFAULT_TEXT_STYLE.weight))),
    size: Math.max(1, finite(s.size, DEFAULT_TEXT_STYLE.size)),
    lineHeight: Math.max(0.5, finite(s.lineHeight, DEFAULT_TEXT_STYLE.lineHeight)),
    letterSpacing: finite(s.letterSpacing, 0),
    color: typeof s.color === 'string' ? s.color : null,
    align: ALIGNS.includes(s.align as 'left') ? (s.align as 'left') : 'left',
    valign: VALIGNS.includes(s.valign as 'top') ? (s.valign as 'top') : 'top',
    padding: Math.max(0, finite(s.padding, 0)),
  } as TextStyle
}

function sanitizeComponent(raw: unknown): PitchComponent | null {
  if (!isRec(raw)) return null
  const type = str(raw.type)
  if (!type) return null
  const base = {
    ...(raw as object),
    id: id(raw.id, 'cmp'),
    x: finite(raw.x, 0),
    y: finite(raw.y, 0),
    w: Math.max(1, finite(raw.w, 100)),
    h: Math.max(1, finite(raw.h, 40)),
    z: finite(raw.z, 0),
    bind: sanitizeBinding(raw.bind),
  } as Rec
  // a type this build has never heard of is kept whole: the runtime draws its
  // fallback, and a newer build gets it back intact
  if (!COMPONENT_TYPES.includes(type as PitchComponent['type'])) return base as unknown as PitchComponent
  if (type === 'text') {
    const text = str(raw.text)
    return {
      ...base,
      variant: ['heading', 'body', 'quote', 'caption', 'callout'].includes(raw.variant as string) ? raw.variant : 'body',
      text,
      doc: isRec(raw.doc) ? raw.doc : plainDoc(text),
      style: sanitizeTextStyle(raw.style),
      box: isRec(raw.box)
        ? {
            fill: typeof raw.box.fill === 'string' ? raw.box.fill : null,
            radius: Math.max(0, finite(raw.box.radius, 16)),
            tail: ['none', 'bottom-left', 'bottom', 'left'].includes(raw.box.tail as string) ? raw.box.tail : 'none',
          }
        : undefined,
    } as unknown as PitchComponent
  }
  if ((type === 'image' || type === 'video' || type === 'audio') && typeof raw.assetId !== 'string') return null
  if (type === 'image') return { ...base, alt: str(raw.alt), fit: ['cover', 'contain', 'fill'].includes(raw.fit as string) ? raw.fit : 'cover' } as unknown as PitchComponent
  if (type === 'table') {
    const cells = Array.isArray(raw.cells) ? raw.cells.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [])) : [['']]
    return { ...base, cells, headerRow: raw.headerRow === true, fontSize: finite(raw.fontSize, 28) } as unknown as PitchComponent
  }
  if (type === 'custom') {
    const opt = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    const original = isRec(raw.original) ? { html: str(raw.original.html), css: opt(raw.original.css), js: opt(raw.original.js) } : undefined
    const steps = Array.isArray(raw.steps) ? raw.steps.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : undefined
    return { ...base, html: str(raw.html), css: opt(raw.css), js: opt(raw.js), network: raw.network === true, original, steps: steps?.length ? steps : undefined } as unknown as PitchComponent
  }
  if (type === 'gallery') {
    const items = (Array.isArray(raw.items) ? raw.items : [])
      .filter((i): i is Rec => isRec(i) && typeof i.assetId === 'string')
      .map((i) => ({ assetId: i.assetId as string, alt: str(i.alt), ...(typeof i.caption === 'string' && i.caption ? { caption: i.caption } : {}) }))
    return {
      ...base,
      layout: ['carousel', 'grid', 'compare', 'stack'].includes(raw.layout as string) ? raw.layout : 'carousel',
      items,
      index: Math.max(0, Math.min(items.length - 1, Math.floor(finite(raw.index, 0)))) || 0,
      columns: Math.max(1, Math.min(6, Math.floor(finite(raw.columns, 3)))),
      split: Math.max(0, Math.min(1, finite(raw.split, 0.5))),
    } as unknown as PitchComponent
  }
  if (type === 'control') {
    const seen = new Set<string>()
    const options = (Array.isArray(raw.options) ? raw.options : [])
      .filter((o): o is Rec => isRec(o) && typeof o.value === 'string' && !seen.has(o.value) && !!seen.add(o.value))
      .map((o) => ({ value: o.value as string, label: str(o.label, o.value as string) }))
    if (!options.length) options.push({ value: 'a', label: 'A' })
    // a quiz opens with nothing picked (after 43)
    const open = raw.style === 'quiz' && raw.value === ''
    const value = open || options.some((o) => o.value === raw.value) ? (raw.value as string) : options[0].value
    return { ...base, param: str(raw.param, 'param') || 'param', options, value } as unknown as PitchComponent
  }
  if (type === 'panels') {
    const panels = (Array.isArray(raw.panels) ? raw.panels : []).filter(isRec).map((p) => ({ title: str(p.title), body: str(p.body) }))
    if (!panels.length) panels.push({ title: '', body: '' })
    const layout = raw.layout === 'accordion' || raw.layout === 'flip' ? raw.layout : 'tabs'
    const open = Math.floor(finite(raw.open, 0))
    return { ...base, layout, panels, open: Math.max(layout === 'accordion' ? -1 : 0, Math.min(panels.length - 1, open)) } as unknown as PitchComponent
  }
  if (type === 'hotspot') {
    const unit = (v: unknown) => Math.max(0, Math.min(1, finite(v, 0.5)))
    const spots = (Array.isArray(raw.spots) ? raw.spots : []).filter(isRec).map((p) => ({ x: unit(p.x), y: unit(p.y), label: str(p.label), body: str(p.body) }))
    return { ...base, assetId: typeof raw.assetId === 'string' ? raw.assetId : undefined, alt: str(raw.alt), spots } as unknown as PitchComponent
  }
  if (type === 'map') return sanitizeMap(base)
  return base as unknown as PitchComponent
}

/** A map keeps points inside its range: degrees on a globe, 0..1 on a picture (43.10). */
function sanitizeMap(raw: Rec): PitchComponent {
  const kind = raw.kind === 'globe' || raw.kind === 'terrain' ? raw.kind : 'markers'
  const clamp = (v: unknown, lo: number, hi: number, d: number) => Math.max(lo, Math.min(hi, finite(v, d)))
  const world = kind === 'globe' ? normalizeWorld(raw.world) : undefined
  const maxLat = world ? 85.051129 : 85
  const point = (p: Rec) =>
    kind === 'globe' ? { x: clamp(p.x, -180, 180, 0), y: clamp(p.y, -maxLat, maxLat, 0) } : { x: clamp(p.x, 0, 1, 0.5), y: clamp(p.y, 0, 1, 0.5) }
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRec) : [])
  const stops = list(raw.stops).map((p) => ({
    label: str(p.label),
    ...point(p),
    zoom: world ? clamp(p.zoom, 0, 19, 1) : clamp(p.zoom, 1, 20, 1),
    ...(world && isEase(p.ease) ? { ease:p.ease } : {}),
    ...(world && Number.isFinite(p.duration) ? { duration:clamp(p.duration,.1,120,3) } : {}),
    ...(world && isSurface(p.surface) ? { surface:p.surface } : {}),
    ...(p.orbit === true ? { orbit: true } : {}),
    ...(Number.isFinite(p.tilt) ? { tilt: clamp(p.tilt, 0, world ? 80 : 85, 45) } : {}),
    ...(Number.isFinite(p.heading) ? { heading: ((finite(p.heading, 0) % 360) + 360) % 360 } : {}),
  }))
  if (!stops.length) stops.push({ label: '', ...point({}), zoom: 1 })
  const markers = list(raw.markers).map((p) => ({ label: str(p.label), ...point(p) }))
  return {
    ...raw,
    kind,
    world,
    worldLive: world && raw.worldLive === true,
    worldAuto: world && raw.worldAuto !== false,
    worldSeconds: world && clamp(raw.worldSeconds, 1, 12, 3),
    worldPoster: world && typeof raw.worldPoster === 'string' ? raw.worldPoster : undefined,
    imageAssetId: typeof raw.imageAssetId === 'string' ? raw.imageAssetId : undefined,
    heightAssetId: typeof raw.heightAssetId === 'string' ? raw.heightAssetId : undefined,
    look: isLook(raw.look) ? raw.look : undefined,
    ink: typeof raw.ink === 'string' && /^#[0-9a-f]{6}$/i.test(raw.ink) ? raw.ink : undefined,
    contours: raw.contours === true,
    hideLabels: raw.hideLabels === true,
    bounds: validBounds(raw.bounds) ? raw.bounds : undefined,
    layers: list(raw.layers).filter((l) => typeof l.assetId === 'string' && l.assetId).slice(0, 12)
      .map((l) => ({ assetId: l.assetId, opacity: clamp(l.opacity, 0, 1, 1), hidden: l.hidden === true })),
    credits: typeof raw.credits === 'string' ? raw.credits.slice(0, 500) : undefined,
    interactive: typeof raw.interactive === 'boolean' ? raw.interactive : undefined,
    elevation: isRec(raw.elevation) && Number.isFinite(raw.elevation.min) && Number.isFinite(raw.elevation.max)
      ? { min: raw.elevation.min, max: raw.elevation.max } : undefined,
    relief: clamp(raw.relief, 0, 1, 0.2),
    markers,
    route: list(raw.route).map(point),
    stops,
    stop: Math.floor(clamp(raw.stop, 0, stops.length - 1, 0)),
    revealed: Number.isFinite(raw.revealed) ? Math.floor(clamp(raw.revealed, 0, markers.length, markers.length)) : undefined,
    alt: str(raw.alt),
    // the continents, colours and labels (after 43): absent means the default
    land: typeof raw.land === 'boolean' ? raw.land : undefined,
    landColor: typeof raw.landColor === 'string' && raw.landColor ? raw.landColor : undefined,
    oceanColor: typeof raw.oceanColor === 'string' && raw.oceanColor ? raw.oceanColor : undefined,
    grid: typeof raw.grid === 'boolean' ? raw.grid : undefined,
    labelSize: Number.isFinite(raw.labelSize) ? clamp(raw.labelSize, 8, 120, 22) : undefined,
    routeFromMarkers: raw.routeFromMarkers === true ? true : undefined,
  } as unknown as PitchComponent
}

/** A binding keeps its parameter and, per value, a flag and plain fields (43.9). */
function sanitizeBinding(raw: unknown): PitchComponent['bind'] {
  if (!isRec(raw) || typeof raw.param !== 'string' || !raw.param || !isRec(raw.cases)) return undefined
  const cases: NonNullable<PitchComponent['bind']>['cases'] = {}
  for (const [value, k] of Object.entries(raw.cases)) {
    if (!isRec(k)) continue
    const fields = isRec(k.fields) ? JSON.parse(JSON.stringify(k.fields)) as Rec : undefined
    const hidden = typeof k.hidden === 'boolean' ? k.hidden : undefined
    if (hidden === undefined && (!fields || !Object.keys(fields).length)) continue
    cases[value] = { ...(hidden !== undefined ? { hidden } : {}), ...(fields && Object.keys(fields).length ? { fields } : {}) }
  }
  return Object.keys(cases).length ? { param: raw.param, cases } : undefined
}

function sanitizeStep(raw: unknown, index: number): PitchStep {
  const s = isRec(raw) ? raw : {}
  const patches: PitchStep['patches'] = {}
  if (isRec(s.patches)) {
    for (const [k, v] of Object.entries(s.patches)) if (isRec(v)) patches[k] = v
  }
  const easing = str(s.easing)
  const timing: NonNullable<PitchStep['timing']> = {}
  if (isRec(s.timing)) {
    for (const [k, v] of Object.entries(s.timing)) {
      if (!isRec(v) || !(k in patches)) continue
      const t: { delayMs?: number; durationMs?: number } = {}
      if (Number.isFinite(v.delayMs)) t.delayMs = Math.max(0, v.delayMs as number)
      if (Number.isFinite(v.durationMs)) t.durationMs = Math.max(0, v.durationMs as number)
      if (Object.keys(t).length) timing[k] = t
    }
  }
  return {
    ...(s as object),
    id: id(s.id, 'step'),
    label: str(s.label, index === 0 ? 'Entry' : `Step ${index + 1}`),
    trigger: TRIGGERS.includes(s.trigger as StepTrigger) ? (s.trigger as StepTrigger) : 'click',
    durationMs: Math.max(0, finite(s.durationMs, 600)),
    easing: ((EASINGS as readonly string[]).includes(easing) || easing.startsWith('cubic-bezier(') ? easing : 'ease-out') as PitchEasing,
    patches,
    timing: Object.keys(timing).length ? timing : undefined,
  } as PitchStep
}

function sanitizeScene(raw: unknown, sections: Set<string>): PitchScene {
  const s = isRec(raw) ? raw : {}
  const components = Array.isArray(s.components)
    ? s.components.map(sanitizeComponent).filter((c): c is PitchComponent => !!c)
    : []
  const steps = Array.isArray(s.steps) && s.steps.length ? s.steps.map(sanitizeStep) : [createStep()]
  const sectionId = typeof s.sectionId === 'string' && sections.has(s.sectionId) ? s.sectionId : undefined
  return {
    ...(s as object),
    id: id(s.id, 'scene'),
    title: str(s.title, 'Scene'),
    background: typeof s.background === 'string' ? s.background : null,
    components,
    steps,
    script: str(s.script),
    sectionId,
    hidden: s.hidden === true ? true : undefined,
  } as PitchScene
}

function sanitizeSections(raw: unknown): PitchSection[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const out: PitchSection[] = []
  for (const item of raw) {
    if (!isRec(item) || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push({ ...(item as object), id: item.id, title: str(item.title, 'Section') } as PitchSection)
  }
  return out.length ? out : undefined
}

export const isPitchBody = (raw: unknown): boolean => isRec(raw) && raw.app === PITCH_APP

export function normalizePitchBody(raw: unknown): PitchBody {
  if (!isRec(raw) || raw.app !== PITCH_APP || !Array.isArray(raw.scenes) || raw.scenes.length === 0) {
    return createPitchBody()
  }
  const sections = sanitizeSections(raw.sections)
  const known = new Set(sections?.map((s) => s.id))
  const assets: Record<string, PitchAsset> = {}
  if (isRec(raw.assets)) {
    for (const [k, v] of Object.entries(raw.assets)) {
      const a = sanitizeAsset(k, v)
      if (a) assets[k] = a
    }
  }
  const settings = isRec(raw.settings) ? raw.settings : {}
  const stage = isRec(raw.stage) ? raw.stage : {}
  return {
    ...(raw as object),
    app: PITCH_APP,
    version: PITCH_BODY_VERSION,
    stage: { w: Math.max(1, finite(stage.w, STAGE_W)), h: Math.max(1, finite(stage.h, STAGE_H)) },
    theme: sanitizeTheme(raw.theme),
    scenes: raw.scenes.map((s) => sanitizeScene(s, known)),
    ...(sections ? { sections } : {}),
    assets,
    settings: {
      ...(settings as object),
      motion: settings.motion === 'reduced' ? 'reduced' : 'full',
      network: settings.network === 'allowed' ? 'allowed' : 'off',
    },
  } as PitchBody
}
