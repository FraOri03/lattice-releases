import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { aiCopy } from '@/lib/i18n/pitchAiMessages'
import { useAiFormCopy } from '@/lib/i18n/aiFormMessages'
import { useOnline } from '@/lib/net/useOnline'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useMyRole } from '@/lib/collab/useCollab'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { defaultParams } from '@/lib/ai/actions'
import { aiAvailability } from '@/lib/ai/availability'
import { AiJobError } from '@/lib/ai/AiBackendProvider'
import { useAiJobs, type AiRunRequest } from '@/lib/ai/jobsStore'
import type { AiLanguageContext } from '@/lib/ai/LanguageAiProvider'
import { useProjectAiPolicy } from '@/lib/ai/projectPolicyClient'
import { useAiCapabilities } from '@/lib/ai/useAiCapabilities'
import {
  applyProposal,
  componentContext,
  componentView,
  parsePatch,
  resolved,
  reviewProposal,
  toApply,
  type Choice,
  type ComponentView,
  type PatchValue,
  type ReviewedChange,
} from '@/lib/pitch/aiPatch'
import type { PitchComponent, PitchScene } from '@/lib/pitch/model'
import type { PresentationDocMeta } from '@/types/model'
import { toast } from '@/components/ui/Toaster'
import { AiConsentCard, AiDisclosureNote } from '@/components/ai/parts'
import { OptimizeCard } from './OptimizeCard'
import { SceneThumb } from './SceneRail'
import type { PitchDeck } from './usePitchDeck'

/**
 * AI authoring with review (43.15, frames 556:110046, 589:113629, 589:113204).
 *
 * The owner asks for a change to the selected component; the model answers
 * with a patch over that component's fields only (`lib/pitch/aiPatch`
 * refuses anything else). The proposal is reviewed against the component as
 * it is now: a field a collaborator changed since the request is a conflict,
 * settled field by field before Apply is offered. Applying keeps the state it
 * replaces as a version and is an edit like any other, so Undo takes it back.
 */

interface Props {
  meta: PresentationDocMeta
  deck: PitchDeck
  scene: PitchScene
  sceneNumber: number
  component: PitchComponent | null
  readOnly: boolean
  onBack: () => void
  onOptimize?: () => void
}

interface Proposal {
  summary: string
  /** the component's fields when the request was made */
  base: ComponentView
  baseRevision: number
  changes: Record<string, PatchValue>
  refused: number
  componentId: string
  sceneId: string
}

export function AiMode({ meta, deck, scene, sceneNumber, component, readOnly, onBack, onOptimize }: Props) {
  const t = useI18n()
  const locale = useLocale()
  const tx = aiCopy[locale]
  const formCopy = useAiFormCopy().editor
  const online = useOnline()
  const account = useOptionalAccount()
  const signedIn = !!account && account.providers.includes('google')
  const projectId = useStore((s) => s.activeProjectId)
  const role = useMyRole()
  const policy = useProjectAiPolicy(projectId, signedIn)?.policy ?? null
  const submit = useAiJobs((s) => s.submit)
  useAiCapabilities()

  const [request, setRequest] = useState('')
  const [running, setRunning] = useState(false)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const run = useRef<AbortController | null>(null)
  useEffect(() => () => run.current?.abort(), [])

  const availability = aiAvailability('pitch-patch', { online, signedIn, role, policy })
  const body = deck.body
  const target = proposal ? body?.scenes.find((s) => s.id === proposal.sceneId) : scene
  const now = useMemo(() => (target && proposal ? componentView(target, proposal.componentId) : null), [target, proposal])
  const review = useMemo(() => (proposal ? reviewProposal(proposal.base, now, proposal.changes) : null), [proposal, now])
  const conflicts = review?.filter((c) => c.conflict) ?? []
  const open = conflicts.filter((c) => !choices[c.path])
  const settled = review ? resolved(review, choices) : false
  const writing = review ? toApply(review, choices) : []
  const name = (proposal ? target?.components.find((c) => c.id === proposal.componentId)?.name : component?.name) || component?.type || ''
  const me = currentIdentity()
  const editor = deck.shared?.editedBy && deck.shared.editedBy.id !== me.userId ? deck.shared.editedBy.name : tx.someone
  const currentRevision = deck.shared?.revision ?? 0

  /* ---------------- asking ---------------- */

  const start = async () => {
    if (!component || !body) return
    const controller = new AbortController()
    run.current = controller
    setAsking(false)
    setRunning(true)
    setNote(tx.proposing)
    setProposal(null)
    setChoices({})
    deck.flush()
    const base = componentView(scene, component.id)
    const context = componentContext(scene, sceneNumber, component.id)
    try {
      const req: AiRunRequest & AiLanguageContext = {
        actionId: 'pitch-patch',
        projectId,
        params: { ...defaultParams('pitch-patch'), instruction: request.trim().slice(0, 1000) },
        context,
        signal: controller.signal,
      }
      const result = await submit(req)
      if (controller.signal.aborted || !base) return
      const value = result.outputs.find((o) => o.kind === 'text')?.value as { summary?: unknown; patch?: unknown } | undefined
      const parsed = parsePatch(typeof value?.patch === 'string' ? value.patch : '', scene, base)
      const refused = parsed.problems.filter((p) => p.path !== '').length
      if (!Object.keys(parsed.changes).length) {
        setNote(refused ? tx.refused(refused) : tx.failed)
        return
      }
      setProposal({
        summary: typeof value?.summary === 'string' ? value.summary : '',
        base,
        baseRevision: currentRevision,
        changes: parsed.changes,
        refused,
        componentId: component.id,
        sceneId: scene.id,
      })
      setNote(refused ? tx.refused(refused) : '')
    } catch (err) {
      if (!controller.signal.aborted) setNote(err instanceof AiJobError ? t.ai.failure[err.failure.reason] : tx.failed)
    } finally {
      if (!controller.signal.aborted) setRunning(false)
    }
  }

  const applyNow = async () => {
    if (!proposal || readOnly) return
    if (!review) return void toast.warning(tx.componentGone)
    if (!writing.length) return void toast.info(tx.nothingToApply)
    deck.flush()
    // the state it replaces stays recoverable from version history
    if (online && !deck.localOnly) {
      const { versionHistory } = await import('@/lib/collab/VersionHistoryService')
      await versionHistory.create(projectId, 'present', meta.id, 'Before AI change', proposal.summary).catch(() => null)
    }
    const list = writing
    deck.apply((b) => applyProposal(b, proposal.sceneId, proposal.componentId, list))
    toast.info(tx.applied(list.length))
    setProposal(null)
    setChoices({})
  }

  /* ---------------- reading values ---------------- */

  const fieldName = (path: string) => {
    const m = /^step\.([^.]+)\./.exec(path)
    const k = m ? (target?.steps.findIndex((s) => s.id === m[1]) ?? -1) : -1
    return k >= 0 && target ? `${tx.stepLabel(k + 1, target.steps[k].label)} · ${tx.field(path)}` : tx.field(path)
  }
  const show = (path: string, v: PatchValue | undefined): string => {
    if (v === undefined) return '—'
    if (typeof v === 'number' && /Ms$/.test(path)) return tx.seconds(v)
    const s = typeof v === 'string' ? v : JSON.stringify(v)
    return s.length > 80 ? `${s.slice(0, 77)}…` : s
  }
  const sceneLabel = tx.scene(sceneNumber)

  if (!component && !proposal) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-start gap-4 bg-bg p-10">
        <p className="text-[12px] font-semibold text-muted">{tx.eyebrow}</p>
        <p className="text-[15px] text-muted">{tx.pickFirst}</p>
        <button className="btn" onClick={onBack}>{tx.backToEditor}</button>
        {onOptimize && <OptimizeCard className="mt-6 w-[340px]" onOpen={onOptimize} />}
      </div>
    )
  }

  const btn = 'h-9 rounded-md border border-bord bg-panel2 px-3 text-[13px] font-medium text-ink hover:bg-bord disabled:opacity-40'
  const primary = 'h-9 rounded-md bg-[#ff9a3c] px-4 text-[13px] font-medium text-[#1b1b1f] disabled:opacity-40'
  const chip = 'inline-flex h-[26px] flex-none items-center rounded-md bg-panel2 px-1.5 text-[12px] font-medium'
  const after = proposal && body ? applyProposal(body, proposal.sceneId, proposal.componentId, review ? (settled ? writing : review) : []) : null
  const afterScene = after?.scenes.find((s) => s.id === proposal?.sceneId)
  const focus = open[0] ?? null
  const lastSettled = !focus ? conflicts[conflicts.length - 1] : null

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {/* request and proposal */}
      <section className="flex w-[480px] flex-none flex-col gap-5 overflow-y-auto border-r border-bord bg-panel p-6" aria-label={tx.eyebrow}>
        <p className="text-[12px] font-semibold text-muted">{tx.eyebrow}</p>
        <h1 className="text-[28px] font-semibold leading-10">{tx.title}</h1>
        <p className="text-[15px] leading-[21px] text-muted">{tx.lead}</p>
        <textarea
          className="min-h-[130px] resize-y rounded-xl border border-bord bg-panel p-5 text-[17px] leading-[25px] text-ink placeholder:text-muted focus:border-[#ff9a3c] focus:outline-none"
          aria-label={tx.request}
          placeholder={tx.placeholder}
          maxLength={1000}
          value={request}
          disabled={running || readOnly}
          onChange={(e) => setRequest(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <span className={`${chip} text-muted`}>{sceneLabel}</span>
          <span className={`${chip} max-w-[220px] truncate text-pitch`}>{name}</span>
          <span className="flex-1" />
          {running ? (
            <button className={btn} onClick={() => { run.current?.abort(); setRunning(false); setNote('') }}>{tx.stop}</button>
          ) : (
            <button
              className={btn}
              disabled={readOnly || !request.trim() || !availability.runnable || !component}
              onClick={() => (availability.needsConsent ? setAsking(true) : void start())}
            >
              {tx.propose}
            </button>
          )}
        </div>
        {readOnly && <p className="text-[13px] text-muted">{tx.readOnly}</p>}
        {availability.blocked && (
          // the settings' own sentence says the key goes "below", where here there is nothing
          <p className="text-[12px] leading-relaxed text-muted">{availability.blocked === 'no-key' ? formCopy.needsKey : t.ai.blocked[availability.blocked]}</p>
        )}
        {availability.blocked && (
          <button className="w-fit text-[12px] text-accent hover:underline" onClick={() => useStore.getState().openSettings('ai')}>{t.ai.openAiSettings}</button>
        )}
        {availability.runnable && <AiDisclosureNote availability={availability} />}
        {asking && availability.consent && <AiConsentCard subject={availability.consent} onGranted={() => void start()} onDeclined={() => setAsking(false)} />}
        {note && <p role="status" className="text-[13px] text-muted">{note}</p>}

        {proposal && review && (
          <>
            <div className="flex flex-col gap-2 rounded-md bg-panel2 p-4">
              <p className={`text-[14px] font-semibold ${conflicts.length && !settled ? 'text-pitch' : 'text-ok'}`}>{tx.counts(review.length, open.length)}</p>
              {proposal.summary && <p className="text-[13px] leading-[19px] text-ink">{proposal.summary}</p>}
              <ul className="text-[13px] leading-[19px] text-muted">
                {review.map((c) => (
                  <li key={c.path}>
                    {fieldName(c.path)}: {c.conflict && !choices[c.path] ? `${show(c.path, c.current)} / ${show(c.path, c.proposed)}` : c.conflict && choices[c.path] === 'current' ? `${tx.keepCurrentShort} ${show(c.path, c.current)}` : `${show(c.path, c.current)} → ${show(c.path, c.proposed)}`}
                  </li>
                ))}
              </ul>
            </div>
            {conflicts.length > 0 && !settled ? (
              <div className="flex flex-col gap-2 rounded-md bg-panel2 p-4">
                <p className="text-[14px] font-semibold text-pitch">{tx.conflictTitle(editor)}</p>
                <p className="text-[13px] leading-[19px] text-muted">{tx.conflictBody(proposal.baseRevision, currentRevision)}</p>
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-md bg-panel2 p-4">
                <p className="text-[14px] font-semibold text-pitch">{tx.readyTitle}</p>
                <p className="text-[13px] leading-[19px] text-muted">{tx.readyBody}</p>
              </div>
            )}
            <div className="flex gap-3">
              <button className={btn} onClick={() => { setProposal(null); setChoices({}) }}>{tx.discard}</button>
              {settled ? (
                <button className={primary} disabled={readOnly || !writing.length} onClick={() => void applyNow()}>{tx.apply(writing.length)}</button>
              ) : (
                <button className={btn} disabled>{tx.resolveFirst(open.length)}</button>
              )}
            </div>
            <p className="text-[12px] text-muted">{settled && conflicts.length ? tx.othersStay : tx.nothingYet}</p>
          </>
        )}
        {!proposal && !running && !note && <p className="text-[12px] text-muted">{tx.nothingYet}</p>}
        {onOptimize && <OptimizeCard className="mt-auto" onOpen={onOptimize} />}
      </section>

      {/* comparison */}
      <section className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto bg-bg p-6" aria-label={tx.reviewEyebrow}>
        <p className="text-[12px] font-semibold text-muted">{tx.reviewEyebrow}</p>
        {!proposal || !review ? (
          <p className="max-w-[640px] text-[15px] leading-[21px] text-muted">{proposal && !review ? tx.componentGone : tx.waitingProposal}</p>
        ) : (
          <>
            <h2 className="text-[28px] font-semibold leading-10">{tx.reviewHeading(open.length, writing.length || review.length)}</h2>
            <p className="text-[15px] text-muted">{conflicts.length && settled ? tx.allResolved(sceneLabel, name) : tx.onlyThis(sceneLabel, name)}</p>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Card
                title={tx.current}
                badge={tx.revisionBy(currentRevision, deck.shared?.editedBy?.name ?? me.name)}
                badgeTone="text-[#ff8bcb]"
                thumb={body && target ? <SceneThumb body={body} scene={target} width={420} /> : null}
                rows={review.map((c) => ({ c, label: fieldName(c.path), value: show(c.path, c.current), tone: 'text-[#ff8bcb]' }))}
                foot={(c) => (c.conflict ? tx.conflictWord : tx.noConflict)}
              />
              <Card
                title={settled ? tx.afterApplying : tx.proposed}
                badge={settled ? tx.reviewedAgainst(currentRevision) : tx.basedOn(proposal.baseRevision)}
                badgeTone="text-pitch"
                thumb={after && afterScene ? <SceneThumb body={after} scene={afterScene} width={420} /> : null}
                rows={review.map((c) => ({
                  c,
                  label: fieldName(c.path),
                  value: show(c.path, c.conflict && choices[c.path] === 'current' ? c.current : c.proposed),
                  tone: 'text-ok',
                }))}
                foot={(c) => (c.conflict ? tx.conflictWord : tx.noConflict)}
              />
            </div>
            {focus ? (
              <div className="flex flex-wrap items-center gap-4 rounded-md bg-panel p-4" role="group" aria-label={tx.changedBoth(fieldName(focus.path))}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-[14px] font-semibold">{tx.changedBoth(fieldName(focus.path))}</p>
                  <p className="text-[13px] text-muted">{tx.chooseValue}</p>
                </div>
                <button className={btn} onClick={() => setChoices((c) => ({ ...c, [focus.path]: 'current' }))}>{tx.keepCurrent(show(focus.path, focus.current))}</button>
                <button className={btn} onClick={() => setChoices((c) => ({ ...c, [focus.path]: 'proposal' }))}>{tx.useProposal(show(focus.path, focus.proposed))}</button>
              </div>
            ) : (
              lastSettled && (
                <div className="flex flex-wrap items-center gap-4 rounded-md bg-panel p-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="text-[14px] font-semibold">
                      {choices[lastSettled.path] === 'current' ? tx.keptCurrent(fieldName(lastSettled.path)) : tx.usedProposal(fieldName(lastSettled.path))}
                    </p>
                    <p className="text-[13px] text-muted">{tx.newVersion}</p>
                  </div>
                  <button className={btn} onClick={() => setChoices({})}>{tx.changeChoice}</button>
                </div>
              )
            )}
          </>
        )}
      </section>
    </div>
  )
}

function Card({
  title,
  badge,
  badgeTone,
  thumb,
  rows,
  foot,
}: {
  title: string
  badge: string
  badgeTone: string
  thumb: React.ReactNode
  rows: { c: ReviewedChange; label: string; value: string; tone: string }[]
  foot: (c: ReviewedChange) => string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-xl border border-bord bg-panel p-6">
      <div className="flex items-center gap-3">
        <span className="text-[17px] font-semibold">{title}</span>
        <span className="flex-1" />
        <span className={`inline-flex h-[26px] items-center rounded-md bg-panel2 px-1.5 text-[12px] font-medium ${badgeTone}`}>{badge}</span>
      </div>
      {thumb && <div className="overflow-hidden rounded-[3px]">{thumb}</div>}
      {rows.map(({ c, label, value, tone }) => (
        <div key={c.path} className="flex flex-col gap-2">
          <p className="font-mono text-[13px] text-muted">{label}</p>
          <p className={`truncate bg-panel2 p-3 font-mono text-[17px] leading-6 ${tone}`}>{value}</p>
          <p className="text-[13px] text-muted">{foot(c)}</p>
        </div>
      ))}
    </div>
  )
}
