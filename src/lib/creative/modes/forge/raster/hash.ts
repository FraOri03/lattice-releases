/**
 * The tile hash (28.1): 128 bits over a tile's bytes, fast enough to run on
 * every tile an edit touches.
 *
 * Not cryptographic, and it does not need to be: nobody chooses tile bytes to
 * collide, and what a collision would cost — one tile shown in place of
 * another — is bounded by the document it happens in (tiles are stored per
 * document, never shared across documents; see `tileStore.ts`). What it does
 * need is to be quick, because a brush stroke re-hashes every tile it touched,
 * and wide, because a document at the 25.7 raster target holds tens of
 * thousands of tiles and their undo states. Four independent 32-bit Murmur3
 * lanes over the words, cross-mixed at the end: about 0.2 ms for a 256 KB
 * tile in V8, and a birthday bound far beyond any document.
 *
 * WebCrypto's SHA-256 would be the alternative, and was rejected: it is
 * asynchronous, so an edit could not name its own tiles before the next frame.
 */

const C1 = 0xcc9e2d51
const C2 = 0x1b873593

function rotl(x: number, r: number): number {
  return (x << r) | (x >>> (32 - r))
}

function fmix(h: number): number {
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

function hex(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0')
}

/** A 32-hex-digit hash of a view's bytes. Equal bytes give equal hashes, whatever the view's type. */
export function hashBytes(view: ArrayBufferView): string {
  const byteLength = view.byteLength
  const words = byteLength >>> 2
  // a view not aligned to 4 bytes cannot be read as words in place; copy it once
  const aligned = (view.byteOffset & 3) === 0
  const u32 = aligned
    ? new Uint32Array(view.buffer, view.byteOffset, words)
    : new Uint32Array(new Uint8Array(view.buffer, view.byteOffset, words * 4).slice().buffer)
  let h1 = 0x9747b28c
  let h2 = 0x2f3c6d9a
  let h3 = 0x5be0cd19
  let h4 = 0x1f83d9ab
  const n4 = words & ~3
  for (let i = 0; i < n4; i += 4) {
    let k1 = Math.imul(u32[i], C1)
    k1 = Math.imul(rotl(k1, 15), C2)
    h1 = Math.imul(rotl(h1 ^ k1, 13), 5) + 0xe6546b64
    let k2 = Math.imul(u32[i + 1], C2)
    k2 = Math.imul(rotl(k2, 16), C1)
    h2 = Math.imul(rotl(h2 ^ k2, 15), 5) + 0x0bcaa747
    let k3 = Math.imul(u32[i + 2], C1)
    k3 = Math.imul(rotl(k3, 17), C2)
    h3 = Math.imul(rotl(h3 ^ k3, 13), 5) + 0x96cd1c35
    let k4 = Math.imul(u32[i + 3], C2)
    k4 = Math.imul(rotl(k4, 18), C1)
    h4 = Math.imul(rotl(h4 ^ k4, 15), 5) + 0x32ac3b17
  }
  // the words left over, then the bytes left over, into the first lane
  for (let i = n4; i < words; i++) {
    let k = Math.imul(u32[i], C1)
    k = Math.imul(rotl(k, 15), C2)
    h1 = Math.imul(rotl(h1 ^ k, 13), 5) + 0xe6546b64
  }
  const tail = byteLength & 3
  if (tail) {
    const bytes = new Uint8Array(view.buffer, view.byteOffset + words * 4, tail)
    let k = 0
    for (let i = tail - 1; i >= 0; i--) k = (k << 8) | bytes[i]
    k = Math.imul(rotl(Math.imul(k, C1), 15), C2)
    h1 ^= k
  }
  h1 ^= byteLength
  h2 ^= byteLength
  h3 ^= byteLength
  h4 ^= byteLength
  h1 = (h1 + h2 + h3 + h4) | 0
  h2 = (h2 + h1) | 0
  h3 = (h3 + h1) | 0
  h4 = (h4 + h1) | 0
  h1 = fmix(h1)
  h2 = fmix(h2)
  h3 = fmix(h3)
  h4 = fmix(h4)
  h1 = (h1 + h2 + h3 + h4) | 0
  h2 = (h2 + h1) | 0
  h3 = (h3 + h1) | 0
  h4 = (h4 + h1) | 0
  return hex(h1) + hex(h2) + hex(h3) + hex(h4)
}

/** A short hash of a string — what a cache key over a list of ids is made from. */
export function hashString(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15)
  }
  return hex(fmix(h1)) + hex(fmix(h2 ^ h1))
}
