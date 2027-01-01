import { useId, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useAiSettingsCopy } from '@/lib/i18n/aiSettingsMessages'
import { IcCommonChevronDown } from '@/components/lattice-glyphs/common'

/**
 * The Lattice AI guide: the column beside Settings → AI and Settings → API
 * keys that says, entry by entry, what each card of the open section is about.
 * "Apri una voce per approfondire."
 *
 * It says nothing the cards' own descriptions do not — the entries are written
 * from the same sentences, so what the guide and the card say about the engine,
 * the keys or the limits cannot drift apart. What it adds is reach: it is there
 * while you read the section, not behind a control on a card you have not
 * found yet.
 *
 * Lazily loaded by `SettingsScreen`: the guide is only drawn for these two.
 */
export default function AiGuide({ section }: { section: 'ai' | 'keys' }) {
  const t = useI18n()
  const copy = useAiSettingsCopy()
  const id = useId()
  // one at a time: the column is narrow, and an entry is read, not compared
  const [open, setOpen] = useState<string | null>(null)

  const entries: { key: string; title: string; body: string[] }[] = section === 'keys' ? [
    { key: 'keys', title: t.ai.keysTitle, body: [t.ai.keysBody, t.ai.keyBilled, t.ai.keyNotSubscription] },
    { key: 'limits', title: copy.limitsTitle, body: [copy.limitsBody, copy.limitsNotApi] },
  ] : [
    { key: 'engine', title: t.ai.engineTitle, body: [t.ai.engineBody] },
    {
      key: 'costs',
      title: t.ai.actionsCardTitle,
      body: [t.ai.actionsSummary, t.ai.tokenEstimateWhy, t.ai.estimateWhy],
    },
    { key: 'actions', title: t.ai.actionsTitle, body: [copy.guideActionsBody] },
    { key: 'privacy', title: t.ai.notePrivacy, body: [t.ai.safetyPosition, copy.guidePrivacyBody] },
  ]

  return (
    <aside
      aria-label={copy.guideTitle}
      className="flex st-guide w-72 flex-none flex-col gap-2 overflow-y-auto border-r border-bord bg-bg px-4 pt-7 pb-4"
    >
      <div className="flex flex-col gap-1 pb-1 text-muted">
        <h2 className="dh-dialog-title text-ink">{copy.guideTitle}</h2>
        <p className="text-[11.5px] leading-[17.25px]">{copy.guideHint}</p>
      </div>
      <div className="flex flex-col gap-2">
        {entries.map((entry) => {
          const isOpen = open === entry.key
          const bodyId = `${id}-${entry.key}`
          return (
            <div key={entry.key} className="rounded-2xl bg-panel2">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={bodyId}
                onClick={() => setOpen(isOpen ? null : entry.key)}
                className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-2xl px-4 py-2 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1 text-[14px] leading-5 font-semibold text-ink">{entry.title}</span>
                <IcCommonChevronDown
                  size={16}
                  aria-hidden
                  className={`flex-none text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {isOpen && (
                <div id={bodyId} className="flex flex-col gap-2 px-4 pt-1 pb-4">
                  {entry.body.map((paragraph) => (
                    <p key={paragraph} className="text-[11.5px] leading-[17.25px] text-muted">
                      {paragraph}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
