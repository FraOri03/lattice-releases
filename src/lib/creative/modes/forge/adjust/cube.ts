import { MAX_LUT_SIZE, type Adjustment } from './types'

/**
 * `.cube` colour lookup tables (28.8): the format the reference editors,
 * colour graders and cameras exchange (Adobe's Cube LUT specification 1.0).
 *
 * Read: `TITLE`, `LUT_1D_SIZE` or `LUT_3D_SIZE`, `DOMAIN_MIN` / `DOMAIN_MAX`,
 * comments, then the table, red fastest. Every line is checked and a table
 * whose row count is not what its size says is refused — a short file read as
 * a table would shift every colour after the gap. Written: the 3D form, at a
 * size the caller chooses.
 */

/** Why a table was refused: `reason` names the sentence in Forge's catalogue (`lutWhy`), which `values` fills. */
export class CubeError extends Error {
  constructor(
    readonly reason: 'numbers' | 'twoSizes' | 'size' | 'early' | 'noSize' | 'rows' | 'domain',
    readonly values: readonly (number | string)[] = [],
  ) {
    super(`${reason} ${values.join(' ')}`.trim())
    this.name = 'CubeError'
  }
}

export function parseCube(text: string, fallbackName = ''): Extract<Adjustment, { kind: 'colorLookup' }> {
  let name = fallbackName
  let dimension: 1 | 3 | null = null
  let size = 0
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  const data: number[] = []
  const triple = (parts: string[], line: number): [number, number, number] => {
    const v = parts.map(Number)
    if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new CubeError('numbers', [line])
    return v as [number, number, number]
  }
  const lines = text.split(/\r?\n/)
  lines.forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const parts = line.split(/\s+/)
    const key = parts[0].toUpperCase()
    if (key === 'TITLE') {
      const m = /"(.*)"/.exec(line)
      name = m ? m[1] : parts.slice(1).join(' ')
      return
    }
    if (key === 'LUT_1D_SIZE' || key === 'LUT_3D_SIZE') {
      if (dimension) throw new CubeError('twoSizes', [index + 1])
      dimension = key === 'LUT_1D_SIZE' ? 1 : 3
      size = Number(parts[1])
      const limit = dimension === 1 ? 65536 : MAX_LUT_SIZE
      if (!Number.isInteger(size) || size < 2 || size > limit) throw new CubeError('size', [index + 1, parts[1] ?? '', limit])
      return
    }
    if (key === 'DOMAIN_MIN') {
      domainMin = triple(parts.slice(1), index + 1)
      return
    }
    if (key === 'DOMAIN_MAX') {
      domainMax = triple(parts.slice(1), index + 1)
      return
    }
    if (/^[A-Z_]+$/.test(key)) return // a keyword this reader does not use
    if (!dimension) throw new CubeError('early', [index + 1])
    data.push(...triple(parts, index + 1))
  })
  if (!dimension) throw new CubeError('noSize')
  const want = (dimension === 1 ? size : size * size * size) * 3
  if (data.length !== want) throw new CubeError('rows', [want / 3, data.length / 3])
  for (let c = 0; c < 3; c++) if (!(domainMax[c] > domainMin[c])) throw new CubeError('domain')
  return { kind: 'colorLookup', name, dimension, size, domainMin, domainMax, data }
}

/** A 3D `.cube` of `size³` samples, red fastest, over the domain 0..1. */
export function writeCube(title: string, size: number, data: ArrayLike<number>): string {
  const lines = [`TITLE "${title.replace(/"/g, "'")}"`, '# Exported from Lattice Forge', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  for (let i = 0; i < data.length; i += 3) lines.push(`${data[i].toFixed(6)} ${data[i + 1].toFixed(6)} ${data[i + 2].toFixed(6)}`)
  return lines.join('\n') + '\n'
}
