import { useId, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useAiFormCopy } from '@/lib/i18n/aiFormMessages'
import { AI_ACTIONS } from '@/lib/ai/actions'
import { useAiJobs } from '@/lib/ai/jobsStore'
import { AiJobError } from '@/lib/ai/AiBackendProvider'
import type { AiActionAvailability } from '@/lib/ai/availability'
import type { AiModelChoice } from '@/lib/ai/protocol'
import { AiConsentCard } from './parts'

/**
 * One image in the style of a LoRA from the model registry (41.5) — the first
 * action whose model the user picks. The list is the deployment's: approved
 * revisions its worker can be given, named as the registry names them. What is
 * sent is the reference; submission asks the registry about it again.
 *
 * The result is filed as an asset of the open project, like every other image
 * job's, and its row in the AI panel says how it is going.
 */
export function StyledImageForm({ availability, choices }: { availability: AiActionAvailability; choices: readonly AiModelChoice[] }) {
  const t = useI18n()
  const f = useAiFormCopy().styledForm
  const projectId = useStore((s) => s.activeProjectId)
  const submit = useAiJobs((s) => s.submit)
  const [prompt, setPrompt] = useState('')
  const [picked, setPicked] = useState(choices[0]?.ref ?? '')
  const strengthSpec = AI_ACTIONS['styled-image'].params.loraStrength
  const range = strengthSpec.kind === 'number' ? strengthSpec : { min: 0, max: 1, step: 0.05, default: 1 }
  const [strength, setStrength] = useState(range.default)
  const [granted, setGranted] = useState(false)
  const [note, setNote] = useState('')
  const id = useId()

  // the list is refetched while the form is open: a revoked choice stops being the one sent
  const choice = choices.find((c) => c.ref === picked) ?? choices[0]
  if (!choice) return <p className="text-[10.5px] leading-relaxed text-muted">{f.none}</p>

  const asksConsent = availability.needsConsent && !granted && availability.consent
  const ready = prompt.trim() !== '' && projectId !== '' && !availability.blocked && !asksConsent

  const run = () => {
    setNote(f.started)
    void submit({
      actionId: 'styled-image',
      projectId,
      params: { prompt: prompt.trim(), lora: choice.ref, loraStrength: strength },
    }).then(
      () => setNote(f.done),
      (err: unknown) => setNote(err instanceof AiJobError ? t.ai.failure[err.failure.reason] : f.failed),
    )
  }

  return (
    <div className="flex flex-col gap-2 pt-1">
      <label htmlFor={`${id}-prompt`} className="text-[10.5px] text-muted">{f.prompt}</label>
      <textarea id={`${id}-prompt`} className="field min-h-16 text-[11.5px]" maxLength={2000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <label htmlFor={`${id}-lora`} className="text-[10.5px] text-muted">{f.style}</label>
      <select id={`${id}-lora`} className="field text-[11.5px]" value={choice.ref} onChange={(e) => setPicked(e.target.value)}>
        {choices.map((c) => (
          <option key={c.ref} value={c.ref}>{`${c.name} (${c.ref})`}</option>
        ))}
      </select>
      <p className="text-[10.5px] leading-relaxed text-muted">{f.licence(choice.licence, f.use[choice.commercialUse as keyof typeof f.use] ?? f.use.unknown)}</p>
      <label htmlFor={`${id}-strength`} className="text-[10.5px] text-muted">{f.strength(strength)}</label>
      <input id={`${id}-strength`} type="range" min={range.min} max={range.max} step={range.step} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
      {asksConsent && <AiConsentCard subject={asksConsent} onGranted={() => setGranted(true)} />}
      <button type="button" className="btn w-fit text-[11.5px]" disabled={!ready} onClick={run}>{f.run}</button>
      <p role="status" className="text-[10.5px] leading-relaxed text-muted">{note}</p>
    </div>
  )
}
