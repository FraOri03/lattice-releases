import { buildIdentity, buildReport } from '@/lib/version/buildStamp'
import { env } from '@/lib/env'
import { useI18n } from '@/lib/i18n'
import { toast } from '@/components/ui/Toaster'
import { IcCopy } from '@/components/Icons'

/**
 * Which build this is, and one click to put it in a bug report (22.10).
 *
 * The version names the task a build ships (`lib/version/release.ts`), so
 * two deploys of one task show the same version — and "it broke after the
 * last deploy" named nothing. The identity below always differs: the commit says which
 * source, and the build number says which compilation of it, because a
 * redeploy of one commit is a different build and Vercel does that on
 * every "Redeploy" and every environment-variable change.
 *
 * The copy button exists because 22.12 wants regression evidence tied to a
 * build, and evidence that cannot name its build is anecdote. Asking
 * somebody to transcribe `0.15.8+3f83d76.1834560` by hand is asking for a
 * typo.
 */
export function BuildIdentity() {
  const t = useI18n()
  const identity = buildIdentity({
    version: env.appVersion,
    commit: env.appCommit,
    build: env.appBuild,
    env: env.appEnv,
  })

  const copy = () => {
    const report = buildReport({
      version: env.appVersion,
      commit: env.appCommit,
      build: env.appBuild,
      env: env.appEnv,
      stage: env.appStage,
      userAgent: typeof navigator === 'undefined' ? undefined : navigator.userAgent,
    })
    void navigator.clipboard
      ?.writeText(report)
      .then(() => toast.success(t.build.copied, t.build.copiedBody))
      // a refused clipboard is not a failure worth a red toast: the string
      // is on screen and can be selected
      .catch(() => undefined)
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <code className="min-w-0 truncate text-[11.5px] text-muted" title={t.build.identityHint}>
        {identity} · {env.appStage}
      </code>
      <button className="btn flex-none" onClick={copy} title={t.build.identityHint}>
        <IcCopy size={12} /> {t.build.copy}
      </button>
    </div>
  )
}
