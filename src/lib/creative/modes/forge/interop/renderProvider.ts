import { storage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { renderContract, type ColorConversionNotice, type RenderProvider, type SourceBelongings, type SourceDescriber } from '../../../interop/renderContract'
import type { RgbWorkingSpace } from '../../../services/colorManagement'
import { childrenOf, updateObjects } from '../../../object/tree'
import { withComp } from '../model/comps'
import { documentTileIds } from '../model/document'
import { FORGE_DOCUMENT_KIND, type ForgePayload, type ForgeTree } from '../model/types'
import { renderPicture } from './renderPicture'
import { tileKey } from '../raster/tileStore'
import { openStoredPicture, type StoredPictureOptions } from './storedPicture'

/**
 * Forge's side of the render contract (28.14, 25.6): how a Forge picture is shown by
 * another environment — Trace, Folio, Flux, or another Forge document — **without that
 * environment importing Forge's engine**. A placement asks the registry for a render of
 * a document kind; this is what answers for `forge.document`, registered when Forge's
 * environment loads.
 *
 * It opens the stored document and the tiles it names, reads the region asked for at the
 * resolution asked for (never past the picture's own pixels), and hands back sRGB pixels
 * with a statement of every colour conversion it made and what the source is in itself
 * (`native`: its pixels and the resolution its author meant, which is what a layout needs
 * to say how large the picture may be shown). It reads what was *saved*: a placement
 * shows the picture as it was last stored, and `renderedFrom` says when that was.
 *
 * Nothing is kept between renders. The tiles are the document's own, content-addressed,
 * and the placing environment keeps the rendition (the contract's cache key is its
 * resolution bucket); holding a second copy of the picture here would be memory for
 * nothing. Another Forge document does not come through here at all: it is placed at
 * the picture's own depth and space (`nativeRendition.ts`), where the contract's 8-bit
 * sRGB raster would be a lossy intermediate.
 */

const SPACE_NAMES: Record<RgbWorkingSpace, string> = { srgb: 'sRGB', 'display-p3': 'Display P3', 'adobe-rgb': 'Adobe RGB (1998)', prophoto: 'ProPhoto RGB' }

/** A working space by the name a colour statement gives it. */
export const rgbSpaceName = (space: RgbWorkingSpace): string => SPACE_NAMES[space]

/** The picture as a placement shows it (29.9): in the state a comp saved, and with only some of its layers. */
export function placedPicture(payload: ForgePayload, view?: string | null, layers?: readonly string[] | null): ForgePayload {
  const comp = view ? payload.comps?.find((c) => c.id === view) : undefined
  let tree: ForgeTree = comp ? withComp(payload, comp) : payload.tree
  if (layers) {
    const out = childrenOf(tree, null).filter((l) => !layers.includes(l.id) && !l.flags.hidden)
    if (out.length) tree = updateObjects(tree, out.map((l) => ({ ...l, flags: { ...l.flags, hidden: true } }))) as ForgeTree
  }
  return tree === payload.tree ? payload : { ...payload, tree }
}

export function forgeDescriber(options: StoredPictureOptions = {}): SourceDescriber {
  return async (documentId) => {
    const stored = await openStoredPicture(documentId, options)
    if (!stored) return null
    stored.tiles.dispose()
    const { payload, meta } = stored
    const bounds = { x: 0, y: 0, width: payload.canvas.width, height: payload.canvas.height }
    return {
      title: meta?.title ?? '',
      modifiedAt: meta?.modifiedAt ?? 0,
      bounds,
      points: 72 / (payload.canvas.ppi || 72),
      vector: false,
      views: (payload.comps ?? []).map((c) => ({ id: c.id, name: c.name, kind: 'state', bounds })),
      layers: [...childrenOf(payload.tree, null)].reverse().map((l) => ({ id: l.id, name: l.name, hidden: l.flags.hidden })),
      spots: [],
    }
  }
}

export function forgeRenderProvider(options: StoredPictureOptions = {}): RenderProvider {
  return async (request) => {
    const stored = await openStoredPicture(request.documentId, options)
    if (!stored) throw new Error(`no stored picture ${request.documentId}`)
    try {
      const picture = await renderPicture({ payload: placedPicture(stored.payload, request.view, request.layers), store: stored.tiles }, request)
      if (request.signal?.aborted) throw new DOMException('the render was cancelled', 'AbortError')
      const bitmap =
        typeof createImageBitmap === 'function' && typeof ImageData !== 'undefined'
          ? await createImageBitmap(new ImageData(new Uint8ClampedArray(picture.pixels), picture.width, picture.height))
          : new Blob([picture.pixels], { type: 'application/octet-stream' })
      // intent null: the conversion between working spaces is exact arithmetic, not a profile's rendering intent
      const conversions: ColorConversionNotice[] = picture.converted ? [{ from: rgbSpaceName(picture.converted.from), to: rgbSpaceName('srgb'), intent: null, count: picture.converted.pixels }] : []
      return { output: { kind: 'raster', bitmap, width: picture.width, height: picture.height }, renderedFrom: stored.meta?.modifiedAt ?? 0, color: { space: 'srgb', conversions, spots: [] }, native: picture.native }
    } finally {
      stored.tiles.dispose()
    }
  }
}

/** A picture's tiles are stored under its own id: a copy of it has its own (30.12). */
export function forgeBelongings(options: StoredPictureOptions = {}): SourceBelongings {
  const store = (options.storage ?? storage) as StorageProvider
  const tilesOf = async (id: string): Promise<string[]> => {
    const stored = await openStoredPicture(id, options)
    if (!stored) return []
    stored.tiles.dispose()
    // the others say their colour in their name, and are stored nowhere
    return [...documentTileIds(stored.payload)].filter((t) => t.startsWith('c'))
  }
  return {
    async copy(from, to) {
      for (const tile of await tilesOf(from)) {
        const blob = await store.getBlob(tileKey(from, tile))
        if (blob) await store.putBlob(tileKey(to, tile), blob)
      }
    },
    async discard(id) {
      for (const tile of await tilesOf(id)) await store.deleteBlob(tileKey(id, tile))
    },
  }
}

/** Register Forge's provider, once. */
export function registerForgeRenderProvider(): void {
  if (!renderContract.has(FORGE_DOCUMENT_KIND)) renderContract.register(FORGE_DOCUMENT_KIND, forgeRenderProvider(), forgeDescriber(), forgeBelongings())
}
