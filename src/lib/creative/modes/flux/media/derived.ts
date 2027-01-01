import type { FileBytes } from '@/lib/storage/fileBytes'
import type { MediaFile } from '../model/types'
import { FRAME_TILES, stripOf } from './look'
import { PROXY_SIDE } from './proxySize'
import { isStills } from './stills'
import type { WorkContext } from './work'

/**
 * What is made of a film to work on it more quickly (30.14): a proxy, which is the
 * same film smaller and easier to go back and forth in. Frame for frame at the same
 * moments, so that it takes the film's place on a monitor and nothing else
 * changes. An export never sees one: it asks for files, and is given the film's.
 */

/** From this long a side, a film is large enough for a proxy to be made of it without asking. */
export const LARGE_SIDE = 2000
/** Whether a proxy would be smaller than the film at all. */
export const canHaveProxy = (file: MediaFile): boolean => !!file.video && !isStills(file) && file.durationUs > 0 && Math.max(file.video.width, file.video.height) > PROXY_SIDE
export const isLarge = (file: MediaFile): boolean => canHaveProxy(file) && Math.max(file.video!.width, file.video!.height) >= LARGE_SIDE

/** Pictures of a film along its length, side by side in one: what a clip shows of itself on the timeline. */
export interface Strip {
  picture: ImageBitmap
  count: number
  /** Of one of them. */
  width: number
  height: number
  /** Seconds from one to the next. */
  every: number
}
export const stripShape = (file: MediaFile): Omit<Strip, 'picture'> | null => {
  const v = file.video
  if (!v?.width || !v.height) return null
  const count = file.durationUs ? Math.max(1, Math.min(FRAME_TILES, Math.ceil(file.durationUs / 1e6))) : 1
  const height = 54
  return { count, width: Math.max(8, Math.min(180, Math.round((height * v.width) / v.height))), height, every: file.durationUs / 1e6 / count || 1 }
}
export const makeStrip = (blob: FileBytes, file: MediaFile, c: WorkContext): Promise<Blob | null> => {
  const shape = stripShape(file)
  return shape ? stripOf(blob, file, shape, c) : Promise.resolve(null)
}
