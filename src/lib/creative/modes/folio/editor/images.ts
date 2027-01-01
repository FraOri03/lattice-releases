import type { FolioFrame, FrameImage, ImageFit } from '../model/types'

/** Where a picture goes in a frame of a size (29.8): the whole frame covered, the whole picture shown, the frame's own shape, or as large as it is. */
export function fitImage(image: FrameImage, frame: { width: number; height: number }, fit: Exclude<ImageFit, 'none'>): FrameImage {
  const w = Math.max(1, image.width)
  const h = Math.max(1, image.height)
  const x = frame.width / w
  const y = frame.height / h
  const [scaleX, scaleY] = fit === 'stretch' ? [x, y] : fit === 'fill' ? [Math.max(x, y), Math.max(x, y)] : fit === 'fit' ? [Math.min(x, y), Math.min(x, y)] : [image.scaleX, image.scaleY]
  return { ...image, scaleX, scaleY, x: (frame.width - w * scaleX) / 2, y: (frame.height - h * scaleY) / 2 }
}

/** A picture in a frame whose size changed: fitted again when it asks to be, else where it was. */
export function refit(image: FrameImage | null, frame: { width: number; height: number }): FrameImage | null {
  return image && image.autoFit !== 'none' ? fitImage(image, frame, image.autoFit) : image
}

/** Whether a picture is made of lines, and so has no resolution to run out of. */
export const isVector = (image: Partial<Pick<FrameImage, 'source'>>): boolean => image.source?.kind === 'document' && image.source.vector

/** The resolution a picture is printed at: its pixels over the inches they cover, the lower of the two ways, through its own scale and its frame's. */
export function printedPpi(image: Pick<FrameImage, 'scaleX' | 'scaleY'> & Partial<Pick<FrameImage, 'source'>>, [a, b, c, d]: FolioFrame['transform'] = [1, 0, 0, 1, 0, 0]): number {
  if (isVector(image)) return Infinity
  return 72 / Math.max(Math.abs(image.scaleX) * Math.hypot(a, b), Math.abs(image.scaleY) * Math.hypot(c, d), 1e-6)
}

/** Another picture, or another version of it, in the place of one: as wide as that was, whatever its pixels, or fitted again when the frame asks for it. */
export function inPlaceOf(old: FrameImage, next: FrameImage, frame: { width: number; height: number }): FrameImage {
  const kept: FrameImage = { ...next, autoFit: old.autoFit, alt: old.alt || next.alt }
  if (old.autoFit !== 'none') return fitImage(kept, frame, old.autoFit)
  const k = old.width / Math.max(1, next.width)
  const scaleX = old.scaleX * k
  const scaleY = old.scaleY * k
  // one of other proportions stays centred on where the old one was
  return { ...kept, scaleX, scaleY, x: old.x, y: old.y + (old.height * old.scaleY - next.height * scaleY) / 2 }
}
