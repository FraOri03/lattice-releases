import { vaultSeal } from './seal/session'
import { LEGACY_STARTER_ID, rekeyKey } from './starterRekey'

/**
 * The document store's half: keys that end in the project id (the 3D scene, the
 * palettes) are copied, records that carry a `projectId` are updated.
 */
export async function rekeyDocuments(dbName: string, id: string): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName)
    req.onupgradeneeded = () => {
      // no such database: do not leave an empty one that has no stores
      req.transaction?.abort()
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    if (!db.objectStoreNames.contains('docs')) return
    const seal = vaultSeal()
    if (seal) return await seal.rekeyDocuments(db, id)
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('docs', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore('docs')
      const keys = store.getAllKeys()
      keys.onsuccess = () => {
        const known = new Set(keys.result.map(String))
        for (const key of known) {
          const nextKey = rekeyKey(key, id)
          if (nextKey !== key && known.has(nextKey)) continue
          const req = store.get(key)
          req.onsuccess = () => {
            const value = req.result as unknown
            const owned =
              !!value &&
              typeof value === 'object' &&
              (value as { projectId?: unknown }).projectId === LEGACY_STARTER_ID
            if (nextKey === key && !owned) return
            store.put(owned ? { ...(value as object), projectId: id } : value, nextKey)
          }
        }
      }
    })
  } finally {
    db.close()
  }
}
