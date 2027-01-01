import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import { storage } from '@/lib/storage/StorageProvider'
import type { PitchAsset, PitchBody } from './model'

/**
 * Where a deck's media come from inside Lattice (43.6).
 *
 * In the app an asset is a project asset (`assetId`, bytes in the vault,
 * served through the registry's URL cache) or a URL it was given (`src`).
 * The runtime and the exporters never see the vault: they are handed these
 * two functions, and an exported file carries its own bytes instead.
 */

export async function resolveAppAsset(asset: PitchAsset | undefined): Promise<string | undefined> {
  if (!asset) return undefined
  if (asset.assetId) {
    const url = await getAssetUrl(asset.assetId).catch(() => undefined)
    if (url) return url
  }
  return asset.src
}

export async function loadAppAsset(asset: PitchAsset): Promise<Blob | undefined> {
  if (asset.assetId) {
    const blob = await storage.getBlob(asset.assetId).catch(() => undefined)
    if (blob) return blob
  }
  if (!asset.src) return undefined
  try {
    const res = await fetch(asset.src)
    return res.ok ? await res.blob() : undefined
  } catch {
    return undefined
  }
}

/**
 * The deck with every asset's `src` set to a URL this page can read — what
 * the preview frame plays. A srcdoc frame shares the page's origin, so the
 * registry's blob: URLs work inside it.
 */
export async function withResolvedSources(body: PitchBody): Promise<PitchBody> {
  const entries = await Promise.all(
    Object.entries(body.assets).map(async ([id, a]) => [id, { ...a, src: await resolveAppAsset(a) }] as const),
  )
  return { ...body, assets: Object.fromEntries(entries) }
}
