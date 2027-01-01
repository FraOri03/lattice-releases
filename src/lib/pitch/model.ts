import { nid } from '../id.js'
import type { JSONContent } from '@tiptap/core'
import type { ChartData } from '../present/chartData.js'
// the lists live apart so the first load, which reads this model, does not carry them (after 43)
import type { DEVICE_FRAMES, CHART_KINDS, METER_KINDS, CONTROL_STYLES, EMPHASES, EASINGS, ENTRANCES, SCENE_TRANSITIONS } from './kinds.js'

/**
 * Lattice Pitch — the deck format (43.1).
 *
 * A deck is a list of **scenes** on a 1920×1080 stage. A scene holds native
 * **components** placed on the stage, ordered **steps** (the builds inside a
 * scene), an optional **custom source block** kept exactly as written, and
 * the words the presenter says over it.
 *
 * Three rules shape every type here:
 *
 * - **Media is referenced, never inlined.** A component points at an entry in
 *   `body.assets`; the asset says where the bytes are. The exporter decides
 *   whether they travel embedded, beside the file, or not at all.
 * - **A step is a patch, and steps accumulate.** The state at step n is the
 *   base components with the patches of steps 0..n applied in order. Going
 *   back is therefore a recomputation, never an undo — which is what makes
 *   "back restores the previous step" true by construction, and what lets the
 *   PDF capture any step without playing the ones before it.
 * - **Everything has a still picture.** A component that moves, plays or runs
 *   code declares what PDF and print show instead (`fallback`). A static file
 *   format must never get a blank rectangle.
 *
 * Unknown fields survive a load and a save at every level, so a deck written
 * by a newer build round-trips through an older one.
 */

export const STAGE_W = 1920
export const STAGE_H = 1080

export const PITCH_APP = 'lattice-pitch' as const
export const PITCH_BODY_VERSION = 1

/* ---------------- theme ---------------- */

export interface PitchTheme {
  bg: string
  surface: string
  text: string
  textMuted: string
  accent: string
  fontFamily: string
  /** a heading face, when the deck uses a second one */
  headingFamily?: string
  radius: number
  chartPalette: string[]
}

export const DEFAULT_THEME: PitchTheme = {
  bg: '#ffffff',
  surface: '#f4f4f6',
  text: '#1f1f24',
  textMuted: '#71717a',
  accent: '#ff9a3c',
  fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
  radius: 12,
  chartPalette: ['#ff9a3c', '#0d99ff', '#14ae5c', '#9747ff', '#f24822'],
}

/* ---------------- assets ---------------- */

export type PitchAssetKind = 'image' | 'video' | 'audio' | 'font' | 'data'

/**
 * One file the deck uses. `src` is where the bytes can be read right now —
 * a data URL, a blob URL or an http(s) address; `assetId` ties it to the
 * project's asset registry when it lives there. An exporter resolves the
 * bytes from either and is free to re-encode them (the optimisation profiles),
 * so `src` is a location, never a promise about the encoding.
 */
export interface PitchAsset {
  id: string
  kind: PitchAssetKind
  mime: string
  name: string
  src?: string
  /** the project asset this entry is, when it is one */
  assetId?: string
  /** byte length, when known — the export report sums these */
  bytes?: number
  /** intrinsic size of a picture or video, in px */
  width?: number
  height?: number
  /** for a font: the family name a component writes in its style */
  family?: string
  /** for a video: the picture shown before it plays, and in PDF */
  posterAssetId?: string
  /** a variant made from another deck asset, which is kept (43.13) */
  variantOf?: string
  /** for a font: whether its licence lets an export carry it (43.13) */
  licence?: FontLicence
  /** bytes still on their way into the project; absent once stored (43.13) */
  transfer?: AssetTransfer
}

/**
 * A font's licence as the owner reviewed it (43.13). `embed` lets an export
 * carry the file; `no-embed` keeps it in the app only, so an export falls back
 * to the next face in the stack. Absent means not reviewed yet.
 */
export interface FontLicence {
  status: 'embed' | 'no-embed'
  attribution?: string
}

/**
 * A file added to the deck whose bytes have not reached the project yet
 * (43.13). `session` is the editing session that began it: one left by
 * another session — a closed tab, a crash — was interrupted.
 */
export interface AssetTransfer {
  state: 'pending' | 'failed'
  session: string
  error?: string
}

/* ---------------- components ---------------- */

/**
 * What a static format shows for a component (PDF, print, a PPTX picture).
 * `self` means the component draws fine as it is; `asset` points at a picture;
 * `text` is a line said in place of the thing.
 */
export type PitchFallback =
  | { kind: 'self' }
  | { kind: 'asset'; assetId: string }
  | { kind: 'text'; text: string }

export interface PitchComponentBase {
  id: string
  /** a readable layer name; the type's label when absent */
  name?: string
  x: number
  y: number
  w: number
  h: number
  /** paint order (low first) */
  z: number
  rotation?: number
  /** 0..1; absent = 1 */
  opacity?: number
  /** not drawn in the base state — a step can reveal it */
  hidden?: boolean
  /** cannot be selected or moved on the stage */
  locked?: boolean
  fallback?: PitchFallback
  /**
   * Where the component came from when it was not drawn in Pitch: `furniture`
   * for a migrated master footer, `import` for something recognised in an
   * imported HTML deck. Purely informational.
   */
  origin?: 'furniture' | 'import' | 'migration'
  /** the part of a compact slide this is (44.3): `title`, `item2`… */
  role?: string
  /** fields that follow a control's value (43.9) */
  bind?: PitchBinding
  /**
   * A device drawn around the content (after 43): a phone, a tablet, a laptop,
   * a browser window or a monitor. Pictures, videos, galleries and custom
   * blocks offer it; the box is the device's outside edge.
   */
  device?: DeviceFrame
  /** the device's body: dark (absent) or light */
  deviceTone?: 'dark' | 'light'
}

export type DeviceFrame = (typeof DEVICE_FRAMES)[number]

/**
 * Data binding (43.9): a component follows a scene parameter that a control
 * sets. Each case lists what changes for one value: whether the component is
 * shown, and fields of its own (a metric's value, a text's words, the
 * carousel's item). A value with no case leaves the component as it is.
 */
export interface PitchBinding {
  param: string
  cases: Record<string, BindCase>
}

export interface BindCase {
  hidden?: boolean
  fields?: Record<string, unknown>
}

export type TextVariant = 'heading' | 'body' | 'quote' | 'caption' | 'callout'

/** Where a callout's pointer sits (43.8). */
export type CalloutTail = 'none' | 'bottom-left' | 'bottom' | 'left'

/** The filled box behind a callout's text. */
export interface CalloutBox {
  /** null → the theme's surface */
  fill: string | null
  radius: number
  tail: CalloutTail
}

export interface TextStyle {
  fontFamily?: string
  /** 100–900 */
  weight: number
  /** stage px */
  size: number
  lineHeight: number
  /** em */
  letterSpacing: number
  italic?: boolean
  /** null → the theme's text colour */
  color: string | null
  align: 'left' | 'center' | 'right'
  valign: 'top' | 'middle' | 'bottom'
  /** inner padding, stage px */
  padding: number
}

export interface TextComponent extends PitchComponentBase {
  type: 'text'
  variant: TextVariant
  /** structured text, the shape rich documents already use */
  doc: JSONContent
  /** the plain projection of `doc`, kept in step on every edit */
  text: string
  style: TextStyle
  /** for a quote: who said it */
  citation?: string
  /** for a callout: the box and its pointer */
  box?: CalloutBox
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'triangle' | 'connector'

export interface ShapeComponent extends PitchComponentBase {
  type: 'shape'
  shape: ShapeKind
  fill: string | null
  stroke: string | null
  strokeWidth: number
  radius?: number
  /** a connector (43.8): which corner it leaves from, and its arrowheads */
  direction?: 'flat' | 'down' | 'up'
  arrowStart?: boolean
  arrowEnd?: boolean
}

export interface ImageComponent extends PitchComponentBase {
  type: 'image'
  assetId: string
  alt: string
  fit: 'cover' | 'contain' | 'fill'
  /** object-position, as CSS percentages */
  focal?: { x: number; y: number }
  /** visible part of the source, as 0..1 fractions */
  crop?: { x: number; y: number; w: number; h: number }
  radius?: number
  /** a CSS filter list, already resolved from the adjustments */
  filter?: string
  /**
   * How far the picture is pushed in inside its frame, around `focal`
   * (after 43); 1 or absent is none. A step that changes it, or the focal
   * point, moves the camera across the picture: a Ken Burns.
   */
  zoom?: number
}

export interface VideoComponent extends PitchComponentBase {
  type: 'video'
  assetId: string
  posterAssetId?: string
  autoplay: boolean
  loop: boolean
  muted: boolean
  controls: boolean
  fit: 'cover' | 'contain'
}

export interface AudioComponent extends PitchComponentBase {
  type: 'audio'
  assetId: string
  title?: string
  transcript?: string
}

export interface TableComponent extends PitchComponentBase {
  type: 'table'
  cells: string[][]
  headerRow: boolean
  fontSize: number
}

/**
 * How a chart draws its numbers. `bar` and `line` are the first two (43.6);
 * the rest came after 43. A kind this build does not know draws as bars.
 */
export type ChartKind = (typeof CHART_KINDS)[number]

export interface ChartComponent extends PitchComponentBase {
  type: 'chart'
  chart: ChartKind
  data: ChartData
  title?: string
  showLegend?: boolean
  showValues?: boolean
  /** bars rise, lines draw and rings sweep when a step reveals it (after 43) */
  grow?: boolean
  /** a category drawn at full strength while the others step back; absent: none */
  highlight?: number
}

export type MeterKind = (typeof METER_KINDS)[number]

export interface MetricComponent extends PitchComponentBase {
  type: 'metric'
  label: string
  value: string
  context?: string
  source?: string
  /** the number counts up when a step reveals it, and from one value to the next (after 43) */
  count?: boolean
  /** the number drawn as a share of `max` as well: a ring, a bar or a gauge */
  meter?: MeterKind
  /** what a full meter stands for; 100 when absent */
  max?: number
}

/**
 * A block of code the deck keeps as written — an imported interaction, a
 * three.js scene, anything Pitch has no native component for. It runs in an
 * isolated frame; `fallback` is what static formats show.
 */
export interface CustomComponent extends PitchComponentBase {
  type: 'custom'
  html: string
  css?: string
  js?: string
  /** whether the block may reach the network; off unless the owner says so */
  network?: boolean
  /** imported source as it arrived, kept from its first edit in code mode (43.11) */
  original?: CustomSource
  /**
   * The values of the `data-step` attributes inside, in order: the block hides
   * what comes after the player's step, one value per step (43.12).
   */
  steps?: number[]
}

/** `pitch-asset:<id>` in a block's source stands for a deck asset (43.12). */
export const CUSTOM_ASSET_REF = /pitch-asset:([A-Za-z0-9_-]+)/g

/** `data-pitch-asset` / `data-pitch-shared` on an empty element: its content is that asset's (43.12). */
export const CUSTOM_INLINE_REF = /data-pitch-(?:asset|shared)="([A-Za-z0-9_-]+)"/g

/** The deck assets a custom block's source refers to. */
export function customAssetIds(c: CustomComponent): string[] {
  const ids = new Set<string>()
  for (const src of [c.html, c.css, c.js]) {
    for (const m of (src ?? '').matchAll(CUSTOM_ASSET_REF)) ids.add(m[1])
    // embedded binaries and the page's shared code, inlined when the block runs
    for (const m of (src ?? '').matchAll(CUSTOM_INLINE_REF)) ids.add(m[1])
  }
  return [...ids]
}

export interface CustomSource {
  html: string
  css?: string
  js?: string
}

/** One picture in a gallery (43.9). */
export interface GalleryItem {
  assetId: string
  alt: string
  caption?: string
}

export interface GalleryComponent extends PitchComponentBase {
  type: 'gallery'
  /**
   * a carousel shows one item, a grid all of them, compare two over each
   * other; a stack (after 43) fans them as prints with the current one on top
   */
  layout: 'carousel' | 'grid' | 'compare' | 'stack'
  items: GalleryItem[]
  /** the item a carousel shows, the one the export keeps */
  index: number
  /** grid columns */
  columns: number
  /** where compare's divider sits, 0..1 from the left */
  split: number
}

export type ControlStyle = (typeof CONTROL_STYLES)[number]

/**
 * A control that sets a scene parameter (43.9). Segmented buttons, or (after
 * 43) a switch, a slider across the options, large cards, or a quiz that
 * says whether the pick was the right one.
 */
export interface ControlComponent extends PitchComponentBase {
  type: 'control'
  param: string
  options: { value: string; label: string }[]
  /**
   * the selected value: what the deck opens on, and what PDF and print keep;
   * a quiz may open on '' — nothing picked yet
   */
  value: string
  style?: ControlStyle
  /** a quiz's right option */
  answer?: string
  /** what a quiz says after a pick: the deck's words, in its language */
  feedback?: { right: string; wrong: string }
}

/** Tabs, an accordion or (after 43) a card with a back (43.9): titled panels, one open. */
export interface PanelsComponent extends PitchComponentBase {
  type: 'panels'
  /** a flip card shows panel 0 on its front and panel 1 on its back */
  layout: 'tabs' | 'accordion' | 'flip'
  panels: { title: string; body: string }[]
  /** the open panel; -1 for an accordion with all closed */
  open: number
}

/** Numbered points over a picture, each with a note (43.9). */
export interface HotspotComponent extends PitchComponentBase {
  type: 'hotspot'
  assetId?: string
  alt: string
  /** x and y as 0..1 of the box */
  spots: { x: number; y: number; label: string; body: string }[]
  /** the spot whose note is open; absent or -1 for none. A step can open one (after 43) */
  shown?: number
}

/**
 * A point on a map (43.10). On a globe `x` is longitude and `y` latitude, in
 * degrees; on a terrain or a marker map both are 0..1 of the picture, from
 * its top left.
 */
export interface MapPoint {
  x: number
  y: number
}

/** Where the camera looks: a point, how close, and for a terrain its tilt and heading in degrees. */
export interface MapStop extends MapPoint {
  label: string
  /** 1 = the whole map */
  zoom: number
  tilt?: number
  heading?: number
  /** One full turn on arrival, including when both bearings match. */
  orbit?: boolean
  surface?: import('./worldPlan.js').Surface
  duration?: number
  ease?: import('./worldPlan.js').Ease
}

export interface GeoBounds {
  west: number
  east: number
  north: number
  south: number
  projection: 'mercator' | 'linear'
}

export interface MapLayer {
  assetId: string
  opacity: number
  hidden?: boolean
}

/**
 * A globe, a terrain or a marker map (43.10). Everything it draws travels in
 * the deck — pictures as assets, points as numbers — so it needs no tiles and
 * works offline. Without WebGL (and in PDF, print and the editor) it is drawn
 * flat: the map with its markers and route.
 */
export interface MapComponent extends PitchComponentBase {
  type: 'map'
  kind: 'globe' | 'terrain' | 'markers'
  /** globe: an equirectangular picture; terrain: its colours; markers: the map itself */
  imageAssetId?: string
  /** terrain: a greyscale height picture, white highest; else the colour picture's brightness */
  heightAssetId?: string
  world?: import('./worldPlan.js').WorldStyle
  worldLive?: boolean
  worldPoster?: string
  worldAuto?: boolean
  worldSeconds?: number
  bounds?: GeoBounds
  layers?: MapLayer[]
  look?: import('./runtime/mapStyle.js').Look
  ink?: string
  contours?: boolean
  hideLabels?: boolean
  credits?: string
  /** With an explicit value, do not mistake satellite brightness for elevation. */
  interactive?: boolean
  elevation?: { min: number; max: number }
  /** terrain: how high the relief stands, 0..1 */
  relief: number
  markers: (MapPoint & { label: string })[]
  route: MapPoint[]
  stops: MapStop[]
  /** the camera stop shown; a step moves it with `props.stop` */
  stop: number
  /** how many markers show, in order; a step reveals more with `props.revealed`; absent = all */
  revealed?: number
  alt: string
  /** a globe without a picture draws the continents (after 43); `false` leaves the bare sphere */
  land?: boolean
  /** the continents' and the sea's colours; absent = from the theme */
  landColor?: string
  oceanColor?: string
  /** the graticule; absent = drawn */
  grid?: boolean
  /** marker labels' size in stage pixels; absent = 22 */
  labelSize?: number
  /** the route runs through the markers in order, growing as they are revealed */
  routeFromMarkers?: boolean
}

/** What a marker label measures when the deck does not say (after 43). */
export const MAP_LABEL_SIZE = 22

export type PitchComponent =
  | TextComponent
  | ShapeComponent
  | ImageComponent
  | VideoComponent
  | AudioComponent
  | TableComponent
  | ChartComponent
  | MetricComponent
  | CustomComponent
  | GalleryComponent
  | ControlComponent
  | PanelsComponent
  | HotspotComponent
  | MapComponent

export type PitchComponentType = PitchComponent['type']

export const COMPONENT_TYPES: PitchComponentType[] = [
  'text',
  'shape',
  'image',
  'video',
  'audio',
  'table',
  'chart',
  'metric',
  'custom',
  'gallery',
  'control',
  'panels',
  'hotspot',
  'map',
]

/* ---------------- steps ---------------- */

/**
 * What one step changes about one component. Only the keys present change;
 * `props` is a shallow patch of type-specific fields (a chart's highlighted
 * series, a map's camera stop) that the component's renderer understands.
 *
 * `motion` is how the change plays, not what it reaches (after 43): the
 * state of a step never depends on it, so going back, PDF and print ignore
 * it, and the timeline draws it on the component's bar for the step.
 */
export interface ComponentPatch {
  hidden?: boolean
  opacity?: number
  x?: number
  y?: number
  w?: number
  h?: number
  rotation?: number
  /** uniform scale around the centre; 1 = none */
  scale?: number
  props?: Record<string, unknown>
  motion?: PatchMotion
}

/** How one component's change plays in a step (after 43). */
export interface PatchMotion {
  /** how it arrives when the step reveals it; the step's own entrance when absent */
  enter?: EntranceEffect
  /** how it leaves when the step hides it; a fade when absent */
  exit?: EntranceEffect
  /** a movement played in place, on the component's bar */
  emphasis?: EmphasisEffect
  /** how many times the emphasis plays inside the bar, 1–12 */
  repeat?: number
  /** this component's curve; the step's when absent */
  easing?: PitchEasing
  /** a move along an arc bowing up or down instead of a straight line */
  path?: 'arc-up' | 'arc-down'
}

export type EmphasisEffect = (typeof EMPHASES)[number]

export type StepTrigger = 'click' | 'after-previous' | 'with-previous'

/** CSS's curves, then (after 43) an overshoot, a spring, a bounce and an elastic snap. */
export type PitchEasing = (typeof EASINGS)[number] | `cubic-bezier(${string})`

/** How an entering component arrives when the step plays; played backwards, how one leaves (after 43). */
export type EntranceEffect = (typeof ENTRANCES)[number]

export interface PitchStep {
  id: string
  /** what the presenter and the step strip call it */
  label: string
  trigger: StepTrigger
  /** for `after-previous`: wait this long first */
  delayMs?: number
  durationMs: number
  easing: PitchEasing
  /** the change this step makes, by component id */
  patches: Record<string, ComponentPatch>
  /** how components revealed by this step arrive */
  entrance?: EntranceEffect
  /** pause media playing in this scene when the step is left */
  pauseMediaOnLeave?: boolean
  /** a stage cue for this step only — never shown to the audience */
  cue?: string
  /**
   * When each component's change runs inside the step (43.7): an offset
   * after the step starts and a length of its own. A component not listed
   * runs from the step's start for the step's duration.
   */
  timing?: Record<string, StepTiming>
}

export interface StepTiming {
  delayMs?: number
  durationMs?: number
}

/** When a component's change starts in a step, and how long it lasts. */
export function timingOf(step: PitchStep, componentId: string): { delayMs: number; durationMs: number } {
  const t = step.timing?.[componentId]
  return { delayMs: Math.max(0, t?.delayMs ?? 0), durationMs: Math.max(0, t?.durationMs ?? step.durationMs) }
}

/** How long a step runs, its slowest component included. */
export function stepLength(step: PitchStep): number {
  let end = step.durationMs
  for (const id of Object.keys(step.patches)) {
    const t = timingOf(step, id)
    end = Math.max(end, t.delayMs + t.durationMs)
  }
  return end
}

/* ---------------- scenes ---------------- */

/** How a scene replaces the one before it; the last five came after 43. */
export type SceneTransition = (typeof SCENE_TRANSITIONS)[number]

export interface PitchScene {
  id: string
  title: string
  /** the chapter this scene sits in, if any */
  sectionId?: string
  /** kept in the deck, left out of presenting and export */
  hidden?: boolean
  /** CSS colour; null → the theme background */
  background: string | null
  /** a picture behind everything */
  backgroundAssetId?: string
  components: PitchComponent[]
  /**
   * Always at least one. Step 0 is the scene's entry state; its patches are
   * usually empty.
   */
  steps: PitchStep[]
  /** what the presenter says over this scene, as paragraphs */
  script: string
  /** a stage cue: shown to the presenter, never read aloud */
  cue?: string
  /** planned time on this scene, seconds */
  durationSec?: number
  transition?: SceneTransition
  transitionMs?: number
  /** editorial state, shown in the rail */
  reviewStatus?: 'draft' | 'review' | 'approved'
  /**
   * How an agent wrote it (44.3): the compact slide its layout was made from,
   * so it can be read back as one. Its parts are the components with a `role`.
   */
  made?: { kind: string; build?: string; numbered?: boolean }
  /** the step PDF and print capture when the export asks for declared steps (43.3) */
  printStep?: number
}

export interface PitchSection {
  id: string
  title: string
  collapsed?: boolean
}

export interface PitchSettings {
  /** what the deck does with motion when the viewer has not said */
  motion: 'full' | 'reduced'
  /** whether custom blocks may reach the network at all */
  network: 'off' | 'allowed'
  /** show the scene number on the stage */
  sceneNumbers?: boolean
}

export interface PitchBody {
  app: typeof PITCH_APP
  version: number
  stage: { w: number; h: number }
  theme: PitchTheme
  scenes: PitchScene[]
  sections?: PitchSection[]
  assets: Record<string, PitchAsset>
  settings: PitchSettings
  /**
   * Where the deck came from when it was not made in Pitch: the slide body it
   * was migrated from, or the HTML file it was imported from. Version history
   * keeps the original bytes; this only says which.
   */
  provenance?:
    | { kind: 'slides'; fromVersion: number }
    /** read from an HTML file or a ZIP of one; the file itself is a project asset (43.12) */
    | { kind: 'html'; fileName: string; format?: 'html' | 'zip'; originalAssetId?: string }
    /** read from a PowerPoint or OpenDocument file (43.4) */
    | { kind: 'import'; format: 'pptx' | 'odp' }
  /** who wrote this copy to the shared deck, and when (43.14) */
  editedBy?: { id: string; name: string; at: number }
  /** how many times the shared deck has been written; an AI proposal names the one it read (43.15) */
  revision?: number
}

/* ---------------- constructors ---------------- */

export const DEFAULT_TEXT_STYLE: TextStyle = {
  weight: 400,
  size: 36,
  lineHeight: 1.35,
  letterSpacing: 0,
  color: null,
  align: 'left',
  valign: 'top',
  padding: 0,
}

export function createStep(partial: Partial<PitchStep> = {}): PitchStep {
  return {
    id: nid('step'),
    label: 'Entry',
    trigger: 'click',
    durationMs: 600,
    easing: 'ease-out',
    patches: {},
    ...partial,
  }
}

export function plainDoc(text: string): JSONContent {
  const paragraphs = text.split('\n')
  return {
    type: 'doc',
    content: paragraphs.map((p) => (p ? { type: 'paragraph', content: [{ type: 'text', text: p }] } : { type: 'paragraph' })),
  }
}

export function createText(text: string, partial: Partial<TextComponent> = {}): TextComponent {
  return {
    id: nid('cmp'),
    type: 'text',
    variant: 'body',
    x: 160,
    y: 160,
    w: 960,
    h: 120,
    z: 0,
    doc: plainDoc(text),
    text,
    style: { ...DEFAULT_TEXT_STYLE },
    ...partial,
  }
}

export function createScene(title = 'Scene', partial: Partial<PitchScene> = {}): PitchScene {
  return {
    id: nid('scene'),
    title,
    background: null,
    components: [],
    steps: [createStep()],
    script: '',
    ...partial,
  }
}

export function createPitchBody(title = 'Untitled presentation'): PitchBody {
  const heading = createText(title, {
    variant: 'heading',
    x: 160,
    y: 400,
    w: 1600,
    h: 160,
    style: { ...DEFAULT_TEXT_STYLE, size: 104, weight: 700, lineHeight: 1.1, letterSpacing: -0.02 },
  })
  return {
    app: PITCH_APP,
    version: PITCH_BODY_VERSION,
    stage: { w: STAGE_W, h: STAGE_H },
    theme: { ...DEFAULT_THEME },
    scenes: [createScene(title, { components: [heading] })],
    assets: {},
    settings: { motion: 'full', network: 'off' },
  }
}

/* ---------------- reading ---------------- */

/** Scenes that present and export: hidden ones stay in the deck only. */
export const presentableScenes = (body: PitchBody): PitchScene[] => body.scenes.filter((s) => !s.hidden)

/** Digest for the file's metadata: scene count and the first lines of text. */
export function digestPitch(body: PitchBody): { slideCount: number; snippet: string } {
  const texts: string[] = []
  for (const scene of body.scenes) {
    if (scene.title.trim()) texts.push(scene.title.trim())
    for (const c of scene.components) {
      if (c.type === 'text' && c.text.trim() && c.text.trim() !== scene.title.trim()) texts.push(c.text.trim())
      if (texts.length >= 4) break
    }
    if (texts.length >= 4) break
  }
  return { slideCount: body.scenes.length, snippet: texts.join(' · ').slice(0, 160) }
}

/** Every asset id a scene uses — a component, a poster, a fallback, the background. */
export function sceneAssetIds(scene: PitchScene): string[] {
  const ids = new Set<string>()
  if (scene.backgroundAssetId) ids.add(scene.backgroundAssetId)
  for (const c of scene.components) {
    if (c.type === 'image' || c.type === 'video' || c.type === 'audio') ids.add(c.assetId)
    if (c.type === 'video' && c.posterAssetId) ids.add(c.posterAssetId)
    if (c.type === 'gallery') for (const item of c.items) ids.add(item.assetId)
    if (c.type === 'hotspot' && c.assetId) ids.add(c.assetId)
    if (c.type === 'map') for (const id of [c.imageAssetId, c.heightAssetId, c.worldPoster, ...(c.layers ?? []).map((l) => l.assetId)]) if (id) ids.add(id)
    if (c.type === 'custom') for (const id of customAssetIds(c)) ids.add(id)
    if (c.fallback?.kind === 'asset') ids.add(c.fallback.assetId)
  }
  return [...ids]
}

/** The family names a deck's text asks for: the theme's and every text style's (43.13). */
export function usedFamilies(body: PitchBody): Set<string> {
  const names = new Set<string>()
  const add = (stack: string | undefined) => {
    for (const f of (stack ?? '').split(',')) {
      const name = f.trim().replace(/^["']|["']$/g, '').toLowerCase()
      if (name) names.add(name)
    }
  }
  add(body.theme.fontFamily)
  add(body.theme.headingFamily)
  for (const s of body.scenes) for (const c of s.components) if (c.type === 'text') add(c.style.fontFamily)
  return names
}

/** The family a font asset provides: its declared family, else its name. */
export const fontFamilyOf = (a: PitchAsset): string => (a.family || a.name.replace(/\.[^.]+$/, '')).trim()

/** The font assets the deck's text uses, which travel with it (43.13). */
export function deckFontIds(body: PitchBody): string[] {
  const used = usedFamilies(body)
  return Object.values(body.assets)
    .filter((a) => a.kind === 'font' && used.has(fontFamilyOf(a).toLowerCase()))
    .map((a) => a.id)
}
