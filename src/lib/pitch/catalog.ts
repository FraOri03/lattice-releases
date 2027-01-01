import { nid } from '@/lib/id'
import {
  DEFAULT_TEXT_STYLE,
  createStep,
  createText,
  type PitchAsset,
  type PitchStep,
  type PitchBody,
  type PitchComponent,
} from './model'
import { MORE_EN, MORE_ENTRIES, makeMoreEntry, type MoreEntryId } from './catalogMore'

/**
 * What the Insert dialog offers (43.6), in the owner's eight categories.
 *
 * Every entry is either `native` — Pitch draws it, edits it and exports it —
 * or `soon`, shown disabled with the issue that brings it, the same way the
 * suite marks tools that are not there yet ("In arrivo") rather than hiding
 * them or faking them. An entry that needs a file says which kind, and the
 * dialog asks for one before calling `make`.
 */

export type CatalogCategory = 'text' | 'shapes' | 'media' | 'maps' | 'galleries' | 'data' | 'interactive' | 'motion'

export const CATALOG_CATEGORIES: CatalogCategory[] = ['text', 'shapes', 'media', 'maps', 'galleries', 'data', 'interactive', 'motion']

export type CatalogEntryId =
  | 'heading'
  | 'rich-text'
  | 'quote'
  | 'callout'
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'line'
  | 'connector'
  | 'image'
  | 'video'
  | 'audio'
  | 'globe'
  | 'terrain'
  | 'markers'
  | 'carousel'
  | 'grid'
  | 'before-after'
  | 'metric'
  | 'chart'
  | 'table'
  | 'control'
  | 'tabs'
  | 'hotspot'
  | 'accordion'
  | 'entrance'
  | 'motion-path'
  | 'step-sequence'
  | MoreEntryId

export interface CatalogEntry {
  id: CatalogEntryId
  category: CatalogCategory
  status: 'native' | 'soon'
  /** the phase-43 issue that makes a `soon` entry native */
  issue?: string
  /** a file the entry needs before it can be made; `images` takes several */
  needs?: 'image' | 'images' | 'video' | 'audio'
}

export const CATALOG: CatalogEntry[] = [
  { id: 'heading', category: 'text', status: 'native' },
  { id: 'rich-text', category: 'text', status: 'native' },
  { id: 'quote', category: 'text', status: 'native' },
  { id: 'callout', category: 'text', status: 'native' },
  { id: 'rect', category: 'shapes', status: 'native' },
  { id: 'ellipse', category: 'shapes', status: 'native' },
  { id: 'triangle', category: 'shapes', status: 'native' },
  { id: 'line', category: 'shapes', status: 'native' },
  { id: 'connector', category: 'shapes', status: 'native' },
  { id: 'image', category: 'media', status: 'native', needs: 'image' },
  { id: 'video', category: 'media', status: 'native', needs: 'video' },
  { id: 'audio', category: 'media', status: 'native', needs: 'audio' },
  // the map studio is 3D & maps (#965, after 43): globe, satellite, relief, GPS pins and tours in one
  // editor. The classic globe and the marker picture are no longer offered; decks that have them
  // keep drawing and editing them, and `makeEntry` still makes them.
  { id: 'terrain', category: 'maps', status: 'native' },
  { id: 'carousel', category: 'galleries', status: 'native', needs: 'images' },
  { id: 'grid', category: 'galleries', status: 'native', needs: 'images' },
  { id: 'before-after', category: 'galleries', status: 'native', needs: 'images' },
  { id: 'metric', category: 'data', status: 'native' },
  { id: 'chart', category: 'data', status: 'native' },
  { id: 'table', category: 'data', status: 'native' },
  { id: 'control', category: 'interactive', status: 'native' },
  { id: 'tabs', category: 'interactive', status: 'native' },
  { id: 'hotspot', category: 'interactive', status: 'native', needs: 'image' },
  { id: 'accordion', category: 'interactive', status: 'native' },
  { id: 'entrance', category: 'motion', status: 'native' },
  { id: 'motion-path', category: 'motion', status: 'native' },
  { id: 'step-sequence', category: 'motion', status: 'native' },
  // after 43: mockups, data, interactive and motion beyond the first set (catalogMore.ts)
  ...MORE_ENTRIES.map((e): CatalogEntry => ({ ...e, status: 'native' })),
]

export const entriesOf = (category: CatalogCategory): CatalogEntry[] => CATALOG.filter((e) => e.category === category)

export interface MadeComponent {
  components: PitchComponent[]
  assets: PitchAsset[]
  /** steps the entry plays, added after the scene's own (the motion entries, 43.9) */
  steps?: PitchStep[]
}

/** A file the user picked, already stored as a project asset. */
export interface PickedFile {
  name: string
  mime: string
  /** the project asset holding the bytes; the deck refers to it, never embeds it */
  assetId: string
  bytes: number
  width?: number
  height?: number
}

/** Fit a w×h box inside the stage, centred, at most `max` of its width. */
function centred(body: PitchBody, w: number, h: number, max = 0.6): { x: number; y: number; w: number; h: number } {
  const limitW = body.stage.w * max
  const limitH = body.stage.h * max
  const s = Math.min(1, limitW / w, limitH / h)
  const cw = Math.round(w * s)
  const ch = Math.round(h * s)
  return { x: Math.round((body.stage.w - cw) / 2), y: Math.round((body.stage.h - ch) / 2), w: cw, h: ch }
}

export const assetFor = (kind: PitchAsset['kind'], file: PickedFile): PitchAsset => ({
  id: nid('asset'),
  kind,
  mime: file.mime,
  name: file.name,
  assetId: file.assetId,
  bytes: file.bytes,
  ...(file.width ? { width: file.width, height: file.height } : {}),
})

/**
 * The words an inserted component starts with (after 43): English here, the
 * user's language from `lib/i18n/pitchEditMessages` (`entryCopy`). Before,
 * an Italian deck got "A story worth presenting" and "Option A".
 */
export const ENTRY_EN = {
  heading: 'A story worth presenting',
  headingName: 'Heading',
  body: 'Start with the idea.\nAdd context with rich text.',
  bodyName: 'Text',
  quote: 'Make every scene count.',
  quoteName: 'Quote',
  citation: 'Source',
  callout: 'One thing to remember.',
  calloutName: 'Callout',
  triangle: 'Triangle',
  connector: 'Connector',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  metric: 'Metric',
  metricContext: 'What the number means',
  chart: 'Chart',
  series: (n: number) => `Series ${n}`,
  table: 'Table',
  column: (n: number) => `Column ${n}`,
  globe: 'Globe',
  europe: 'Europe',
  terrain: 'Terrain',
  map: 'Map',
  start: 'Start',
  finish: 'Finish',
  overview: 'Overview',
  beforeAfter: 'Before & after',
  gridGallery: 'Grid gallery',
  carousel: 'Carousel',
  control: 'Control',
  option: (letter: string) => `Option ${letter}`,
  linkedMetric: 'Linked metric',
  result: 'Result',
  tabs: 'Tabs',
  accordion: 'Accordion',
  panelTitles: ['First', 'Second', 'Third'] as string[],
  panelBody: (title: string) => `What the ${title.toLowerCase()} panel says.`,
  hotspots: 'Hotspots',
  firstPoint: 'First point',
  firstPointBody: 'What to notice here.',
  secondPoint: 'Second point',
  secondPointBody: 'And here.',
  entranceText: 'Enters on the next click',
  entrance: 'Entrance',
  movingMarker: 'Moving marker',
  point: (n: number) => `Point ${n}`,
  stop: (n: number) => `Stop ${n}`,
  more: MORE_EN,
}
export type EntryCopy = typeof ENTRY_EN

/** Make what an entry inserts; null for an entry that is not native or lacks its file. */
export function makeEntry(body: PitchBody, id: CatalogEntryId, picked?: PickedFile | PickedFile[], t: EntryCopy = ENTRY_EN): MadeComponent | null {
  const files = Array.isArray(picked) ? picked : picked ? [picked] : []
  const file = files[0]
  const one = (c: PitchComponent, assets: PitchAsset[] = []): MadeComponent => ({ components: [c], assets })
  switch (id) {
    case 'heading':
      return one(
        createText(t.heading, {
          variant: 'heading',
          name: t.headingName,
          x: 160,
          y: 160,
          w: 1600,
          h: 280,
          style: { ...DEFAULT_TEXT_STYLE, size: 104, weight: 700, lineHeight: 1.05, letterSpacing: -0.02 },
        }),
      )
    case 'rich-text':
      return one(createText(t.body, { name: t.bodyName, x: 160, y: 480, w: 1200, h: 200 }))
    case 'quote':
      return one(
        createText(t.quote, {
          variant: 'quote',
          name: t.quoteName,
          citation: t.citation,
          x: 320,
          y: 380,
          w: 1280,
          h: 280,
          style: { ...DEFAULT_TEXT_STYLE, size: 64, weight: 600, align: 'center', valign: 'middle', lineHeight: 1.2 },
        }),
      )
    case 'callout':
      return one(
        createText(t.callout, {
          variant: 'callout',
          name: t.calloutName,
          x: 640,
          y: 400,
          w: 640,
          h: 200,
          box: { fill: null, radius: 20, tail: 'bottom-left' },
          style: { ...DEFAULT_TEXT_STYLE, size: 40, weight: 600, valign: 'middle', padding: 32 },
        }),
      )
    case 'triangle':
      return one({
        id: nid('cmp'),
        type: 'shape',
        name: t.triangle,
        shape: 'triangle',
        fill: body.theme.accent,
        stroke: null,
        strokeWidth: 0,
        ...centred(body, 400, 340),
        z: 0,
      })
    case 'connector':
      return one({
        id: nid('cmp'),
        type: 'shape',
        name: t.connector,
        shape: 'connector',
        direction: 'down',
        arrowEnd: true,
        fill: null,
        stroke: body.theme.text,
        strokeWidth: 4,
        x: 640,
        y: 360,
        w: 640,
        h: 280,
        z: 0,
      })
    case 'rect':
    case 'ellipse':
      return one({
        id: nid('cmp'),
        type: 'shape',
        name: id === 'rect' ? t.rectangle : t.ellipse,
        shape: id,
        fill: body.theme.accent,
        stroke: null,
        strokeWidth: 0,
        ...(id === 'rect' ? { radius: body.theme.radius } : {}),
        ...centred(body, 480, 320),
        z: 0,
      })
    case 'line':
      return one({ id: nid('cmp'), type: 'shape', name: t.line, shape: 'line', fill: null, stroke: body.theme.text, strokeWidth: 4, x: 560, y: 520, w: 800, h: 40, z: 0 })
    case 'metric':
      return one({ id: nid('cmp'), type: 'metric', name: t.metric, label: t.metric, value: '42%', context: t.metricContext, x: 160, y: 320, w: 640, h: 360, z: 0 })
    case 'chart':
      return one({
        id: nid('cmp'),
        type: 'chart',
        name: t.chart,
        chart: 'bar',
        data: { categories: ['A', 'B', 'C'], series: [{ name: t.series(1), values: [3, 5, 4] }] },
        title: '',
        showLegend: true,
        ...centred(body, 1200, 720, 0.7),
        z: 0,
      })
    case 'table':
      return one({
        id: nid('cmp'),
        type: 'table',
        name: t.table,
        cells: [
          [t.column(1), t.column(2), t.column(3)],
          ['', '', ''],
          ['', '', ''],
        ],
        headerRow: true,
        fontSize: 28,
        ...centred(body, 1200, 360, 0.7),
        z: 0,
      })
    case 'image': {
      if (!file) return null
      const asset = assetFor('image', file)
      return one(
        { id: nid('cmp'), type: 'image', name: file.name, assetId: asset.id, alt: '', fit: 'cover', ...centred(body, file.width ?? 1280, file.height ?? 720), z: 0 },
        [asset],
      )
    }
    case 'video': {
      if (!file) return null
      const asset = assetFor('video', file)
      return one(
        { id: nid('cmp'), type: 'video', name: file.name, assetId: asset.id, autoplay: false, loop: false, muted: false, controls: true, fit: 'contain', ...centred(body, file.width ?? 1280, file.height ?? 720), z: 0 },
        [asset],
      )
    }
    case 'audio': {
      if (!file) return null
      const asset = assetFor('audio', file)
      return one({ id: nid('cmp'), type: 'audio', name: file.name, assetId: asset.id, title: file.name, x: 560, y: 440, w: 800, h: 200, z: 0 }, [asset])
    }
    case 'globe':
      // a route across Europe with two camera stops; the owner replaces the places
      return one({
        id: nid('cmp'),
        type: 'map',
        name: t.globe,
        kind: 'globe',
        relief: 0,
        markers: [
          { label: 'Milano', x: 9.19, y: 45.46 },
          { label: 'Paris', x: 2.35, y: 48.86 },
          { label: 'Lisboa', x: -9.14, y: 38.72 },
        ],
        route: [
          { x: 9.19, y: 45.46 },
          { x: 2.35, y: 48.86 },
          { x: -9.14, y: 38.72 },
        ],
        stops: [
          { label: t.europe, x: 5, y: 40, zoom: 1 },
          { label: 'Milano', x: 9.19, y: 45.46, zoom: 3 },
        ],
        stop: 0,
        alt: '',
        ...centred(body, 900, 900, 0.8),
        z: 0,
      })
    case 'terrain':
    case 'markers': {
      // the studio's blank map (#965): the studio opens on it, and nothing reaches the slide until it is saved
      if (id === 'terrain' && !file)
        return one({
          id: nid('cmp'),
          type: 'map',
          name: t.map,
          kind: 'terrain',
          relief: 0.4,
          interactive: true,
          markers: [],
          route: [],
          routeFromMarkers: true,
          stops: [{ label: t.overview, x: 0.5, y: 0.5, zoom: 1, tilt: 55, heading: 0 }],
          stop: 0,
          alt: '',
          ...centred(body, 1600, 900, 0.9),
          z: 0,
        })
      if (!file) return null
      const asset = assetFor('image', file)
      return one(
        {
          id: nid('cmp'),
          type: 'map',
          name: id === 'terrain' ? t.terrain : t.map,
          kind: id,
          imageAssetId: asset.id,
          relief: id === 'terrain' ? 0.3 : 0,
          markers: [
            { label: t.start, x: 0.3, y: 0.6 },
            { label: t.finish, x: 0.7, y: 0.35 },
          ],
          route: [
            { x: 0.3, y: 0.6 },
            { x: 0.5, y: 0.5 },
            { x: 0.7, y: 0.35 },
          ],
          stops: [
            { label: t.overview, x: 0.5, y: 0.5, zoom: 1, ...(id === 'terrain' ? { tilt: 55, heading: 0 } : {}) },
            { label: t.finish, x: 0.7, y: 0.35, zoom: 2.5, ...(id === 'terrain' ? { tilt: 35, heading: 30 } : {}) },
          ],
          stop: 0,
          alt: '',
          ...centred(body, file.width ?? 1600, file.height ?? 900, 0.8),
          z: 0,
        },
        [asset],
      )
    }
    case 'carousel':
    case 'grid':
    case 'before-after': {
      if (!files.length) return null
      const assets = files.map((f) => assetFor('image', f))
      const layout = id === 'before-after' ? 'compare' : id
      const first = files[0]
      const size = layout === 'grid' ? centred(body, 1440, 760, 0.8) : centred(body, first.width ?? 1280, first.height ?? 720, 0.7)
      return {
        components: [
          {
            id: nid('cmp'),
            type: 'gallery',
            name: id === 'before-after' ? t.beforeAfter : id === 'grid' ? t.gridGallery : t.carousel,
            layout,
            items: assets.map((a, k) => ({ assetId: a.id, alt: '', caption: layout === 'compare' ? undefined : files[k].name.replace(/\.[^.]+$/, '') })),
            index: 0,
            columns: Math.min(3, Math.max(1, files.length)),
            split: 0.5,
            ...size,
            z: 0,
          },
        ],
        assets,
      }
    }
    case 'control': {
      // a control comes with a metric that follows it, so the binding is there to edit
      const param = 'choice'
      const control: PitchComponent = {
        id: nid('cmp'),
        type: 'control',
        name: t.control,
        param,
        options: [
          { value: 'a', label: t.option('A') },
          { value: 'b', label: t.option('B') },
        ],
        value: 'a',
        x: 160,
        y: 240,
        w: 560,
        h: 72,
        z: 0,
      }
      const metric: PitchComponent = {
        id: nid('cmp'),
        type: 'metric',
        name: t.linkedMetric,
        label: t.result,
        value: '54%',
        x: 160,
        y: 360,
        w: 640,
        h: 320,
        z: 0,
        bind: { param, cases: { a: { fields: { value: '54%' } }, b: { fields: { value: '61%' } } } },
      }
      return { components: [control, metric], assets: [] }
    }
    case 'tabs':
    case 'accordion':
      return one({
        id: nid('cmp'),
        type: 'panels',
        name: id === 'tabs' ? t.tabs : t.accordion,
        layout: id,
        panels: [
          ...t.panelTitles.map((title) => ({ title, body: t.panelBody(title) })),
        ],
        open: 0,
        ...centred(body, 1100, 520, 0.7),
        z: 0,
      })
    case 'hotspot': {
      if (!file) return null
      const asset = assetFor('image', file)
      return one(
        {
          id: nid('cmp'),
          type: 'hotspot',
          name: t.hotspots,
          assetId: asset.id,
          alt: '',
          spots: [
            { x: 0.3, y: 0.4, label: t.firstPoint, body: t.firstPointBody },
            { x: 0.65, y: 0.6, label: t.secondPoint, body: t.secondPointBody },
          ],
          ...centred(body, file.width ?? 1280, file.height ?? 720, 0.7),
          z: 0,
        },
        [asset],
      )
    }
    case 'entrance': {
      const text = createText(t.entranceText, { name: t.entrance, hidden: true, x: 160, y: 420, w: 1200, h: 160, style: { ...DEFAULT_TEXT_STYLE, size: 64, weight: 700 } })
      return { components: [text], assets: [], steps: [createStep({ label: t.entrance, entrance: 'rise', durationMs: 700, patches: { [text.id]: { hidden: false } } })] }
    }
    case 'step-sequence': {
      const items = [1, 2, 3].map((n) =>
        createText(t.point(n), { name: t.point(n), hidden: true, x: 160, y: 260 + (n - 1) * 180, w: 1200, h: 140, style: { ...DEFAULT_TEXT_STYLE, size: 52, weight: 600 } }),
      )
      return { components: items, assets: [], steps: items.map((c, k) => createStep({ label: t.point(k + 1), entrance: 'slide-left', patches: { [c.id]: { hidden: false } } })) }
    }
    case 'motion-path': {
      // a marker that travels through three stops, one per click
      const dot: PitchComponent = { id: nid('cmp'), type: 'shape', name: t.movingMarker, shape: 'ellipse', fill: body.theme.accent, stroke: null, strokeWidth: 0, x: 200, y: 700, w: 80, h: 80, z: 0 }
      const stops = [
        { x: 720, y: 420 },
        { x: 1240, y: 560 },
        { x: 1640, y: 240 },
      ]
      return {
        components: [dot],
        assets: [],
        steps: stops.map((p, k) => createStep({ label: t.stop(k + 1), durationMs: 900, easing: 'ease-in-out', patches: { [dot.id]: p } })),
      }
    }
    default:
      if (MORE_ENTRIES.some((e) => e.id === id)) return makeMoreEntry(body, id as MoreEntryId, files, () => files.map((f) => assetFor('image', f)), t.more)
      return null
  }
}
