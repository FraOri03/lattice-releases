import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { isBackendPreference, type AiBackendPreference } from './backendChoice.js'

/**
 * Where the local ComfyUI is, and which engine the user wants.
 *
 * Per account through `vaultKey`, like the BYOK keys and the consent
 * records: two people on one browser do not share a preference about
 * spending, and one of them pointing Lattice at a machine on their network
 * is not a fact the other should inherit.
 *
 * ## The address is the browser's, and only the browser's
 *
 * `localEndpoint` is a user-supplied URL that the BROWSER fetches directly.
 * It must never be sent to `/api/ai/*` or used to build a server-side
 * request — a server that fetches a URL a client chose is an SSRF vector,
 * and this setting would be a particularly friendly one because a user is
 * *supposed* to put an internal address in it. 21.11 checks exactly this;
 * `localEndpoint.test.ts` asserts it now.
 *
 * The default is loopback. The setting exists because a second machine on
 * the desk with the GPU in it is the common case.
 *
 * ## Two addresses, one in use (phase 38)
 *
 * Somebody who runs ComfyUI on their own computer some days and on a rented
 * GPU (a RunPod Pod, with its HTTPS proxy address) on others had to retype one
 * field each time. There are now two stored addresses, **local** and
 * **remote**, and a **target** that says which one is in use. Everything that
 * used to call {@link localEndpoint} still does: it returns the address in use,
 * so no caller changed and the SSRF rule above holds for both — the remote
 * address is also fetched and framed by the browser only, never by a server.
 *
 * What this is not: a hosted backend. The remote address is the user's OWN
 * ComfyUI, on a machine they rent from the provider directly. Nothing goes
 * through Lattice's key, budget or ledger. Choosing it is the `local`
 * preference with another address, so `auto` keeps preferring the local one
 * and never moves to the remote one on its own, and `hosted` stays the
 * deployment's RunPod endpoint, a different thing.
 */

const PREFERENCE_KEY = 'lattice-ai-backend'
/** The local address. Kept under its original key: an existing setting is the local one. */
const ENDPOINT_KEY = 'lattice-ai-local-endpoint'
const REMOTE_ENDPOINT_KEY = 'lattice-ai-remote-endpoint'
const TARGET_KEY = 'lattice-ai-endpoint-target'
const CHANGED_EVENT = 'lattice-ai-endpoint-changed'

/** Which of the two stored addresses is in use. */
export type EndpointTarget = 'local' | 'remote'

/**
 * What the settings panel offers, in the order it offers it.
 *
 * `remote` is not a new engine: it is the local engine pointed at the remote
 * address. It is stored as the `local` preference plus the `remote` target, so
 * `backendChoice.ts`, which knows four preferences, did not change, and
 * "never moves to the paid engine on its own" holds for it unchanged.
 */
export type EngineChoice = 'auto' | 'local' | 'remote' | 'hosted' | 'off'
export const ENGINE_CHOICES: readonly EngineChoice[] = ['auto', 'local', 'remote', 'hosted', 'off']

/** ComfyUI's own default. Nothing to configure for the common setup. */
export const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:8188'

/**
 * The address in use while "remote only" is chosen and no usable remote
 * address is stored (#795, #798). `.invalid` is reserved never to resolve, so
 * the engine reads as not answering — never as this machine under the
 * remote's name, and never as a request to the page's own server.
 */
export const REMOTE_NOT_CONFIGURED = 'http://remote-comfyui-not-configured.invalid'

/**
 * `auto`, so a user who installs a ComfyUI gets it without finding a
 * setting first — and a user who has none is never charged for the default,
 * because `auto` refuses rather than escalating (`backendChoice.ts`).
 */
export const DEFAULT_BACKEND_PREFERENCE: AiBackendPreference = 'auto'

/**
 * A program that runs ComfyUI for this page: the Windows program, once its user
 * said yes (47.10, `src/desktop/comfyEngine.ts`). On the site there is none.
 *
 * It takes the place of the default address, never of one the user typed.
 */
export interface EngineHost {
  readonly address: string
  readonly up: boolean
  /** Stopped for want of work: it is as able as it was, and starts when it is asked. */
  readonly asleep: boolean
  /** Come back when it is up, or when it is not going to be. */
  wake(): Promise<void>
}

let host: EngineHost | null = null

export function setEngineHost(next: EngineHost | null): void {
  host = next
  announceEndpointChange()
}

/** The one behind this address, if there is. */
export const engineHostAt = (endpoint: string): EngineHost | null => (host?.address === endpoint ? host : null)

/** Have the engine up before it is used. Whether it had to be started. */
export async function wakeEngine(endpoint: string): Promise<boolean> {
  const at = engineHostAt(endpoint)
  if (!at) return false
  await at.wake()
  return !at.up
}

export function backendPreference(): AiBackendPreference {
  try {
    const raw = vaultLocal.getItem(vaultKey(PREFERENCE_KEY))
    return isBackendPreference(raw) ? raw : DEFAULT_BACKEND_PREFERENCE
  } catch {
    return DEFAULT_BACKEND_PREFERENCE
  }
}

export function setBackendPreference(preference: AiBackendPreference): void {
  try {
    vaultLocal.setItem(vaultKey(PREFERENCE_KEY), preference)
  } catch {
    /* storage blocked — the preference holds for this page load */
  }
  // which address is in use depends on the preference
  announceEndpointChange()
}

/**
 * Has the user pointed Lattice at a local instance?
 *
 * The presence of the stored key, not its value — setting the endpoint is
 * the act of saying *I want this to be free*, and `backendChoice.ts` treats
 * it as exactly that. A user still on the default has expressed nothing, so
 * `auto` has no free engine to protect for them.
 */
export function localEndpointConfigured(): boolean {
  // a remote address in use is an address the user typed, which is the same statement
  if (endpointTarget() === 'remote') return true
  // so is the yes a program had before it offers its own
  if (host) return true
  try {
    return (vaultLocal.getItem(vaultKey(ENDPOINT_KEY)) ?? '').trim().length > 0
  } catch {
    return false
  }
}

/**
 * The ComfyUI address in use: the remote one when it is the target and is a
 * valid address, otherwise the local one, otherwise the default.
 *
 * The name is the original one, kept so that the engine, the health probe and
 * the section that frames ComfyUI did not need to change.
 */
export function localEndpoint(): string {
  if (endpointTarget() === 'remote') return remoteEndpoint() ?? REMOTE_NOT_CONFIGURED
  return localAddress()
}

/** The local one of the two addresses, in use or not. */
export function localAddress(): string {
  const typed = storedLocalEndpoint()
  return !typed && host ? host.address : normaliseEndpoint(typed)
}

export function setLocalEndpoint(endpoint: string): void {
  try {
    const clean = endpoint.trim()
    if (clean) vaultLocal.setItem(vaultKey(ENDPOINT_KEY), clean)
    else vaultLocal.removeItem(vaultKey(ENDPOINT_KEY))
  } catch {
    /* as above */
  }
  announceEndpointChange()
}

/** What the user typed in the local field, as stored: empty when they never did. */
export function storedLocalEndpoint(): string {
  try {
    return (vaultLocal.getItem(vaultKey(ENDPOINT_KEY)) ?? '').trim()
  } catch {
    return ''
  }
}

/** What the user typed in the remote field, as stored: empty when they never did. */
export function storedRemoteEndpoint(): string {
  try {
    return (vaultLocal.getItem(vaultKey(REMOTE_ENDPOINT_KEY)) ?? '').trim()
  } catch {
    return ''
  }
}

/**
 * The remote address as a usable origin, or `null` when none is stored or what
 * is stored is not an `http`/`https` address.
 *
 * `null` and not the default, unlike {@link normaliseEndpoint}: a remote field
 * that quietly turned a typo into `127.0.0.1` would send somebody who asked for
 * their rented GPU to their own machine and report it as "not answering".
 */
export function remoteEndpoint(): string | null {
  return parseEndpoint(storedRemoteEndpoint())
}

export function setRemoteEndpoint(endpoint: string): void {
  try {
    const clean = endpoint.trim()
    if (clean) vaultLocal.setItem(vaultKey(REMOTE_ENDPOINT_KEY), clean)
    else vaultLocal.removeItem(vaultKey(REMOTE_ENDPOINT_KEY))
    // The choice is the user's and outlives the address (#795): clearing or
    // mistyping it leaves "remote only" chosen and not configured, rather
    // than moving the engine to another machine behind their back.
  } catch {
    /* as above */
  }
  announceEndpointChange()
}

/**
 * Which address is in use. `remote` while the choice is the remote engine (the
 * `local` preference with the `remote` target), whether or not its address is
 * usable yet — {@link localEndpoint} then answers with an address that never
 * resolves. In every other case it is the local one, which is also what `auto`
 * prefers.
 */
export function endpointTarget(): EndpointTarget {
  try {
    if (
      backendPreference() === 'local' &&
      vaultLocal.getItem(vaultKey(TARGET_KEY)) === 'remote'
    ) {
      return 'remote'
    }
  } catch {
    /* as above */
  }
  return 'local'
}

/** The choice the settings panel shows, from what is stored. */
export function engineChoice(): EngineChoice {
  const preference = backendPreference()
  if (preference === 'local') return endpointTarget() === 'remote' ? 'remote' : 'local'
  return preference
}

/**
 * Store a choice. Always stored, so it survives a reload (#798); returns
 * `false` for `remote` while there is no valid remote address to use — the
 * choice then waits, not configured, and nothing is sent anywhere until an
 * address is typed.
 */
export function setEngineChoice(choice: EngineChoice): boolean {
  try {
    if (choice === 'remote') vaultLocal.setItem(vaultKey(TARGET_KEY), 'remote')
    else vaultLocal.removeItem(vaultKey(TARGET_KEY))
  } catch {
    /* as above */
  }
  setBackendPreference(choice === 'remote' ? 'local' : choice)
  return choice !== 'remote' || remoteEndpoint() !== null
}

/**
 * Tell the surfaces that read {@link localEndpoint} on render that the answer
 * may have changed — the settings panel is a different part of the page from
 * the section that frames ComfyUI, and neither re-renders because the other
 * wrote to `localStorage`. The `storage` event covers another tab.
 */
function announceEndpointChange(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED_EVENT))
  } catch {
    /* nobody is listening */
  }
}

export function subscribeEndpoint(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  window.addEventListener(CHANGED_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGED_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

/**
 * An address this browser can actually fetch, or `null`.
 *
 * Deliberately strict about the scheme. `http`/`https` only, because
 * anything else is either meaningless to `fetch` or a way to make the app
 * navigate somewhere — and this value is typed into a settings field by
 * somebody following a setup guide, which is exactly the input that should
 * not be able to become a `javascript:` URL. Only the origin is kept: a path,
 * a query and any credentials in the address are dropped.
 */
export function parseEndpoint(raw: string): string | null {
  const value = raw.trim().replace(/\/+$/, '')
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.protocol}//${url.host}`
  } catch {
    return null
  }
}

/** {@link parseEndpoint}, or the default when there is nothing usable. */
export function normaliseEndpoint(raw: string): string {
  return parseEndpoint(raw) ?? DEFAULT_LOCAL_ENDPOINT
}

/**
 * Will an HTTPS page's browser refuse this address before asking it?
 *
 * Plain `http` is allowed to a loopback address and blocked to anything else
 * as mixed content — silently, which looks like an address nobody answers.
 * The remote field says so while the address is being typed instead.
 */
export function needsHttps(endpoint: string): boolean {
  const parsed = parseEndpoint(endpoint)
  if (!parsed) return false
  const url = new URL(parsed)
  return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
}

/**
 * Hosts a browser trusts over plain `http` even on an HTTPS page.
 *
 * Loopback is exempt from mixed-content blocking by specification, and that
 * exemption is the only reason an `https://` Lattice can frame or fetch an
 * `http://127.0.0.1` at all. Anything else — a second machine on the desk —
 * is blocked instead, and blocked silently.
 */
export function isLoopbackHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  if (name === 'localhost' || name.endsWith('.localhost')) return true
  if (name === '::1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name)
}

/**
 * The websocket address for an endpoint.
 *
 * ComfyUI serves both on the same host and port, so this is the scheme swap
 * and nothing more — but it is written once rather than at the call site,
 * because getting it wrong on an `https` endpoint produces a mixed-content
 * failure that reads like a network error.
 */
export function websocketEndpoint(endpoint: string, clientId: string): string {
  const url = new URL(endpoint)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/ws'
  url.searchParams.set('clientId', clientId)
  return url.toString()
}
