import { AI_ACTION_IDS, type AiActionId } from '../actions.js'
import { engineHostAt } from '../localSettings.js'
import { hasLocalGraph, modelFilesFor, nodeClassesFor } from './graph.js'

/**
 * Is there a ComfyUI on this machine, and can it run what we would ask of it?
 *
 * Four answers, because each one has a different fix and the user is the
 * only person who can apply it. "Local AI unavailable" would be true of all
 * four and useful for none — the same reasoning that gave `availability.ts`
 * four blocked reasons instead of a boolean.
 *
 * ## Telling CORS apart from nothing at all
 *
 * A browser reports both as `TypeError: Failed to fetch`. There is no error
 * field that distinguishes them, and guessing would produce a confident
 * wrong instruction — "start it with the CORS flag" to somebody whose
 * ComfyUI is not running is worse than silence.
 *
 * So the probe asks twice. The second request uses `mode: 'no-cors'`, which
 * skips the CORS *check* while still requiring something to answer at the
 * other end: it resolves with an opaque response when a server is there and
 * throws when nothing is. A first failure with a second success is therefore
 * "listening, but refusing this origin" — which is exactly the CORS case,
 * and the one instruction worth giving.
 *
 * ## What this cannot tell apart, said out loud
 *
 * Chromium's Private Network Access rules can block a request from an HTTPS
 * page to a loopback or private address, and that block looks identical to
 * nothing listening — the `no-cors` probe is blocked too. So `absent` names
 * both possibilities rather than asserting the wrong one, and the setup
 * documentation carries the browser caveat. Pretending to know which would
 * be the same mistake as guessing at CORS.
 */

export type LocalHealthState =
  /** Reachable, identified as ComfyUI, and able to run at least one action. */
  | 'ready'
  /** Nothing answered — not running, or the browser blocked the request. */
  | 'absent'
  /** Something answered, but it is not a ComfyUI. */
  | 'not-comfy'
  /** ComfyUI is there and will not accept requests from this origin. */
  | 'cors'
  /** ComfyUI is there and has none of the nodes any workflow needs. */
  | 'incapable'

export interface LocalHealth {
  readonly state: LocalHealthState
  /** The endpoint this answer is about. */
  readonly endpoint: string
  /** Actions this instance can actually run, intersected with the catalogue. */
  readonly actions: readonly AiActionId[]
  /**
   * Node classes, and since 27.2.3 model files, a workflow needs that this
   * instance does not have.
   */
  readonly missing: readonly string[]
  readonly checkedAt: number
}

const unhealthy = (
  state: Exclude<LocalHealthState, 'ready'>,
  endpoint: string,
  missing: readonly string[] = [],
): LocalHealth => ({ state, endpoint, actions: [], missing, checkedAt: Date.now() })

/**
 * How long an answer is trusted.
 *
 * Short, because the thing it describes is a process on the user's own
 * machine that they may start or stop at any moment — but not zero, because
 * the settings row and every action row would otherwise probe on each
 * render. The same trade `RunPodAiProvider` makes for capabilities, with a
 * much shorter number because the answer changes much more often.
 */
export const LOCAL_HEALTH_TTL_MS = 30_000

/**
 * How often a surface that is *showing* local availability asks again.
 *
 * Deliberately shorter than the TTL rather than equal to it. A surface that
 * refreshed exactly on expiry would leave a window — between the answer
 * going stale and the new one arriving — in which every render computes
 * availability from an empty cache and a perfectly healthy ComfyUI is
 * reported as absent. Three seconds is the margin, and it costs nothing: the
 * refresh is two requests to a machine on the user's own desk, and only
 * while a surface that shows the answer is open.
 */
export const LOCAL_HEALTH_REFRESH_MS = LOCAL_HEALTH_TTL_MS - 3_000

const REQUEST_TIMEOUT_MS = 4_000

let cached: LocalHealth | null = null
/** What the last ComfyUI that answered could do, for one that is only asleep (47.10). */
let lastAwake: LocalHealth | null = null

/**
 * The probe that is already running, so two askers are one question.
 *
 * The settings row and the AI panel can be looking at the same fact at the
 * same time, and both start from an empty cache on a fresh page load. Without
 * this they would send two pairs of requests to the user's machine to learn
 * the same thing.
 */
let inFlight: { readonly endpoint: string; readonly answer: Promise<LocalHealth> } | null = null

/** The last answer, if it is still fresh enough to use. */
export function cachedLocalHealth(endpoint: string, now = Date.now()): LocalHealth | null {
  if (!cached || cached.endpoint !== endpoint) return null
  return now - cached.checkedAt < LOCAL_HEALTH_TTL_MS ? cached : null
}

/**
 * Forget it — after a settings change, or on demand from the settings row.
 *
 * A probe already running is abandoned rather than cancelled, and its answer
 * is still written to the cache when it lands. That is harmless because the
 * cache is keyed by address: an answer about the endpoint the user just
 * stopped pointing at can never be read back for the one they moved to.
 */
export function resetLocalHealth(): void {
  cached = null
  inFlight = null
}

/** Ask, unless a fresh answer is already in hand or already on its way. */
export async function localHealth(endpoint: string, force = false): Promise<LocalHealth> {
  if (!force) {
    const fresh = cachedLocalHealth(endpoint)
    if (fresh) return fresh
  }
  if (inFlight?.endpoint === endpoint) return inFlight.answer

  const asleep = engineHostAt(endpoint)?.asleep && lastAwake?.endpoint === endpoint ? lastAwake : null
  const answer = (asleep ? Promise.resolve({ ...asleep, checkedAt: Date.now() }) : probe(endpoint)).then((health) => {
    cached = health
    if (health.state === 'ready') lastAwake = health
    return health
  })
  inFlight = { endpoint, answer }
  try {
    return await answer
  } finally {
    // only if nothing has replaced it — a reset, or a probe of another address
    if (inFlight?.answer === answer) inFlight = null
  }
}

/**
 * Ask about an address that is NOT the one in use, and leave the cache alone.
 *
 * The cache holds one answer, for the address the engine is reading
 * (`cachedLocalHealth(localEndpoint())`). The settings panel shows a status for
 * each of two addresses, local and remote; asking about the one that is not in
 * use through {@link localHealth} would replace the answer the engine reads with
 * one about another machine, and for the next half minute the engine in use
 * would be reported as not answering.
 */
export function probeLocalHealth(endpoint: string): Promise<LocalHealth> {
  return probe(endpoint)
}

async function probe(endpoint: string): Promise<LocalHealth> {
  let stats: unknown
  try {
    stats = await getJson(`${endpoint}/system_stats`)
  } catch (err) {
    if (err instanceof NotComfyError) return unhealthy('not-comfy', endpoint)
    return (await somethingIsListening(endpoint))
      ? unhealthy('cors', endpoint)
      : unhealthy('absent', endpoint)
  }

  if (!isComfyStats(stats)) return unhealthy('not-comfy', endpoint)

  let info: Record<string, unknown>
  try {
    info = (await getJson(`${endpoint}/object_info`)) as Record<string, unknown>
  } catch {
    // It identified itself and then would not say what it has. Treated as
    // incapable rather than absent: something is there, and the honest
    // report is that we cannot tell what it can do.
    return unhealthy('incapable', endpoint)
  }

  const installed = new Set(Object.keys(info ?? {}))
  const actions: AiActionId[] = []
  const missing = new Set<string>()
  for (const action of AI_ACTION_IDS) {
    if (!hasLocalGraph(action)) continue
    const needed = nodeClassesFor(action)
    const absent = needed.filter((name) => !installed.has(name))
    // The model files, by name (27.2.3): a graph that names a checkpoint this
    // ComfyUI does not list fails a hundred lines into a traceback otherwise.
    for (const file of modelFilesFor(action)) {
      if (offeredChoices(info, file.classType, file.input)?.includes(file.filename) === false) {
        absent.push(file.filename)
      }
    }
    if (absent.length === 0) actions.push(action)
    else for (const name of absent) missing.add(name)
  }

  if (actions.length === 0) {
    return unhealthy('incapable', endpoint, [...missing])
  }
  return { state: 'ready', endpoint, actions, missing: [...missing], checkedAt: Date.now() }
}

/**
 * The values a node input offers, as `/object_info` lists them — the model
 * files a loader can load — or null when the engine does not say.
 *
 * Null is "cannot tell", never "absent": an answer that lists the node but not
 * its inputs is left to fail on submission rather than refused on a guess. And
 * a listed name is all this can check — what is inside a file on somebody's
 * machine is not something its API reveals, so a file with the right name and
 * the wrong weights passes, and `docs/limitations.md` says so.
 */
function offeredChoices(info: Record<string, unknown>, classType: string, input: string): string[] | null {
  const node = info?.[classType] as { input?: { required?: Record<string, unknown> } } | undefined
  const declaration = node?.input?.required?.[input]
  if (!Array.isArray(declaration)) return null
  // the list itself, or since 0.45 the word COMBO with the list beside it
  const [kind, more] = declaration as [unknown, { options?: unknown }?]
  const offered = kind === 'COMBO' ? more?.options : kind
  return Array.isArray(offered) ? offered.filter((value): value is string => typeof value === 'string') : null
}

/**
 * A second look, with the CORS check switched off.
 *
 * An opaque response is unreadable and that is fine — the only question is
 * whether anything answered at all. `no-store` because a cached opaque
 * response would make a stopped ComfyUI look like a running one.
 */
async function somethingIsListening(endpoint: string): Promise<boolean> {
  try {
    await fetch(`${endpoint}/system_stats`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    return true
  } catch {
    return false
  }
}

/** A server answered, but not with something a ComfyUI would say. */
class NotComfyError extends Error {}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) throw new NotComfyError(`${url} answered ${res.status}`)
  try {
    return await res.json()
  } catch {
    throw new NotComfyError(`${url} did not answer with JSON`)
  }
}

/**
 * ComfyUI's `/system_stats` reports a `system` object and a `devices` list.
 * Checking the shape rather than a version string keeps this working across
 * releases while still refusing whatever else happens to be on port 8188.
 */
function isComfyStats(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const stats = value as Record<string, unknown>
  return typeof stats.system === 'object' && Array.isArray(stats.devices)
}
