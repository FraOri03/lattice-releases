import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { IcSparkles } from '@/components/Icons'
import { IcCoin, IcDisk } from '@/components/IconsResources'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { useRunPodCredit } from '@/lib/admin/useRunPodCredit'
import { aiHistory } from '@/lib/ai/history'
import type { AiEstimateResponse } from '@/lib/ai/protocol'
import { onAiSpend, parseTokens, setTokenBudget, TOKEN_WINDOW_DAYS, tokenUsage, type TokenUsage } from '@/lib/ai/tokenBudget'
import { sessionClient } from '@/lib/auth/sessionClient'
import { useLocale } from '@/lib/i18n'
import { useResourceCopy } from '@/lib/i18n/resourceMessages'
import { formatDollars } from '@/lib/infra/runpodCredit'
import { formatBytes } from '@/lib/media'
import { spaceReadings } from '@/lib/resources/space'
import { useRemoteStatus } from '@/lib/storage/remote/remoteStatus'
import { useStorageEstimate } from '@/lib/storage/useStorageEstimate'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useStore } from '@/store/useStore'
import { Bar, Figure, LOW, Ring, useMeterCard } from './meterParts'

type MeterId = 'space' | 'tokens' | 'credit'

const ICONS = { space: IcDisk, tokens: IcSparkles, credit: IcCoin } as const

const bytes = (n: number) => formatBytes(n) || '0 B'

/** The account's AI allowance, read on arriving, when a job ends, and on opening the card. */
function useAllowance(projectId: string): {
  allowance: AiEstimateResponse | null
  asked: boolean
  refresh: () => void
} {
  const [state, setState] = useState<{
    projectId: string
    allowance: AiEstimateResponse | null
  } | null>(null)
  const latest = useRef(0)
  const refresh = useCallback(() => {
    const turn = ++latest.current
    void (async () => {
      let allowance: AiEstimateResponse | null = null
      // without a session the request would go looking for a Google token, and may
      // open a sign-in window: a meter must never do that on its own
      if (projectId && (await sessionClient.ready())) {
        const { fetchAiAllowance } = await import('@/lib/ai/RunPodAiProvider')
        allowance = await fetchAiAllowance('upscale', projectId)
      }
      if (turn === latest.current) setState({ projectId, allowance })
    })().catch(() => {
      if (turn === latest.current) setState({ projectId, allowance: null })
    })
  }, [projectId])
  useEffect(() => {
    refresh()
    const off = onAiSpend(refresh)
    return off
  }, [refresh])
  const mine = state?.projectId === projectId ? state : null
  return { allowance: mine?.allowance ?? null, asked: !!mine, refresh }
}

function useTokens(): TokenUsage {
  const [usage, setUsage] = useState(() => tokenUsage(aiHistory(), Date.now()))
  useEffect(() => onAiSpend(() => setUsage(tokenUsage(aiHistory(), Date.now()))), [])
  return usage
}

function BudgetForm({ budget }: { budget: number | null }) {
  const t = useResourceCopy()
  const [text, setText] = useState(budget === null ? '' : String(budget))
  const [bad, setBad] = useState(false)
  const save = (e: FormEvent) => {
    e.preventDefault()
    const tokens = parseTokens(text)
    setBad(tokens === null)
    if (tokens !== null) setTokenBudget(aiHistory(), tokens)
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1 text-muted">
        {t.budgetLabel(TOKEN_WINDOW_DAYS)}
        <input
          className="field w-full text-[12px]"
          inputMode="text"
          autoComplete="off"
          placeholder={t.budgetHint}
          value={text}
          aria-invalid={bad}
          onChange={(e) => {
            setText(e.target.value)
            setBad(false)
          }}
        />
      </label>
      {bad && (
        <p role="alert" className="text-ink">
          {t.budgetBad}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn flex-1">
          {t.save}
        </button>
        {budget !== null && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setText('')
              setTokenBudget(aiHistory(), null)
            }}
          >
            {t.remove}
          </button>
        )}
      </div>
    </form>
  )
}

/**
 * What is left — space, AI tokens, credit — fixed above Export and Import.
 *
 * Three rings on one line, each filling as its limit is used. Resting on them
 * opens one card with the figures and where they come from; pressing keeps it
 * open, and so does using anything in it. A figure nobody reported is a dash
 * with its reason in the card, never a zero.
 */
export default function ResourceMeters() {
  const t = useResourceCopy()
  const locale = useLocale() === 'it' ? 'it-IT' : 'en-GB'
  const projectId = useStore((s) => s.activeProjectId)
  const openSettings = useStore((s) => s.openSettings)
  const spaces = spaceReadings(
    useStorageEstimate(),
    useSyncStore((s) => s.driveUsage),
    useRemoteStatus(projectId).status,
  )
  const tightest = spaces[0]
  const tokens = useTokens()
  const { allowance, asked, refresh } = useAllowance(projectId)
  const { view: runpod, refresh: refreshRunpod } = useRunPodCredit()

  const compact = (n: number) =>
    new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(n)
  const money = (n: number) => formatDollars(locale, n)

  const ceiling = allowance?.ceilingUsd ?? null
  const remaining = allowance?.remainingUsd ?? null
  const balance = runpod.status === 'ready' && runpod.reading.state === 'ok' ? runpod.reading.balanceUsd : null
  const credit = remaining !== null ? Math.max(0, remaining) : balance

  const meters: Record<MeterId, { label: string; value: string; left: number | null }> = {
    space: {
      label: t.space,
      value: tightest ? t.free(bytes(tightest.free)) : t.unknown,
      left: tightest ? tightest.free / tightest.limit : null,
    },
    tokens: {
      label: t.tokens,
      value: tokens.remaining === null ? t.used(compact(tokens.used)) : t.left(compact(tokens.remaining)),
      left: tokens.remaining === null || !tokens.budget ? null : tokens.remaining / tokens.budget,
    },
    credit: {
      label: t.credit,
      value: credit === null ? t.unknown : money(credit),
      left: remaining !== null && ceiling ? Math.max(0, remaining) / ceiling : null,
    },
  }

  const { open, close, anchor, button, card: around } = useMeterCard(() => {
    refresh()
    refreshRunpod()
  })
  const settings = (section: 'storage' | 'ai', text: string) => (
    <button
      type="button"
      className="btn"
      onClick={() => {
        close()
        openSettings(section)
      }}
    >
      {text}
    </button>
  )

  const card: Record<MeterId, () => ReactNode> = {
    space: () => (
      <>
        {spaces.map((s) => (
          <div key={s.source} className="flex flex-col gap-1.5">
            <Figure label={t.sources[s.source]} value={t.freeOf(bytes(s.free), bytes(s.limit))} />
            <Bar left={s.free / s.limit} />
          </div>
        ))}
        {spaces.length !== 1 && <p className="text-muted">{spaces.length ? t.spaceNote : t.spaceUnknown}</p>}
        {settings('storage', t.manageSpace)}
      </>
    ),
    tokens: () => (
      <>
        <Figure label={t.usedIn(TOKEN_WINDOW_DAYS)} value={tokens.used.toLocaleString(locale)} />
        {tokens.budget !== null && (
          <>
            <Figure label={t.budget} value={tokens.budget.toLocaleString(locale)} />
            <Bar left={meters.tokens.left} />
          </>
        )}
        <details>
          <summary className="w-fit cursor-pointer font-semibold text-accent">{t.setBudget}</summary>
          <div className="mt-2 flex flex-col gap-3">
            <BudgetForm budget={tokens.budget} />
            <p className="text-muted">{t.tokensNote}</p>
          </div>
        </details>
      </>
    ),
    credit: () => (
      <>
        {remaining !== null && allowance && (
          <div className="flex flex-col gap-1.5">
            <Figure
              label={t.scopes[allowance.scope] ?? t.allowance}
              value={ceiling === null ? money(Math.max(0, remaining)) : t.leftOf(money(Math.max(0, remaining)), money(ceiling))}
            />
            <Bar left={meters.credit.left} />
            <p className="text-muted">{t.hours(Math.max(1, Math.round(allowance.windowMs / 3_600_000)))}</p>
          </div>
        )}
        {balance !== null && <Figure label={t.runpod} value={money(balance)} />}
        {credit === null && <p className="text-muted">{asked && runpod.status !== 'loading' ? t.creditUnknown : t.creditLoading}</p>}
        {settings('ai', t.aiSettings)}
      </>
    ),
  }

  const ids = ['space', 'tokens', 'credit'] as const
  const spoken = ids
    .map((id) => {
      const { label, value, left } = meters[id]
      return `${label}: ${value}${left !== null && left < LOW ? `, ${t.low}` : ''}`
    })
    .join('; ')

  return (
    <>
      <button
        ref={anchor}
        {...button}
        aria-label={`${t.title}. ${spoken}`}
      >
        {ids.map((id) => (
          <Ring key={id} left={meters[id].left} icon={ICONS[id]} />
        ))}
      </button>
      <AnchoredPopover
        anchorRef={anchor}
        open={open}
        onClose={close}
        placement="side"
        role="dialog"
        label={t.title}
        className="w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto"
      >
        <div {...around}>
          {ids.map((id) => {
            const Icon = ICONS[id]
            return (
              <section key={id} aria-label={meters[id].label} className="flex flex-col gap-2 py-4">
                <h3 className="flex items-center gap-2 text-[14px] font-bold text-ink">
                  <Icon size={14} className="flex-none" />
                  <span className="flex-1">{meters[id].label}</span>
                  <span className="tabular-nums">{meters[id].value}</span>
                </h3>
                {card[id]()}
              </section>
            )
          })}
        </div>
      </AnchoredPopover>
    </>
  )
}
