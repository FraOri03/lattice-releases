import { useCallback, useEffect, useId, useState } from 'react'
import { authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import { IcCode } from '@/components/Icons'
import { ServiceMark } from '@/components/ui/ServiceMark'
import { Card } from './panels'
import { useLocale } from '@/lib/i18n'
import { useAccessTokenCopy } from '@/lib/i18n/accessTokenMessages'
import { formatMoney } from '@/lib/ai/cost'
import { serviceOf } from '@/lib/services/services'
import {
  DEFAULT_TOKEN_PERMISSIONS,
  DEFAULT_TOKEN_SPEND_USD,
  MAX_TOKEN_NAME,
  MAX_TOKEN_PARALLEL_JOBS,
  MAX_TOKEN_SPEND_USD,
  SHORT_TOKEN_LIFETIME_MS,
  TOKENS_URL,
  TOKEN_CREATE_URL,
  TOKEN_LIFETIMES_MS,
  TOKEN_PERMISSIONS,
  TOKEN_REVOKE_URL,
  sortTokens,
  type AccessToken,
  type AccessTokenCreated,
  type AccessTokenList,
  type TokenPermission,
} from '@/types/accessToken'

/**
 * Settings → Security → Access tokens (41.7): what a program may present to act
 * for this account. Everything said here is what the server enforces; the form
 * only asks.
 *
 * The secret is in this component's state until it is dismissed, and nowhere
 * else: not in storage, not in a log, and not in the list read back.
 */

async function ask(url: string, body: Record<string, unknown> = {}): Promise<unknown> {
  const res = await sessionClient.post(url, body, () => authService.getAccessToken())
  const answer: unknown = await res.json().catch(() => null)
  if (res.ok) return answer
  throw new Error((answer as { error?: string } | null)?.error ?? `The server answered ${res.status}.`)
}

export default function AccessTokens() {
  const c = useAccessTokenCopy()
  const locale = useLocale()
  const id = useId()
  const [list, setList] = useState<AccessTokenList | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [secret, setSecret] = useState('')
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState('')
  const [permissions, setPermissions] = useState<readonly TokenPermission[]>(DEFAULT_TOKEN_PERMISSIONS)
  const [lifetime, setLifetime] = useState<number>(TOKEN_LIFETIMES_MS[0])
  const [cap, setCap] = useState(DEFAULT_TOKEN_SPEND_USD)
  const [parallel, setParallel] = useState(1)

  const load = useCallback(async () => {
    try {
      setList((await ask(TOKENS_URL)) as AccessTokenList)
      setError('')
    } catch {
      setError(c.failed)
    }
  }, [c])
  // reads the deployment once, when the card appears
  useEffect(() => void load(), [load])

  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    try {
      await run()
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    act(async () => {
      const made = (await ask(TOKEN_CREATE_URL, {
        name,
        permissions,
        lifetimeMs: lifetime,
        ...(permissions.includes('jobs:run') ? { spendCapUsd: cap, maxParallelJobs: parallel } : {}),
      })) as AccessTokenCreated
      setSecret(made.secret)
      setCopied(false)
      setName('')
    })

  const day = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const sorted = list && sortTokens(list.tokens, Date.now())
  const nameOf = (tokenId: string) => list?.tokens.find((token) => token.id === tokenId)?.name ?? tokenId

  const row = (token: AccessToken) => {
    const ended = !!sorted?.ended.includes(token)
    const service = serviceOf(token.name)
    return (
      <li key={token.id} className="flex items-center gap-3 rounded-lg border border-bord bg-panel2 p-2.5">
        {service ? (
          <ServiceMark service={service} />
        ) : (
          <span data-mark="none" className="grid size-5 flex-none place-items-center text-muted" aria-hidden><IcCode size={16} /></span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{`${token.name} (…${token.hint})`}</p>
          <p className="text-[10.5px] text-muted">
            {[
              token.revokedAt !== null ? c.revoked(day(token.revokedAt)) : (ended ? c.expired : c.ends)(day(token.expiresAt)),
              token.lastUsedAt === null ? c.neverUsed : c.lastUsed(day(token.lastUsedAt)),
              ...(token.spendCapUsd > 0 ? [c.spends(formatMoney(locale, token.spendCapUsd), token.maxParallelJobs)] : []),
            ].join(' · ')}
          </p>
          <p className="text-[10.5px] text-muted">{token.permissions.map((p) => c.permission[p]).join(' · ')}</p>
        </div>
        {!ended && (
          <button
            type="button"
            className="btn flex-none"
            aria-label={c.revokeAria(token.name)}
            disabled={busy}
            onClick={() => void act(async () => void (await ask(TOKEN_REVOKE_URL, { id: token.id })))}
          >
            {c.revoke}
          </button>
        )}
      </li>
    )
  }
  const group = (title: string, tokens: readonly AccessToken[]) => (
    <>
      <h4 className="text-muted">{title}</h4>
      <ul className="flex flex-col gap-2" aria-label={title}>{tokens.map(row)}</ul>
    </>
  )

  return (
    <Card title={c.title}>
      <div className="flex flex-col gap-3 text-[11.5px]">
      <p className="leading-relaxed text-muted">{c.intro}</p>

      {secret ? (
        <div className="flex flex-col gap-2 rounded-lg border border-accent/40 bg-accent/5 p-2.5" role="status">
          <p className="font-medium">{c.createdTitle}</p>
          <code className="rounded bg-panel2 p-2 break-all select-all" data-testid="token-secret">{secret}</code>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn"
              onClick={() => void navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => setCopied(false))}
            >
              {copied ? c.copied : c.copy}
            </button>
            <button type="button" className="btn" onClick={() => setSecret('')}>{c.done}</button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <label htmlFor={`${id}-name`} className="text-muted">{c.name}</label>
          <input id={`${id}-name`} className="field" value={name} maxLength={MAX_TOKEN_NAME} placeholder={c.namePlaceholder} onChange={(e) => setName(e.target.value)} />
          <fieldset className="flex flex-col gap-1">
            <legend className="text-muted">{c.permissions}</legend>
            {TOKEN_PERMISSIONS.map((permission) => (
              <label key={permission} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={permissions.includes(permission)}
                  onChange={(e) => setPermissions(TOKEN_PERMISSIONS.filter((p) => (p === permission ? e.target.checked : permissions.includes(p))))}
                />
                {c.permission[permission]}
              </label>
            ))}
          </fieldset>
          <label htmlFor={`${id}-life`} className="text-muted">{c.lifetime}</label>
          <select id={`${id}-life`} className="field" value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
            {TOKEN_LIFETIMES_MS.map((ms) => (
              <option key={ms} value={ms}>{c.hours(ms / 3_600_000)}</option>
            ))}
          </select>
          {permissions.includes('jobs:run') && (
            <>
              <label htmlFor={`${id}-cap`} className="text-muted">{c.cap}</label>
              <input id={`${id}-cap`} className="field" type="number" min={0.01} max={MAX_TOKEN_SPEND_USD} step={0.01} value={cap} onChange={(e) => setCap(e.target.valueAsNumber || 0)} />
              <label htmlFor={`${id}-jobs`} className="text-muted">{c.parallel}</label>
              <input id={`${id}-jobs`} className="field" type="number" min={1} max={MAX_TOKEN_PARALLEL_JOBS} step={1} value={parallel} onChange={(e) => setParallel(e.target.valueAsNumber || 1)} />
            </>
          )}
          <button type="submit" className="btn w-fit" disabled={busy || !name.trim() || permissions.length === 0}>{c.create}</button>
        </form>
      )}

      {error && (
        <p role="alert" className="flex items-center gap-2">
          {error}
          {!list && <button type="button" className="btn" onClick={() => void load()}>{c.retry}</button>}
        </p>
      )}

      {list && list.tokens.length === 0 && <p className="text-muted">{c.none}</p>}
      {sorted && list!.tokens.length > 0 && (
        <section aria-labelledby={`${id}-active`} className="flex flex-col gap-2">
          <h3 id={`${id}-active`} className="font-semibold">{c.active}</h3>
          {sorted.long.length + sorted.short.length === 0 && <p className="text-muted">{c.noneActive}</p>}
          {sorted.long.length > 0 && group(c.long, sorted.long)}
          {sorted.short.length > 0 && group(c.short(SHORT_TOKEN_LIFETIME_MS / 86_400_000), sorted.short)}
        </section>
      )}
      {sorted && sorted.ended.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">{c.ended(sorted.ended.length)}</summary>
          <ul className="mt-2 flex flex-col gap-2">{sorted.ended.map(row)}</ul>
        </details>
      )}

      {list && list.uses.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted">{c.uses}</summary>
          <ul className="mt-1 flex flex-col gap-0.5 text-[10.5px] text-muted">
            {list.uses.map((use, n) => (
              <li key={`${use.tokenId}-${use.at}-${n}`}>
                {[day(use.at), nameOf(use.tokenId), use.operation, c.outcome[use.outcome], use.detail].filter(Boolean).join(' · ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      </div>
    </Card>
  )
}
