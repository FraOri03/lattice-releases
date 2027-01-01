import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { AI_ACTION_IDS, runsOnGpu, type AiActionId } from './actions.js'
import { LANGUAGE_KEY_ACTIONS } from './languageKeys.js'

/**
 * The stable recipient id every hosted GPU job's disclosure carries.
 *
 * It lives here rather than in `usage.ts` because it is now the join between
 * three things instead of two — a history row, a usage bar, and the entry in
 * {@link BYOK_PROVIDERS} below — and `usage.ts` already imports this module.
 * Re-exported there, so nothing that reads it had to move.
 *
 * One id for both keys, deliberately. Whose credential paid for a job is a
 * `cost` on the disclosure; *where the bytes went* is RunPod either way, and
 * splitting the id would file two consent records for one recipient and draw
 * two bars for one bill.
 */
export const HOSTED_VENDOR_ID = 'lattice-hosted-gpu'

/**
 * Every action a GPU engine runs, derived rather than listed.
 *
 * A RunPod key unlocks whatever the catalogue says needs a GPU — there is no
 * per-action provisioning on the user's side, only an endpoint that either
 * has the workflow or does not. Listing them by hand here would be a second
 * copy of `gpuClass` to forget to update.
 */
const GPU_ACTIONS: readonly AiActionId[] = AI_ACTION_IDS.filter(runsOnGpu)

/**
 * Bring your own key — one place, for every vendor the user pays directly.
 *
 * Photo mode already did this correctly for one vendor: a key stored per
 * account through `vaultKey`, sent only to Google, with an offline fallback
 * when there is none. That behaviour is the thing worth keeping; the
 * *implementation* being welded to one provider file is the thing that must
 * not be repeated a second time, once per feature. So the storage, the
 * registry and the rules move here, and `GeminiSetDesignProvider` becomes
 * the first entry in a table rather than the only code that knows how a key
 * is kept.
 *
 * ## The four rules, and where each is enforced
 *
 *  - **Per account.** Every name goes through `vaultKey`, so the key lives
 *    in the signed-in account's slot. Another account on the same browser
 *    resolves a different slot and reads nothing (`vaultScope`, #257).
 *  - **Never synced.** The vault's `localStorage` is not what the Drive
 *    engine uploads — it moves documents, sheets, code and assets — so a
 *    key kept here has no path to Drive at all. It is a *local* credential
 *    by construction rather than by a filter somebody has to maintain.
 *  - **Only to its vendor.** {@link ByokProviderMeta.vendor} names who
 *    receives it, and the provider that reads the key is the only code that
 *    sends it anywhere. No Lattice endpoint ever sees one.
 *  - **Removable.** {@link clearByokKey} at any time; "forget this device"
 *    takes it with the rest of the slot, because the name is namespaced and
 *    that sweep matches by slot.
 *
 * ## What it deliberately does NOT do
 *
 * It does not clear on sign-out. The GitHub token does not either, and for
 * the same reason: the key belongs to the account, not to the session, and
 * a sign-out that destroyed it would charge the user a re-paste every time
 * they signed out on their own machine. Sign-out makes it *unreachable*,
 * which is the property that matters; deleting it is a button, and the
 * settings panel has one.
 */

export type ByokProviderId = 'gemini' | 'openai' | 'anthropic' | 'qwen' | 'runpod' | 'minimax'

export interface ByokProviderMeta {
  readonly id: ByokProviderId
  /** Who receives the key and the prompt. Shown to the user, verbatim. */
  readonly vendor: string
  /**
   * The stable id the provider's `disclosure.vendor` carries, and therefore
   * the id a consent record is filed against. Kept here so the settings
   * panel can put a grant, a key and a vendor name in the same row without
   * a second table mapping one to the other.
   */
  readonly vendorId: string
  /**
   * The model the key is spent against, so the user can price it themselves.
   *
   * Empty for RunPod, and that is the honest answer rather than a gap: it
   * sells GPU minutes on whatever workflow the endpoint holds, so there is no
   * model to name and "RunPod serverless GPU" as a label would only make the
   * field read worse. {@link byokVendorLabel} drops the space with it.
   */
  readonly model: string
  /** Where a key is obtained. Rendered as a link, never fetched. */
  readonly keysUrl: string
  /** The catalogue actions this key unlocks. */
  readonly actions: readonly AiActionId[]
  /**
   * The key reaches its vendor through `/api/ai/*` rather than from the
   * browser.
   *
   * True for everything but Gemini, and the settings copy depends on it:
   * "never leaves this browser" is the truth for a key Photo mode sends
   * straight to Google and a false reassurance for one that rides along with
   * a request to our own endpoint. What is true of all of them is that no
   * server *stores* one — a relayed key is used for a single call and
   * dropped — and that is what the surface says instead.
   */
  readonly relayed: boolean
  /**
   * The storage name, before namespacing.
   *
   * Gemini keeps the name Photo mode wrote, and that is not nostalgia: a
   * rename here would silently log out every user who already pasted a key,
   * with no error and no way to tell what happened.
   */
  readonly storageBase: string
  /**
   * The storage name for a second value the key is useless without.
   *
   * Only RunPod has one. A vendor key names its own account and nothing
   * else, but a RunPod key addresses *endpoints* that were created inside
   * the account holding it — so a key with no endpoint id is a credential
   * with nowhere to spend itself, and offering it as configured would build
   * a button that always answers 404. {@link hasByokKey} therefore requires
   * both, and the settings field renders a second input.
   */
  readonly endpointBase?: string
  /**
   * What the second value is called on screen, as a stable id the settings
   * strings key off. Present exactly when {@link endpointBase} is.
   */
  readonly endpointLabel?: 'runpod-endpoint'
}

export const BYOK_PROVIDERS: Readonly<Record<ByokProviderId, ByokProviderMeta>> = {
  gemini: {
    id: 'gemini',
    vendor: 'Google',
    vendorId: 'google-gemini',
    model: 'Gemini',
    keysUrl: 'https://aistudio.google.com/app/apikey',
    actions: ['design-set'],
    relayed: false,
    storageBase: 'lattice-photo-gemini-key',
  },

  /*
   * The two vendors 21.8 added, and the one thing that makes them different
   * from Gemini above: **their key never leaves this vault for the vendor
   * directly.** Photo mode calls Google from the browser, which is why its
   * key can go straight there. These two are reached through
   * `/api/ai/language`, so a key pasted here is relayed with the request,
   * used once and dropped — never stored on a server, and never sent to the
   * vendor by this device.
   *
   * That is not a workaround. Both vendors warn against browser-side keys in
   * their own documentation, and Anthropic requires an explicit opt-in
   * header before it will serve a browser origin at all — wording it as a
   * warning about key exposure. `docs/architecture/ai.md` records the
   * decision.
   */
  openai: {
    id: 'openai',
    vendor: 'OpenAI',
    vendorId: 'openai',
    model: 'GPT',
    keysUrl: 'https://platform.openai.com/api-keys',
    actions: LANGUAGE_KEY_ACTIONS.openai,
    relayed: true,
    storageBase: 'lattice-openai-key',
  },

  anthropic: {
    id: 'anthropic',
    vendor: 'Anthropic',
    vendorId: 'anthropic',
    model: 'Claude',
    keysUrl: 'https://console.anthropic.com/settings/keys',
    actions: LANGUAGE_KEY_ACTIONS.anthropic,
    relayed: true,
    storageBase: 'lattice-anthropic-key',
  },

  /*
   * Every text action, on the user's own key and on no other (47.11): the
   * deployment holds none. Relayed like the two above.
   */
  qwen: {
    id: 'qwen',
    vendor: 'Alibaba Cloud',
    vendorId: 'qwen',
    model: 'Qwen',
    keysUrl: 'https://home.qwencloud.com/api-keys',
    actions: LANGUAGE_KEY_ACTIONS.qwen,
    relayed: true,
    storageBase: 'lattice-qwen-key',
  },

  /*
   * The GPU engine, on the user's own RunPod account.
   *
   * The three above are vendors that answer a prompt; this one is the
   * *engine* the hosted half of the seam already talks to, and until now the
   * only credential it could use was the deployment's — `RUNPOD_API_KEY`, a
   * server-only variable an operator sets on Vercel. That is still the right
   * default and is still the only key this deployment pays for. What it is
   * not is the only possible answer: a user with their own RunPod account
   * and their own serverless endpoint had no way to say so, while the usage
   * panel drew them a RunPod bar they could never fill.
   *
   * Two values rather than one, and the second is not optional dressing: a
   * RunPod key authenticates an account, and the endpoint id addresses a
   * worker created inside it. The deployment's endpoint ids belong to the
   * deployment's account, so pairing them with somebody else's key answers
   * 404 every time — which is why {@link hasByokKey} is false until both
   * are present.
   *
   * Relayed exactly like OpenAI's and Anthropic's: sent with the request to
   * `/api/ai/*`, used for that one call and dropped. RunPod is never called
   * from the browser — its API sets no CORS headers for a web origin, and a
   * GPU credential in a page is a GPU credential in a page.
   */
  runpod: {
    id: 'runpod',
    vendor: 'RunPod',
    vendorId: HOSTED_VENDOR_ID,
    model: '',
    keysUrl: 'https://console.runpod.io/user/settings',
    actions: GPU_ACTIONS,
    relayed: true,
    storageBase: 'lattice-runpod-key',
    endpointBase: 'lattice-runpod-endpoint',
    endpointLabel: 'runpod-endpoint',
  },

  /*
   * Films and pictures for Flux (30.13), through `/api/ai/minimax`. No catalogue
   * action: what it makes is asked for in Flux's own panel, with the price beside
   * it, and is no job of this deployment's.
   */
  minimax: {
    id: 'minimax',
    vendor: 'MiniMax',
    vendorId: 'minimax',
    model: '',
    keysUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key',
    actions: [],
    relayed: true,
    storageBase: 'lattice-minimax-key',
  },
}

export const BYOK_PROVIDER_IDS = Object.keys(BYOK_PROVIDERS) as ByokProviderId[]

/** The namespaced storage name for this provider's key, in this account's slot. */
export function byokStorageKey(id: ByokProviderId): string {
  return vaultKey(BYOK_PROVIDERS[id].storageBase)
}

/** The namespaced storage name for the second value, where there is one. */
function byokEndpointStorageKey(id: ByokProviderId): string | null {
  const base = BYOK_PROVIDERS[id].endpointBase
  return base ? vaultKey(base) : null
}

export function byokKey(id: ByokProviderId): string {
  try {
    return vaultLocal.getItem(byokStorageKey(id)) ?? ''
  } catch {
    // storage blocked (private mode, a hardened profile): no key, which is
    // an honest answer the surface already has a state for
    return ''
  }
}

/**
 * The second value this provider needs, or an empty string.
 *
 * Empty for every provider that declares no {@link ByokProviderMeta.endpointBase},
 * which is all of them but RunPod — a caller does not have to know which.
 */
export function byokEndpoint(id: ByokProviderId): string {
  const name = byokEndpointStorageKey(id)
  if (!name) return ''
  try {
    return vaultLocal.getItem(name) ?? ''
  } catch {
    return ''
  }
}

/** Store the second value, or remove it when empty. */
export function setByokEndpoint(id: ByokProviderId, value: string): void {
  const name = byokEndpointStorageKey(id)
  if (!name) return
  const trimmed = value.trim()
  try {
    if (trimmed) vaultLocal.setItem(name, trimmed)
    else vaultLocal.removeItem(name)
  } catch {
    /* storage unavailable — it just will not persist past this load */
  }
}

/**
 * Whether this provider is configured well enough to be used.
 *
 * A key alone for the three vendors; a key AND an endpoint id for RunPod,
 * because half of that pair addresses nothing. Everything that asks "does
 * the user hold a credential for this" — the usage bars, the availability
 * prediction, the provider's own `canRun` — goes through here, so the
 * two-value case never has to be remembered twice.
 */
export function hasByokKey(id: ByokProviderId): boolean {
  if (byokKey(id).length === 0) return false
  return !BYOK_PROVIDERS[id].endpointBase || byokEndpoint(id).length > 0
}

/** Store a key, or remove it when the value is empty. */
export function setByokKey(id: ByokProviderId, key: string): void {
  const trimmed = key.trim()
  try {
    if (trimmed) vaultLocal.setItem(byokStorageKey(id), trimmed)
    else vaultLocal.removeItem(byokStorageKey(id))
  } catch {
    /* storage unavailable — the key just will not persist past this load */
  }
}

export function clearByokKey(id: ByokProviderId): void {
  setByokKey(id, '')
  setByokEndpoint(id, '')
}

/**
 * The RunPod credential the browser relays, or null when it holds none.
 *
 * The one accessor the GPU seam uses, so "is there a key" and "what do I
 * send" cannot disagree: a half-filled pair answers null here exactly as it
 * answers false in {@link hasByokKey}.
 */
export function runpodCredential(): { key: string; endpoint: string } | null {
  if (!hasByokKey('runpod')) return null
  return { key: byokKey('runpod'), endpoint: byokEndpoint('runpod') }
}

/** True when this browser can run GPU work on the user's own RunPod account. */
export function hasRunPodCredential(): boolean {
  return hasByokKey('runpod')
}

/** Every provider the user currently holds a key for. */
export function configuredByokProviders(): ByokProviderMeta[] {
  return BYOK_PROVIDER_IDS.filter(hasByokKey).map((id) => BYOK_PROVIDERS[id])
}

/** Whether any vendor is reachable on a key of the user's own. */
export function hasAnyByokKey(): boolean {
  return BYOK_PROVIDER_IDS.some(hasByokKey)
}

/** The vendor behind a consent record's id, when it is one we hold a key for. */
export function byokProviderByVendorId(vendorId: string): ByokProviderMeta | null {
  return BYOK_PROVIDER_IDS.map((id) => BYOK_PROVIDERS[id]).find((m) => m.vendorId === vendorId) ?? null
}

/** How a vendor is named on screen: the company, then the model if it has one. */
export function byokVendorLabel(meta: ByokProviderMeta): string {
  return meta.model ? `${meta.vendor} ${meta.model}` : meta.vendor
}

/** The providers whose key would unlock this action. */
export function byokProvidersFor(action: AiActionId): ByokProviderMeta[] {
  return BYOK_PROVIDER_IDS.map((id) => BYOK_PROVIDERS[id]).filter((meta) =>
    meta.actions.includes(action),
  )
}

/**
 * Drop every stored key.
 *
 * Not called on sign-out (see the header); it is what the settings panel's
 * remove-all does, and what a test uses to get back to a known state.
 */
export function clearAllByokKeys(): void {
  for (const id of BYOK_PROVIDER_IDS) clearByokKey(id)
}
