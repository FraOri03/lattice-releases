import { isSealedFile, openFile, PIECE_BYTES, sealFile } from './file'
import { openLocalText, sealLocalText } from './localText'
import { isSealed, openBytes, openJson, openText, sealBytes, SealError, sealJson, sealText } from './record'
import { rekeySealed, SealedStore } from './sealedStore'
import { SealedUpdates } from './sealedUpdates'
import { SEALED_LOCAL, type VaultSeal } from './session'
import { storeKey, type VaultKey } from './vaultKey'

/** The ciphers of an open vault, for the stores. A record in clear is taken only while the vault is being encrypted. */
export async function openVaultSeal(vault: VaultKey, { acceptsClear = false } = {}): Promise<VaultSeal> {
  const [state, docs, blobs, yjs] = await Promise.all(['state', 'docs', 'blobs', 'yjs'].map((store) => storeKey(vault, store)))
  const inClear = <T>(kept: T): T => {
    if (acceptsClear) return kept
    throw new SealError('not-sealed')
  }
  // a reader asks for the same entry over and over, and most are never written
  const opened = new Map<string, { kept: string; text: string }>()

  const seal: VaultSeal = {
    over: (db, store) => new SealedStore(seal, db, store),
    rekeyDocuments: (db, id) => rekeySealed(seal, db, id),
    sealSave: async (at, save) => ({ at: save.at, sealed: await sealText(state, at, save.text) }),
    openSave: async (at, kept) => ('sealed' in kept ? { at: kept.at, text: await openText(state, at, kept.sealed) } : inClear(kept)),
    sealDocument: (at, body) => sealJson(docs, at, body),
    openDocument: async (at, kept) => (isSealed(kept) ? openJson(docs, at, kept) : inClear(kept)),
    sealBlob: (at, blob) => sealFile(blobs, at, blob),
    openBlob: async (at, kept) => (isSealedFile(kept) ? (await openFile(blobs, at, kept)).whole() : inClear(kept)),
    async openRanged(at, kept) {
      if (!isSealedFile(kept)) return inClear(kept)
      const file = await openFile(blobs, at, kept)
      // a small one, or a picture, is wanted whole by everybody
      return file.size <= PIECE_BYTES || file.type.startsWith('image/') ? file.whole() : file
    },
    persist: (name, doc) =>
      new SealedUpdates(
        {
          seal: (at, bytes) => sealBytes(yjs, at, bytes),
          open: async (at, kept) => (kept instanceof Uint8Array ? inClear(kept) : openBytes(yjs, at, kept)),
        },
        name,
        doc,
      ),
    sealLocal: (name, text) => sealLocalText(vault.local, name, text),
    openLocal(name, kept) {
      if (!kept.startsWith(SEALED_LOCAL)) return inClear(kept)
      const known = opened.get(name)
      if (known?.kept === kept) return known.text
      const text = openLocalText(vault.local, name, kept)
      opened.set(name, { kept, text })
      return text
    },
  }
  return seal
}
