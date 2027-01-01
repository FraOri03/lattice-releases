import { gcm } from '@noble/ciphers/aes.js'
import { IV_BYTES, placeBytes, randomBytes, SealError, type Place } from './record'
import { SEALED_LOCAL } from './session'

/**
 * A localStorage entry, sealed at once.
 *
 * WebCrypto answers later, and an answer that comes after the page has gone is
 * lost: measured, a save sealed that way never survived a reload. So these go
 * through a cipher in JavaScript, the same AES-256-GCM, with a key of their own
 * whose bytes this page holds (`VaultKey.local`).
 *
 * localStorage counts characters, so the bytes are packed fifteen bits to one,
 * from U+0020 to U+801F: no control character, no half of a pair. A digit says
 * whether the last byte that unpacks is one too many.
 */

const FIRST = 0x20

export function pack(bytes: Uint8Array): string {
  const out = new Uint16Array(Math.ceil((bytes.length * 8) / 15))
  let held = 0
  let bits = 0
  let at = 0
  for (let i = 0; i < bytes.length; i++) {
    held = (held << 8) | bytes[i]
    bits += 8
    if (bits >= 15) {
      bits -= 15
      out[at++] = (held >>> bits) + FIRST
      held &= (1 << bits) - 1
    }
  }
  if (bits) out[at] = (held << (15 - bits)) + FIRST
  const surplus = Math.floor((out.length * 15) / 8) - bytes.length
  // in runs: a call takes only so many arguments
  let text = String(surplus)
  for (let i = 0; i < out.length; i += 8192) text += String.fromCharCode.apply(null, out.subarray(i, i + 8192) as unknown as number[])
  return text
}

/** Null when no packing wrote this. */
export function unpack(text: string): Uint8Array | null {
  const surplus = text.charCodeAt(0) - 0x30
  if (surplus !== 0 && surplus !== 1) return null
  const bytes = new Uint8Array(Math.max(0, Math.floor(((text.length - 1) * 15) / 8) - surplus))
  let held = 0
  let bits = 0
  let at = 0
  for (let i = 1; i < text.length; i++) {
    const value = text.charCodeAt(i) - FIRST
    if (value < 0 || value > 0x7fff) return null
    held = (held << 15) | value
    bits += 15
    while (bits >= 8) {
      bits -= 8
      // past the end only the padding is left, and an array ignores it
      bytes[at++] = held >>> bits
      held &= (1 << bits) - 1
    }
  }
  return bytes
}

const placeOf = (name: string): Place => ({ db: 'localStorage', store: '', name })

export function sealLocalText(key: Uint8Array, name: string, text: string): string {
  const iv = randomBytes(IV_BYTES)
  const c = gcm(key, iv, placeBytes('record', placeOf(name))).encrypt(new TextEncoder().encode(text))
  const all = new Uint8Array(IV_BYTES + c.length)
  all.set(iv)
  all.set(c, IV_BYTES)
  return SEALED_LOCAL + pack(all)
}

export function openLocalText(key: Uint8Array, name: string, kept: string): string {
  if (!kept.startsWith(SEALED_LOCAL)) throw new SealError('not-sealed')
  const all = unpack(kept.slice(SEALED_LOCAL.length))
  if (!all) throw new SealError('damaged')
  let bytes: Uint8Array
  try {
    bytes = gcm(key, all.subarray(0, IV_BYTES), placeBytes('record', placeOf(name))).decrypt(all.subarray(IV_BYTES))
  } catch {
    throw new SealError('damaged')
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
}
