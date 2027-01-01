/**
 * Bytes no text has, in a file about to be read as text. Unchecked, a photo
 * named `.xlsx` became a sheet of unreadable characters rather than a file that
 * did not open. UTF-16 has zero bytes too, and says so first.
 */
export function isBinary(bytes: Uint8Array): boolean {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  return !utf16 && bytes.subarray(0, 4096).includes(0)
}
