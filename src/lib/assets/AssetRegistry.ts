import { useEffect, useState } from 'react'
import { storage } from '@/lib/storage/StorageProvider'
import { detached } from '@/lib/async/detached'
import type { AssetRemote } from '@/types/model'

/**
 * Runtime side of asset management: resolves asset ids to object URLs,
 * caching them for the session. Metadata CRUD lives in the store; binaries
 * live in the StorageProvider. This module must not import the store.
 *
 * ## Bytes that are not here (27.3.8)
 *
 * The local blob is the primary copy and is always tried first. An asset
 * whose bytes are not in this browser, but which records a copy in the
 * deployment's bucket, is fetched from there. The copy is checked against the
 * asset's digest, kept locally, and then served, so the next read is local.
 * What the store knows about an asset reaches this module through
 * {@link registerAssetFacts}, which the store calls, instead of an import
 * that would make the registry depend on it.
 *
 * When the bytes cannot be had, the reason is kept, so the missing state can
 * say which it is: offline, a copy that could not be fetched, a copy that is
 * not the recorded file, one kept only for a while that has gone, or no copy
 * anywhere this device can reach.
 *
 * ## Identity, lazily
 *
 * An asset imported before digests existed has none. Its bytes are hashed
 * the first time they are read here, in the background, and the digest is
 * recorded. Nothing hashes a whole vault at boot.
 */

/** Why an asset's bytes are not here: the missing state's sentence, by name. */
export type MissingBytes = 'offline' | 'unavailable' | 'mismatch' | 'expired' | 'absent'

/** What the registry may ask about an asset. `AssetDoc` is one. */
export interface AssetFacts {
  readonly projectId?: string
  readonly sha256?: string
  readonly remote?: AssetRemote
  /** What the asset is drawn as, which decides what its URL may be served as. */
  readonly kind?: string
}

export interface AssetFactsSource {
  readonly factsOf: (id: string) => AssetFacts | undefined
  /** Record a digest computed here, for an asset that had none. */
  readonly noteSha256: (id: string, sha256: string) => void
}

let facts: AssetFactsSource | null = null

/** Called by the store, so the registry can ask about an asset without importing it. */
export function registerAssetFacts(source: AssetFactsSource | null): void {
  facts = source
}

const urlCache = new Map<string, string>()
const missing = new Map<string, MissingBytes>()
const fetching = new Map<string, Promise<Blob | undefined>>()
const hashed = new Set<string>()
const arrivals = new Map<string, Set<() => void>>()

/**
 * The type a kind's bytes are served as, for the one kind that is drawn in a
 * frame.
 *
 * An object URL answers with its blob's type, and a frame runs what it is
 * handed: a blob typed `text/html` or `image/svg+xml` is a document, with
 * scripts, **on this origin** (an object URL has its creator's). A PDF is the
 * only asset shown in an `<iframe>` — the preview, the board card and the
 * document embed — and whether an asset is one is decided by its name, or by
 * metadata that came with it. The bytes' type is not ours either: a project
 * file carries each asset as a data URL and its type is whatever the file
 * says, and a member of an archive has none at all, which a browser settles
 * by reading the content.
 *
 * So "a PDF" whose blob says it is a web page was a web page, framed, with the
 * whole vault and the session behind it. Now the URL of an asset drawn as a
 * PDF serves `application/pdf` whatever the blob claims: a real PDF is
 * unchanged, and anything else is handed to the PDF viewer, which shows that
 * it is not one.
 *
 * Every other kind is drawn by an element that runs nothing (`img`, `video`,
 * `audio`) or is fetched as bytes, so its type is left as it came. An SVG has
 * to keep `image/svg+xml` to be drawn at all.
 */
const FRAMED_AS: Readonly<Record<string, string>> = { pdf: 'application/pdf' }

/** The blob an asset's URL is made from: its bytes, typed for how its kind is drawn. */
function served(id: string, blob: Blob, kind: string | undefined = facts?.factsOf(id)?.kind): Blob {
  const type = kind ? FRAMED_AS[kind] : undefined
  return type && blob.type !== type ? new Blob([blob], { type }) : blob
}

/**
 * Seed the cache at import time so freshly imported assets render instantly.
 * `kind` is for an asset the store has not been told about yet.
 */
export function primeAssetUrl(id: string, blob: Blob, kind?: string): void {
  if (!urlCache.has(id)) urlCache.set(id, URL.createObjectURL(served(id, blob, kind)))
  missing.delete(id)
}

export async function getAssetUrl(id: string): Promise<string | undefined> {
  const cached = urlCache.get(id)
  if (cached) return cached
  const local = await storage.getBlob(id)
  if (local) hashLater(id, local)
  const blob = local ?? (await fromElsewhere(id))
  if (!blob) return undefined
  // Another read may have won the race while this one waited.
  const settled = urlCache.get(id)
  if (settled) return settled
  const url = URL.createObjectURL(served(id, blob))
  urlCache.set(id, url)
  missing.delete(id)
  return url
}

/** Why the last read of an asset found no bytes; undefined once it found them. */
export function missingBytes(id: string): MissingBytes | undefined {
  return missing.get(id)
}

/**
 * The bucket's copy, when the asset records one. Only "is there a copy at
 * all" is decided here; the rest loads with the fetch (`remoteCopy.ts`), so
 * the first load carries none of it.
 */
function fromElsewhere(id: string): Promise<Blob | undefined> {
  const asset = facts?.factsOf(id)
  if (!asset?.remote) {
    missing.set(id, 'absent')
    return Promise.resolve(undefined)
  }
  let pending = fetching.get(id)
  if (!pending) {
    pending = import('./remoteCopy')
      .then(({ copyFromBucket }) => copyFromBucket(id, asset, facts))
      .then(
        (outcome) => {
          if ('missing' in outcome) {
            missing.set(id, outcome.missing)
            return undefined
          }
          missing.delete(id)
          return outcome.blob
        },
        () => {
          // the module itself could not load: offline, as a rule
          missing.set(id, typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unavailable')
          return undefined
        },
      )
      .finally(() => fetching.delete(id))
    fetching.set(id, pending)
  }
  return pending
}

/** Hash bytes read here for an asset that has no digest yet, once, in the background. */
function hashLater(id: string, blob: Blob): void {
  const asset = facts?.factsOf(id)
  if (!asset || asset.sha256 || hashed.has(id)) return
  hashed.add(id)
  void import('./contentHash')
    .then(({ sha256OfBlob }) => sha256OfBlob(blob))
    .then((sha256) => facts?.noteSha256(id, sha256))
    .catch(detached('AssetRegistry: hash on read'))
}

/**
 * The bytes of an asset arrived from somewhere this module did not fetch them
 * from, such as a Drive pull. Whoever is showing its missing state tries again.
 */
export function announceAssetBytes(id: string): void {
  missing.delete(id)
  for (const listener of arrivals.get(id) ?? []) listener()
}

function onAssetBytes(id: string, listener: () => void): () => void {
  let set = arrivals.get(id)
  if (!set) arrivals.set(id, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (!set.size) arrivals.delete(id)
  }
}

export function releaseAssetUrl(id: string): void {
  missing.delete(id)
  const url = urlCache.get(id)
  if (url) {
    URL.revokeObjectURL(url)
    urlCache.delete(id)
  }
}

export function releaseAllAssetUrls(): void {
  for (const url of urlCache.values()) URL.revokeObjectURL(url)
  urlCache.clear()
  missing.clear()
}

/** An asset's bytes as a component sees them: a URL, or why there is none. Neither while loading. */
export interface AssetBytes {
  readonly url?: string
  readonly missing?: MissingBytes
}

/**
 * React hook: the object URL for an asset's binary, or why it cannot be had.
 *
 * A missing state is not final. It is tried again when the bytes arrive from
 * elsewhere, and, for `offline`, when the connection comes back.
 */
export function useAssetBytes(id?: string): AssetBytes {
  const [state, setState] = useState<AssetBytes>(() => {
    const url = id ? urlCache.get(id) : undefined
    return url ? { url } : {}
  })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!id) {
      setState({})
      return
    }
    const cached = urlCache.get(id)
    if (cached) {
      setState({ url: cached })
      return
    }
    let alive = true
    void getAssetUrl(id).then(
      (url) => {
        if (alive) setState(url ? { url } : { missing: missing.get(id) ?? 'absent' })
      },
      () => {
        if (alive) setState({ missing: 'unavailable' })
      },
    )
    return () => {
      alive = false
    }
  }, [id, attempt])

  const lacking = state.missing
  useEffect(() => {
    if (!id || !lacking) return
    const retry = () => setAttempt((n) => n + 1)
    const off = onAssetBytes(id, retry)
    if (lacking === 'offline') {
      window.addEventListener('online', retry)
      // It may have come back between the read and this effect, and that event is gone.
      if (navigator.onLine) retry()
    }
    return () => {
      off()
      window.removeEventListener('online', retry)
    }
  }, [id, lacking])

  return state
}

/** React hook: object URL for an asset's binary, or undefined while loading or missing. */
export function useAssetUrl(id?: string): string | undefined {
  return useAssetBytes(id).url
}
