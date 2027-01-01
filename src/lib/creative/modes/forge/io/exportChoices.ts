import type { RgbWorkingSpace } from '../../../services/colorManagement'
import type { RasterColorSpace } from '../../../services/rasterEncode'
import { DEFAULT_RESAMPLING, type Resampling } from '../raster/resample'
import type { ForgeRasterFormat } from './exportFormats'

/**
 * What an export's depth, colour space and size come to (28.13): the small choices
 * the notes, which the dialogue shows before anything runs, and the export itself
 * must agree on. Kept apart from the encoders so that saying what an export will
 * do does not load them.
 */

export type DepthChoice = 'auto' | '8'
export type SpaceChoice = 'document' | RgbWorkingSpace
export type ResamplingChoice = 'auto' | Resampling

/** The sizes a file can be written at, as multiples of the picture's own. */
export const SCALES: readonly number[] = [0.25, 0.5, 1, 2, 3, 4]

/** Formats that can hold 16 bits a channel. */
const DEEP: ReadonlySet<ForgeRasterFormat> = new Set(['png', 'tiff', 'pdf'])

/** The depth a file is written at: the document's where the format has it and 8 was not asked for, else 8. */
export function fileDepth(format: ForgeRasterFormat, documentDepth: 8 | 16, choice: DepthChoice): 8 | 16 {
  return DEEP.has(format) && documentDepth === 16 && choice === 'auto' ? 16 : 8
}

/** The colour space a file is in: the one chosen or the document's, and sRGB for AVIF, whose encoder writes nothing else. */
export function fileSpace(format: ForgeRasterFormat, documentSpace: RgbWorkingSpace, choice: SpaceChoice): RasterColorSpace {
  return format === 'avif' ? 'srgb' : choice === 'document' ? documentSpace : choice
}

/** The method a size is resampled with: the one chosen, or by direction as Image size does — Lanczos when reducing, bicubic when enlarging. */
export function resamplingFor(choice: ResamplingChoice, scale: number): Resampling {
  return choice === 'auto' ? (scale < 1 ? DEFAULT_RESAMPLING.reduction : DEFAULT_RESAMPLING.imageSize) : choice
}

/** The picture's size in the file: the box's, times the scale, and never under a pixel. */
export function fileSize(width: number, height: number, scale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * The most a pixel buffer may hold: the finished picture is in memory while it is
 * encoded, and the encoder holds copies of it. 8000 × 8000 at 16 bits (the 25.7
 * raster target) is 512 MB and is made; twice that is refused, before it starts,
 * rather than found out by a tab that stops.
 */
export const MAX_EXPORT_BYTES = 640 * 1024 * 1024

export const exportBytes = (width: number, height: number, depth: 8 | 16): number => width * height * 4 * (depth === 16 ? 2 : 1)
