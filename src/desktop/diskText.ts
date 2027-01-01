/**
 * A text file on the disk, and the same text in Lattice.
 *
 * Here a line ends one way, as every editor in a page wants it. On the disk each
 * line keeps the ending it had, and the file its mark at the start, so that
 * saving a word changes that word and not the whole file.
 */

const MARK = '\uFEFF'

/** What the bytes say. `null` when they are not UTF-8 text, which saving would damage. */
export function decodeText(bytes: ArrayBuffer): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return text.includes(String.fromCharCode(0)) ? null : text
  } catch {
    return null
  }
}

export const inLattice = (disk: string): string => (disk.startsWith(MARK) ? disk.slice(1) : disk).replace(/\r\n?/g, '\n')

/** `text` as the file that holds `disk` would have it. */
export function onDisk(disk: string, text: string): string {
  const mark = disk.startsWith(MARK) ? MARK : ''
  // line, ending, line, ending, …, line
  const parts = disk.slice(mark.length).split(/(\r\n|\r|\n)/)
  const was = parts.filter((_, i) => i % 2 === 0)
  const endings = parts.filter((_, i) => i % 2 === 1)
  const windows = endings.filter((e) => e === '\r\n').length
  const usual = windows * 2 > endings.length ? '\r\n' : '\n'
  const now = text.split('\n')
  const shorter = Math.min(was.length, now.length)
  let start = 0
  while (start < shorter && was[start] === now[start]) start++
  let end = 0
  while (end < shorter - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++
  const moved = was.length - now.length
  const ending = (i: number) => (i < start ? endings[i] : i + 1 >= now.length - end ? endings[i + moved] : undefined) ?? usual
  return mark + now.map((line, i) => (i < now.length - 1 ? line + ending(i) : line)).join('')
}

/** Short enough to keep for every file, and different for every text that is. */
export function digest(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${text.length}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`
}
