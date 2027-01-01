import { EMPTY_RECT, isEmpty, union, type Rect } from '../../../object/bounds'
import { compose, type Matrix } from '../../../object/transform'
import { nextOrderIn } from '../../../object/tree'
import { creativeAssets } from '../../../services/assets'
import type { ImageStore, StoredImage } from '../../../services/images'
import { decodePng } from '../../../services/png'
import { artboard, imageObject, sortedArtboards } from '../model/document'
import type { TracePatch } from '../model/patch'
import { objectSelection } from '../model/selection'
import type { ImageDomain, TraceObject, TracePattern, TracePayload } from '../model/types'
import type { Edit } from './pathOps'

/**
 * Bringing an import into a drawing (26.12): the importer's objects — one
 * group named for the file — placed where the person is looking, the
 * patterns they paint with added to the library, and for a PDF's pages,
 * when asked, an artboard each. One step: one undo takes it all back.
 */

export interface ImportedArtwork {
  objects: TraceObject[]
  rootId: string
  patterns: TracePattern[]
  bounds: Rect
  pages?: { page: number; box: Rect; name: string }[]
}

/** The import placed: centred on `at`, its pages as artboards when asked. */
export function importEdit(payload: TracePayload, imported: ImportedArtwork, at: { x: number; y: number }, options: { artboards?: boolean } = {}): Edit {
  const pages = options.artboards ? (imported.pages ?? []) : []
  let box: Rect = EMPTY_RECT
  for (const p of pages) box = union(box, p.box)
  if (isEmpty(box)) box = imported.bounds
  const dx = isEmpty(box) ? at.x : at.x - (box.x + box.width / 2)
  const dy = isEmpty(box) ? at.y : at.y - (box.y + box.height / 2)
  const move: Matrix = [1, 0, 0, 1, dx, dy]
  const objects = imported.objects.map((o) => (o.id === imported.rootId ? { ...o, transform: compose(move, o.transform) } : o))
  const patches: TracePatch[] = [{ op: 'insert', objects }]
  if (imported.patterns.length) patches.push({ op: 'setPatterns', patterns: [...(payload.patterns ?? []), ...imported.patterns] })
  if (pages.length) {
    const existing = sortedArtboards(payload.artboards)
    const last = existing[existing.length - 1]?.order ?? 'a0'
    const boards = pages.map((p, i) =>
      artboard({ name: p.name, x: p.box.x + dx, y: p.box.y + dy, width: p.box.width, height: p.box.height, order: `${last}${String.fromCharCode(98 + Math.min(i, 24))}` }),
    )
    patches.push({ op: 'setArtboards', artboards: [...payload.artboards, ...boards] })
  }
  return { patch: patches.length === 1 ? patches[0] : { op: 'batch', patches }, selection: objectSelection([imported.rootId]) }
}

/** The resolution an image says it was made at: a PNG's `pHYs`, a JPEG's JFIF density; 72 when it says nothing. */
export async function imageResolution(bytes: Uint8Array, mimeType: string): Promise<number> {
  try {
    if (mimeType === 'image/png') return (await decodePng(bytes)).ppi ?? 72
    if (mimeType === 'image/jpeg' && bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.subarray(6, 10)) === 'JFIF') {
      const units = bytes[13]
      const density = (bytes[14] << 8) | bytes[15]
      if (density > 0 && units === 1) return density
      if (density > 0 && units === 2) return density * 2.54
    }
  } catch {
    // an unreadable header says nothing about resolution
  }
  return 72
}

/**
 * A raster file as a placed image, at the size its resolution gives it —
 * embedded in the drawing, or linked to a new asset in the project's library.
 */
export async function placedImage(
  payload: TracePayload,
  file: { bytes: Uint8Array; name: string; type?: string },
  options: { parentId: string; projectId: string; documentId: string | null; linked: boolean; images: ImageStore },
): Promise<ImportedArtwork> {
  const stored: StoredImage = await options.images.put(file.bytes, file.type)
  const ppi = await imageResolution(file.bytes, stored.mimeType)
  const scale = 72 / (ppi || 72)
  let source: ImageDomain['source'] = { kind: 'embedded', blobId: stored.blobId }
  if (options.linked) {
    const assetId = creativeAssets.idFor(options.projectId, stored.hash)
    if (!creativeAssets.get(assetId)) {
      creativeAssets.register({
        id: assetId,
        projectId: options.projectId,
        name: file.name,
        mimeType: stored.mimeType,
        versions: [{ version: 1, hash: stored.hash, bytes: stored.bytes, createdAt: Date.now() }],
        intrinsic: { width: stored.width, height: stored.height },
      })
    }
    const version = creativeAssets.latestVersion(assetId)?.version ?? 1
    source = { kind: 'linked', assetId, version, blobId: stored.blobId }
  }
  const o = imageObject({
    parentId: options.parentId,
    order: nextOrderIn(payload.tree, options.parentId),
    source,
    fileName: file.name,
    mimeType: stored.mimeType,
    pixelWidth: stored.width,
    pixelHeight: stored.height,
    width: stored.width * scale,
    height: stored.height * scale,
  })
  if (options.linked && options.documentId && source.kind === 'linked') creativeAssets.recordUsage({ assetId: source.assetId, documentId: options.documentId, objectId: o.id })
  return { objects: [o], rootId: o.id, patterns: [], bounds: { x: 0, y: 0, width: stored.width * scale, height: stored.height * scale } }
}
