import type { CreativeColor } from './color'

/**
 * Swatch libraries a person owns, read from Adobe Swatch Exchange files
 * (26.11).
 *
 * Lattice ships no named colour system: Pantone, HKS, Toyo and their peers
 * are licensed, and `docs/colour-licensing.md` records why none is bundled.
 * What a person has a licence for, they usually have as an `.ase` file — the
 * exchange format colour books and every design application export — so the
 * library comes in as the person's own file, into their own project.
 *
 * The format: `ASEF`, a version, a block count, then blocks — a group's
 * start (its name) and end, and colour entries: a name, a model (`CMYK`,
 * `RGB `, `LAB `, `Gray`), 32-bit floats, and whether the colour is global,
 * spot or normal. All big-endian, names in UTF-16 with a terminating zero.
 */

export interface AseColor {
  name: string
  /** The group it was in, if any. */
  group?: string
  color: CreativeColor
  /** How the library means it: an ink of its own, a shared colour, or a plain one. */
  type: 'spot' | 'global' | 'normal'
}

export type AseRead = { ok: true; colors: AseColor[] } | { ok: false; reason: 'signature' | 'damaged' }

export function readAse(bytes: ArrayBuffer | Uint8Array): AseRead {
  const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes)
  if (view.byteLength < 12 || String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== 'ASEF') {
    return { ok: false, reason: 'signature' }
  }
  try {
    const count = view.getUint32(8, false)
    let at = 12
    const colors: AseColor[] = []
    let group: string | undefined
    const name = (o: number): { text: string; next: number } => {
      const units = view.getUint16(o, false)
      let text = ''
      for (let i = 0; i < units; i++) {
        const c = view.getUint16(o + 2 + i * 2, false)
        if (c === 0) break
        text += String.fromCharCode(c)
      }
      return { text: text.trim(), next: o + 2 + units * 2 }
    }
    for (let b = 0; b < count && at + 6 <= view.byteLength; b++) {
      const type = view.getUint16(at, false)
      const length = view.getUint32(at + 2, false)
      const body = at + 6
      if (body + length > view.byteLength) return { ok: false, reason: 'damaged' }
      if (type === 0xc001) group = length ? name(body).text || undefined : undefined
      else if (type === 0xc002) group = undefined
      else if (type === 0x0001) {
        const n = name(body)
        let o = n.next
        const model = String.fromCharCode(view.getUint8(o), view.getUint8(o + 1), view.getUint8(o + 2), view.getUint8(o + 3))
        o += 4
        const read = (k: number) => Array.from({ length: k }, (_, i) => view.getFloat32(o + i * 4, false))
        let color: CreativeColor | null = null
        let used = 0
        if (model === 'CMYK') {
          color = { space: 'cmyk', components: read(4), alpha: 1 }
          used = 16
        } else if (model === 'RGB ') {
          color = { space: 'srgb', components: read(3), alpha: 1 }
          used = 12
        } else if (model === 'LAB ') {
          // L* as a fraction of 100; a* and b* as they are
          const [l, a, bb] = read(3)
          color = { space: 'lab', components: [l * 100, a, bb], alpha: 1 }
          used = 12
        } else if (model === 'Gray') {
          // grey as ink, the way a grayscale swatch means it: 0 white, 1 black
          color = { space: 'gray', components: read(1), alpha: 1 }
          used = 4
        }
        if (color) {
          const kind = view.getUint16(o + used, false)
          colors.push({ name: n.text, ...(group ? { group } : {}), color, type: kind === 1 ? 'spot' : kind === 0 ? 'global' : 'normal' })
        }
      }
      at = body + length
    }
    return { ok: true, colors }
  } catch {
    return { ok: false, reason: 'damaged' }
  }
}
