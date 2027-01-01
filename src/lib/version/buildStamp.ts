/**
 * Which build this is, as opposed to which *version*: the version is
 * `<stage>.<task>`, owned by `release.ts` and read from `release.json`.
 *
 * ## The version says *what*, the identity says *which* (22.10)
 *
 * The version names the task a build ships, so two deploys of one task show
 * the same version, and a bug report saying "after the last deploy" named
 * nothing. The identity is {@link buildIdentity}, which is always unique: the
 * version, the commit, and a build number. Both are shown.
 *
 * The build number is **minutes elapsed since the epoch below, UTC**.
 * Why time and not a git commit count, which would read more naturally:
 * hosting providers clone shallowly, so `git rev-list --count` answers a
 * small number that depends on the clone depth rather than the history.
 * A count that silently stops growing — or goes backwards — is worse than
 * an opaque number that cannot, and this one only needs to be monotonic
 * and different per deploy.
 */

/** 2025-01-01T00:00:00Z — chosen so the number stays six digits for years. */
export const BUILD_EPOCH_MS = Date.UTC(2025, 0, 1)

/** Minutes since the epoch. Monotonic by construction, one tick a minute. */
export function buildNumber(now: number = Date.now()): number {
  return Math.max(0, Math.floor((now - BUILD_EPOCH_MS) / 60_000))
}

/** Short commit sha for traceability, from whichever CI is building. */
export function commitRef(env: Record<string, string | undefined>): string {
  const sha =
    env.VERCEL_GIT_COMMIT_SHA ?? env.GITHUB_SHA ?? env.COMMIT_REF ?? env.CF_PAGES_COMMIT_SHA
  return sha ? sha.slice(0, 7) : 'local'
}

/**
 * Whether this build is a Vercel preview deployment — a branch or pull
 * request's URL, never the production domain. Vercel sets `VERCEL_ENV` to
 * `production`, `preview` or `development` at build time; anything else
 * (a local build, another CI) is not a preview.
 *
 * What it opens: an environment that is built but not yet released, so the
 * owner can try it on a real deploy while production keeps it closed.
 */
export function isPreviewDeploy(env: Record<string, string | undefined>): boolean {
  return env.VERCEL_ENV === 'preview'
}

/**
 * The string that identifies exactly one build (22.10).
 *
 * `<version>+<commit>.<build>` — and the last part is why it works. The
 * commit alone does not: a redeploy of the same commit is a different build
 * of the same source, and Vercel does that on every "Redeploy" click and on
 * every environment-variable change. The build number is minutes since the
 * epoch at the moment the bundle was compiled, so two builds of one commit
 * are still two identities.
 *
 * Two deploys were previously distinguishable only by a short sha in the
 * account menu, and only when the sha differed. The bug that started this
 * phase (22.1) was deploy-triggered, and the first question about any
 * deploy-triggered bug is "which build?".
 */
export function buildIdentity(parts: {
  version: string
  commit: string
  build: number
  env?: string
}): string {
  const suffix = parts.env && parts.env !== 'production' ? ` (${parts.env})` : ''
  return `${parts.version}+${parts.commit}.${parts.build}${suffix}`
}

/**
 * The identity plus the context a bug report needs, as one block to paste.
 *
 * Deliberately not JSON: it goes into a GitHub issue body, and a reader
 * should be able to see what it says without decoding anything.
 */
export function buildReport(parts: {
  version: string
  commit: string
  build: number
  env: string
  stage: string
  userAgent?: string
}): string {
  const lines = [
    `Lattice ${parts.version}`,
    `build: ${buildIdentity(parts)}`,
    `stage: ${parts.stage} · environment: ${parts.env}`,
  ]
  if (parts.userAgent) lines.push(`browser: ${parts.userAgent}`)
  return lines.join('\n')
}
