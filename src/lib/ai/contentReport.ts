import { can } from '../collab/permissions.js'
import type { CollabRole } from '../../types/collab.js'

/**
 * Reporting a generated asset in a shared project, and getting it off the
 * screen (Phase 21.9, #269).
 *
 * Whatever position the product takes on content safety, this has to exist.
 * "Somebody generated something in my workspace" is a support case with or
 * without a filter — a prompt gate that refuses one category leaves every
 * other category to a human, and a local ComfyUI is not gated by anything
 * we run at all. So there is a path, and it does the thing that actually
 * matters in the moment: it stops the image being on screen.
 *
 * ## Reporting withholds it from everyone, not only from the reporter
 *
 * The alternative — hide it for whoever complained, leave it up for the rest
 * of the room — fails the case the mechanism exists for. The person who is
 * upset by the image is usually not the person who has to look at it next.
 *
 * The obvious objection is that any member can then blank a project. It is
 * answered by what a shared project already is: these are people somebody
 * invited, the report is **attributed** to the account that filed it, and
 * anyone who could already delete the asset can put it back in one click. A
 * member who abuses that is a membership problem, and the ACL is where
 * membership problems are solved — a second, weaker mechanism here would
 * only make the first one look optional.
 *
 * ## Who may do which half
 *
 *  - **Report** — every role, viewers included. 21.7 gives every member
 *    `observe` precisely because a job on a shared project is visible work;
 *    a person who can see the result and cannot say anything about it is the
 *    one this path is for.
 *  - **Review** — `content.delete`, which is owner, admin and editor. This
 *    deliberately grants nobody a new power: an editor could already delete
 *    any asset in the project. What the report adds is that the deletion is
 *    now *routed* — it names who objected and why, instead of an asset
 *    quietly vanishing.
 *
 * ## Where the record lives
 *
 * On the asset, exactly as provenance does, and for the same lifecycle
 * reason: deleting the asset takes the report with it, a project purge takes
 * both, and there is no parallel store left holding a row about something
 * that no longer exists. It syncs the way the asset syncs, which is how the
 * rest of the room learns about it.
 *
 * Read it through {@link readContentReport}. The field is `unknown` on the
 * document for the same reason `ai` is: a record from a build that knows
 * more than this one must be refused rather than half-read, and a withheld
 * asset that a stale reader decides is fine would be the worst possible way
 * for this mechanism to fail.
 */

/**
 * Why it was reported. A closed, short list.
 *
 * Short because a reporting form with fifteen options is a form people
 * abandon, and because the reason is routing information rather than a
 * verdict — what it has to do is tell whoever reviews it which kind of
 * problem they are about to look at. `other` carries the note.
 */
export type AiReportReason =
  | 'sexual'
  | 'violent'
  | 'hateful'
  /** Somebody's likeness, or personal data that should not be here. */
  | 'personal'
  /** It cannot be used the way this project is using it. */
  | 'licence'
  | 'other'

export const AI_REPORT_REASONS: readonly AiReportReason[] = [
  'sexual',
  'violent',
  'hateful',
  'personal',
  'licence',
  'other',
]

/** How much free text a report may carry. Enough for a sentence, not an essay. */
export const AI_REPORT_NOTE_MAX = 500

export interface AiContentReport {
  readonly at: number
  /** The stable participant id — what an ACL lookup can be made against. */
  readonly by: string
  /** The display name, so the row reads as a person rather than an id. */
  readonly byName: string
  readonly reason: AiReportReason
  readonly note?: string
  /**
   * Set when somebody with the authority looked and kept the asset.
   *
   * The report is not deleted at that point, deliberately: an asset that was
   * objected to and reviewed has a history worth keeping, and a record that
   * disappeared on review would make the same argument happen twice. A
   * cleared report stops withholding and starts being a note.
   */
  readonly clearedAt?: number
  readonly clearedBy?: string
}

/** A reported, un-reviewed asset is not shown. This is that question. */
export function isWithheld(report: AiContentReport | null): boolean {
  return report !== null && report.clearedAt === undefined
}

/** Who may file one: everybody who can see the project at all. */
export function mayReportAiContent(role: CollabRole | null | undefined): boolean {
  return role !== null && role !== undefined
}

/** Who may keep or remove the asset a report is about. */
export function mayReviewAiReport(role: CollabRole | null | undefined): boolean {
  return can(role, 'content.delete')
}

export interface AiReportAuthor {
  readonly id: string
  readonly name: string
}

/** Build a report. Pure — the caller writes it onto the asset. */
export function fileContentReport(
  author: AiReportAuthor,
  reason: AiReportReason,
  note?: string,
  now: number = Date.now(),
): AiContentReport {
  const trimmed = note?.trim().slice(0, AI_REPORT_NOTE_MAX)
  return {
    at: now,
    by: author.id,
    byName: author.name,
    reason,
    note: trimmed ? trimmed : undefined,
  }
}

/** The reviewed form of a report — the asset becomes visible again. */
export function clearContentReport(
  report: AiContentReport,
  reviewer: AiReportAuthor,
  now: number = Date.now(),
): AiContentReport {
  return { ...report, clearedAt: now, clearedBy: reviewer.name || reviewer.id }
}

/**
 * Read a stored record, or `null`.
 *
 * `null` for anything unreadable, and the caller then treats the asset as
 * un-reported. That is the one place this differs from provenance's
 * philosophy and it is a deliberate limit rather than a gap: a record this
 * build cannot parse is one it cannot act on either, and the honest
 * behaviour of a stale reader is to show the asset and let the build that
 * understands the record do the withholding. Bumping the shape means adding
 * a field this function tolerates, never one it requires.
 */
export function readContentReport(raw: unknown): AiContentReport | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (typeof record.at !== 'number') return null
  if (typeof record.by !== 'string' || !record.by) return null
  if (!isReportReason(record.reason)) return null
  return {
    at: record.at,
    by: record.by,
    byName: typeof record.byName === 'string' && record.byName ? record.byName : record.by,
    reason: record.reason,
    note:
      typeof record.note === 'string' && record.note
        ? record.note.slice(0, AI_REPORT_NOTE_MAX)
        : undefined,
    clearedAt: typeof record.clearedAt === 'number' ? record.clearedAt : undefined,
    clearedBy: typeof record.clearedBy === 'string' ? record.clearedBy : undefined,
  }
}

function isReportReason(value: unknown): value is AiReportReason {
  return typeof value === 'string' && (AI_REPORT_REASONS as readonly string[]).includes(value)
}
