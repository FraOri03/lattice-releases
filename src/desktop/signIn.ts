import { adoptSession } from '@/lib/auth/emailSignIn'
import { sessionClient } from '@/lib/auth/sessionClient'
import type { Account } from '@/types/model'
import { desktopCopy } from './desktopMessages'
import { askProgram } from './program'

/**
 * Signing in from the Windows program (47.2, desktop/src/server.rs): it opens the
 * browser, and keeps the session that comes back. The page only learns who it is.
 */

interface SignIn {
  attempt: number
  phase: 'quiet' | 'waiting' | 'done' | 'failed'
}

const LOOK_MS = 500

export async function signInWithBrowser(): Promise<Account> {
  const { attempt } = await askProgram<SignIn>('sign-in', 'POST')
  for (;;) {
    await new Promise((done) => setTimeout(done, LOOK_MS))
    const now = await askProgram<SignIn>('sign-in')
    // the button was pressed again: that one answers, and this one never does
    if (now.attempt !== attempt) return new Promise<never>(() => {})
    if (now.phase === 'failed') throw new Error(desktopCopy().signInFailed)
    if (now.phase === 'done') break
  }
  // what was known before, "nobody", is no longer true
  sessionClient.reset()
  await sessionClient.ready()
  const info = sessionClient.current()
  if (!info) throw new Error(desktopCopy().signInFailed)
  return adoptSession(info)
}

/** Forget the session on this PC, whether or not the server could be told. */
export async function forgetSession(): Promise<void> {
  await askProgram('sign-out', 'POST').catch(() => {})
}
