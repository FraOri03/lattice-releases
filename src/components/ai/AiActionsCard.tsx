import { useId, useState, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { useAiSettingsCopy } from '@/lib/i18n/aiSettingsMessages'
import { AI_ACTION_IDS, familyOf, type AiActionId } from '@/lib/ai/actions'
import { aiAvailability, type AiActionAvailability, type AiAvailabilityContext } from '@/lib/ai/availability'
import { byokProviderByVendorId, byokVendorLabel } from '@/lib/ai/byok'
import { hostedWouldHelp } from '@/lib/ai/backendChoice'
import { hasHostedWorkflow } from '@/lib/ai/registrySeed'
import { formatCostRange } from '@/lib/ai/cost'
import { actionCarriesPrompt } from '@/lib/ai/safety'
import { setBackendPreference } from '@/lib/ai/localSettings'
import { cachedHostedAnswer } from '@/lib/ai/RunPodAiProvider'
import { AiCard, AiPlainCard, DisclosureControls } from './AiCard'
import { StyledImageForm } from './StyledImageForm'
import { AiCostNote, AiDisclosureNote, AiLicenceNote, AiSafetyNote } from './parts'

/**
 * The AI actions, as the owner's frame draws them (37.21, then the card
 * controls): three cards that used to be one.
 *
 * - **The costs of agentic actions via API** says once what is true of all of
 *   them — whether anything can run, what is refused, what an estimate
 *   assumes. It is the card's description: there when its information control
 *   is on.
 * - **Actions** lists them a row each: the action, where it runs, its
 *   estimated cost and whether it can run now. A row's information control
 *   says what the action does; its chevron opens what is that action's alone.
 * - **Privacy and terms** carries the notes of the actions something can run,
 *   grouped by their content, so each distinct set is printed one time —
 *   labelled with the actions it covers unless it is true of every one.
 *
 * Nothing the card said before is lost, and nothing is said under a
 * condition it is not true of: what belongs to one action alone — its engine,
 * why it cannot run, its cost in full, the hosted engine offered instead,
 * where its result would land — is in its row, which opens on it.
 */

interface Row {
  actionId: AiActionId
  availability: AiActionAvailability
  language: boolean
}

/** Everything the three cards are drawn from, computed once per render of the section. */
export interface ActionsModel {
  rows: Row[]
  /** The notes of the actions something can run, one set per distinct content. */
  sets: Row[][]
  /** Whether a set names the actions it covers (it is not true of all of them). */
  labelled: boolean
  costNotes: string[]
  /** The one-line state of the whole surface. */
  state: string
  online: boolean
  hostedReady: boolean
  /** The engine preference changed here. */
  onPreference: () => void
  /** Whether any action is a language action — the routing note is about those. */
  anyLanguage: boolean
}

/** A row's facts, as the frame's pills: plain words, not controls. */
function Pill({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className="rounded-full px-1.5 py-0.5 text-[10px] leading-[15px] whitespace-nowrap text-muted" title={title}>
      {children}
    </span>
  )
}

/** A heading and its sentences, as the frame's notes. */
function Note({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-[10.5px] leading-[15.75px] font-normal text-ink">{title}</h4>
      {children}
    </section>
  )
}

/**
 * What would let the notes say "the same": exactly the fields the three notes
 * are written from, and nothing else. A licence also records which action it
 * is for and, when pinned, its artefacts; keyed on whole, every action would
 * be a set of its own and the notes would be printed once per row again.
 */
function noteKey(row: Row): string {
  const { disclosure, carries, consent, licence, safety } = row.availability
  return JSON.stringify([
    disclosure.destination,
    disclosure.cost,
    disclosure.vendor ?? null,
    carries,
    // the recipient is named from these two alone (recipientLabel)
    consent ? [consent.destination, consent.vendor] : null,
    licence.basis,
    licence.commercialUse,
    licence.restrictionsTravel,
    licence.vendor ?? null,
    safety,
    actionCarriesPrompt(row.actionId),
  ])
}

export function buildActionsModel({
  ctx,
  state,
  online,
  hostedReady,
  onPreference,
  estimateWhy,
  tokenEstimateWhy,
}: {
  ctx: AiAvailabilityContext
  state: string
  online: boolean
  /** The paid engine can be offered as a deliberate click. */
  hostedReady: boolean
  onPreference: () => void
  estimateWhy: string
  tokenEstimateWhy: string
}): ActionsModel {
  const rows: Row[] = AI_ACTION_IDS.map((actionId) => ({
    actionId,
    availability: aiAvailability(actionId, ctx),
    language: familyOf(actionId) === 'language',
  }))
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    if (row.availability.provider.id === 'disabled') continue
    const key = noteKey(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const sets = [...groups.values()]
  return {
    rows,
    sets,
    // unlabelled only when the set is true of every action listed: a note at the
    // top reads as said of all of them, and one that runs nothing has no notes
    labelled: sets.length > 1 || (sets.length === 1 && sets[0].length < rows.length),
    costNotes: [
      ...(rows.some((r) => r.language) ? [tokenEstimateWhy] : []),
      ...(rows.some((r) => !r.language && r.availability.cost) ? [estimateWhy] : []),
    ],
    state,
    online,
    hostedReady,
    onPreference,
    anyLanguage: rows.some((r) => r.language),
  }
}

/** What is true of all the actions: whether anything can run, what is refused, what an estimate assumes. */
export function AiCostsCard({ model }: { model: ActionsModel }) {
  const t = useI18n()
  return (
    <AiCard
      title={t.ai.actionsCardTitle}
      description={
        <>
          <p className="text-[11.5px] leading-[18.69px] text-muted">{t.ai.actionsSummary}</p>
          {/* what is true of all of them: whether anything can run, and what is refused */}
          <div className="flex flex-col gap-2">
            <p aria-live="polite" className="text-[11.5px] leading-[18.69px] text-ink">
              {model.state}
            </p>
            {!model.online && <p className="text-[10.5px] leading-relaxed text-muted">{t.ai.offlinePolicy}</p>}
            {/* The content position, stated once for the whole surface (21.9);
                how strongly it is enforced differs, and is said with the notes below */}
            <p className="text-[11px] leading-[17.88px] text-ink">
              {t.ai.safetyTitle}. {t.ai.safetyPosition}
            </p>
          </div>
          {model.anyLanguage && (
            <Note title={t.ai.noteGeneral}>
              <p className="text-[10.5px] leading-[17.06px] text-muted">{t.ai.routingPolicy}</p>
            </Note>
          )}
          {model.costNotes.length > 0 && (
            <Note title={t.ai.noteCosts}>
              {model.costNotes.map((note) => (
                <p key={note} className="text-[10.5px] leading-[17.06px] text-muted">
                  {note}
                </p>
              ))}
            </Note>
          )}
        </>
      }
    />
  )
}

/** The notes of the actions something can run — absent when nothing can, and then there is nothing to say. */
export function AiPrivacyCard({ model }: { model: ActionsModel }) {
  const t = useI18n()
  return (
    <AiCard
      title={t.ai.notePrivacy}
      description={
        model.sets.length > 0
          ? model.sets.map((members) => {
              const first = members[0]
              return (
                <div key={first.actionId} className="flex flex-col gap-1" data-testid="ai-privacy-set">
                  {model.labelled && (
                    <p className="text-[10.5px] font-medium text-ink">
                      {t.ai.appliesTo(members.map((m) => t.ai.actions[m.actionId]).join(', '))}
                    </p>
                  )}
                  <AiDisclosureNote availability={first.availability} />
                  <AiLicenceNote licence={first.availability.licence} />
                  <AiSafetyNote actionId={first.actionId} enforcement={first.availability.safety} />
                </div>
              )
            })
          : undefined
      }
    />
  )
}

/** The actions, a row each. */
export function AiActionsListCard({ model }: { model: ActionsModel }) {
  const t = useI18n()
  const copy = useAiSettingsCopy()
  const locale = useLocale()
  const openSettings = useStore((s) => s.openSettings)
  // any number open at once: comparing two actions is what the rows are for
  const [open, setOpen] = useState<ReadonlySet<AiActionId>>(() => new Set())
  const [described, setDescribed] = useState<ReadonlySet<AiActionId>>(() => new Set())
  const id = useId()

  const flip = (set: ReadonlySet<AiActionId>, actionId: AiActionId) => {
    const next = new Set(set)
    if (next.has(actionId)) next.delete(actionId)
    else next.add(actionId)
    return next
  }

  /**
   * Where an action runs, in a word: the vendor whose key runs it, the GPU
   * engine an image action landed on, or — for what no GPU serves — the place
   * its provider says. The engine alone is `none` for those, and "no engine"
   * beside "available" would be a pill contradicting the next one.
   */
  const where = (row: Row) => {
    const { provider, disclosure, backend } = row.availability
    const meta = disclosure.vendor ? byokProviderByVendorId(disclosure.vendor) : null
    if (meta) return byokVendorLabel(meta)
    if (backend.kind !== 'none' || provider.id === 'disabled') return t.ai.engineLabel[backend.kind]
    return disclosure.destination === 'device' ? t.ai.engineLabel.device : t.ai.engineLabel.hosted
  }

  return (
    <AiPlainCard title={t.ai.actionsTitle}>
      <ul className="flex flex-col gap-2">
        {model.rows.map((row) => {
          const a = row.availability
          const isOpen = open.has(row.actionId)
          const isDescribed = described.has(row.actionId)
          const detailsId = `${id}-${row.actionId}`
          const infoId = `${id}-${row.actionId}-info`
          const name = t.ai.actions[row.actionId]
          return (
            <li key={row.actionId} className="rounded-lg border border-bord bg-panel2" data-testid={`ai-action-${row.actionId}`}>
              <div className="flex items-center justify-between gap-3 px-3 py-[9.5px]">
                <span className="min-w-0 text-[11px] leading-[15.75px] text-ink">{name}</span>
                <span className="flex flex-wrap items-center justify-end gap-2">
                  <Pill>{where(row)}</Pill>
                  {!row.language && a.cost && <Pill>{formatCostRange(locale, a.cost)}</Pill>}
                  <Pill title={a.blocked ? t.ai.blocked[a.blocked] : undefined}>{a.blocked ? t.ai.actionUnavailable : t.ai.actionAvailable}</Pill>
                  <DisclosureControls
                    infoOpen={isDescribed}
                    onInfo={() => setDescribed((was) => flip(was, row.actionId))}
                    infoControls={infoId}
                    open={isOpen}
                    onFold={() => setOpen((was) => flip(was, row.actionId))}
                    foldControls={detailsId}
                  />
                </span>
              </div>
              {isDescribed && (
                <p id={infoId} className="px-3 pt-1 pb-3 text-[11.5px] leading-[17.25px] text-muted">
                  {copy.actionDescription[row.actionId]}
                </p>
              )}
              {isOpen && (
                <div id={detailsId} className="flex flex-col gap-1 border-t border-bord px-3 pt-2 pb-3">
                  {a.blocked && <p className="text-[10.5px] leading-relaxed text-ink">{t.ai.blocked[a.blocked]}</p>}
                  {a.blocked === 'no-key' && (
                    <button type="button" className="w-fit cursor-pointer text-[10.5px] text-accent hover:underline" onClick={() => openSettings('keys')}>
                      {t.settings.sections.keys}
                    </button>
                  )}
                  {/* which engine, said before the button rather than after the bill;
                      a language action's vendor is the server's decision, said above */}
                  {!row.language && <p className="text-[10.5px] text-ink">{t.ai.engineActive(t.ai.engineName[a.backend.kind])}</p>}
                  {/* nothing runs it: the one sentence that is true, instead of notes about an engine that does not exist */}
                  {a.provider.id === 'disabled' && <AiDisclosureNote availability={a} />}
                  {/* why it is a range is the costs note's, in the costs card */}
                  {!row.language && <AiCostNote estimate={a.cost} why={false} />}
                  {/* never for an action the hosted worker has no workflow for: the click would only move the refusal */}
                  {!row.language && hostedWouldHelp(a.backend, model.hostedReady && hasHostedWorkflow(row.actionId)) && (
                    <button
                      type="button"
                      className="w-fit cursor-pointer text-[10.5px] text-accent hover:underline"
                      onClick={() => {
                        // the escalation, as a click — never automatic: a local engine
                        // that is merely switched off must not become a purchase on its own
                        setBackendPreference('hosted')
                        model.onPreference()
                      }}
                    >
                      {t.ai.useHostedInstead}
                    </button>
                  )}
                  {/* `noHostYet` is about a generated IMAGE having nowhere to land */}
                  {row.actionId === 'styled-image' && a.provider.id === 'runpod' && !a.blocked && (
                    <StyledImageForm availability={a} choices={cachedHostedAnswer()?.choices['styled-image']?.lora ?? []} />
                  )}
                  {!row.language && row.actionId !== 'styled-image' && (
                    <p className="text-[10.5px] text-muted">{row.actionId === 'design-set' ? t.ai.hostPhoto : t.ai.noHostYet}</p>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </AiPlainCard>
  )
}
