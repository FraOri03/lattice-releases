import type { PitchBody } from '../model'

/**
 * Reading a deck's media at run time (43.2).
 *
 * An asset is either reachable at `src` (in the app: a blob, data or http URL)
 * or travels inside the exported file as a `<script type="application/octet-stream"
 * data-pitch-asset="<id>">` holding base64 — optionally gzip'd first
 * (`data-encoding="gzip+base64"`). Embedded bytes are decoded the way the
 * owner's own decks do it: in 256 KiB slices, yielding between them, so a
 * 90 MB video never freezes the page, and only when a scene asks for it.
 */

const SLICE = 262_144

const yieldToMain = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export async function decodeBase64(data: string): Promise<Uint8Array[]> {
  const clean = data.replace(/\s+/g, '')
  const parts: Uint8Array[] = []
  for (let start = 0; start < clean.length; start += SLICE) {
    const binary = atob(clean.slice(start, start + SLICE))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    parts.push(bytes)
    await yieldToMain()
  }
  return parts
}

async function gunzip(parts: Uint8Array[]): Promise<Blob> {
  const stream = new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).blob()
}

export interface AssetResolver {
  resolve(id: string): Promise<string | undefined>
  /** let go of a decoded asset's memory; it decodes again if asked for */
  release(id: string): void
  releaseAll(): void
}

export function createAssetResolver(doc: Document, body: PitchBody): AssetResolver {
  const pending = new Map<string, Promise<string | undefined>>()
  const owned = new Map<string, string>()

  const embedded = (id: string): HTMLScriptElement | null => {
    for (const node of doc.querySelectorAll<HTMLScriptElement>('script[data-pitch-asset]')) {
      if (node.dataset.pitchAsset === id) return node
    }
    return null
  }

  async function load(id: string): Promise<string | undefined> {
    const asset = body.assets[id]
    const node = embedded(id)
    if (node) {
      const parts = await decodeBase64(node.textContent ?? '')
      const mime = node.dataset.mime || asset?.mime || 'application/octet-stream'
      const blob = node.dataset.encoding === 'gzip+base64'
        ? new Blob([await gunzip(parts)], { type: mime })
        : new Blob(parts as BlobPart[], { type: mime })
      const url = URL.createObjectURL(blob)
      owned.set(id, url)
      return url
    }
    return asset?.src
  }

  return {
    resolve(id) {
      let p = pending.get(id)
      if (!p) {
        p = load(id).catch(() => undefined)
        pending.set(id, p)
      }
      return p
    },
    release(id) {
      const url = owned.get(id)
      if (url) URL.revokeObjectURL(url)
      owned.delete(id)
      pending.delete(id)
    },
    releaseAll() {
      for (const id of [...owned.keys()]) this.release(id)
    },
  }
}
