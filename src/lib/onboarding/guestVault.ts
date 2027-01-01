import type { Catalog } from '@/lib/i18n'
import { isSeedId, isStarterProject } from '@/store/seed'
import { useStore } from '@/store/useStore'

/**
 * What the guest vault holds, and what happened to it (23.3).
 *
 * `lib/storage/vaultScope` already does the hard part properly: "Continue
 * without an account" writes to a guest slot, and the first sign-in on that
 * browser re-points the scope-to-slot map instead of copying a byte. It is
 * correct, it is tested, and it is **completely invisible** — a guest who has
 * spent an hour building something clicks "Sign in" with no statement of what
 * happens to their work, and the two outcomes a reasonable person expects are
 * "it comes with me" and "I lose it".
 *
 * This module is the sentence, not the mechanism. Nothing here changes the slot
 * model; it counts what is about to move, and remembers what happened so the
 * screen after the sign-in can say so.
 *
 * ## Why the outcome is written to storage
 *
 * A sign-in that changes who the browser is **reloads the page** —
 * `AccountProvider.switchVault` says why, and it is the only way to guarantee
 * that nothing of the previous account survives. So the adoption happens on one
 * side of a navigation and has to be reported on the other. The record is kept
 * outside the vault namespace for the same reason as `lattice-login-skipped`:
 * it is written while the browser is still the guest and read once it is the
 * account, and a scoped key would be written where the reader cannot see it.
 *
 * It is read **once** and cleared: a trust moment shown twice is a bug report.
 */

export interface GuestCensus {
  projects: number
  boards: number
  docs: number
  notes: number
  sheets: number
  presentations: number
  code: number
  assets: number
}

export const EMPTY_CENSUS: GuestCensus = {
  projects: 0,
  boards: 0,
  docs: 0,
  notes: 0,
  sheets: 0,
  presentations: 0,
  code: 0,
  assets: 0,
}

/** The slice of the store a census reads. Pure, so it can be asserted. */
export interface CensusSource {
  projects: Record<string, { deletedAt?: number }>
  boards: Record<string, { deletedAt?: number }>
  docs: Record<string, { deletedAt?: number }>
  notes: Record<string, { deletedAt?: number }>
  sheetDocs: Record<string, { deletedAt?: number }>
  presentDocs: Record<string, { deletedAt?: number }>
  codeDocs: Record<string, { deletedAt?: number }>
  assets: Record<string, { deletedAt?: number }>
}

/**
 * Live entities the SEED did not put there.
 *
 * A fresh vault is not empty: it ships the project the app has carried since
 * before projects existed, plus its notes and its board. That is not the user's
 * work, and counting it would tell somebody who has just opened Lattice for the
 * first time that four notes they have never seen are about to be carried
 * across — which is worse than saying nothing, because it is checkable and
 * wrong.
 */
const live = (
  map: Record<string, { deletedAt?: number; starter?: boolean }>,
  seeded: (id: string, e: { starter?: boolean }) => boolean = () => false,
): number => Object.entries(map).filter(([id, e]) => !e.deletedAt && !seeded(id, e)).length

/**
 * What this vault holds of the user's OWN, by kind.
 *
 * Trashed entities are not counted: they are not what somebody means by "my
 * work", and a count that included them would not match what the dashboard
 * shows a moment later — which is the one thing a confirmation must do. Nor is
 * the seed, for the reason `live` gives.
 */
export function censusOf(source: CensusSource): GuestCensus {
  return {
    // what the seed put there is not the user's own work
    projects: live(source.projects, (id, e) => isStarterProject({ id, starter: e.starter })),
    boards: live(source.boards, isSeedId),
    docs: live(source.docs),
    notes: live(source.notes, isSeedId),
    sheets: live(source.sheetDocs),
    presentations: live(source.presentDocs),
    code: live(source.codeDocs),
    assets: live(source.assets),
  }
}

/** The census of the vault this page load is looking at. */
export function currentCensus(): GuestCensus {
  return censusOf(useStore.getState())
}

export function isEmptyCensus(c: GuestCensus): boolean {
  return Object.values(c).every((n) => n === 0)
}

/**
 * "2 projects, 3 documents and 1 board" — kinds with nothing in them are left
 * out entirely rather than reported as zero, and the conjunction comes from
 * the catalogue so Italian can use its own.
 */
export function summariseCensus(c: GuestCensus, t: Catalog): string {
  const a = t.adoption.counts
  const parts = [
    c.projects && a.projects(c.projects),
    c.boards && a.boards(c.boards),
    c.docs && a.docs(c.docs),
    c.notes && a.notes(c.notes),
    c.sheets && a.sheets(c.sheets),
    c.presentations && a.presentations(c.presentations),
    c.code && a.code(c.code),
    c.assets && a.assets(c.assets),
  ].filter((p): p is string => typeof p === 'string')
  return t.adoption.join(parts)
}

/**
 * - `adopted` — the guest slot changed hands; the same bytes, now the
 *   account's.
 * - `refused` — the account already owns a vault on this machine, so the guest
 *   work stayed where it was. Today's honest behaviour, and the one case that
 *   used to produce a silent empty workspace for somebody who had projects a
 *   moment earlier.
 */
export type AdoptionOutcome = 'adopted' | 'refused'

export interface AdoptionRecord {
  outcome: AdoptionOutcome
  census: GuestCensus
  at: number
}

const ADOPTION_KEY = 'lattice-adoption'

/** Written on the guest side of the sign-in reload. */
export function recordAdoption(outcome: AdoptionOutcome, census: GuestCensus): void {
  if (isEmptyCensus(census)) return
  try {
    localStorage.setItem(
      ADOPTION_KEY,
      JSON.stringify({ outcome, census, at: Date.now() } satisfies AdoptionRecord),
    )
  } catch {
    // storage blocked: the adoption still happened, only the notice is lost
  }
}

/** Read once, then cleared — a trust moment shown twice is a bug report. */
export function takeAdoption(): AdoptionRecord | null {
  try {
    const raw = localStorage.getItem(ADOPTION_KEY)
    if (!raw) return null
    localStorage.removeItem(ADOPTION_KEY)
    const parsed = JSON.parse(raw) as Partial<AdoptionRecord>
    if (parsed.outcome !== 'adopted' && parsed.outcome !== 'refused') return null
    return {
      outcome: parsed.outcome,
      census: { ...EMPTY_CENSUS, ...(parsed.census ?? {}) },
      at: typeof parsed.at === 'number' ? parsed.at : Date.now(),
    }
  } catch {
    return null
  }
}

/** For a sign-out or a reset that should not replay the last notice. */
export function clearAdoption(): void {
  try {
    localStorage.removeItem(ADOPTION_KEY)
  } catch {
    // nothing to clear if storage is unreadable
  }
}

/** Everything in a census, as one number — "does this vault hold any work?". */
export function censusTotal(c: GuestCensus): number {
  return Object.values(c).reduce((sum, n) => sum + n, 0)
}
