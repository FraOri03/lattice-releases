import { useCallback, useEffect, useState } from 'react'
import { AiCard } from '@/components/ai/AiCard'
import { ServiceMark } from '@/components/ui/ServiceMark'
import { BYOK_PROVIDERS } from '@/lib/ai/byok'
import { authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import { useLocale } from '@/lib/i18n'
import { ofThisSystem } from '@/lib/i18n/ofThisSystem'
import { serviceById } from '@/lib/services/services'
import {
  MAX_TOKEN_LIFETIME_MS,
  TOKENS_URL,
  TOKEN_CREATE_URL,
  TOKEN_PERMISSIONS,
  TOKEN_REVOKE_URL,
  type AccessToken,
  type AccessTokenCreated,
  type AccessTokenList,
} from '@/types/accessToken'
import { useAppsCopy } from './appsMessages'
import { askProgram, callProgram } from './program'

const APPS = [
  { id: 'chatgpt', name: 'ChatGPT', get: 'https://chatgpt.com/download' },
  { id: 'claude', name: 'Claude', get: 'https://claude.com/download' },
  { id: 'qwen', name: 'Qwen', get: 'https://qwen.ai/download' },
] as const
type App = (typeof APPS)[number]
type AppId = App['id']

/** Of each app: whether the system has it, and which access token the program holds for it. */
type Here = Record<AppId, { here: boolean; token: string | null; /** What Qwen is given by hand. */ text?: string | null }>
interface Said {
  failed?: 'config' | 'disk' | 'place'
  text?: string
}

/** Everything but AI jobs, which spend money. */
const MAY = TOKEN_PERMISSIONS.filter((permission) => permission !== 'jobs:run')

async function server<T>(url: string, body: Record<string, unknown> = {}): Promise<T> {
  const answer = await sessionClient.post(url, body, () => authService.getAccessToken())
  const said: unknown = await answer.json().catch(() => null)
  if (answer.ok) return said as T
  throw new Error((said as { error?: string } | null)?.error ?? '')
}

const program = async (what: string, app: AppId, body?: string) => (await (await callProgram(`apps/${what}`, 'POST', { app }, body)).json()) as Said

/**
 * A button for each AI app of this PC (47.11): it makes an access token for that
 * app and hands it to the program, which tells the app about Lattice.
 */
export default function AiApps({ signedIn }: { signedIn: boolean }) {
  const t = useAppsCopy()
  const [here, setHere] = useState<Here | null>(null)
  const [tokens, setTokens] = useState<readonly AccessToken[] | null>(null)

  const look = useCallback(async () => {
    setHere(await askProgram<Here>('apps').catch(() => null))
    setTokens(signedIn ? await server<AccessTokenList>(TOKENS_URL).then((list) => list.tokens, () => null) : null)
  }, [signedIn])
  useEffect(() => {
    void look()
    // back from the app, which may have used it by now
    const back = () => void look()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [look])

  if (!here) return null
  return (
    <AiCard
      title={t.title}
      description={
        <div className="space-y-1.5 text-[10.5px] leading-[17.06px] text-muted">
          <p>{t.may}</p>
          <p>{t.where}</p>
        </div>
      }
    >
      <div className="text-left text-[11px] leading-relaxed">
        <p className="mb-2 text-muted">{t.body}</p>
        {!signedIn && <p className="mb-2">{t.signIn}</p>}
        <ul className="divide-y divide-bord rounded-md border border-bord">
          {APPS.map((app) => (
            <Row key={app.id} app={app} here={here[app.id]} tokens={tokens} signedIn={signedIn} look={look} />
          ))}
          <li className="flex items-center gap-2.5 px-2.5 py-2">
            <ServiceMark service={serviceById('google')!} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t.google}</span>
              <span className="block text-muted">{t.googleBody}</span>
            </span>
            <a className="btn flex-none" href={BYOK_PROVIDERS.gemini.keysUrl} target="_blank" rel="noreferrer noopener">
              {t.googleKey}
            </a>
          </li>
        </ul>
      </div>
    </AiCard>
  )
}

function Row({ app, here, tokens, signedIn, look }: { app: App; here: Here[AppId]; tokens: readonly AccessToken[] | null; signedIn: boolean; look: () => Promise<void> }) {
  const t = useAppsCopy()
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState('')
  const [copied, setCopied] = useState(false)
  const [left, setLeft] = useState(false)

  const linked = here.token !== null
  const token = tokens?.find((one) => one.id === here.token)
  const live = !!token && token.revokedAt === null && token.expiresAt > Date.now()
  const day = (at: number) => new Date(at).toLocaleDateString(locale, { dateStyle: 'medium' })
  const state = () => {
    if (!linked) return here.here ? t.notYet : t.notHere
    if (!tokens) return ''
    if (!token) return t.another
    if (!live) return t.ended
    return token.lastUsedAt === null ? t.waiting(day(token.expiresAt)) : t.used(day(token.lastUsedAt), day(token.expiresAt))
  }

  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    setWrong('')
    setLeft(false)
    try {
      await run()
    } catch (error) {
      setWrong((error as Error).message || t.failed.other)
    }
    await look()
    setBusy(false)
  }
  const revoke = (id: string) => server(TOKEN_REVOKE_URL, { id })
  const copy = async (what: string) => setCopied(await navigator.clipboard.writeText(what).then(() => true, () => false))

  const connect = () =>
    act(async () => {
      const made = await server<AccessTokenCreated>(TOKEN_CREATE_URL, { name: ofThisSystem(`${app.name} (Windows)`), permissions: MAY, lifetimeMs: MAX_TOKEN_LIFETIME_MS })
      const said = await program('connect', app.id, JSON.stringify({ id: made.token.id, secret: made.secret })).catch((): Said => ({ failed: 'disk' }))
      if (said.failed) {
        // nothing holds it: it must not stay good for 90 days
        await revoke(made.token.id)
        throw new Error(t.failed[said.failed])
      }
      if (token) await revoke(token.id)
      if (said.text) await copy(said.text)
    })
  const disconnect = () =>
    act(async () => {
      const said = await program('disconnect', app.id)
      if (live) await revoke(token.id)
      setCopied(false)
      setLeft(true)
      if (said.failed) throw new Error(t.failed[said.failed])
    })

  return (
    <li className="px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2.5">
        <ServiceMark service={serviceById(app.id)!} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{app.name}</span>
          <span role="status" className="block text-muted">{state()}</span>
        </span>
        {linked && here.here && (
          <button type="button" className="btn" onClick={() => void program('open', app.id)}>
            {t.open(app.name)}
          </button>
        )}
        {linked && (
          <button type="button" className="btn" aria-label={t.disconnectOf(app.name)} disabled={busy} onClick={() => void disconnect()}>
            {t.disconnect}
          </button>
        )}
        {!here.here && !linked && (
          <a className="btn" aria-label={t.getOf(app.name)} href={app.get} target="_blank" rel="noreferrer noopener">
            {t.get}
          </a>
        )}
        {here.here && (!linked || (tokens && !live)) && (
          <button type="button" className="btn" aria-label={t.connectOf(app.name)} disabled={busy || !signedIn} onClick={() => void connect()}>
            {linked ? t.again : t.connect}
          </button>
        )}
      </div>
      {live && app.id === 'qwen' && <p className="mt-1.5 ml-7.5 text-muted">{t.whileOpen}</p>}
      {live && token.lastUsedAt === null && <p className="mt-1.5 ml-7.5">{here.text && !copied ? t.toCopy : t.steps[app.id]}</p>}
      {here.text && live && token.lastUsedAt === null && (
        <div className="mt-1.5 ml-7.5 space-y-1.5">
          <code className="block rounded bg-panel2 p-2 text-[10.5px] break-all whitespace-pre-wrap select-all">{here.text}</code>
          <button type="button" className="btn" onClick={() => void copy(here.text!)}>
            {copied ? t.copied : t.copy}
          </button>
        </div>
      )}
      {left && app.id !== 'chatgpt' && <p className="mt-1.5 ml-7.5">{t.left[app.id]}</p>}
      {wrong && <p role="alert" className="mt-1.5 ml-7.5">{wrong}</p>}
    </li>
  )
}
