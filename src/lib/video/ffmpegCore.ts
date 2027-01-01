import { sha256Hex } from '@/lib/assets/contentHash'

/**
 * FFmpeg's core: which build, and the bytes it has to be (40.6).
 *
 * It is third-party code that runs in the page's origin, fetched from a CDN. A
 * version pins the name and not the bytes, so the digests of both files are
 * here and neither runs until it matches. They are those of the npm package
 * `@ffmpeg/core@0.12.10` (`dist/esm`), which is what jsDelivr serves.
 *
 * ## Licence: GPL-2.0-or-later
 *
 * The package says so: the build contains x264. Lattice does not distribute it.
 * Each visitor's browser fetches it from the CDN the first time they convert a
 * video, and that is why it is not served from Lattice's own origin: doing that
 * would be distributing it, with the obligations to the source that carries.
 *
 * Moving to another version means changing the version, both digests and the
 * path in `vercel.json`'s `connect-src`, together.
 */
export const FFMPEG_CORE_VERSION = '0.12.10'
export const FFMPEG_CORE_BASE = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`

export const FFMPEG_CORE_FILES = {
  js: {
    url: `${FFMPEG_CORE_BASE}/ffmpeg-core.js`,
    type: 'text/javascript',
    sha256: '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3',
  },
  wasm: {
    url: `${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`,
    type: 'application/wasm',
    sha256: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
  },
} as const

export interface PinnedFile {
  readonly url: string
  readonly type: string
  readonly sha256: string
}

/** Fetch a file and answer it as a blob URL, or refuse it: the URL only ever holds the pinned bytes. */
export async function verifiedBlobUrl(file: PinnedFile): Promise<string> {
  const res = await fetch(file.url)
  if (!res.ok) throw new Error(`The video conversion engine could not be downloaded (HTTP ${res.status}).`)
  const bytes = await res.arrayBuffer()
  if ((await sha256Hex(new Uint8Array(bytes))) !== file.sha256) {
    throw new Error('The video conversion engine is not the file Lattice expects, so it was not run.')
  }
  return URL.createObjectURL(new Blob([bytes], { type: file.type }))
}
