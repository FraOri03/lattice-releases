import { OURS } from './program'

/**
 * What a page at the program's own address cannot do as the site's does (47.3).
 *
 * The program answers its page with whole answers, so a model's words would all
 * come at the end: such an answer is named by the program instead, and its pieces
 * are asked for one by one. And the bucket of Lattice's files answers pages of the
 * site alone, so what was signed to be put or got there goes by way of the program.
 * Both are `desktop/src/server.rs`, and nothing that calls `fetch` knows.
 */
const STREAM = 'x-lattice-stream'
const TO = 'x-lattice-to'

const isTheBucket = (url: URL) => url.protocol === 'https:' && url.hostname.endsWith('.backblazeb2.com')

function inPieces(answer: Response, name: string, real: typeof fetch, signal: AbortSignal | null | undefined): Response {
  let over = false
  const stop = () => {
    over = true
    // the server is told by its end of the line that nobody listens any more
    void real(`/program/stream/${name}`, { method: 'DELETE', headers: OURS }).catch(() => {})
  }
  const body = new ReadableStream<Uint8Array>({
    start(to) {
      const given = () => {
        if (over) return
        stop()
        to.error(signal?.reason)
      }
      if (signal?.aborted) given()
      else signal?.addEventListener('abort', given, { once: true })
    },
    async pull(to) {
      const piece = await real(`/program/stream/${name}`, { headers: OURS })
      const bytes = new Uint8Array(await piece.arrayBuffer())
      if (over) return
      if (piece.status === 200) return to.enqueue(bytes)
      over = true
      if (piece.status === 204) to.close()
      else to.error(new TypeError('The answer broke off.'))
    },
    cancel: stop,
  })
  return new Response(body, { status: answer.status, headers: answer.headers })
}

export function programFetch(real: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (isTheBucket(url)) {
      const asked = new Request(input, init)
      const headers = new Headers(asked.headers)
      for (const [name, value] of Object.entries({ ...OURS, [TO]: url.href })) headers.set(name, value)
      const body = asked.method === 'GET' || asked.method === 'HEAD' ? undefined : await asked.arrayBuffer()
      return real('/program/bucket', { method: asked.method, headers, body, signal: asked.signal })
    }
    const answer = await real(input, init)
    const name = answer.headers.get(STREAM)
    return name ? inPieces(answer, name, real, init?.signal) : answer
  }
}
