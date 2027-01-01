/** The same JSON contract is used in the editor, HTML player and MCP proposal tool.
 * No URLs, executable expressions, vault ids, or project credentials cross this boundary. */
export const layerKeys = ['land','water','green','roads','rail','borders','buildings','text','pins','route'] as const
export type WorldLayer = typeof layerKeys[number]
export const themes = {
  lagoon: ['#e9eadf','#84bdca','#a3c6a0','#ffffff','#b26c50','#847f78','#b4b1a7','#173847','#ee5e2e','#da491b'],
  midnight: ['#182937','#081625','#274440','#526c7c','#db9970','#7491a4','#364e62','#e7f2ef','#ffc367','#ff8651'],
  paper: ['#f8f2e6','#cecabe','#e8e4d7','#ffffff','#706558','#afa697','#d9d0be','#332e2b','#bf3e22','#bd4625'],
  electric: ['#151544','#202477','#303d67','#6a83f5','#eb669a','#8984bf','#4448a5','#afecfa','#b7ff4a','#b7ff4a'],
  spruce: ['#d3d9b8','#659ea8','#658866','#f5eede','#a74f1b','#5c6854','#b3ac92','#203e36','#f16e27','#bb471d'],
  ink: ['#252627','#101112','#363839','#67696b','#f2f0e9','#999895','#424343','#faf9f5','#ffca21','#ffca21'],
} as const
export type WorldTheme = keyof typeof themes
export interface LayerStyle { color: string; visible: boolean; opacity: number; minZoom: number }
export const surfaces = ['map','elevation','satellite'] as const
export type Surface = typeof surfaces[number]
export const isSurface = (v:unknown): v is Surface => surfaces.some(s=>s===v)

export const networks = ['motorway','arterial','local','railway','metro','tram','bus','cycle','trail','lifts','ferry','airport','bridge','tunnel','station','port'] as const
export type Network=typeof networks[number]
export interface Highlight { color?:string; width?:number; enabled?:boolean; dashed?:boolean }
export const easings=['smooth','linear','in','out','hold'] as const
export type Ease=typeof easings[number]
export const isEase=(v:unknown):v is Ease=>easings.some(k=>k===v)
export interface CityZone {standard?:boolean;latitude:number;longitude:number;radius:number;altitude:number;label:string}
export interface WorldStyle {
  cameraPath:boolean
  pathBuildings:number
  satelliteLabels:boolean
  cityMode:'auto'|'google'|'survey'|'standard'|'image'
  cityZones:CityZone[]
  roadQuery:string
  roadAccent:string
  aperture:number
  infrastructure:Partial<Record<Network,Highlight>>
  context:number
  buildings:'detailed'|'footprint'|'height'
  sourceColors:boolean
  surface: Surface
  hd: boolean
  focus: number
  low: string
  high: string
  theme: WorldTheme
  paint: Record<WorldLayer, LayerStyle>
  satellite: number
  relief: number
  pinHeight: number
  roadWidth: number
  routeWidth: number
  fontSize: number
  globe: boolean
}
export interface Location { longitude: number; latitude: number; label: string }
export interface Shot extends Location { duration?:number; ease?:Ease; surface?: Surface; zoom: number; pitch: number; bearing: number; orbit: boolean }
export interface WorldPlan { version: 1; style: WorldStyle; markers: Location[]; stops: Shot[]; automatic: boolean; seconds: number }

export function worldStyle(theme: WorldTheme = 'lagoon'): WorldStyle {
  const paint = {} as WorldStyle['paint']
  const min: Partial<Record<WorldLayer, number>> = { green: 4, text: 2, roads: 5, rail: 7, buildings: 14, borders: 1 }
  layerKeys.forEach((key, i) => {
    paint[key] = { color: themes[theme][i], visible: true, opacity: key === 'borders' ? .6 : 1, minZoom: min[key] ?? 0 }
  })
  return { theme, paint, cameraPath:false,pathBuildings:.56,satelliteLabels:false,cityMode:'google',cityZones:[],roadQuery:'',roadAccent:'#ffd149',aperture:.52, infrastructure:{}, context:.28, buildings:'detailed', sourceColors:false, surface:'map', hd:true, focus:.46, low:'#14293b', high:'#648da4', satellite: 0, relief: 0, pinHeight: 75, roadWidth: 1, routeWidth: 4, fontSize: 14, globe: true }
}

/** A new surface reuses the same layer palette, camera and physical terrain. */
export function surfaceStyle(s:WorldStyle, surface:Surface = s.surface):WorldStyle {
  if (surface === s.surface && (surface !== 'satellite' || s.satellite)) return s
  return { ...s, surface, satellite:surface==='satellite' ? s.satellite || 1 : s.satellite }
}
export const initialShot: Shot = { label: 'World', longitude: 10.83, latitude: 38, zoom: 1.65, pitch: 0, bearing: 0, orbit: false }
export const emptyPlan = (): WorldPlan => ({ version: 1, style: worldStyle(), markers: [], stops: [{ ...initialShot }], automatic: true, seconds: 3 })

const scalar = (minimum: number, maximum: number) => ({ type: 'number', minimum, maximum })
const bool = { type: 'boolean' }
const requiredObject = (properties: Record<string, object>, required: string[] = []) => ({ type: 'object', additionalProperties: false, properties, required })
const location = { longitude: scalar(-180, 180), latitude: scalar(-85.051129, 85.051129), label: { type: 'string', maxLength: 100 } }
const surface = { type:'string', enum:[...surfaces] }
const color = { type:'string', pattern:'^#[0-9a-fA-F]{6}$' }
const network=requiredObject({color,width:scalar(.5,12),enabled:bool,dashed:bool})
const layer = requiredObject({ color, visible: bool, opacity: scalar(0, 1), minZoom: scalar(0, 19) })
export const planProperties = {
  version: { type: 'integer', enum: [1] },
  style: requiredObject({
    cameraPath:bool,pathBuildings:scalar(0,1),satelliteLabels:bool,
    cityMode:{type:'string',enum:['auto','google','survey','standard','image']},
    cityZones:{type:'array',maxItems:48,items:requiredObject({...location,standard:bool,radius:scalar(100,30000),altitude:scalar(-450,9000)},
      ['latitude','longitude','radius','altitude','label'])},
    roadQuery:{type:'string',maxLength:80},roadAccent:color,
    infrastructure:requiredObject(Object.fromEntries(networks.map(k=>[k,network]))),
    context:scalar(0,1),buildings:{type:'string',enum:['detailed','footprint','height']},sourceColors:bool,
    aperture:scalar(.05,1),surface, hd:bool, focus:scalar(0,1), low:color, high:color,
    theme: { type: 'string', enum: Object.keys(themes) },
    paint: requiredObject(Object.fromEntries(layerKeys.map((key) => [key, layer]))),
    satellite: scalar(0, 1), relief: scalar(0, 3), pinHeight: scalar(0, 500), roadWidth: scalar(.2, 4), routeWidth: scalar(1, 16), fontSize: scalar(9, 28), globe: bool,
  }),
  markers: { type: 'array', maxItems: 250, items: requiredObject(location, ['longitude','latitude']) },
  stops: { type: 'array', minItems: 1, maxItems: 60, items: requiredObject({
    ...location, surface, duration:scalar(.1,120),ease:{type:'string',enum:[...easings]}, zoom: scalar(0, 19), pitch: scalar(0, 80), bearing: scalar(-180, 180), orbit: bool,
  }, ['longitude','latitude','zoom']) },
  automatic: bool, seconds: scalar(1, 12),
}
type Spec = { type: string; properties?: Record<string, Spec>; required?: string[]; minItems?: number; maxItems?: number; items?: Spec; enum?: unknown[]; pattern?: string; maxLength?: number; minimum?: number; maximum?: number }
function check(value: unknown, spec: Spec, key: string): void {
  const fail = (): never => { throw new Error('Invalid map field ' + key) }
  if (spec.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail()
    for (const k of spec.required ?? []) if (!Object.hasOwn(value, k)) throw Error('Missing ' + key + '.' + k)
    for (const [k,v] of Object.entries(value)) {
      if (!Object.hasOwn(spec.properties!, k)) throw Error('Unknown map field ' + key + '.' + k.slice(0,80))
      check(v, spec.properties![k], key + '.' + k)
    }
  } else if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length > spec.maxItems! || value.length < (spec.minItems ?? 0)) return fail()
    value.forEach((v,i) => check(v, spec.items!, key + '[' + i + ']'))
  } else if (spec.enum) {
    if (!spec.enum.includes(value)) fail()
  } else if (spec.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < spec.minimum! || value > spec.maximum!) fail()
  } else if (spec.type === 'string') {
    if (typeof value !== 'string' || value.length > (spec.maxLength ?? 100) || (spec.pattern && !new RegExp(spec.pattern).test(value))) fail()
  } else if (typeof value !== 'boolean') fail()
}

/** Partial proposals retain unspecified sections. Selecting a palette resets only the paint defaults. */
export function readPlan(raw: unknown, base = emptyPlan()): WorldPlan {
  check(raw, requiredObject(planProperties) as Spec, 'map')
  const p = raw as Partial<WorldPlan>
  const defaults = p.style?.theme ? worldStyle(p.style.theme).paint : base.style.paint
  const paint = { ...defaults }
  for (const key of layerKeys) paint[key] = { ...defaults[key], ...p.style?.paint?.[key] }
  const markers = p.markers?.map((q,i) => ({ ...q, label: q.label ?? 'Pin ' + (i + 1) })) ?? base.markers
  const stops = p.stops?.map((q,i) => ({ ...initialShot, ...q, label: q.label ?? 'View ' + (i + 1) })) ?? base.stops
  // Old decks selected the satellite solely through its opacity.
  const mode = p.style?.surface ?? (p.style?.satellite === undefined ? base.style.surface : p.style.satellite ? 'satellite' : 'map')
  const infrastructure={...base.style.infrastructure}
  if (p.style?.infrastructure && !Object.keys(p.style.infrastructure).length) {
    for(const k of networks) delete infrastructure[k]
  }
  for(const k of networks) if(p.style?.infrastructure?.[k]) infrastructure[k]={...infrastructure[k],...p.style.infrastructure[k]}
  const style = surfaceStyle({ ...base.style, ...p.style, paint, infrastructure },mode)
  return { ...base, ...p, version: 1, markers, stops, style }
}
export function normalizeWorld(raw: unknown): WorldStyle | undefined {
  if (!raw) return
  try { return readPlan({ style: raw }).style } catch { return }
}
export function worldTour(points: Location[]): Shot[] {
  return [initialShot, ...points.slice(0,59).map((p,i) => ({
    ...p, zoom: 13, pitch: 52, bearing: (i * 43 + 180) % 360 - 180, orbit: false,
  }))]
}
