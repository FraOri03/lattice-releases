import { nid } from '@/lib/id'
import { DEFAULT_TEXT_STYLE, createStep, createText, type ChartKind, type DeviceFrame, type MetricComponent, type PitchAsset, type PitchBody, type PitchComponent, type PitchStep } from './model'

/**
 * The Insert dialog's entries after 43: device mockups and a stack of
 * prints, the new ways to draw numbers, the quiz, the flip card, the slider
 * and the switch, and the movements that play inside a slide. Kept beside
 * `catalog.ts` so neither file runs long; `makeEntry` hands these over.
 *
 * Every movement an entry makes is a step with a patch per component, its
 * effect in the patch's `motion` and its place in the step's `timing` — the
 * same data the timeline draws, so what an entry inserts is edited there
 * like anything else.
 */

export type MoreEntryId =
  | 'phone-mockup'
  | 'tablet-mockup'
  | 'laptop-mockup'
  | 'browser-mockup'
  | 'stack'
  | 'donut'
  | 'area'
  | 'radar'
  | 'waffle'
  | 'bar-race'
  | 'counter'
  | 'progress-ring'
  | 'gauge'
  | 'quiz'
  | 'flip-card'
  | 'slider'
  | 'toggle'
  | 'stagger-list'
  | 'emphasis'
  | 'ken-burns'
  | 'arc-path'

export const MORE_ENTRIES: { id: MoreEntryId; category: 'galleries' | 'data' | 'interactive' | 'motion'; needs?: 'image' | 'images' }[] = [
  { id: 'phone-mockup', category: 'galleries', needs: 'images' },
  { id: 'tablet-mockup', category: 'galleries', needs: 'images' },
  { id: 'laptop-mockup', category: 'galleries', needs: 'images' },
  { id: 'browser-mockup', category: 'galleries', needs: 'images' },
  { id: 'stack', category: 'galleries', needs: 'images' },
  { id: 'donut', category: 'data' },
  { id: 'area', category: 'data' },
  { id: 'radar', category: 'data' },
  { id: 'waffle', category: 'data' },
  { id: 'bar-race', category: 'data' },
  { id: 'counter', category: 'data' },
  { id: 'progress-ring', category: 'data' },
  { id: 'gauge', category: 'data' },
  { id: 'quiz', category: 'interactive' },
  { id: 'flip-card', category: 'interactive' },
  { id: 'slider', category: 'interactive' },
  { id: 'toggle', category: 'interactive' },
  { id: 'stagger-list', category: 'motion' },
  { id: 'emphasis', category: 'motion' },
  { id: 'ken-burns', category: 'motion', needs: 'image' },
  { id: 'arc-path', category: 'motion' },
]

/** The words these entries start with, in English; Italian is in `pitchEditMessages`. */
export const MORE_EN = {
  phone: 'Phone mockup',
  tablet: 'Tablet mockup',
  laptop: 'Laptop mockup',
  browser: 'Browser mockup',
  stack: 'Stack of prints',
  donut: 'Donut',
  share: 'Share',
  parts: ['Product', 'Services', 'Licences', 'Other'] as string[],
  area: 'Trend',
  months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'] as string[],
  thisYear: 'This year',
  lastYear: 'Last year',
  radar: 'Radar',
  traits: ['Speed', 'Cost', 'Quality', 'Reach', 'Trust'] as string[],
  us: 'Us',
  them: 'Them',
  waffle: 'Waffle',
  barRace: 'Bar race',
  regions: ['North', 'South', 'East', 'West'] as string[],
  revenue: 'Revenue',
  year: (y: number) => String(y),
  counter: 'Counter',
  counterLabel: 'Customers',
  counterContext: 'and counting',
  ring: 'Progress ring',
  ringLabel: 'Goal reached',
  gauge: 'Gauge',
  gaugeLabel: 'Satisfaction',
  quiz: 'Quiz',
  question: 'Which region grew fastest?',
  right: 'Right: the West doubled in a year.',
  wrong: 'Not quite — look at the West.',
  flip: 'Flip card',
  front: 'The question',
  frontBody: 'Click to turn the card.',
  back: 'The answer',
  backBody: 'What the audience finds on the back.',
  slider: 'Slider',
  seats: 'Seats',
  price: 'Monthly price',
  toggle: 'Switch',
  monthly: 'Monthly',
  yearly: 'Yearly',
  plan: 'Plan',
  stagger: 'Staggered list',
  point: (n: number) => `Point ${n}`,
  emphasis: 'Emphasis',
  lookHere: 'Look here',
  kenBurns: 'Ken Burns',
  arcPath: 'Arc path',
  marker: 'Moving marker',
  stop: (n: number) => `Stop ${n}`,
}
export type MoreCopy = typeof MORE_EN

interface PickedLike {
  name: string
  width?: number
  height?: number
}

interface Made {
  components: PitchComponent[]
  assets: PitchAsset[]
  steps?: PitchStep[]
}

function centred(body: PitchBody, w: number, h: number, max = 0.6) {
  const s = Math.min(1, (body.stage.w * max) / w, (body.stage.h * max) / h)
  const cw = Math.round(w * s)
  const ch = Math.round(h * s)
  return { x: Math.round((body.stage.w - cw) / 2), y: Math.round((body.stage.h - ch) / 2), w: cw, h: ch }
}

/** A device's outer box for a screen of this shape: the frame's bezels around it. */
const DEVICE_BOX: Record<Exclude<DeviceFrame, 'desktop'>, { w: number; h: number; max: number }> = {
  phone: { w: 430, h: 880, max: 0.82 },
  tablet: { w: 900, h: 1200, max: 0.82 },
  laptop: { w: 1440, h: 900, max: 0.72 },
  browser: { w: 1440, h: 900, max: 0.72 },
}

const chart = (body: PitchBody, name: string, kind: ChartKind, categories: string[], series: { name: string; values: number[] }[], extra: Record<string, unknown> = {}): PitchComponent => ({
  id: nid('cmp'),
  type: 'chart',
  name,
  chart: kind,
  data: { categories, series },
  title: '',
  showLegend: true,
  grow: true,
  ...centred(body, kind === 'donut' || kind === 'radar' || kind === 'waffle' ? 900 : 1200, kind === 'donut' || kind === 'radar' || kind === 'waffle' ? 760 : 720, 0.7),
  z: 0,
  ...extra,
})

/** One step after the entry, played on its own: what a motion entry adds. */
const after = (label: string, patches: PitchStep['patches'], extra: Partial<PitchStep> = {}): PitchStep => createStep({ label, trigger: 'click', durationMs: 700, patches, ...extra })

/**
 * Make one of these entries; null when it needs a file it was not given.
 * `assetsFor` turns the picked files into project assets, as the catalog does.
 */
export function makeMoreEntry(body: PitchBody, id: MoreEntryId, files: PickedLike[], assetsFor: () => PitchAsset[], t: MoreCopy = MORE_EN): Made | null {
  switch (id) {
    case 'phone-mockup':
    case 'tablet-mockup':
    case 'laptop-mockup':
    case 'browser-mockup': {
      if (!files.length) return null
      const device = id.replace('-mockup', '') as Exclude<DeviceFrame, 'desktop'>
      const assets = assetsFor()
      const box = DEVICE_BOX[device]
      const name = t[device]
      const base = { id: nid('cmp'), name, device, ...centred(body, box.w, box.h, box.max), z: 0 }
      // one screenshot is a picture in the frame; several are screens the frame swipes through
      const c: PitchComponent =
        assets.length === 1
          ? { ...base, type: 'image', assetId: assets[0].id, alt: '', fit: 'cover' }
          : { ...base, type: 'gallery', layout: 'carousel', items: assets.map((a) => ({ assetId: a.id, alt: '' })), index: 0, columns: 1, split: 0.5 }
      // a phone or tablet slides through its screens a click at a time, as an app demo does
      const steps =
        c.type === 'gallery'
          ? assets.slice(1).map((_, k) => after(t.stop(k + 2), { [c.id]: { props: { index: k + 1 } } }, { durationMs: 650, easing: 'ease-in-out' }))
          : undefined
      return { components: [c], assets, steps }
    }
    case 'stack': {
      if (!files.length) return null
      const assets = assetsFor()
      return {
        components: [
          {
            id: nid('cmp'),
            type: 'gallery',
            name: t.stack,
            layout: 'stack',
            items: assets.map((a, k) => ({ assetId: a.id, alt: '', caption: files[k]?.name.replace(/\.[^.]+$/, '') })),
            index: 0,
            columns: 1,
            split: 0.5,
            ...centred(body, 1100, 760, 0.7),
            z: 0,
          },
        ],
        assets,
      }
    }
    case 'donut':
      return { components: [chart(body, t.donut, 'donut', t.parts, [{ name: t.share, values: [46, 28, 16, 10] }])], assets: [] }
    case 'area':
      return {
        components: [
          chart(body, t.area, 'area', t.months, [
            { name: t.thisYear, values: [12, 18, 16, 24, 30, 38] },
            { name: t.lastYear, values: [10, 12, 14, 15, 17, 20] },
          ]),
        ],
        assets: [],
      }
    case 'radar':
      return {
        components: [
          chart(body, t.radar, 'radar', t.traits, [
            { name: t.us, values: [8, 6, 9, 7, 8] },
            { name: t.them, values: [6, 8, 6, 5, 6] },
          ]),
        ],
        assets: [],
      }
    case 'waffle':
      return { components: [chart(body, t.waffle, 'waffle', t.parts, [{ name: t.share, values: [46, 28, 16, 10] }])], assets: [] }
    case 'bar-race': {
      // the bars change order and length a click at a time: the chart morphs into each year's numbers
      const years: number[][] = [
        [42, 35, 28, 20],
        [48, 39, 41, 31],
        [53, 44, 58, 49],
      ]
      const c = chart(body, t.barRace, 'hbar', t.regions, [{ name: t.revenue, values: years[0] }], { showValues: true, showLegend: false, title: t.year(2022) })
      const steps = years.slice(1).map((values, k) =>
        after(t.year(2023 + k), { [c.id]: { props: { data: { categories: t.regions, series: [{ name: t.revenue, values }] }, highlight: values.indexOf(Math.max(...values)), title: t.year(2023 + k) } } }, { durationMs: 1100, easing: 'ease-in-out' }),
      )
      return { components: [c], assets: [], steps }
    }
    case 'counter':
    case 'progress-ring':
    case 'gauge': {
      const ring = id === 'progress-ring'
      const gauge = id === 'gauge'
      const m: MetricComponent = {
        id: nid('cmp'),
        type: 'metric',
        name: ring ? t.ring : gauge ? t.gauge : t.counter,
        label: ring ? t.ringLabel : gauge ? t.gaugeLabel : t.counterLabel,
        value: ring ? '72%' : gauge ? '86' : '12,480',
        context: ring || gauge ? undefined : t.counterContext,
        count: true,
        ...(ring ? { meter: 'ring' as const, max: 100 } : gauge ? { meter: 'gauge' as const, max: 100 } : {}),
        hidden: true,
        ...(ring ? { x: 560, y: 300, w: 800, h: 420 } : gauge ? { x: 660, y: 260, w: 600, h: 560 } : { x: 160, y: 320, w: 800, h: 360 }),
        z: 0,
      }
      // it counts up from nothing as it appears
      return { components: [m], assets: [], steps: [after(m.name ?? '', { [m.id]: { hidden: false, motion: { enter: 'rise' } } }, { durationMs: 1600, easing: 'ease-out' })] }
    }
    case 'quiz': {
      const question = createText(t.question, { name: t.quiz, x: 160, y: 140, w: 1600, h: 140, style: { ...DEFAULT_TEXT_STYLE, size: 60, weight: 700 } })
      const control: PitchComponent = {
        id: nid('cmp'),
        type: 'control',
        name: t.quiz,
        param: 'answer',
        style: 'quiz',
        options: t.regions.map((label, k) => ({ value: String.fromCharCode(97 + k), label })),
        value: '',
        answer: 'd',
        feedback: { right: t.right, wrong: t.wrong },
        x: 160,
        y: 340,
        w: 1600,
        h: 420,
        z: 0,
      }
      return { components: [question, control], assets: [] }
    }
    case 'flip-card':
      return {
        components: [
          {
            id: nid('cmp'),
            type: 'panels',
            name: t.flip,
            layout: 'flip',
            panels: [
              { title: t.front, body: t.frontBody },
              { title: t.back, body: t.backBody },
            ],
            open: 0,
            ...centred(body, 900, 560, 0.6),
            z: 0,
          },
        ],
        assets: [],
      }
    case 'slider':
    case 'toggle': {
      const slider = id === 'slider'
      const param = slider ? 'seats' : 'plan'
      const options = slider
        ? ['5', '10', '25', '50', '100'].map((v) => ({ value: v, label: v }))
        : [
            { value: 'monthly', label: t.monthly },
            { value: 'yearly', label: t.yearly },
          ]
      const prices = slider ? ['€45', '€80', '€175', '€300', '€500'] : ['€29', '€290']
      const control: PitchComponent = {
        id: nid('cmp'),
        type: 'control',
        name: slider ? t.slider : t.toggle,
        param,
        style: slider ? 'slider' : 'toggle',
        options,
        value: options[slider ? 1 : 0].value,
        x: 160,
        y: 220,
        w: slider ? 900 : 640,
        h: slider ? 200 : 96,
        z: 0,
      }
      const metric: PitchComponent = {
        id: nid('cmp'),
        type: 'metric',
        name: t.price,
        label: slider ? t.price : t.plan,
        value: prices[slider ? 1 : 0],
        count: true,
        x: 160,
        y: 480,
        w: 720,
        h: 320,
        z: 0,
        bind: { param, cases: Object.fromEntries(options.map((o, k) => [o.value, { fields: { value: prices[k] } }])) },
      }
      return { components: [control, metric], assets: [] }
    }
    case 'stagger-list': {
      // one click brings the whole list in, a line after another, as one step with staggered bars
      const items = [1, 2, 3, 4].map((n) =>
        createText(t.point(n), { name: t.point(n), hidden: true, x: 160, y: 220 + (n - 1) * 170, w: 1200, h: 130, style: { ...DEFAULT_TEXT_STYLE, size: 52, weight: 600 } }),
      )
      const step = after(t.stagger, Object.fromEntries(items.map((c) => [c.id, { hidden: false, motion: { enter: 'slide-left' as const, easing: 'back-out' as const } }])), {
        durationMs: 600,
        timing: Object.fromEntries(items.slice(1).map((c, k) => [c.id, { delayMs: (k + 1) * 140 }])),
      })
      return { components: items, assets: [], steps: [step] }
    }
    case 'emphasis': {
      const callout = createText(t.lookHere, {
        variant: 'callout',
        name: t.emphasis,
        x: 640,
        y: 400,
        w: 640,
        h: 200,
        box: { fill: null, radius: 20, tail: 'bottom-left' },
        style: { ...DEFAULT_TEXT_STYLE, size: 44, weight: 700, valign: 'middle', align: 'center', padding: 32 },
      })
      return { components: [callout], assets: [], steps: [after(t.emphasis, { [callout.id]: { motion: { emphasis: 'heartbeat', repeat: 2 } } }, { durationMs: 1400 })] }
    }
    case 'ken-burns': {
      if (!files.length) return null
      const [asset] = assetsFor()
      const f = files[0]
      const image: PitchComponent = { id: nid('cmp'), type: 'image', name: f.name, assetId: asset.id, alt: '', fit: 'cover', x: 0, y: 0, w: body.stage.w, h: body.stage.h, z: 0 }
      const step = createStep({
        label: t.kenBurns,
        trigger: 'after-previous',
        durationMs: 8000,
        easing: 'linear',
        patches: { [image.id]: { props: { zoom: 1.3, focal: { x: 0.62, y: 0.4 } } } },
      })
      return { components: [image], assets: [asset], steps: [step] }
    }
    case 'arc-path': {
      const dot: PitchComponent = { id: nid('cmp'), type: 'shape', name: t.marker, shape: 'ellipse', fill: body.theme.accent, stroke: null, strokeWidth: 0, x: 200, y: 720, w: 90, h: 90, z: 0 }
      const stops = [
        { x: 820, y: 360, path: 'arc-up' as const },
        { x: 1400, y: 640, path: 'arc-down' as const },
        { x: 1640, y: 220, path: 'arc-up' as const },
      ]
      return {
        components: [dot],
        assets: [],
        steps: stops.map(({ path, ...p }, k) => after(t.stop(k + 1), { [dot.id]: { ...p, motion: { path, easing: 'ease-in-out' } } }, { durationMs: 1000 })),
      }
    }
    default:
      return null
  }
}
