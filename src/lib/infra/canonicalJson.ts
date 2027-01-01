/**
 * The one JSON serialisation two runtimes can agree on byte for byte.
 *
 * Sorted keys, no whitespace, no escaping beyond what JSON requires — the
 * output of Python's `json.dumps(value, sort_keys=True, separators=(",", ":"),
 * ensure_ascii=False)`, which is what `comfy/pipeline.py`'s `canonical_json`
 * calls. Both runtimes write the shortest round-trip form of a number, so the
 * only thing data must avoid is a whole number written with a decimal point
 * (`1.0` reads back as `1` here and stays `1.0` in Python).
 *
 * What it is for: hashing a workflow manifest the same way in the browser and
 * on the worker (27.2.3), and comparing two resolvers' prompts as strings
 * rather than as structures that happen to be equal.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    // `undefined` and functions have no JSON form; inside an object they are
    // dropped below, and on their own they are not something to hash.
    return JSON.stringify(value) ?? 'null'
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item ?? null)).join(',')}]`
  const record = value as Record<string, unknown>
  const parts: string[] = []
  for (const key of Object.keys(record).sort()) {
    if (record[key] === undefined) continue
    parts.push(`${JSON.stringify(key)}:${canonicalJson(record[key])}`)
  }
  return `{${parts.join(',')}}`
}

/** SHA-256 of a value's canonical JSON, as 64 lower-case hex characters. */
export async function canonicalSha256(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
