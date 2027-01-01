/** A version's body as the server writes it before an agent's session (44.5): `gz:`, then gzip as base64. Null when it is not one of those. */
export async function unpackVersion(raw: string): Promise<string | null> {
  if (!raw.startsWith('gz:')) return null
  const bytes = Uint8Array.from(atob(raw.slice(3)), (ch) => ch.charCodeAt(0))
  return new Response(new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip'))).text()
}
