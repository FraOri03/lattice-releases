/** What several things agree on, or `null`: a panel's "mixed". */
export function commonValue<T, V extends string | number>(items: readonly T[], read: (item: T) => V): V | null {
  if (!items.length) return null
  const first = read(items[0])
  const same = (v: V) => v === first || (typeof v === 'number' && typeof first === 'number' && Math.abs(v - first) < 1e-6)
  return items.every((i) => same(read(i))) ? first : null
}
