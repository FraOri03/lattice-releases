import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import type { AiHistoryEntry } from './history.js'

/**
 * How many tokens this device has spent, and how many are left of the budget
 * its user set.
 *
 * No vendor publishes a token balance a browser can read, so "tokens left" only
 * exists against a number somebody chose. With none set the answer is what was
 * used, never a remainder. Like `declaredLimits`, a budget is a way of looking
 * at your own spend: nothing is refused because of it.
 *
 * ## Why not count the history
 *
 * `history.ts` keeps the last hundred endings, so a busy month would forget its
 * own beginning and the remainder would grow back by itself. This keeps one
 * number per day instead. The first time it is needed it starts from the
 * endings the history still has.
 *
 * Counted: tokens a provider reported for jobs run on this device. A job run
 * elsewhere, or by a backend billed in GPU seconds, is not in here.
 */
export const AI_TOKENS_STORAGE_BASE = 'lattice-ai-tokens'

/** The window the budget covers: today and the days before it. */
export const TOKEN_WINDOW_DAYS = 30
const KEPT_DAYS = 40

interface Stored {
  readonly days: Readonly<Record<string, number>>
  readonly budget: number | null
}

export interface TokenUsage {
  readonly used: number
  readonly budget: number | null
  /** `null` when no budget is set. Never below zero. */
  readonly remaining: number | null
}

type Counted = Pick<AiHistoryEntry, 'traceId' | 'endedAt' | 'tokens'>

const listeners = new Set<() => void>()
const key = () => vaultKey(AI_TOKENS_STORAGE_BASE)

/** The local calendar day, by its number: days apart is a subtraction, clock changes included. */
const dayOf = (at: number): number => {
  const d = new Date(at)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000
}

/** `cachedInput` is part of `input`, so the two are not added. */
const countOf = (entry?: Counted): number => {
  const n = (entry?.tokens?.input ?? 0) + (entry?.tokens?.output ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function read(history: readonly Counted[]): Stored {
  try {
    const parsed = JSON.parse(vaultLocal.getItem(key()) ?? 'null') as Partial<Stored> | null
    if (parsed && typeof parsed === 'object' && parsed.days && typeof parsed.days === 'object') {
      const days = Object.fromEntries(Object.entries(parsed.days).filter(([, n]) => Number.isFinite(n) && n > 0))
      const budget = typeof parsed.budget === 'number' && Number.isFinite(parsed.budget) && parsed.budget > 0 ? parsed.budget : null
      return { days, budget }
    }
  } catch {
    // unreadable is the same as not started
  }
  const days: Record<string, number> = {}
  for (const e of history) {
    const n = countOf(e)
    if (n) days[dayOf(e.endedAt)] = (days[dayOf(e.endedAt)] ?? 0) + n
  }
  return { days, budget: null }
}

function write(value: Stored): void {
  try {
    vaultLocal.setItem(key(), JSON.stringify(value))
  } catch {
    /* quota, or a private-mode store: the job still ran, only the count is lost */
  }
  emit()
}

function emit(): void {
  for (const listener of listeners) listener()
}

/**
 * Count a job that just ended. `history` is the list as it was before this
 * entry: a job recorded twice (a poll and a webhook both settle it) adds only
 * what the second record has over the first.
 */
export function noteTokens(history: readonly Counted[], entry: Counted): void {
  const added = countOf(entry) - countOf(history.find((e) => e.traceId === entry.traceId))
  // a job billed in GPU seconds has no tokens, and still moved the credit
  if (!added) return emit()
  const { days, budget } = read(history)
  const day = dayOf(entry.endedAt)
  const next: Record<string, number> = {
    ...days,
    [day]: Math.max(0, (days[day] ?? 0) + added),
  }
  for (const d of Object.keys(next)) if (day - Number(d) > KEPT_DAYS) delete next[d]
  write({ days: next, budget })
}

export function tokenUsage(history: readonly Counted[], now: number): TokenUsage {
  const { days, budget } = read(history)
  const today = dayOf(now)
  let used = 0
  for (const [d, n] of Object.entries(days)) {
    const ago = today - Number(d)
    if (ago >= 0 && ago < TOKEN_WINDOW_DAYS) used += n
  }
  return {
    used,
    budget,
    remaining: budget === null ? null : Math.max(0, budget - used),
  }
}

/** Set the budget, or clear it with anything that is not a positive number. */
export function setTokenBudget(history: readonly Counted[], tokens: number | null): void {
  const ok = tokens !== null && Number.isFinite(tokens) && tokens > 0
  write({ ...read(history), budget: ok ? Math.round(tokens) : null })
}

/** `250k`, `1,5M`, `1.000.000`: a budget as people write one. `null` when it is not a number above zero. */
export function parseTokens(text: string): number | null {
  const m = /^([\d.,\s]+)\s*(k|m|mln)?$/i.exec(text.trim())
  if (!m) return null
  const unit = m[2]?.toLowerCase()
  const digits = m[1].replace(/\s/g, '')
  const n = unit ? Number(digits.replace(',', '.')) * (unit === 'k' ? 1e3 : 1e6) : Number(digits.replace(/[.,]/g, ''))
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : null
}

/** Told when a job ends or the budget changes, here or in another of the browser's tabs. */
export function onAiSpend(listener: () => void): () => void {
  const other = (e: StorageEvent) => {
    if (e.key === null || e.key === key()) listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', other)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', other)
  }
}
