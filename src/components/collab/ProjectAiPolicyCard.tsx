import { useState } from 'react'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole } from '@/lib/collab/useCollab'
import { can } from '@/lib/collab/permissions'
import { useI18n } from '@/lib/i18n'
import { useLimitsCopy } from '@/lib/i18n/limitsMessages'
import { AI_ACTION_IDS, type AiActionId } from '@/lib/ai/actions'
import { saveProjectAiPolicy, useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import type { ProjectAiPolicy } from '@/lib/infra/resources'
import { toast } from '@/components/ui/Toaster'

/**
 * A project's own AI policy, in the project's settings (27.4.4, #574): which
 * actions its members may run, whether a hosted backend may run them, and
 * whether the project's files may be stored on the deployment.
 *
 * Shown to every member, changed only by whoever may change the project's
 * settings — the server decides that again on every save, and enforces the
 * policy on every request, so what this card shows is what binds.
 *
 * Lazy: the share dialog opens far more often than anybody edits a policy.
 */
export default function ProjectAiPolicyCard({ projectId }: { projectId: string }) {
  const t = useI18n()
  const s = useLimitsCopy().policy
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const role = useMyRole()
  const answer = useProjectAiPolicy(projectId, signedIn)
  const [draft, setDraft] = useState<ProjectAiPolicy | null>(null)
  const [saving, setSaving] = useState(false)

  const policy = draft ?? answer?.policy ?? null
  const writable = answer?.writable === true
  // Whoever could change it and cannot is in a project with no room yet; anybody else lacks the role.
  const why = writable ? null : can(role, 'project.settings') ? s.notShared : s.readOnly

  const change = (next: Partial<ProjectAiPolicy>) => {
    if (policy) setDraft({ ...policy, ...next })
  }
  const toggleAction = (id: AiActionId) => {
    if (!policy || policy.actions === 'all') return
    const chosen = new Set(policy.actions)
    if (chosen.has(id)) chosen.delete(id)
    else chosen.add(id)
    change({ actions: AI_ACTION_IDS.filter((a) => chosen.has(a)) })
  }
  const save = () => {
    if (!draft) return
    setSaving(true)
    void saveProjectAiPolicy(projectId, draft).then((result) => {
      setSaving(false)
      if (result.ok) {
        setDraft(null)
        toast.success(s.saved)
      } else {
        toast.error(result.error)
      }
    })
  }

  return (
    <>
      <div className="insp-h">{s.title}</div>
      <p className="mb-2 text-[11px] leading-relaxed text-muted">{s.body}</p>
      {!policy ? (
        <p className="text-[11px] leading-relaxed text-muted">{signedIn ? s.unavailable : s.notShared}</p>
      ) : (
        <fieldset disabled={!writable || saving} className="space-y-2.5">
          <div className="flex flex-wrap gap-3 text-[11.5px]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name={`ai-actions-${projectId}`}
                checked={policy.actions === 'all'}
                onChange={() => change({ actions: 'all' })}
              />
              {s.allActions}
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name={`ai-actions-${projectId}`}
                checked={policy.actions !== 'all'}
                onChange={() => change({ actions: policy.actions === 'all' ? [...AI_ACTION_IDS] : policy.actions })}
              />
              {s.chosenActions}
            </label>
          </div>
          {policy.actions !== 'all' && (
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 pl-1 text-[11px]">
              {AI_ACTION_IDS.map((id) => (
                <label key={id} className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={(policy.actions as readonly AiActionId[]).includes(id)}
                    onChange={() => toggleAction(id)}
                  />
                  {t.ai.actions[id]}
                </label>
              ))}
            </div>
          )}
          <Toggle
            label={s.hosted}
            body={s.hostedBody}
            checked={policy.hostedAllowed}
            onChange={(hostedAllowed) => change({ hostedAllowed })}
          />
          <Toggle
            label={s.storage}
            body={s.storageBody}
            checked={policy.storageAllowed}
            onChange={(storageAllowed) => change({ storageAllowed })}
          />
          {why ? (
            <p className="text-[10.5px] leading-relaxed text-muted">{why}</p>
          ) : (
            <button className="btn" onClick={save} disabled={!draft || saving}>
              {s.save}
            </button>
          )}
        </fieldset>
      )}
    </>
  )
}

function Toggle({
  label,
  body,
  checked,
  onChange,
}: {
  label: string
  body: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-bord p-2.5">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-[12px] font-semibold">{label}</span>
        <span className="mt-0.5 block text-[10.5px] leading-relaxed text-muted">{body}</span>
      </span>
    </label>
  )
}
