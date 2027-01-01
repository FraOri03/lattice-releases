import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import type { VideoConversionOwner, VideoConversionState } from '@/types/model'
import type { VideoReason } from './videoConversion'

/**
 * Which page load is converting a video, and whether it is still alive (#596).
 *
 * A conversion's status is written into the asset itself — `queued`, then
 * `converting` — and the asset is vault metadata, so the status survives a
 * reload. The work does not: `VideoConversionClient` keeps its queue in the
 * page's memory. Before this, a reload mid-conversion left a card saying
 * "Converting…" with a spinner for ever, and no way out of it, because the
 * badge offers Retry only for a failure.
 *
 * ## Why "the page is gone" needs an owner
 *
 * "Nothing is running in this page load, so every unfinished status is stale"
 * is the obvious rule and it is wrong twice:
 *
 *  - **Another tab** of the same browser may be converting it right now. Tabs
 *    share `localStorage`, so the second one to load would see the first one's
 *    `converting` and call it interrupted while it ran.
 *  - **Another device.** The asset doc syncs, so a collaborator — or the same
 *    person on a laptop — sees `converting` for a file being converted on the
 *    machine that imported it. Calling that interrupted, and syncing the
 *    verdict back, would be the bug in a new place.
 *
 * So the status carries its {@link VideoConversionOwner}: the device and the
 * page load. A page that has conversions in flight writes a heartbeat here;
 * at load, a status owned by **this device** whose page has no fresh heartbeat
 * was left by a page load that is gone. A status owned by another device is
 * left alone — that device settles its own when it next loads.
 */

/** How often a page with conversions in flight says it is still here. */
export const PAGE_HEARTBEAT_MS = 5_000

/** A heartbeat older than this is a page that has gone away. */
export const PAGE_STALE_MS = 3 * PAGE_HEARTBEAT_MS

/** The reason stored for a conversion its page load did not survive. */
export const INTERRUPTED_CONVERSION: VideoReason = 'interrupted'

const DEVICE_BASE = 'lattice-device-id'
const PAGES_BASE = 'lattice-video-conversion-pages'

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** This page load. Never stored: a reload is a new page, which is the point. */
const PAGE_ID = randomId()

let device: string | null = null

/**
 * This browser, for this account — minted once and kept in the vault's
 * namespace, so "forget this device" takes it with everything else.
 *
 * Falls back to the page id when storage is unavailable, which is the honest
 * degradation: with nothing remembered, nothing earlier can be recognised as
 * ours either, so nothing is settled.
 */
export function thisDevice(): string {
  if (device) return device
  try {
    const key = vaultKey(DEVICE_BASE)
    device = vaultLocal.getItem(key) || randomId()
    vaultLocal.setItem(key, device)
  } catch {
    device = PAGE_ID
  }
  return device
}

/** The owner a new conversion is written with. */
export function conversionOwner(): VideoConversionOwner {
  return { device: thisDevice(), page: PAGE_ID }
}

function readPages(): Record<string, number> {
  try {
    const raw = vaultLocal.getItem(vaultKey(PAGES_BASE))
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, number> = {}
    for (const [page, at] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof at === 'number' && Number.isFinite(at)) out[page] = at
    }
    return out
  } catch {
    return {}
  }
}

function writePages(pages: Record<string, number>): void {
  try {
    const key = vaultKey(PAGES_BASE)
    if (Object.keys(pages).length === 0) vaultLocal.removeItem(key)
    else vaultLocal.setItem(key, JSON.stringify(pages))
  } catch {
    /* storage unavailable — nothing can be recognised as live, or as dead */
  }
}

/** Page loads of this browser that have said they are converting, recently. */
export function livePages(now: number = Date.now()): ReadonlySet<string> {
  const live = new Set<string>()
  for (const [page, at] of Object.entries(readPages())) {
    if (now - at <= PAGE_STALE_MS) live.add(page)
  }
  return live
}

function beat(now: number = Date.now()): void {
  const pages = readPages()
  // Pruned on every beat, so the map never outgrows the tabs actually open.
  for (const [page, at] of Object.entries(pages)) {
    if (now - at > PAGE_STALE_MS) delete pages[page]
  }
  pages[PAGE_ID] = now
  writePages(pages)
}

let holders = 0
let heartbeat: ReturnType<typeof setInterval> | null = null

/**
 * Say this page is converting until the returned function is called.
 *
 * Counted, because conversions queue: the heartbeat runs while any of them is
 * queued or running, and stops — removing this page's entry — when the last
 * one ends. Releasing twice is harmless.
 */
export function holdPage(): () => void {
  holders += 1
  if (!heartbeat) {
    beat()
    heartbeat = setInterval(() => beat(), PAGE_HEARTBEAT_MS)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    holders -= 1
    if (holders > 0) return
    if (heartbeat) clearInterval(heartbeat)
    heartbeat = null
    const pages = readPages()
    delete pages[PAGE_ID]
    writePages(pages)
  }
}

/**
 * Whether a status describes work that is no longer happening anywhere.
 *
 * Pure, and the whole rule: only an unfinished status, only this device's,
 * and only when its page has gone quiet. A status written before owners
 * existed has no page that could still be running it, and is settled too —
 * the one case that can be wrong is a conversion another device started on an
 * older build in the minutes around a deploy, and the cost of that is a Retry
 * button on a file that was about to finish.
 */
export function isInterruptedConversion(
  state: VideoConversionState,
  here: { readonly device: string; readonly livePages: ReadonlySet<string> },
): boolean {
  if (state.status !== 'queued' && state.status !== 'converting') return false
  if (!state.owner) return true
  if (state.owner.device !== here.device) return false
  return !here.livePages.has(state.owner.page)
}

/** The state an interrupted conversion becomes: a failure, with Retry. */
export function interruptedConversionState(): VideoConversionState {
  return { status: 'error', error: INTERRUPTED_CONVERSION }
}

/** Tests only: forget the device id and stop any heartbeat. */
export function resetConversionOwnerForTests(): void {
  device = null
  holders = 0
  if (heartbeat) clearInterval(heartbeat)
  heartbeat = null
}
