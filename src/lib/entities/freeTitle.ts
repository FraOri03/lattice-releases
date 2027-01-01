/** `base`, or — taken by another of the project's files — `base` numbered, as a new one is named (37.23). */
export function freeTitle(base: string, numbered: (n: number) => string, taken: readonly string[]): string {
  const names = new Set(taken)
  if (!names.has(base)) return base
  let n = 2
  while (names.has(numbered(n))) n++
  return numbered(n)
}
