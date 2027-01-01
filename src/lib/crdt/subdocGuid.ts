/**
 * The name the backend knows a subdocument by (45.1).
 *
 * It has to be a UUID: Liveblocks refuses a request about any other name and
 * closes the connection for good, the whole project's with it. Ours are not
 * random — two devices that open a document at once, and the server when an
 * agent makes one, must arrive at the same name — so it is worked out from what
 * it names, and marked as such (version 8, RFC 9562).
 *
 * Not a cryptographic hash: a name only has to differ from the others in its
 * own room.
 */
export function subdocGuid(tag: string, projectId: string, documentId: string): string {
  const text = `lattice-${tag}-${projectId}-${documentId}`
  // cyrb128: four 32-bit lanes, each taking in every character
  let [a, b, c, d] = [1779033703, 3144134277, 1013904242, 2773480762]
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i)
    a = b ^ Math.imul(a ^ k, 597399067)
    b = c ^ Math.imul(b ^ k, 2869860233)
    c = d ^ Math.imul(c ^ k, 951274213)
    d = a ^ Math.imul(d ^ k, 2716044179)
  }
  a = Math.imul(c ^ (a >>> 18), 597399067)
  b = Math.imul(d ^ (b >>> 22), 2869860233)
  c = Math.imul(a ^ (c >>> 17), 951274213)
  d = Math.imul(b ^ (d >>> 19), 2716044179)
  a ^= b ^ c ^ d
  const hex = [a, b ^ a, c ^ a, d ^ a].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('')
  const variant = '89ab'[parseInt(hex[16], 16) & 3]
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`
}
