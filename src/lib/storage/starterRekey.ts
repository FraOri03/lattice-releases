/**
 * The starter project's own id (40.4).
 *
 * Every installation used to start from a project called `proj_default`. A
 * project's realtime room is named after its id and the first account to reach
 * it owns it, so on one deployment one person owned everybody's starter and the
 * rest were refused in their own. New vaults mint an id; this module is how a
 * vault from before gets one.
 *
 * Only when the server says so: `ensure` answers `starter-id` for `proj_default`
 * unless the caller is already a member of that room — somebody who shared their
 * starter keeps it, with the people in it. The id comes with the refusal and is
 * derived from the account, so two devices of one account agree on it.
 *
 * The change is made on the NEXT page load, before anything has read the vault:
 * `vaultScope` runs {@link rekeyLocalEntries} as it loads, and every store that
 * names itself with `vaultKey` imports it. Nothing is rewritten under a running
 * editor. It runs on every load after that too, because a tab that was open
 * during the change still writes the old id back.
 *
 * The Yjs databases are not copied. A room with no database seeds itself from
 * the vault, which holds the content; the old ones stay where they are.
 */

export const LEGACY_STARTER_ID = 'proj_default'
export const STARTER_ID_KEY = 'lattice-starter-id'

/** What an id the server handed out may look like. */
const VALID = /^proj_[a-z0-9]{8,58}$/

export function validStarterId(id: unknown): id is string {
  return typeof id === 'string' && VALID.test(id)
}

/**
 * The old id, where it IS an id: a whole JSON string, or one segment of a
 * `projects/…` path or a `…:…` key. A note that mentions it keeps its words,
 * because a quote inside a JSON string is escaped.
 */
const ID_IN_JSON = /(?<=["/:])proj_default(?=["/:])/g

/** Every reference in a piece of JSON text moved to `id`. Pure. */
export function rekeyJson(raw: string, id: string): string {
  const text = raw.replace(ID_IN_JSON, id)
  if (text === raw) return raw
  try {
    // a list that held both ids (a tab left open during the change) holds one
    return JSON.stringify(
      JSON.parse(text, (_key, value: unknown) =>
        Array.isArray(value) && value.includes(id) ? [...new Set<unknown>(value)] : value,
      ),
    )
  } catch {
    // not JSON after all: leave it exactly as it was
    return raw
  }
}

export function rekeyKey(key: string, id: string): string {
  return key.replace(/(?<=^|[:/-])proj_default(?=$|[:/-])/, id)
}

/** Move one slot's localStorage entries. Synchronous: it runs before the stores. */
export function rekeyLocalEntries(
  local: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>,
  belongs: (key: string) => boolean,
  id: string,
): void {
  const keys = Array.from({ length: local.length }, (_, i) => local.key(i)).filter(
    (k): k is string => !!k && belongs(k),
  )
  for (const key of keys) {
    try {
      const raw = local.getItem(key)
      if (raw === null) continue
      const nextKey = rekeyKey(key, id)
      const next = rekeyJson(raw, id)
      if (nextKey === key && next === raw) continue
      local.setItem(nextKey, next)
      if (nextKey !== key) local.removeItem(key)
    } catch {
      // out of room, or an encrypted entry that does not open: this one keeps the old id, and the next load tries again
    }
  }
}
