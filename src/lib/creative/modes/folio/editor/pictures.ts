import { creativeAssets } from '../../../services/assets'
import { readImageInfo, type ImageFileInfo } from '../../../services/imageInfo'
import { alphaOutline, hasAlpha, readImagePaths, tidyRings, type ImagePath } from '../../../services/imageOutline'
import { smallPixels } from '../../../services/imagePreviews'
import { creativeImages, type ImageSource, type StoredImage } from '../../../services/images'
import type { FrameImage, ImageOutline } from '../model/types'

/**
 * Pictures as they come in (29.8): a file read, kept, and described — how many
 * pixels, at what resolution, cut out by which path — before it is anywhere on
 * a page.
 *
 * ## Linked or embedded is asked, not assumed
 *
 * A **linked** picture is a file of the project's creative library, which every
 * document of the project can place and which says when a newer version is there.
 * An **embedded** one is this publication's own copy, and nothing outside it
 * changes it. Nothing about its colour or its pixels is converted either way.
 */

export type Keep = 'link' | 'embed'

export interface PictureFile {
  bytes: Uint8Array
  name: string
  type?: string
}

/** What a picture is placed at when its file does not say. */
export const PLACED_PPI = 300
/** The longest side an outline is traced at: finer than text can follow. */
const TRACE_PIXELS = 700
/** The most points an outline is kept with. */
const OUTLINE_POINTS = 400

const versionOf = (assetId: string, hash: string) => creativeAssets.get(assetId)?.versions.find((v) => v.hash === hash)

/** The library's record of a file, made the first time it is linked. */
export function linkFile(projectId: string, stored: Pick<StoredImage, 'hash' | 'mimeType' | 'bytes' | 'width' | 'height' | 'blobId'>, name: string, info: ImageFileInfo | null, now: number): ImageSource {
  const assetId = creativeAssets.idFor(projectId, stored.hash)
  if (!creativeAssets.get(assetId)) {
    creativeAssets.register({
      id: assetId,
      projectId,
      name,
      mimeType: stored.mimeType,
      versions: [{ version: 1, hash: stored.hash, bytes: stored.bytes, createdAt: now }],
      intrinsic: { width: stored.width, height: stored.height },
      ...(info?.profile ? { colorProfile: info.profile } : {}),
    })
  }
  // the version these bytes are, not the newest: a file since replaced is placed as what it is, and says so
  return { kind: 'linked', assetId, version: versionOf(assetId, stored.hash)?.version ?? 1, blobId: stored.blobId }
}

/** The path a file says it is to be cut out by, as an outline. */
function clippingOutline(bytes: Uint8Array): ImageOutline | null {
  const path = readImagePaths(bytes).find((p) => p.clipping)
  return path ? pathOutline(path) : null
}

export const pathOutline = (path: ImagePath, invert = false): ImageOutline => ({ from: 'path', name: path.name, threshold: 0.5, invert, rings: tidyRings(path.rings, OUTLINE_POINTS) })

function described(source: ImageSource, name: string, size: { width: number; height: number }, bytes: Uint8Array, ppi?: number): FrameImage {
  const scale = 72 / (ppi || readImageInfo(bytes).ppi || PLACED_PPI)
  const outline = clippingOutline(bytes)
  return { source, name, width: size.width, height: size.height, x: 0, y: 0, scaleX: scale, scaleY: scale, autoFit: 'none', alt: '', outline, clipped: !!outline }
}

/** Read a file and keep it. Throws `ImageError` for one that is not a picture this browser reads. */
export async function readPicture(projectId: string, file: PictureFile, keep: Keep, now = Date.now()): Promise<FrameImage> {
  // the pixels are not kept: a page shows its pictures at the size they are looked at
  const stored = await creativeImages.put(file.bytes, file.type, { keepPixels: false })
  const source: ImageSource = keep === 'link' ? linkFile(projectId, stored, file.name, readImageInfo(file.bytes), now) : { kind: 'embedded', blobId: stored.blobId }
  return described(source, file.name, stored, file.bytes)
}

/** A file of the library at its newest version, or at the one asked for; null when its bytes are not here. */
export async function libraryPicture(assetId: string, version?: number): Promise<FrameImage | null> {
  const asset = creativeAssets.get(assetId)
  const v = version === undefined ? creativeAssets.latestVersion(assetId) : creativeAssets.version(assetId, version)
  if (!asset || !v) return null
  const blobId = `image-${v.hash}`
  const file = await creativeImages.original(blobId)
  if (!file) return null
  const { width, height } = readImageInfo(file.bytes)
  const size = width && height ? { width, height } : (asset.intrinsic ?? null)
  return size && described({ kind: 'linked', assetId, version: v.version, blobId }, asset.name, size, file.bytes, asset.ppi)
}

/** The paths a picture's file carries. */
export async function picturePaths(blobId: string): Promise<ImagePath[]> {
  const file = await creativeImages.original(blobId)
  return file ? readImagePaths(file.bytes) : []
}

/** The edge of what a picture shows, from its alpha channel. Null when it shows all of itself, or is not here. */
export async function traceOutline(blobId: string, threshold: number, invert: boolean): Promise<ImageOutline | null> {
  const file = await creativeImages.original(blobId)
  if (!file) return null
  const px = await smallPixels(file.bytes, file.mimeType, TRACE_PIXELS)
  if (!hasAlpha(px)) return null
  const rings = alphaOutline(px, { threshold, most: OUTLINE_POINTS })
  return rings.length ? { from: 'alpha', name: '', threshold, invert, rings } : null
}

/** The outline a picture had, found again in the file that takes its place: the same path, or the same channel. One worked on by hand is kept, over a picture of the same proportions. */
export async function outlineAgain(old: FrameImage, next: FrameImage): Promise<FrameImage> {
  if (!old.outline) return next
  if (old.outline.edited && Math.abs((old.width / old.height) * (next.height / next.width) - 1) < 0.01) return { ...next, outline: old.outline, clipped: old.clipped }
  const { from, name, threshold, invert } = old.outline
  let outline: ImageOutline | null
  if (from === 'alpha') outline = await traceOutline(next.source.blobId, threshold, invert)
  else {
    const path = (await picturePaths(next.source.blobId)).find((p) => p.name === name)
    outline = path ? pathOutline(path, invert) : null
  }
  return { ...next, outline, clipped: !!outline && old.clipped }
}
