/**
 * Lattice's version names the work it ships (owner, 2026-11-19).
 *
 *     <stage>.<task>[-<revision>]          e.g.  0.28.16.1
 *
 * - **stage** — `0` while Lattice is alpha, `1` from beta on (beta and the
 *   final production release share it; the word next to the number says
 *   which). It is derived from the stage, never typed.
 * - **task** — the id of the tracked task the change ships, as the issue
 *   names it: `15.8` is milestone 15, task 8; `28.16.1` is phase 28,
 *   subphase 16, task 1. One to four numbers, the first never `0`.
 * - **revision** — only when a further change ships under a task that is
 *   already on `main` (a follow-up fix, a docs-and-tooling PR with no task of
 *   its own): `0.28.16.1-1`, then `-2`. Absent on the task's first change.
 *
 * The one source is `release.json` beside this file. Everything that shows or
 * carries a version is derived from it: the label in the sidebar, the account
 * menu and Settings → Build (via `vite.config.ts`), and `package.json` /
 * `package-lock.json` (via `npm run version:set`). `npm test` fails if the
 * last two drift, and `npm run check:version` fails a branch that changes
 * shipped code without moving the version.
 *
 * This module is pure and imports nothing: `scripts/version.mjs` loads it by
 * transpiling it, so the command line and the app cannot disagree about what a
 * version looks like.
 */

export type ReleaseStage = 'alpha' | 'beta' | 'stable'

export interface Release {
  stage: ReleaseStage
  /** `28.16.1` — see the module comment. */
  task: string
  /** How many further changes shipped under the same task; omitted for the first. */
  revision?: number
}

/** The leading number of the version, per stage. */
export const STAGE_DIGIT: Readonly<Record<ReleaseStage, 0 | 1>> = {
  alpha: 0,
  beta: 1,
  stable: 1,
}

/** A part without leading zeros, so the npm projection stays valid semver. */
const PART = '(?:0|[1-9]\\d*)'
const TASK_ID = new RegExp(`^[1-9]\\d*(?:\\.${PART}){0,3}$`)

/** `28.16.1` yes; `0.15.10` (an old version, not a task), `28.016`, `1.2.3.4.5` no. */
export function isTaskId(value: string): boolean {
  return TASK_ID.test(value)
}

/**
 * The contents of `release.json`, checked. Throws with the reason, because a
 * build that shipped a malformed version would show it in every corner of the
 * app.
 */
export function assertRelease(value: unknown): Release {
  if (typeof value !== 'object' || value === null) {
    throw new Error('release.json must hold an object: { "stage": "alpha", "task": "28.16.1" }')
  }
  const { stage, task, revision } = value as Record<string, unknown>
  if (stage !== 'alpha' && stage !== 'beta' && stage !== 'stable') {
    throw new Error(`release.json: stage must be alpha, beta or stable, not ${JSON.stringify(stage)}`)
  }
  if (typeof task !== 'string' || !isTaskId(task)) {
    throw new Error(
      `release.json: task must be a task id like "28.16.1" (1-4 numbers, the first not 0), not ${JSON.stringify(task)}`,
    )
  }
  if (revision !== undefined && !(Number.isInteger(revision) && (revision as number) >= 1)) {
    throw new Error(`release.json: revision must be a whole number from 1, or absent, not ${JSON.stringify(revision)}`)
  }
  return revision === undefined ? { stage, task } : { stage, task, revision: revision as number }
}

/** The version the app shows: `0.28.16.1`, `0.28.16.1-2`. */
export function releaseVersion(release: Release): string {
  const base = `${STAGE_DIGIT[release.stage]}.${release.task}`
  return release.revision ? `${base}-${release.revision}` : base
}

/**
 * The same version as valid semver, for `package.json`, which npm requires to
 * be `major.minor.patch[-prerelease]`. The first three numbers are kept in
 * place and whatever is left — a fourth task number, the revision as `rN` —
 * becomes the prerelease:
 *
 *     0.15.8 → 0.15.8      0.28.16.1 → 0.28.16-1      0.28.16.1-2 → 0.28.16-1.r2
 *     0.38   → 0.38.0      0.15.8-1  → 0.15.8-r1
 *
 * Semver would order `0.28.16-1` before `0.28.16`; nothing compares these
 * versions (the package is private and never published), so the projection
 * only has to be valid and to read like the real one.
 */
export function npmVersion(release: Release): string {
  const parts = [String(STAGE_DIGIT[release.stage]), ...release.task.split('.')]
  const core = parts.slice(0, 3)
  while (core.length < 3) core.push('0')
  const pre = parts.slice(3)
  if (release.revision) pre.push(`r${release.revision}`)
  return pre.length ? `${core.join('.')}-${pre.join('.')}` : core.join('.')
}

/**
 * The task a PR or issue title names, if any. The tracker's two conventions:
 * the id first (`28.16.1 — 3D Studio reliability`, `28.14 — Forge interop`)
 * or in brackets (`fix(forge): 3D Studio save … (28.16.1)`). A single number
 * is not taken from a title — `Phase 28 — …` is an epic — and neither is an
 * old version such as `(0.15.10)`, which starts with 0.
 */
export function taskFromTitle(title: string): string | null {
  const candidates = [
    /^\s*(\d+(?:\.\d+)+)\s*[—–:-]/.exec(title)?.[1],
    ...Array.from(title.matchAll(/\((\d+(?:\.\d+)+)\)/g), (m) => m[1]),
  ]
  return candidates.find((c): c is string => !!c && isTaskId(c)) ?? null
}

/** The issues a PR body closes (`Closes #727`, `fixes #12`, `Resolves: #3`), in order. */
export function closedIssues(body: string): number[] {
  return Array.from(
    body.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)/gi),
    (m) => Number(m[1]),
  )
}

/**
 * The release a branch ships, given the one on `main` and the task the branch
 * names (or `null` when it names none).
 *
 * A new task starts clean (`0.28.16.2`); the task already on `main`, or no
 * task at all, is a further change under it and takes the next revision
 * (`0.28.16.1-1`). Computed from `main` rather than from the working copy, so
 * running the command twice on one branch gives the same answer.
 */
export function nextRelease(
  onMain: Release,
  task: string | null,
  stage: ReleaseStage = onMain.stage,
): Release {
  if (task && task !== onMain.task) return { stage, task }
  return { stage, task: onMain.task, revision: (onMain.revision ?? 0) + 1 }
}

/**
 * Whether a set of changed paths ships anything. Documentation does not: a
 * branch that only touches Markdown, `docs/`, or the agents' and CI's own
 * folders may keep the version; anything else is part of what is deployed or
 * how it is built, and has to move it.
 */
export function shipsCode(paths: readonly string[]): boolean {
  return paths.some(
    (path) => !/\.md$/i.test(path) && !/^(?:docs|\.claude|\.github)\//.test(path),
  )
}

/**
 * Rewrites the first `count` `"version": "…"` fields of a JSON text in place,
 * leaving every other byte alone (key order, indentation, line endings), and
 * checks the result still parses. In `package.json` the first is the
 * package's own; in `package-lock.json` the first two are the lockfile's root
 * and `packages[""]` — dependencies' versions come after them.
 */
export function setVersionFields(text: string, version: string, count: number): string {
  let left = count
  const out = text.replace(/("version"\s*:\s*)"[^"]*"/g, (whole, key: string) => {
    if (left === 0) return whole
    left -= 1
    return `${key}"${version}"`
  })
  if (left > 0) throw new Error(`expected ${count} "version" fields, found ${count - left}`)
  JSON.parse(out)
  return out
}
