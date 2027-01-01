import type { AssetBundleInfo } from '@/types/model'
import { getAssetUrl } from './AssetRegistry'
import { extOf } from './detect'

/**
 * Asset bundles (Phase 8, spec §15) — multi-file 3D assets.
 *
 * `.gltf` references external buffers/textures, `.obj` references `.mtl`
 * which references textures. When such files are imported together (or
 * inside a ZIP), the companions become regular assets and the main asset
 * carries a relative-path → asset-id map. Viewers resolve references
 * through that map and report exactly which paths are missing — an empty
 * viewport is never shown silently.
 */

/** Extensions that act as a bundle's MAIN file. */
export const BUNDLE_MAIN_EXTS = ['gltf', 'obj']
/** Extensions importable as bundle companions. */
export const BUNDLE_DEP_EXTS = [
  'bin',
  'mtl',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'ktx2',
  'dds',
  'tga',
]

/** The path a model writes, tidied: decoded, forward slashes, no `.` or `..` ("./tex/../a.png" → "a.png"). */
function tidyPath(path: string): string {
  let decoded = path
  try {
    decoded = decodeURIComponent(path)
  } catch {
    // "100%.png" is a file name, not an encoded one
  }
  const parts: string[] = []
  for (const seg of decoded.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

/** The form a bundle's paths are kept and compared in. */
export function normalizeRelPath(path: string): string {
  return tidyPath(path).toLowerCase()
}

/**
 * Look a requested path up in a bundle: the exact path, then the one it ends
 * with or that ends with it (a model in a subfolder asking for `../tex/a.png`),
 * then the file name alone.
 */
export function lookupDependency(
  bundle: AssetBundleInfo | undefined,
  requestedPath: string,
): string | undefined {
  if (!bundle) return undefined
  const norm = normalizeRelPath(requestedPath)
  if (!norm) return undefined
  if (Object.hasOwn(bundle.dependencies, norm)) return bundle.dependencies[norm]
  const all = Object.entries(bundle.dependencies)
  const base = norm.split('/').pop()
  return (
    all.find(([key]) => key.endsWith(`/${norm}`) || norm.endsWith(`/${key}`)) ??
    all.find(([key]) => key.split('/').pop() === base)
  )?.[1]
}

/** An object URL's origin: what three.js takes for the folder a model read from one is in. */
const BLOB_FOLDER = /^blob:(?:[a-z][a-z\d+.-]*:\/\/[^/]*|null)\//i
/** An object URL itself, as the browser makes them: nothing but an id after the origin. */
const OBJECT_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

export interface BundleUrls {
  /** For `LoadingManager.setURLModifier`. */
  modify: (requested: string) => string
  /** The files the model asked for and its bundle does not have, filled while it loads. */
  missing: Set<string>
}

/**
 * Where a model's own files are. A model is read from an object URL, so three.js
 * asks for the `scene.bin` it names as `blob:https://host/scene.bin`: no object
 * URL, though it starts like one. Object URLs (the model, a picture inside a
 * GLB) go through as they are; anything else is looked up in the bundle.
 */
export async function bundleUrls(bundle: AssetBundleInfo | undefined): Promise<BundleUrls> {
  // the modifier cannot wait, so every file's URL is ready before the model loads
  const urls = new Map<string, string>()
  await Promise.all(
    Object.values(bundle?.dependencies ?? {}).map(async (id) => {
      // one that cannot be read now counts as missing: the rest of the model still loads
      const url = await getAssetUrl(id).catch(() => undefined)
      if (url) urls.set(id, url)
    }),
  )
  const missing = new Set<string>()
  return {
    missing,
    modify: (requested) => {
      if (requested.startsWith('data:')) return requested
      const path = requested.replace(BLOB_FOLDER, '')
      if (path !== requested && OBJECT_ID.test(path)) return requested
      const url = urls.get(lookupDependency(bundle, path) ?? '')
      if (url) return url
      const remote = /^(?:https?:)?\/\//i.test(path)
      missing.add(remote ? path : tidyPath(path))
      // nothing to read: the loader fails on this file without a request for it
      return remote ? requested : 'data:,'
    },
  }
}

/**
 * Group a multi-file import selection into bundles: every main-format
 * file adopts all companion-format files of the batch as dependencies
 * (keyed by webkitRelativePath when a folder was picked, else by name).
 * Files that are neither mains nor companions import as usual.
 */
export function groupFilesForImport(files: File[]): {
  mains: { file: File; deps: File[] }[]
  rest: File[]
} {
  const mains = files.filter((f) => BUNDLE_MAIN_EXTS.includes(extOf(f.name)))
  if (!mains.length) return { mains: [], rest: files }
  const deps = files.filter(
    (f) => !mains.includes(f) && BUNDLE_DEP_EXTS.includes(extOf(f.name)),
  )
  const rest = files.filter((f) => !mains.includes(f) && !deps.includes(f))
  return { mains: mains.map((file) => ({ file, deps })), rest }
}

/** Relative path key for a dependency file. */
export function depKeyFor(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath
  // drop the top-level folder from folder-picker paths: loaders resolve
  // relative to the main file, which usually sits inside that folder
  if (rel && rel.includes('/')) {
    const parts = rel.split('/')
    return normalizeRelPath(parts.slice(1).join('/'))
  }
  return normalizeRelPath(file.name)
}
