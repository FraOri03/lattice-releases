import type { MediaFile } from '../model/types'

/** How large a proxy is (30.14): asked on the page, by its monitors, and in the worker that makes it. */

/** The longest side of a proxy. A monitor at half quality shows an Ultra HD film at about this. */
export const PROXY_SIDE = 1280
const BITS_PER_PIXEL = 0.11

export const proxySize = (width: number, height: number): { width: number; height: number } => {
  const k = Math.min(1, PROXY_SIDE / Math.max(width, height))
  return { width: Math.max(2, Math.round((width * k) / 2) * 2), height: Math.max(2, Math.round((height * k) / 2) * 2) }
}
export const proxyBytes = (file: MediaFile): number => {
  const v = file.video
  if (!v) return 0
  const { width, height } = proxySize(v.width, v.height)
  return Math.round((width * height * (v.rate ? v.rate.num / v.rate.den : 30) * BITS_PER_PIXEL * (file.durationUs / 1e6)) / 8)
}
