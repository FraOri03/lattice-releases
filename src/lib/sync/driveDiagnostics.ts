import { env, hasGoogleAuth } from '@/lib/env'
import { timeAgo } from '@/lib/i18n/catalogs'
import { driveDialogCopy } from '@/lib/i18n/driveDialogMessages'
import { preferredLocale } from '@/lib/i18n/localePreference'
import { authService, REQUIRED_DRIVE_SCOPES } from '@/lib/auth/AuthService'
import { tokenStateDetail } from '@/lib/auth/tokenStateCopy'
import {
  GoogleDriveStorageProvider,
  describeDriveError,
} from '@/lib/storage/GoogleDriveStorageProvider'
import { useSyncStore } from './syncStore'

/**
 * Drive diagnostics — the honest checklist behind the "Test Drive
 * connection" button. Every check performs (or reports) the REAL
 * operation; nothing is simulated. Checks run in dependency order and
 * later ones are skipped when a prerequisite fails.
 */

export type CheckState = 'ok' | 'fail' | 'skip'

export interface DriveCheck {
  id:
    | 'client-id'
    | 'token'
    | 'scopes'
    | 'api'
    | 'folder'
    | 'last-sync'
    | 'last-error'
  label: string
  state: CheckState
  /** one short line somebody using Lattice can read: never an id or a variable's name */
  detail: string
}

export interface DriveDiagnosticsReport {
  checks: DriveCheck[]
  /** overall: true only when every hard check passed */
  healthy: boolean
  checkedAt: number
}

/**
 * Verify the granted scopes of an access token against Google's tokeninfo
 * endpoint (authoritative — reflects what the user actually consented to).
 */
async function fetchGrantedScopes(accessToken: string): Promise<string[]> {
  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
  )
  if (!res.ok) throw new Error(`tokeninfo returned ${res.status} (token invalid or expired)`)
  const data = (await res.json()) as { scope?: string }
  return (data.scope ?? '').split(' ').filter(Boolean)
}

export async function runDriveDiagnostics(): Promise<DriveDiagnosticsReport> {
  const checks: DriveCheck[] = []
  const tx = driveDialogCopy[preferredLocale()]
  const folderLabel = tx.labels.folder(env.driveAppFolder)
  const sync = useSyncStore.getState()
  const skip = (id: DriveCheck['id'], label: string) =>
    checks.push({ id, label, state: 'skip', detail: tx.skipped })

  // 1 — client id baked into this build?
  const clientIdOk = hasGoogleAuth
  checks.push({
    id: 'client-id',
    label: tx.labels['client-id'],
    state: clientIdOk ? 'ok' : 'fail',
    detail: clientIdOk ? tx.yes : tx.notHere,
  })

  // 2 — access token present (silent refresh allowed, never a popup)?
  let token: string | null = null
  if (!clientIdOk) {
    skip('token', tx.labels.token)
  } else {
    token = authService.peekToken()?.accessToken ?? (await authService.getAccessToken())
    const stored = authService.peekToken()
    checks.push({
      id: 'token',
      label: tx.labels.token,
      state: token ? 'ok' : 'fail',
      // the same sentence the chips use for the same condition (22.5):
      // three surfaces describing one state three ways is what made the
      // drift between them impossible to see
      detail: token
        ? tx.expiresIn(Math.max(0, Math.round(((stored?.expiresAt ?? 0) - Date.now()) / 60000)))
        : tokenStateDetail(authService.tokenState()),
    })
  }

  // 3 — required scopes actually granted?
  if (!token) {
    skip('scopes', tx.labels.scopes)
  } else {
    try {
      const granted = await fetchGrantedScopes(token)
      const missing = REQUIRED_DRIVE_SCOPES.filter((s) => !granted.includes(s))
      checks.push({
        id: 'scopes',
        label: tx.labels.scopes,
        state: missing.length === 0 ? 'ok' : 'fail',
        detail: missing.length === 0 ? tx.granted : tx.missingScope,
      })
    } catch (err) {
      checks.push({
        id: 'scopes',
        label: tx.labels.scopes,
        state: 'fail',
        detail: err instanceof TypeError ? describeDriveError(err) : tx.scopeCheckFailed,
      })
    }
  }

  // 4 + 5 — Drive API reachable, app folder exists (find-or-create)
  const drive = new GoogleDriveStorageProvider(async () => token)
  if (!token) {
    skip('api', tx.labels.api)
    skip('folder', folderLabel)
  } else {
    let apiOk = false
    try {
      const about = await drive.about()
      apiOk = true
      checks.push({
        id: 'api',
        label: tx.labels.api,
        state: 'ok',
        detail: about.user?.emailAddress ? tx.connectedAs(about.user.emailAddress) : tx.yes,
      })
    } catch (err) {
      checks.push({
        id: 'api',
        label: tx.labels.api,
        state: 'fail',
        detail: describeDriveError(err),
      })
    }
    if (!apiOk) {
      skip('folder', folderLabel)
    } else {
      try {
        await drive.ensureAppFolder()
        checks.push({
          id: 'folder',
          label: folderLabel,
          state: 'ok',
          detail: tx.folderReady,
        })
      } catch (err) {
        checks.push({
          id: 'folder',
          label: folderLabel,
          state: 'fail',
          detail: describeDriveError(err),
        })
      }
    }
  }

  // 6 — last sync status (informational)
  checks.push({
    id: 'last-sync',
    label: tx.labels['last-sync'],
    state: sync.lastSyncAt ? 'ok' : 'skip',
    detail: `${timeAgo(preferredLocale(), sync.lastSyncAt)}${
      sync.pendingChanges ? ` · ${tx.pending(sync.pendingChanges)}` : ''
    }`,
  })

  // 7 — last recorded error (informational)
  checks.push({
    id: 'last-error',
    label: tx.labels['last-error'],
    state: sync.error ? 'fail' : 'ok',
    detail: sync.error ?? tx.none,
  })

  const hard = checks.filter((c) => c.id !== 'last-sync' && c.id !== 'last-error')
  return {
    checks,
    healthy: hard.every((c) => c.state === 'ok'),
    checkedAt: Date.now(),
  }
}
