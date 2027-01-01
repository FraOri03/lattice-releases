import { nid } from '@/lib/id'
import { exportManifest, preflight } from './export'
import {
  CUSTOM_ASSET_REF,
  CUSTOM_INLINE_REF,
  deckFontIds,
  sceneAssetIds,
  type PitchAsset,
  type PitchAssetKind,
  type PitchBody,
  type PitchComponent,
  type PitchScene,
} from './model'

/**
 * The deck's media library (43.13, frame 556:110511).
 *
 * Pure reads and edits over `body.assets`: what each file is, where it is
 * used, whether it will be there offline, and what needs the owner's
 * attention before presenting or exporting. The screen (`AssetsMode`) and the
 * offline check read these; the bytes are always somebody else's (the vault,
 * a URL), handed in as functions so this stays testable.
 */

/* ---------------- what a file is ---------------- */

export type AssetCategory = 'image' | 'video' | 'font' | 'data'

export const ASSET_CATEGORIES: AssetCategory[] = ['image', 'video', 'font', 'data']

/** Audio sits with video: both are media that play. */
export const categoryOf = (a: PitchAsset): AssetCategory =>
  a.kind === 'audio' ? 'video' : (a.kind as AssetCategory)

/** The deck kind a picked file becomes, from its type and name. */
export function kindForFile(name: string, mime: string): PitchAssetKind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''
  if (/^font\//.test(mime) || ['woff', 'woff2', 'ttf', 'otf'].includes(ext)) return 'font'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (/json|geo\+json|csv/.test(mime) || ['json', 'geojson', 'csv'].includes(ext)) return 'data'
  return null
}

/* ---------------- where it is used ---------------- */

/** Every asset id each scene uses itself, fonts included (a font reaches every scene, through the text). */
function directUsage(body: PitchBody): Map<string, string[]> {
  const used = new Map<string, string[]>()
  const note = (id: string, sceneId: string) => {
    const list = used.get(id) ?? []
    if (!list.includes(sceneId)) list.push(sceneId)
    used.set(id, list)
  }
  for (const s of body.scenes) for (const id of sceneAssetIds(s)) note(id, s.id)
  for (const id of deckFontIds(body)) for (const s of body.scenes) note(id, s.id)
  return used
}

/** Where each asset is used; an original counts as used wherever one of its variants stands in for it. */
export function usageOf(body: PitchBody): Map<string, string[]> {
  const used = directUsage(body)
  const note = (id: string, sceneId: string) => {
    const list = used.get(id) ?? []
    if (!list.includes(sceneId)) list.push(sceneId)
    used.set(id, list)
  }
  // a variant stands in for its original: the original is "used" where the variant is
  for (const a of Object.values(body.assets)) {
    if (!a.variantOf) continue
    for (const sid of used.get(a.id) ?? []) note(a.variantOf, sid)
  }
  return used
}

/* ---------------- whether it will be there ---------------- */

export type Availability =
  /** bytes in the project: offline and in every export */
  | 'offline'
  /** read from a web address: needs the network, not embedded */
  | 'linked'
  /** being stored right now, in this session */
  | 'uploading'
  /** stopped on its way into the project */
  | 'interrupted'
  /** no bytes and no address */
  | 'missing'
  /** a font whose licence nobody has reviewed */
  | 'licence'
  /** a font kept out of exports by its licence */
  | 'not-embedded'
  /** a map's data whose camera stops or picture need attention */
  | 'coverage'

export const NEEDS_ATTENTION: ReadonlySet<Availability> = new Set(['interrupted', 'missing', 'licence', 'coverage'])

const isRemote = (src: string | undefined): boolean => !!src && /^https?:/i.test(src)

/** The map data assets whose map has a coverage problem the export would report. */
function coverageProblems(body: PitchBody): Set<string> {
  const flagged = new Set<string>()
  const maps = new Map<string, Extract<PitchComponent, { type: 'map' }>>()
  for (const s of body.scenes) for (const c of s.components) if (c.type === 'map') maps.set(c.id, c)
  for (const check of preflight(body, { includeHidden: true })) {
    if (check.code !== 'map-no-picture' && check.code !== 'map-stop-missing') continue
    const map = check.componentId ? maps.get(check.componentId) : undefined
    for (const id of [map?.imageAssetId, map?.heightAssetId, map?.worldPoster]) if (id) flagged.add(id)
  }
  return flagged
}

export function availabilityOf(a: PitchAsset, session: string, coverage: Set<string> = new Set()): Availability {
  if (a.transfer) return a.transfer.state === 'pending' && a.transfer.session === session ? 'uploading' : 'interrupted'
  if (!a.assetId && !a.src) return 'missing'
  if (a.kind === 'font') {
    if (!a.licence) return 'licence'
    if (a.licence.status === 'no-embed') return 'not-embedded'
  }
  if (coverage.has(a.id)) return 'coverage'
  if (!a.assetId && isRemote(a.src)) return 'linked'
  return 'offline'
}

/* ---------------- the rows ---------------- */

export interface LibraryRow {
  asset: PitchAsset
  category: AssetCategory
  availability: Availability
  attention: boolean
  /** scene ids, in deck order */
  usedIn: string[]
  /** variants made from this asset */
  variants: PitchAsset[]
}

/** One row per original; variants travel inside their original's row. */
export function libraryRows(body: PitchBody, session: string): LibraryRow[] {
  const usage = usageOf(body)
  const coverage = coverageProblems(body)
  const order = new Map(body.scenes.map((s, i) => [s.id, i]))
  const all = Object.values(body.assets)
  return all
    .filter((a) => !a.variantOf || !body.assets[a.variantOf])
    .map((asset) => {
      const availability = availabilityOf(asset, session, coverage)
      return {
        asset,
        category: categoryOf(asset),
        availability,
        attention: NEEDS_ATTENTION.has(availability),
        usedIn: [...(usage.get(asset.id) ?? [])].sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0)),
        variants: all.filter((v) => v.variantOf === asset.id),
      }
    })
}

export function filterRows(rows: LibraryRow[], filter: AssetCategory | 'all' | 'attention', query: string): LibraryRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter(
    (r) =>
      (filter === 'all' || (filter === 'attention' ? r.attention : r.category === filter)) &&
      (!q || r.asset.name.toLowerCase().includes(q) || r.asset.mime.toLowerCase().includes(q)),
  )
}

/* ---------------- edits ---------------- */

/** The deck with every reference to `from` pointing at `to`: components, posters, fallbacks, backgrounds, custom source. */
export function replaceAssetRefs(body: PitchBody, from: string, to: string): PitchBody {
  if (from === to) return body
  const swap = (id: string | undefined) => (id === from ? to : id)
  const inSource = (src: string | undefined) =>
    src
      ?.replace(CUSTOM_ASSET_REF, (m, id: string) => (id === from ? `pitch-asset:${to}` : m))
      .replace(CUSTOM_INLINE_REF, (m, id: string) => (id === from ? m.replace(`"${id}"`, `"${to}"`) : m))
  const component = (c: PitchComponent): PitchComponent => {
    let next = { ...c } as PitchComponent & Record<string, unknown>
    for (const key of ['assetId', 'posterAssetId', 'imageAssetId', 'heightAssetId', 'worldPoster'] as const) {
      if (typeof next[key] === 'string') next = { ...next, [key]: swap(next[key] as string) }
    }
    if (next.type === 'map' && next.layers) next = { ...next, layers: next.layers.map((l) => ({ ...l, assetId: swap(l.assetId)! })) }
    if (next.type === 'gallery') next = { ...next, items: next.items.map((i) => ({ ...i, assetId: swap(i.assetId)! })) }
    if (next.type === 'custom') next = { ...next, html: inSource(next.html) ?? '', css: inSource(next.css), js: inSource(next.js) }
    if (next.fallback?.kind === 'asset') next = { ...next, fallback: { kind: 'asset', assetId: swap(next.fallback.assetId)! } }
    return next
  }
  const scene = (s: PitchScene): PitchScene => ({
    ...s,
    backgroundAssetId: swap(s.backgroundAssetId),
    components: s.components.map(component),
  })
  return { ...body, scenes: body.scenes.map(scene) }
}

/** Patch one asset's entry. */
export const updateAsset = (body: PitchBody, id: string, patch: Partial<PitchAsset>): PitchBody =>
  body.assets[id] ? { ...body, assets: { ...body.assets, [id]: { ...body.assets[id], ...patch, id } } } : body

/** Take an asset out of the deck — only one nothing uses, with its variants. */
export function removeAsset(body: PitchBody, id: string): PitchBody {
  const usage = directUsage(body)
  const gone = [id, ...Object.values(body.assets).filter((a) => a.variantOf === id).map((a) => a.id)]
  if (gone.some((g) => usage.get(g)?.length)) return body
  const assets = { ...body.assets }
  for (const g of gone) delete assets[g]
  return { ...body, assets }
}

/** A variant made from `original`: the deck now uses it in place of the original, which is kept. */
export function addVariant(body: PitchBody, originalId: string, variant: Omit<PitchAsset, 'id' | 'variantOf'>): { body: PitchBody; id: string } {
  const id = nid('asset')
  const withVariant = { ...body, assets: { ...body.assets, [id]: { ...variant, id, variantOf: originalId } as PitchAsset } }
  return { body: replaceAssetRefs(withVariant, originalId, id), id }
}

/** Put one member of a family (the original or one of its variants) back in use. */
export function chooseVersion(body: PitchBody, originalId: string, chosen: string): PitchBody {
  const family = [originalId, ...Object.values(body.assets).filter((a) => a.variantOf === originalId).map((a) => a.id)]
  return family.filter((id) => id !== chosen).reduce((b, id) => replaceAssetRefs(b, id, chosen), body)
}

/** Which member of a family the deck uses now; the original when none is. */
export function inUse(body: PitchBody, originalId: string): string {
  const used = new Set(body.scenes.flatMap(sceneAssetIds))
  const family = [originalId, ...Object.values(body.assets).filter((a) => a.variantOf === originalId).map((a) => a.id)]
  return family.find((id) => used.has(id)) ?? originalId
}

/* ---------------- the manifest ---------------- */

/** The whole library as a file: every asset, what it is, where it is used and whether it travels. */
export function deckManifest(body: PitchBody, title: string, session: string) {
  const rows = new Map(libraryRows(body, session).map((r) => [r.asset.id, r]))
  const usage = usageOf(body)
  const titles = new Map(body.scenes.map((s, i) => [s.id, `${String(i + 1).padStart(2, '0')} · ${s.title}`]))
  const base = exportManifest({ ...body, assets: body.assets }, title)
  return {
    ...base,
    assets: base.assets.map((a) => {
      const own = body.assets[a.id]
      const row = rows.get(a.id) ?? rows.get(own?.variantOf ?? '')
      return {
        ...a,
        availability: own?.variantOf ? 'variant' : (row?.availability ?? 'offline'),
        usedIn: (usage.get(a.id) ?? []).map((id) => titles.get(id) ?? id),
        // where the bytes are, without saying anything about this browser
        stored: own?.assetId ? 'project' : own?.src ? (isRemote(own.src) ? 'link' : 'inline') : 'none',
        src: own?.src && isRemote(own.src) ? own.src : undefined,
      }
    }),
  }
}

/* ---------------- offline readiness ---------------- */

export type ReadinessCode =
  /** read from the web: download it first */
  | 'linked'
  /** the bytes could not be read */
  | 'unreadable'
  /** this browser cannot play the file's format */
  | 'codec'
  | 'interrupted'
  | 'missing'
  | 'licence'
  | 'coverage'

export interface ReadinessIssue {
  assetId: string
  code: ReadinessCode
}

export interface Readiness {
  /** used files checked */
  checked: number
  issues: ReadinessIssue[]
}

export interface ReadinessProbe {
  /** whether the bytes are here, without the network */
  readable(asset: PitchAsset): Promise<boolean>
  /** whether this browser plays a type ("" = no) */
  canPlay(mime: string): boolean
}

/** Read every used file the way a presentation without a network would (the "Check offline readiness" button). */
export async function offlineReadiness(body: PitchBody, session: string, probe: ReadinessProbe): Promise<Readiness> {
  const usage = directUsage(body)
  const rows = libraryRows(body, session)
  const issues: ReadinessIssue[] = []
  let checked = 0
  const check = async (asset: PitchAsset, availability: Availability) => {
    checked++
    if (availability === 'interrupted' || availability === 'uploading') return issues.push({ assetId: asset.id, code: 'interrupted' })
    if (availability === 'missing') return issues.push({ assetId: asset.id, code: 'missing' })
    if (availability === 'linked') return issues.push({ assetId: asset.id, code: 'linked' })
    if (!(await probe.readable(asset).catch(() => false))) return issues.push({ assetId: asset.id, code: 'unreadable' })
    if ((asset.kind === 'video' || asset.kind === 'audio') && !probe.canPlay(asset.mime)) issues.push({ assetId: asset.id, code: 'codec' })
    if (availability === 'licence') issues.push({ assetId: asset.id, code: 'licence' })
    if (availability === 'coverage') issues.push({ assetId: asset.id, code: 'coverage' })
  }
  for (const row of rows) {
    // a family is checked through the members the deck uses
    const members = [row.asset, ...row.variants].filter((a) => usage.get(a.id)?.length)
    for (const a of members) await check(a, a === row.asset ? row.availability : availabilityOf(a, session))
  }
  return { checked, issues }
}
