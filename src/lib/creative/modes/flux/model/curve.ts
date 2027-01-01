/** The curve of a colourist's `curves` (30.8): through five points a quarter apart, and never past them. The shader bends by the same one. */
export function bend(x: number, y: readonly number[]): number {
  const s = [0, 1, 2, 3].map((k) => y[k + 1] - y[k])
  const at = Math.min(1, Math.max(0, x)) * 4
  const i = Math.min(3, Math.floor(at))
  const t = at - i
  const steep = (a: number, b: number) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b))
  const m = i === 0 ? s[0] : steep(s[i - 1], s[i])
  const n = i === 3 ? s[3] : steep(s[i], s[i + 1])
  return (2 * t ** 3 - 3 * t ** 2 + 1) * y[i] + (t ** 3 - 2 * t ** 2 + t) * m + (3 * t ** 2 - 2 * t ** 3) * y[i + 1] + (t ** 3 - t ** 2) * n
}
