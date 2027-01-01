import { nid } from '@/lib/id'
import { creativeAssets } from '../../../services/assets'
import { creativeImages, type ImagePixels } from '../../../services/images'
import { creativeDocuments } from '../../../core/persistence'
import { creativeModes } from '../../../core/modeRegistry'
import { renderContract, type ColorConversionNotice, type RenderRequest, type RenderResult } from '../../../interop/renderContract'
import type { RgbWorkingSpace } from '../../../services/colorManagement'
import { linkStatus, type LinkStatus } from '../../../services/links'
import { outdatedWithin, type OutdatedDocument, type StalenessFacts } from '../../../interop/staleness'
import type { CreativeReference } from '../../../core/document'
import { createDocument, newLayer, pixelDomain, smartDomain } from '../model/document'
import { FORGE_DOCUMENT_KIND, isSmartLayer, type ForgeLayer, type ForgePayload, type ForgeSmartDomain, type SmartSpec } from '../model/types'
import { nativeRendition } from '../interop/nativeRendition'
import { rgbSpaceName } from '../interop/renderProvider'
import { tileMapOf } from '../io/importDocument'
import { convertExact } from '../io/color'
import type { Homography } from '../raster/transform'
import type { ForgeEditor } from './editor'

/**
 * Linked smart objects (28.3): a layer that shows another document or a file
 * of the project, without containing it.
 *
 * A link has three parts, and they are kept apart on purpose:
 *
 * - the **reference** (25.5) — what it points at and the modification time it
 *   last looked at, which is what "stale" means;
 * - the **rendition** — the source drawn once at the resolution it was placed
 *   at, kept as tiles in this document, so opening it does not render the
 *   source again and a missing source still shows what it last was;
 * - the **matrix** — where the rendition sits, which an update keeps: a new
 *   rendition of a different size is fitted to the size the old one was shown at.
 *
 * Updating is an action, never a side effect of opening: "stale" is shown as a
 * status, and the person decides when the picture changes under them. A source
 * that is missing or unreadable leaves the last rendition as it was and says so.
 *
 * Embedding is explicit too. A linked drawing cannot become layers — it is a
 * drawing, not an image — so embedding keeps its rendition as one pixel layer,
 * at the resolution it was made at, and drops the link. The vector is not kept.
 */

/**
 * What the source drew: straight-alpha pixels, with what it was and when it last
 * changed. Another environment's source draws 8-bit sRGB, which is what the render
 * contract's raster is (25.6); another Forge picture is read as it is — at its own
 * depth, in its own working space — so that nothing is lost between two pictures that
 * could have kept it (28.14).
 */
export interface LinkedRendition {
  pixels: Uint8ClampedArray | Uint16Array
  width: number
  height: number
  /** The source's modification time at the moment it was drawn. */
  modifiedAt: number
  /** Device pixels per source unit. */
  resolution: number
  title: string
  /** Bits a channel `pixels` are at. Absent: 8. */
  depth?: 8 | 16
  /** The working space `pixels` are in. Absent: sRGB. */
  space?: RgbWorkingSpace
  /** Every conversion the source made on the way here, in the contract's words (25.6): never silent. */
  conversions?: readonly ColorConversionNotice[]
}

export type LinkTarget =
  | { type: 'document'; documentId: string; documentKind: string; title?: string }
  | { type: 'asset'; assetId: string; title?: string }

export type RenditionResult = { status: 'ok'; rendition: LinkedRendition } | { status: 'missing' | 'forbidden' | 'unsupported' | 'failed' }

/** Whatever draws a link's source: the project's services by default, a test's own otherwise. */
export type LinkResolver = (target: LinkTarget, resolution: number, signal?: AbortSignal) => Promise<RenditionResult>

export interface LinkWords {
  place: string
  update: string
  embed: string
  relink: string
  name: string
}

export const ENGLISH_LINK_WORDS: LinkWords = { place: 'Place linked', update: 'Update linked', embed: 'Embed linked', relink: 'Relink', name: 'Linked' }

/* ------------------------------------------------------------------ */
/* Drawing a source                                                    */
/* ------------------------------------------------------------------ */

/**
 * A render's raster as pixels. A provider hands back an image the browser made
 * or, where it cannot make one (a worker, a test), the raw bytes of one: RGBA,
 * eight bits, as many as the size says.
 */
async function bitmapPixels(output: { bitmap: ImageBitmap | Blob; width: number; height: number }): Promise<ImagePixels> {
  const { bitmap, width, height } = output
  if (bitmap instanceof Blob && bitmap.type === 'application/octet-stream' && bitmap.size === width * height * 4) {
    return { width, height, data: new Uint8ClampedArray(await bitmap.arrayBuffer()) }
  }
  const bmp = bitmap instanceof Blob ? await createImageBitmap(bitmap) : bitmap
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no 2d context')
  ctx.drawImage(bmp, 0, 0)
  const data = ctx.getImageData(0, 0, bmp.width, bmp.height)
  return { width: bmp.width, height: bmp.height, data: data.data }
}

export interface LinkDeps {
  meta: (id: string) => Promise<{ title: string; kind: string; modifiedAt: number } | undefined>
  asset: (id: string) => { name: string; hash: string; modifiedAt: number } | undefined
  image: (blobId: string) => Promise<ImagePixels | null>
  render: (kind: string, request: RenderRequest) => Promise<RenderResult | null>
  decode: (output: { bitmap: ImageBitmap | Blob; width: number; height: number }) => Promise<ImagePixels>
  /** Have whoever owns a document kind ready to draw it (25.6): its provider is registered when its environment loads. */
  ensure: (kind: string) => Promise<void>
  /**
   * A source read as it is, where the placing environment can take it so (28.14): another
   * Forge picture, at its own depth and in its own space. Null: draw it through the contract.
   */
  native?: (kind: string, documentId: string, signal?: AbortSignal) => Promise<RenditionResult | null>
}

export const defaultLinkDeps: LinkDeps = {
  meta: async (id) => {
    const m = await creativeDocuments.meta(id)
    return m ? { title: m.title, kind: m.kind, modifiedAt: m.modifiedAt } : undefined
  },
  asset: (id) => {
    const a = creativeAssets.get(id)
    const v = creativeAssets.latestVersion(id)
    return a && v ? { name: a.name, hash: v.hash, modifiedAt: v.createdAt } : undefined
  },
  image: (blobId) => creativeImages.load(blobId),
  render: (kind, request) => renderContract.render(kind, request),
  decode: bitmapPixels,
  // through the registry, never by import: the environments stay separate chunks (25.7)
  ensure: async (kind) => {
    if (renderContract.has(kind)) return
    const owner = creativeModes.ownerOf(kind)
    if (owner?.kind === 'implemented') await owner.loadWorkbench?.()
  },
  native: async (kind, documentId, signal) => (kind === FORGE_DOCUMENT_KIND ? nativeRendition(documentId, {}, signal) : null),
}

/** Draw a link's source at a resolution: a file of the project as it is, a document through the owner's render provider (25.6). */
export function resolverFor(deps: LinkDeps = defaultLinkDeps): LinkResolver {
  return async (target, resolution, signal) => {
    try {
      if (target.type === 'asset') {
        const a = deps.asset(target.assetId)
        if (!a) return { status: 'missing' }
        const px = await deps.image(`image-${a.hash}`)
        if (!px) return { status: 'missing' }
        return { status: 'ok', rendition: { pixels: new Uint8ClampedArray(px.data), width: px.width, height: px.height, modifiedAt: a.modifiedAt, resolution: 1, title: a.name } }
      }
      const meta = await deps.meta(target.documentId)
      if (!meta) return { status: 'missing' }
      const native = await deps.native?.(meta.kind, target.documentId, signal)
      if (native) return native.status === 'ok' ? { status: 'ok', rendition: { ...native.rendition, modifiedAt: Math.max(native.rendition.modifiedAt, meta.modifiedAt), title: meta.title } } : native
      await deps.ensure(meta.kind)
      const result = await deps.render(meta.kind, { documentId: target.documentId, resolution, signal })
      if (!result) return { status: 'unsupported' }
      if (result.output.kind !== 'raster') return { status: 'unsupported' }
      const px = await deps.decode(result.output)
      return { status: 'ok', rendition: { pixels: new Uint8ClampedArray(px.data), width: px.width, height: px.height, modifiedAt: Math.max(result.renderedFrom, meta.modifiedAt), resolution, title: meta.title, conversions: result.color?.conversions ?? [] } }
    } catch {
      return { status: 'failed' }
    }
  }
}

/** What the project has that can be linked: its other documents, and its image files. */
export interface Linkable {
  id: string
  name: string
  type: 'document' | 'asset'
  /** The document kind, or the file's type. */
  kind: string
}

export async function listLinkables(projectId: string, selfId: string | null, store: Pick<typeof creativeDocuments, 'listProject'> = creativeDocuments): Promise<Linkable[]> {
  const docs = (await store.listProject(projectId)).filter((m) => m.id !== selfId).map((m): Linkable => ({ id: m.id, name: m.title, type: 'document', kind: m.kind }))
  // the library is loaded before it is listed: a project's files are not here until something has asked for them
  await creativeAssets.activate(projectId).catch(() => undefined)
  const assets = creativeAssets
    .listProject(projectId)
    .filter((a) => a.mimeType.startsWith('image/'))
    .map((a): Linkable => ({ id: a.id, name: a.name, type: 'asset', kind: a.mimeType }))
  return [...docs, ...assets]
}

/* ------------------------------------------------------------------ */
/* Placing and updating                                                */
/* ------------------------------------------------------------------ */

function referenceFor(target: LinkTarget, modifiedAt: number): CreativeReference {
  return {
    id: nid('ref'),
    target: target.type === 'asset' ? { type: 'asset', assetId: target.assetId } : { type: 'document', documentId: target.documentId },
    seenAt: modifiedAt,
    mode: 'link',
  }
}

/** The matrix that puts a rendition in the middle of the canvas, shrunk to fit and never enlarged. */
function fitMatrix(canvas: { width: number; height: number }, w: number, h: number): Homography {
  const s = Math.min(1, canvas.width / w, canvas.height / h)
  const x = Math.round((canvas.width - w * s) / 2)
  const y = Math.round((canvas.height - h * s) / 2)
  return [s, 0, x, 0, s, y, 0, 0, 1]
}

/** Put a drawn source in the picture as a linked smart object, above the active layer. */
export async function placeLinked(editor: ForgeEditor, target: LinkTarget, rendition: LinkedRendition, words: LinkWords = ENGLISH_LINK_WORDS): Promise<string | null> {
  const p = editor.payload
  if (!p || !editor.canEdit || rendition.width < 1 || rendition.height < 1) return null
  const raster = await tileMapOf({ pixels: inDocumentSpace(rendition, p.color.rgb), width: rendition.width, height: rendition.height, depth: rendition.depth ?? 8 }, { x: 0, y: 0 }, p.depth, rendition, editor.store)
  if (editor.payload !== p) return null
  const converted = conversionsOf(rendition, p.color.rgb, p.depth)
  const smart: SmartSpec = {
    source: { kind: 'linked', ref: referenceFor(target, rendition.modifiedAt), documentKind: target.type === 'asset' ? 'asset' : target.documentKind, title: rendition.title, resolution: rendition.resolution, ...(converted.length ? { converted } : {}) },
    raster,
    width: rendition.width,
    height: rendition.height,
    matrix: fitMatrix(p.canvas, rendition.width, rendition.height),
  }
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(target.title ?? rendition.title ?? words.name, smartDomain(smart), order, parentId)
  return editor.insertLayer(layer, words.place) ? layer.id : null
}

/**
 * A source's pixels in the document's working space. A rendition is in sRGB unless
 * it says otherwise (it is what a provider draws, and what a browser makes of an
 * image; another Forge picture says its own); in a document that works in another
 * space, the numbers are converted, exactly, and not assumed to be that space's own.
 */
function inDocumentSpace(rendition: LinkedRendition, space: ForgePayload['color']['rgb']): Uint8ClampedArray | Uint16Array {
  const from = rendition.space ?? 'srgb'
  if (from === space) return rendition.pixels
  const pixels = rendition.pixels instanceof Uint16Array ? Uint16Array.from(rendition.pixels) : Uint8ClampedArray.from(rendition.pixels)
  convertExact(pixels, from, space)
  return pixels
}

/**
 * What a link's colours went through to be in this document, as pairs of names — what
 * the source converted on its side (a CMYK drawing into sRGB, a wide picture into sRGB
 * for the contract), then the one conversion into this document's space, then a
 * rounding of 16 bits to 8. A link changes no colour without saying which.
 */
export function conversionsOf(rendition: LinkedRendition, space: ForgePayload['color']['rgb'], depth: 8 | 16): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  // numbers kept as they are are not a conversion; one made without the profile it needed says it is approximate
  for (const c of rendition.conversions ?? []) if (!c.kept) out.push({ from: c.from, to: c.approximate ? `${c.to} (approximate)` : c.to })
  const from = rendition.space ?? 'srgb'
  if (from !== space) out.push({ from: rgbSpaceName(from), to: rgbSpaceName(space) })
  if ((rendition.depth ?? 8) > depth) out.push({ from: '16-bit', to: '8-bit' })
  return out
}

/** A linked smart object, or null. */
function linked(editor: ForgeEditor, id: string): (ForgeLayer & { domain: ForgeSmartDomain }) | null {
  const layer = editor.payload?.tree.objects[id]
  return layer && isSmartLayer(layer) && layer.domain.smart.source.kind === 'linked' ? (layer as ForgeLayer & { domain: ForgeSmartDomain }) : null
}

/** What a link points at, as a target a resolver can draw. */
export function targetOf(layer: ForgeLayer): LinkTarget | null {
  if (!isSmartLayer(layer) || layer.domain.smart.source.kind !== 'linked') return null
  const { ref, documentKind, title } = layer.domain.smart.source
  if (ref.target.type === 'asset') return { type: 'asset', assetId: ref.target.assetId, title }
  if (ref.target.type === 'document') return { type: 'document', documentId: ref.target.documentId, documentKind, title }
  return null
}

/**
 * Replace a linked smart object's rendition with a new one, and mark the link
 * as seen at the source's time. The size it is shown at is kept: a rendition
 * that came back larger (the source grew, or was drawn at a higher resolution)
 * is fitted to where the old one was, so an update never moves the picture.
 */
export async function updateLinkedRendition(editor: ForgeEditor, id: string, rendition: LinkedRendition, words: LinkWords = ENGLISH_LINK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = linked(editor, id)
  if (!p || !layer || !editor.canEdit || layer.flags.locked) return false
  const d = layer.domain
  const source = d.smart.source
  if (source.kind !== 'linked') return false
  const raster = await tileMapOf({ pixels: inDocumentSpace(rendition, p.color.rgb), width: rendition.width, height: rendition.height, depth: rendition.depth ?? 8 }, { x: 0, y: 0 }, p.depth, rendition, editor.store)
  if (editor.payload !== p || editor.payload.tree.objects[id] !== layer) return false
  const converted = conversionsOf(rendition, p.color.rgb, p.depth)
  const sx = d.smart.width / rendition.width
  const sy = d.smart.height / rendition.height
  const m = d.smart.matrix
  // rendition pixels → old rendition pixels → document
  const matrix: Homography = [m[0] * sx, m[1] * sy, m[2], m[3] * sx, m[4] * sy, m[5], m[6] * sx, m[7] * sy, m[8]]
  const { dirty: _d, ...rest } = d.smart
  const { converted: _c, ...kept } = source
  const smart: SmartSpec = { ...rest, raster, width: rendition.width, height: rendition.height, matrix, source: { ...kept, ref: { ...source.ref, seenAt: rendition.modifiedAt, mode: 'link' }, title: rendition.title, resolution: rendition.resolution, ...(converted.length ? { converted } : {}) } }
  return editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...d, smart } }] }, words.update)
}

/** How a linked layer stands against its source now: current, stale, missing or forbidden (25.5). */
export async function linkStatusOf(editor: ForgeEditor, id: string, deps: LinkDeps = defaultLinkDeps): Promise<LinkStatus | null> {
  const layer = linked(editor, id)
  const source = layer?.domain.smart.source
  if (!layer || !source || source.kind !== 'linked') return null
  const t = source.ref.target
  if (t.type === 'asset') {
    const a = deps.asset(t.assetId)
    return linkStatus(source.ref, a ? { exists: true, readable: true, modifiedAt: a.modifiedAt } : undefined)
  }
  if (t.type === 'document') {
    const m = await deps.meta(t.documentId)
    return linkStatus(source.ref, m ? { exists: true, readable: true, modifiedAt: m.modifiedAt } : undefined)
  }
  return null
}

/**
 * Ask the source for a new rendition and put it in, if it changed. Says what
 * happened rather than only whether: `updated`, `current` (nothing newer), or
 * the reason it could not be — and the layer keeps what it last showed.
 */
export async function refreshLinked(editor: ForgeEditor, id: string, resolve: LinkResolver = resolverFor(), words: LinkWords = ENGLISH_LINK_WORDS, force = false): Promise<'updated' | 'current' | 'missing' | 'forbidden' | 'unsupported' | 'failed'> {
  const layer = linked(editor, id)
  const target = layer ? targetOf(layer) : null
  const source = layer?.domain.smart.source
  if (!layer || !target || !source || source.kind !== 'linked') return 'failed'
  // sharp at the size it is shown at: a source drawn at 1× and shown at 2× is drawn again at 2×
  const m = layer.domain.smart.matrix
  const shown = Math.max(1, Math.hypot(m[0], m[3]))
  const result = await resolve(target, Math.max(1, Math.ceil(source.resolution * shown)))
  if (result.status !== 'ok') return result.status
  if (!force && result.rendition.modifiedAt <= source.ref.seenAt) return 'current'
  return (await updateLinkedRendition(editor, id, result.rendition, words)) ? 'updated' : 'failed'
}

/** The linked smart objects of a picture, and how each stands against its source now (25.5): the Links the Document panel counts. */
export async function linkedLayers(editor: ForgeEditor, deps: LinkDeps = defaultLinkDeps): Promise<{ id: string; name: string; status: LinkStatus }[]> {
  const p = editor.payload
  if (!p) return []
  const out: { id: string; name: string; status: LinkStatus }[] = []
  for (const layer of Object.values(p.tree.objects)) {
    if (!linked(editor, layer.id)) continue
    const status = await linkStatusOf(editor, layer.id, deps)
    if (status) out.push({ id: layer.id, name: layer.name, status })
  }
  return out
}

const stalenessFacts: StalenessFacts = {
  document: (id) => creativeDocuments.meta(id),
  assetModifiedAt: (id) => creativeAssets.latestVersion(id)?.createdAt,
}

/**
 * The documents under one layer's link, or under every link, that show something out of
 * date themselves (28.14): a link to one is current, and what it shows is not. Updating
 * here cannot help; opening that document and updating it there does.
 */
export async function outdatedSources(editor: ForgeEditor, layerId?: string, facts: StalenessFacts = stalenessFacts): Promise<OutdatedDocument[]> {
  const out = new Map<string, OutdatedDocument>()
  for (const layer of Object.values(editor.payload?.tree.objects ?? {})) {
    if (layerId && layer.id !== layerId) continue
    const target = targetOf(layer)
    if (target?.type !== 'document') continue
    for (const d of await outdatedWithin(target.documentId, facts)) out.set(d.id, d)
  }
  return [...out.values()]
}

/**
 * Update every link that is out of date, and only those: asking a source whether it
 * changed costs a record, drawing it costs the picture, so a current link is not drawn
 * again. Each update is its own undo step. Says how many were updated and how many could
 * not be (a source that is missing or cannot be read keeps what the layer last showed).
 */
export async function updateStaleLinks(editor: ForgeEditor, resolve: LinkResolver = resolverFor(), words: LinkWords = ENGLISH_LINK_WORDS, deps: LinkDeps = defaultLinkDeps): Promise<{ updated: number; failed: number; current: number }> {
  const result = { updated: 0, failed: 0, current: 0 }
  for (const link of await linkedLayers(editor, deps)) {
    if (link.status !== 'stale') {
      if (link.status === 'current' || link.status === 'flattened') result.current++
      else result.failed++
      continue
    }
    const r = await refreshLinked(editor, link.id, resolve, words, true)
    if (r === 'updated') result.updated++
    else result.failed++
  }
  return result
}

/**
 * Embed: keep the rendition as pixels in this document and drop the link. The
 * layer becomes a smart object with content of its own — one pixel layer, the
 * rendition — which can be edited and returned. What the source was (a drawing,
 * an image file) stays only in its name.
 */
export async function embedLinked(editor: ForgeEditor, id: string, words: LinkWords = ENGLISH_LINK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = linked(editor, id)
  if (!p || !layer || !editor.canEdit || layer.flags.locked) return false
  const d = layer.domain
  const source = d.smart.source
  if (source.kind !== 'linked') return false
  const content: ForgePayload = {
    ...createDocument({ width: d.smart.width, height: d.smart.height, depth: p.depth, ppi: p.canvas.ppi, background: 'transparent' }),
    color: p.color,
  }
  const inner = newLayer(source.title || words.name, pixelDomain(d.smart.raster), Object.values(content.tree.objects)[0]?.order ?? 'a0')
  const embedded: ForgePayload = { ...content, tree: { objects: { [inner.id]: inner } }, activeLayerId: inner.id }
  const smart: SmartSpec = { ...d.smart, source: { kind: 'embedded', name: source.title || words.name, content: embedded } }
  return editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...d, smart } }] }, words.embed)
}
