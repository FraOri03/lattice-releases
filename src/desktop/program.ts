/**
 * What the Windows program says to its page, and is asked by it (docs/desktop.md).
 *
 * Everything in `src/desktop` is for the program only: it is reached from the
 * rest of the app behind `__DESKTOP__`, so the build of the site has none of it.
 * `npm run check:desktop` looks for this header in the built site, and fails.
 */
/** What says that a page of Lattice asks, and not a frame of another site inside it. Written out: with a computed name the site's build kept it. */
export const OURS = { 'x-lattice-program': '1' }

type Method = 'GET' | 'POST'

/** The program said no: `status` says what kind of no, `why` is Windows' own reason when there is one. */
export class ProgramRefusal extends Error {
  constructor(
    readonly status: number,
    readonly why: string,
    name: string,
  ) {
    super(`the program answered ${status} to ${name}`)
  }
}

/** Ask with an address of its own (`query`) or with something to hand over (`body`). */
export async function callProgram(name: string, method: Method, query: Record<string, string> = {}, body?: string | Uint8Array<ArrayBuffer>): Promise<Response> {
  const asked = new URLSearchParams(query).toString()
  const answer = await fetch(`/program/${name}${asked && `?${asked}`}`, { method, headers: OURS, ...(body === undefined ? {} : { body }) })
  if (answer.ok) return answer
  const said = (await answer.json().catch(() => null)) as { why?: string } | null
  throw new ProgramRefusal(answer.status, said?.why ?? '', name)
}

export async function askProgram<T>(name: string, method: Method = 'GET'): Promise<T> {
  return (await (await callProgram(name, method)).json()) as T
}

/** The same for a file's bytes; `null` when the program has none to give. */
export async function askProgramForBytes(name: string, signal: AbortSignal): Promise<Blob | null> {
  const answer = await fetch(`/program/${name}`, { signal, headers: OURS })
  return answer.ok ? answer.blob() : null
}
