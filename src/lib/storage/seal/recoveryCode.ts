import { sha256HexSync } from '@/lib/assets/contentHash'

/**
 * The recovery code: 128 random bits a person can copy by hand.
 *
 * 28 letters and digits in groups of four, Crockford's base 32: no I, L, O or U,
 * and the first three are read as the digits they look like. The last 12 bits
 * check the others, so a slip is told from a code that is not this vault's.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_BYTES = 16
const CHECK_BITS = 12n
const LETTERS = 28

const checkOf = (bytes: Uint8Array): bigint => BigInt(`0x${sha256HexSync(bytes).slice(0, 3)}`)

export function writeCode(bytes: Uint8Array): string {
  if (bytes.length !== CODE_BYTES) throw new RangeError(`a recovery code is ${CODE_BYTES} bytes`)
  let all = 0n
  for (const byte of bytes) all = (all << 8n) | BigInt(byte)
  all = (all << CHECK_BITS) | checkOf(bytes)
  let text = ''
  for (let i = 0; i < LETTERS; i++, all >>= 5n) text = ALPHABET[Number(all & 31n)] + text
  return text.replace(/.{4}(?=.)/g, '$&-')
}

/** The bytes of a code as somebody typed it, or null when it was mistyped. */
export function readCode(typed: string): Uint8Array | null {
  const text = typed.toUpperCase().replace(/[\s\p{Pd}]/gu, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (text.length !== LETTERS) return null
  let all = 0n
  for (const letter of text) {
    const value = ALPHABET.indexOf(letter)
    if (value < 0) return null
    all = (all << 5n) | BigInt(value)
  }
  const check = all & ((1n << CHECK_BITS) - 1n)
  all >>= CHECK_BITS
  const bytes = new Uint8Array(CODE_BYTES)
  for (let i = CODE_BYTES - 1; i >= 0; i--, all >>= 8n) bytes[i] = Number(all & 255n)
  return check === checkOf(bytes) ? bytes : null
}
