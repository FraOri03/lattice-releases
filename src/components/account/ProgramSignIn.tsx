import { useState, type ReactNode } from 'react'
import { LatticeLogotypeTM, LatticeMark } from '@/components/Brand'
import { useAccount } from '@/lib/auth/AccountProvider'
import { sessionClient } from '@/lib/auth/sessionClient'
import { useLocale } from '@/lib/i18n'
import { saidOfAMac } from '@/lib/i18n/ofThisSystem'
import { MOD_KEY } from '@/lib/ui/modKey'
import { LoginScreen } from './LoginScreen'

/**
 * Where the program sends its user to sign in (47.2, docs/desktop.md).
 *
 * The program opened `/#program=<challenge>.<port>.<state>` in the browser. Whoever is
 * signed in here says yes, and the code goes to the program at an address of
 * this PC, which sends the browser back to `#program=done` or `#program=failed`.
 *
 * It always asks, even when somebody is signed in: any page can link here.
 */

const en = {
  title: 'Sign in to Lattice for Windows',
  lead: 'Sign in here, and the program on this PC signs in with you.',
  as: (name: string) => `The program on this PC will open as ${name}, with your profile and settings.`,
  unasked: 'Did you not just press “Continue with Google” in the program? Then close this tab.',
  yes: 'Continue',
  working: 'Going back to the program…',
  other: 'Use another account',
  noSession: 'The server does not know this browser any more. Use “Another account”, then sign in again.',
  unreachable: 'The server did not answer. Try again.',
  done: 'You are signed in',
  doneBody: 'Lattice for Windows is open with your profile. You can close this tab.',
  failed: 'That did not work',
  failedBody: 'The program did not get an answer it could use. Go back to it and press “Continue with Google” again.',
}
const it: typeof en = {
  title: 'Accedi a Lattice per Windows',
  lead: 'Accedi qui, e il programma su questo PC accede con te.',
  as: (name) => `Il programma su questo PC si aprirà come ${name}, con il tuo profilo e le tue impostazioni.`,
  unasked: 'Non hai appena premuto «Continua con Google» nel programma? Allora chiudi questa scheda.',
  yes: 'Continua',
  working: 'Torno al programma…',
  other: 'Usa un altro account',
  noSession: 'Il server non riconosce più questo browser. Premi «Usa un altro account», poi accedi di nuovo.',
  unreachable: 'Il server non ha risposto. Riprova.',
  done: 'Hai effettuato l’accesso',
  doneBody: 'Lattice per Windows è aperto con il tuo profilo. Puoi chiudere questa scheda.',
  failed: 'Non ha funzionato',
  failedBody: 'Il programma non ha ricevuto una risposta valida. Torna lì e premi di nuovo «Continua con Google».',
}

// this page is the site's, so what it runs on is known only here
const copy = MOD_KEY === '⌘' ? saidOfAMac({ en, it }) : { en, it }

export interface ProgramAsks {
  challenge: string
  port: number
  state: string
}

/** What the program asks, from the address; null for anything it would not have written. */
export function programAsks(hash: string): ProgramAsks | 'done' | 'failed' | null {
  const said = new URLSearchParams(hash.replace(/^#/, '')).get('program') ?? ''
  if (said === 'done' || said === 'failed') return said
  const [, challenge, port, state] = /^([\w-]{43})\.(\d{4,5})\.([\w-]{43})$/.exec(said) ?? []
  if (!challenge || !state || Number(port) < 1024 || Number(port) > 65535) return null
  return { challenge, port: Number(port), state }
}

export function ProgramSignIn() {
  const { account, signOut } = useAccount()
  const t = copy[useLocale()]
  const [asks] = useState(() => programAsks(location.hash))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  if (asks === 'done') return <Card title={t.done}>{t.doneBody}</Card>
  if (asks === 'failed' || !asks) return <Card title={t.failed}>{t.failedBody}</Card>
  if (!account) return <LoginScreen forProgram={{ title: t.title, lead: t.lead }} />

  const agree = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const answer = await sessionClient.post('/api/session', { action: 'program-grant', challenge: asks.challenge }, async () => null)
      const { code } = (await answer.json().catch(() => ({}))) as { code?: string }
      if (code) {
        location.replace(`http://127.0.0.1:${asks.port}/?${new URLSearchParams({ code, state: asks.state })}`)
        return
      }
      setProblem(answer.status === 401 ? t.noSession : t.unreachable)
    } catch {
      setProblem((await sessionClient.ready()) ? t.unreachable : t.noSession)
    }
    setBusy(false)
  }

  return (
    <Card title={t.title}>
      <p>{t.as(account.name === account.email ? account.email : `${account.name} (${account.email})`)}</p>
      <p className="mt-2 text-[12px]">{t.unasked}</p>
      {problem && (
        <p role="alert" className="mt-3 text-[12px] text-danger">
          {problem}
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className="btn dh-primary" disabled={busy} onClick={() => void agree()}>
          {busy ? t.working : t.yes}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void signOut()}>
          {t.other}
        </button>
      </div>
    </Card>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main data-look="page" className="grid h-full place-items-center overflow-y-auto bg-bg p-5 text-ink">
      <div className="w-full max-w-md rounded-2xl border border-bord bg-panel p-6">
        <div className="mb-5 flex items-center gap-3">
          <LatticeMark height={34} className="flex-none" />
          <LatticeLogotypeTM height={15} />
        </div>
        <h1 className="mb-2 text-[18px] font-bold tracking-tight">{title}</h1>
        <div className="text-[13px] leading-relaxed text-muted">{children}</div>
      </div>
    </main>
  )
}
