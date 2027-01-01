import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { useAiFormCopy } from '@/lib/i18n/aiFormMessages'
import { useOnline } from '@/lib/net/useOnline'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole, useReadOnly } from '@/lib/collab/useCollab'
import { AI_ACTIONS, defaultParams, type AiActionId } from '@/lib/ai/actions'
import { aiAvailability } from '@/lib/ai/availability'
import { AiJobError } from '@/lib/ai/AiBackendProvider'
import { EDITOR_ACTIONS, type AiEditor } from '@/lib/ai/editorText'
import { useAiJobs, type AiRunRequest } from '@/lib/ai/jobsStore'
import type { AiLanguageContext } from '@/lib/ai/LanguageAiProvider'
import { useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import { useAiCapabilities } from '@/lib/ai/useAiCapabilities'
import { toast } from '@/components/ui/Toaster'
import { AiConsentCard, AiDisclosureNote } from './parts'

export interface EditorAiProps {
  editor: AiEditor
  /** What is open, as the user named it: the title of a note kept from an answer. */
  title: string
  /** Its text, read when an action is pressed. */
  read: () => string | Promise<string>
}

/**
 * The actions of one editor (41.13). Pressing one sends the text of what is
 * open, after the same checks and the same question as everywhere else; the
 * answer is shown here, to copy or to keep as a note. It is never written into
 * what is being edited.
 */
export default function EditorAiPanel({ editor, title, read }: EditorAiProps) {
  const t = useI18n()
  const e = useAiFormCopy().editor
  const locale = useLocale()
  const online = useOnline()
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const projectId = useStore((s) => s.activeProjectId)
  const createNote = useStore((s) => s.createNote)
  const openSettings = useStore((s) => s.openSettings)
  const submit = useAiJobs((s) => s.submit)
  const role = useMyRole()
  const readOnly = useReadOnly()
  const policy = useProjectAiPolicy(projectId, signedIn)?.policy ?? null
  useAiCapabilities()

  const [asking, setAsking] = useState<AiActionId | null>(null)
  const [running, setRunning] = useState<AiActionId | null>(null)
  const [answer, setAnswer] = useState<{ actionId: AiActionId; text: string; cut: boolean } | null>(null)
  const [note, setNote] = useState('')
  const run = useRef<AbortController | null>(null)
  useEffect(() => () => run.current?.abort(), [])

  const actions = EDITOR_ACTIONS[editor].map((id) => aiAvailability(id, { online, signedIn, role, policy }))
  // Said once each: an editor's actions are usually refused for the same reason.
  const refusals = [...new Set(actions.flatMap((a) => a.blocked ?? []))]
  const asked = actions.find((a) => a.actionId === asking)

  const start = async (actionId: AiActionId) => {
    const controller = new AbortController()
    run.current = controller
    setAsking(null)
    setAnswer(null)
    setRunning(actionId)
    setNote(e.running)
    try {
      const context = (await read()).trim()
      if (controller.signal.aborted) return
      if (!context) {
        setNote(e.empty)
        return
      }
      const req: AiRunRequest & AiLanguageContext = {
        actionId,
        projectId,
        params: { ...defaultParams(actionId), ...(actionId === 'translate' ? { target: locale === 'it' ? 'it' : 'en' } : {}) },
        context,
        signal: controller.signal,
      }
      const result = await submit(req)
      if (controller.signal.aborted) return
      const value = result.outputs.find((o) => o.kind === 'text')?.value
      const text = typeof value === 'string' ? value.trim() : ''
      if (text) setAnswer({ actionId, text, cut: context.length > (AI_ACTIONS[actionId].context?.maxChars ?? Infinity) })
      setNote(text ? '' : e.failed)
    } catch (err) {
      if (!controller.signal.aborted) setNote(err instanceof AiJobError ? t.ai.failure[err.failure.reason] : e.failed)
    } finally {
      if (!controller.signal.aborted) setRunning(null)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {actions.map((a) => (
        <button
          key={a.actionId}
          type="button"
          className="btn w-full text-[11.5px] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!a.runnable || running !== null}
          onClick={() => (a.needsConsent ? setAsking(a.actionId) : void start(a.actionId))}
        >
          {t.ai.actions[a.actionId]}
        </button>
      ))}
      {refusals.map((why) => (
        // The settings' own sentence says the key goes "below", where here there is nothing.
        <p key={why} className="text-[10.5px] leading-relaxed text-muted">{why === 'no-key' ? e.needsKey : t.ai.blocked[why]}</p>
      ))}
      {refusals.length > 0 && (
        <button type="button" className="w-fit cursor-pointer text-[10.5px] text-accent hover:underline" onClick={() => openSettings('ai')}>
          {t.ai.openAiSettings}
        </button>
      )}
      {actions[0].runnable && <AiDisclosureNote availability={actions[0]} />}
      {asked?.consent && <AiConsentCard subject={asked.consent} onGranted={() => void start(asked.actionId)} onDeclined={() => setAsking(null)} />}
      <p role="status" className="text-[10.5px] leading-relaxed text-muted">{note}</p>
      {answer && (
        <section aria-label={t.ai.actions[answer.actionId]} className="flex flex-col gap-2">
          <p className="max-h-80 overflow-y-auto rounded-lg border border-bord bg-panel2 p-2 text-[11.5px] leading-relaxed break-words whitespace-pre-wrap select-text">{answer.text}</p>
          <p className="text-[10.5px] leading-relaxed text-muted">{e.made}{answer.cut && ` ${e.cut}`}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn flex-1 text-[11px]"
              onClick={() => void navigator.clipboard.writeText(answer.text).then(() => setNote(e.copied), () => setNote(e.copyFailed))}
            >
              {e.copy}
            </button>
            {!readOnly && (
              <button
                type="button"
                className="btn flex-1 text-[11px]"
                onClick={() => {
                  createNote({ title: `${t.ai.actions[answer.actionId]}: ${title}`, content: `${answer.text}\n\n*${e.made}*`, tags: ['ai'], projectId })
                  toast.success(e.kept)
                }}
              >
                {e.keep}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
