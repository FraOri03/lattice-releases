/** Windows' words, and a Mac's for the same things. */
const ON_A_MAC: [RegExp, string][] = [
  [/\bWindows\b/g, 'macOS'],
  [/\bPCs?\b/g, 'Mac'],
  [/\bExplorer\b|\bEsplora file\b/g, 'Finder'],
]

/** A copy said of a Mac (47.12), whatever is in it: the words, the functions that make them, the groups they are in. */
export function saidOfAMac<T>(copy: T): T {
  if (typeof copy === 'string') return ON_A_MAC.reduce((text, [from, to]) => text.replace(from, to), copy as string) as T
  // what is put into a sentence is somebody's own, like the name of a file: only the sentence around it changes
  if (typeof copy === 'function') {
    return ((...given: unknown[]) => {
      const held = given.map((one, at) => (typeof one === 'string' ? `\u0001${at}\u0002` : one))
      const said: unknown = saidOfAMac(copy(...held))
      return typeof said === 'string' ? said.replace(/\u0001(\d+)\u0002/g, (_, at) => String(given[Number(at)])) : said
    }) as T
  }
  if (Array.isArray(copy)) return copy.map(saidOfAMac) as T
  if (copy && typeof copy === 'object') return Object.fromEntries(Object.entries(copy).map(([key, value]) => [key, saidOfAMac(value)])) as T
  return copy
}

/** What the program says, in the words of the system it was built for. On the site it is the copy itself. */
export const ofThisSystem = <T,>(copy: T): T => (__MAC__ ? saidOfAMac(copy) : copy)
