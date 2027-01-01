import type { ForgePayload } from './types'

/** A named rectangle of the picture, exported as a file of its own (28.13). Document pixels. */
export interface ForgeSlice {
  id: string
  /** User-authored. */
  name: string
  x: number
  y: number
  width: number
  height: number
}

/** Slices with every side through `map`, kept to the canvas; one that has none of it left is dropped. */
export function mapSlices(slices: ForgePayload['slices'], map: { sx: number; sy: number; dx: number; dy: number }, canvas: { width: number; height: number }): { slices?: readonly ForgeSlice[] } {
  const out: ForgeSlice[] = []
  for (const s of slices ?? []) {
    const x0 = Math.max(0, Math.round(s.x * map.sx + map.dx))
    const y0 = Math.max(0, Math.round(s.y * map.sy + map.dy))
    const x1 = Math.min(canvas.width, Math.round((s.x + s.width) * map.sx + map.dx))
    const y1 = Math.min(canvas.height, Math.round((s.y + s.height) * map.sy + map.dy))
    if (x1 > x0 && y1 > y0) out.push({ ...s, x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
  }
  return { slices: out.length ? out : undefined }
}

/** Stored slices, read back; what is not one is left out. */
export function checkSlices(raw: unknown, canvas: { width: number; height: number }): readonly ForgeSlice[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const ok = raw.filter((s): s is ForgeSlice => {
    const good = !!s && typeof s === 'object' && typeof s.id === 'string' && !seen.has(s.id) && [s.x, s.y, s.width, s.height].every((v: unknown) => typeof v === 'number' && Number.isFinite(v))
    if (good) seen.add(s.id)
    return good
  })
  return mapSlices(
    ok.map(({ id, name, x, y, width, height }) => ({ id, name: typeof name === 'string' ? name.slice(0, 200) : 'Slice', x, y, width, height })),
    { sx: 1, sy: 1, dx: 0, dy: 0 },
    canvas,
  ).slices
}
