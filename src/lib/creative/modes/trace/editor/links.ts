import type { CreativeReference } from '../../../core/document'
import { worldTransform } from '../../../object/tree'
import { creativeAssets } from '../../../services/assets'
import { creativeImages } from '../../../services/images'
import { effectivePpi } from '../../../services/imageInfo'
import { linkStatus, type LinkRow } from '../../../services/links'
import { batch, type TracePatch } from '../model/patch'
import { instanceCounts } from '../model/symbols'
import type { ImageDomain, TraceObject, TracePayload, TraceSymbol } from '../model/types'

/**
 * What a drawing links to (26.13), in the shared presentation of 25.6: a
 * placed image linked from the project's library, at the version it was
 * placed at, and every project symbol the drawing draws. Each is a row with a
 * status word — current, stale, missing — and what can be done about it:
 *
 *  - **update**: an image to the library's newest version of its file, a
 *    symbol's stored copy to the library's definition; one step, undoable;
 *  - **relink**: an image to another file of the library;
 *  - **embed**: an image becomes the drawing's own copy, linked to nothing —
 *    the flatten 25.6 allows, as an explicit step;
 *  - **keep in this drawing**: a project symbol the library no longer has
 *    becomes the drawing's own.
 *
 * A Forge composition is placed as a library file: Forge publishes it (28.14),
 * and it is a row like any other file. A document-to-document link — a drawing
 * placing a Forge picture through the render contract, which Forge now answers —
 * is not built here; its row would be the same shape.
 *
 * An image row also carries what prepress reads (36.25): the file's pixels,
 * and each placement's size in the drawing and **effective resolution** —
 * its pixels over the inches it covers, each axis on its own, through every
 * transform above it. **Embedded** images are rows too, flattened: there is
 * nothing to update, but there is a file whose resolution and color matter.
 */

export interface TraceLink {
  /** The shared row: the reference, its status, the name to show. */
  row: LinkRow
  kind: 'image' | 'symbol'
  /** The placements: image objects, or a symbol's instances. */
  objectIds: string[]
  /** The version placed (an image), or the stored copy's time (a symbol). */
  placed: number
  /** The newest the library has, by the same measure — 0 when it has none. */
  latest: number
  assetId?: string
  symbolId?: string
  /** An image (36.25): its pixels across and down. */
  pixelWidth?: number
  pixelHeight?: number
  /** An image: where its bytes are kept — what its header is read from. */
  blobId?: string
  /** An image the drawing holds its own copy of, linked to nothing. */
  embedded?: boolean
  /** An image: each placement, its size in document units and its effective resolution. */
  placements?: { id: string; width: number; height: number; ppi: { x: number; y: number } }[]
}

/** Each placement of an image: the size it covers through every transform above it, and its resolution there. */
function placementsOf(payload: TracePayload, ids: readonly string[], domain: ImageDomain): NonNullable<TraceLink['placements']> {
  return ids.map((id) => {
    const [a, b, c, d] = worldTransform(payload.tree, id)
    const width = Math.hypot(a, b) * domain.width
    const height = Math.hypot(c, d) * domain.height
    return { id, width, height, ppi: effectivePpi({ pixelWidth: domain.pixelWidth, pixelHeight: domain.pixelHeight, width, height }) }
  })
}

const imageBlob = (hash: string) => `image-${hash}`

/** Every link of a drawing: images by file and placed version, project symbols by symbol. */
export function traceLinks(payload: TracePayload, library: readonly TraceSymbol[]): TraceLink[] {
  const out: TraceLink[] = []
  const images = new Map<string, { domain: ImageDomain & { source: { kind: 'linked' } }; ids: string[] }>()
  const embedded = new Map<string, { domain: ImageDomain; ids: string[] }>()
  for (const o of Object.values(payload.tree.objects)) {
    if (o.domain.type !== 'trace.image') continue
    if (o.domain.source.kind !== 'linked') {
      // the drawing's own copy (36.25): one row per file it holds
      const own = embedded.get(o.domain.source.blobId)
      if (own) own.ids.push(o.id)
      else embedded.set(o.domain.source.blobId, { domain: o.domain, ids: [o.id] })
      continue
    }
    const key = `${o.domain.source.assetId}@${o.domain.source.version}`
    const entry = images.get(key)
    if (entry) entry.ids.push(o.id)
    else images.set(key, { domain: o.domain as ImageDomain & { source: { kind: 'linked' } }, ids: [o.id] })
  }
  for (const [key, { domain, ids }] of images) {
    const source = domain.source as Extract<ImageDomain['source'], { kind: 'linked' }>
    const asset = creativeAssets.get(source.assetId)
    const latest = creativeAssets.latestVersion(source.assetId)?.version ?? 0
    const reference: CreativeReference = { id: `asset:${key}`, target: { type: 'asset', assetId: source.assetId }, seenAt: source.version, mode: 'link' }
    // the file's bytes for the placed version are what the drawing shows: gone, it is missing whatever the record says
    const bytesGone = creativeImages.status(source.blobId) === 'missing'
    const status = bytesGone ? 'missing' : linkStatus(reference, asset ? { exists: true, readable: true, modifiedAt: latest } : undefined)
    out.push({
      row: { reference, status, name: asset?.name ?? domain.fileName },
      kind: 'image',
      objectIds: ids,
      placed: source.version,
      latest,
      assetId: source.assetId,
      pixelWidth: domain.pixelWidth,
      pixelHeight: domain.pixelHeight,
      blobId: source.blobId,
      placements: placementsOf(payload, ids, domain),
    })
  }
  for (const [blobId, { domain, ids }] of embedded) {
    const reference: CreativeReference = { id: `embedded:${blobId}`, target: { type: 'object', documentId: '', objectId: ids[0] }, seenAt: 0, mode: 'flattened' }
    out.push({
      row: { reference, status: creativeImages.status(blobId) === 'missing' ? 'missing' : 'flattened', name: domain.fileName },
      kind: 'image',
      objectIds: ids,
      placed: 0,
      latest: 0,
      pixelWidth: domain.pixelWidth,
      pixelHeight: domain.pixelHeight,
      blobId,
      embedded: true,
      placements: placementsOf(payload, ids, domain),
    })
  }
  const counts = instanceCounts(payload.tree)
  for (const s of payload.symbols ?? []) {
    if (s.scope !== 'project') continue
    const instances = Object.values(payload.tree.objects).filter((o) => o.domain.type === 'trace.instance' && o.domain.symbolId === s.id).map((o) => o.id)
    if (!(counts.get(s.id) ?? 0)) continue
    const live = library.find((x) => x.id === s.id)
    const reference: CreativeReference = { id: `symbol:${s.id}`, target: { type: 'symbol', symbolId: s.id, instances: counts.get(s.id) ?? 0 }, seenAt: s.updatedAt, mode: 'link' }
    const status = linkStatus(reference, live ? { exists: true, readable: true, modifiedAt: live.updatedAt } : undefined)
    out.push({ row: { reference, status, name: s.name }, kind: 'symbol', objectIds: instances, placed: s.updatedAt, latest: live?.updatedAt ?? 0, symbolId: s.id })
  }
  return out.sort((a, b) => (a.kind === b.kind ? (a.row.name ?? '').localeCompare(b.row.name ?? '') : a.kind === 'image' ? -1 : 1))
}

function withSource(o: TraceObject, source: ImageDomain['source'], extra: Partial<ImageDomain> = {}): { id: string; domain: ImageDomain } {
  return { id: o.id, domain: { ...(o.domain as ImageDomain), ...extra, source } }
}

/** Bring links up to date: images to their file's newest version, symbols' copies to the library's. */
export function updateLinks(payload: TracePayload, links: readonly TraceLink[], library: readonly TraceSymbol[]): TracePatch | null {
  const domains: { id: string; domain: ImageDomain }[] = []
  const symbols: TraceSymbol[] = []
  for (const link of links) {
    if (link.row.status !== 'stale') continue
    if (link.kind === 'image' && link.assetId) {
      const latest = creativeAssets.latestVersion(link.assetId)
      if (!latest) continue
      const blobId = imageBlob(latest.hash)
      // the new version fills the frame the placement has; its pixel size is the file's
      const px = creativeImages.get(blobId)
      for (const id of link.objectIds) {
        const o = payload.tree.objects[id]
        if (!o) continue
        domains.push(withSource(o, { kind: 'linked', assetId: link.assetId, version: latest.version, blobId }, px ? { pixelWidth: px.width, pixelHeight: px.height } : {}))
      }
    } else if (link.kind === 'symbol' && link.symbolId) {
      const live = library.find((s) => s.id === link.symbolId)
      if (live) symbols.push(live)
    }
  }
  const nextSymbols = symbols.length ? (payload.symbols ?? []).map((s) => symbols.find((x) => x.id === s.id) ?? s) : null
  return batch([{ op: 'setDomain', entries: domains }, nextSymbols ? { op: 'setSymbols', symbols: nextSymbols } : null])
}

/** Point an image link's placements at another file of the library, at its newest version. */
export function relinkImages(payload: TracePayload, link: TraceLink, assetId: string): TracePatch | null {
  const latest = creativeAssets.latestVersion(assetId)
  const asset = creativeAssets.get(assetId)
  if (!latest || !asset) return null
  const blobId = imageBlob(latest.hash)
  const px = creativeImages.get(blobId)
  const entries = link.objectIds
    .map((id) => payload.tree.objects[id])
    .filter((o): o is TraceObject => !!o && o.domain.type === 'trace.image')
    .map((o) => withSource(o, { kind: 'linked', assetId, version: latest.version, blobId }, { fileName: asset.name, mimeType: asset.mimeType, ...(px ? { pixelWidth: px.width, pixelHeight: px.height } : {}) }))
  return batch([{ op: 'setDomain', entries }])
}

/** Make an image link's placements the drawing's own copies of the bytes they show. */
export function embedImages(payload: TracePayload, link: TraceLink): TracePatch | null {
  const entries = link.objectIds
    .map((id) => payload.tree.objects[id])
    .filter((o): o is TraceObject => !!o && o.domain.type === 'trace.image' && o.domain.source.kind === 'linked')
    .map((o) => withSource(o, { kind: 'embedded', blobId: (o.domain as ImageDomain).source.blobId }))
  return batch([{ op: 'setDomain', entries }])
}

/** A project symbol the drawing keeps as its own: a document symbol from now on. */
export function keepSymbolLocal(payload: TracePayload, symbolId: string): TracePatch | null {
  const symbols = payload.symbols ?? []
  if (!symbols.some((s) => s.id === symbolId && s.scope === 'project')) return null
  return { op: 'setSymbols', symbols: symbols.map((s) => (s.id === symbolId ? { ...s, scope: 'document' as const } : s)) }
}
