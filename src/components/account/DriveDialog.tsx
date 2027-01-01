import { useEffect, useRef, useState } from 'react'
import { useUiStore } from '@/store/useUiStore'
import { useAccount } from '@/lib/auth/AccountProvider'
import { useSyncStore } from '@/lib/sync/syncStore'
import { syncEngine } from '@/lib/sync/SyncEngine'
import { authService } from '@/lib/auth/AuthService'
import {
  runDriveDiagnostics,
  type DriveCheck,
  type DriveDiagnosticsReport,
} from '@/lib/sync/driveDiagnostics'
import { env, hasGoogleAuth } from '@/lib/env'
import { IcAlert, IcCheck, IcDrive, IcRefresh, IcX } from '@/components/Icons'
import { previewCopy } from '@/lib/i18n/previewMessages'
import { driveDialogCopy } from '@/lib/i18n/driveDialogMessages'
import { useLocale } from '@/lib/i18n'
import { useModal } from '@/lib/ui/focusTrap'

/**
 * Google Drive panel — connect/reconnect/disconnect the Drive-backed
 * cloud storage and run honest end-to-end diagnostics. Every state shown
 * here comes from real checks (token, scopes, API, folder); nothing is
 * assumed. When this installation has no Google credentials the panel says
 * so in a sentence, with the setup steps folded away for whoever hosts it.
 */
export function DriveDialog() {
  const tx = previewCopy[useLocale()]
  const open = useUiStore((s) => s.driveDialogOpen)
  const setOpen = useUiStore((s) => s.setDriveDialogOpen)
  const dx = driveDialogCopy[useLocale()]
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open, surface: panel, onClose: () => setOpen(false) })
  if (!open) return null
  // Above Settings (z-60), which is where both Connect buttons open it from:
  // at z-50 the connection flow appeared behind the screen that asked for it,
  // and looked like a button that did nothing (#797, #799).
  return (
    <div
      className="modal-scrim-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={tx.googleDriveCloudStorage}
        className="modal-panel-in flex max-h-[85vh] w-[560px] flex-col overflow-hidden rounded-2xl border border-bord bg-panel shadow-2xl"
      >
        <div className="flex flex-none items-center gap-2 border-b border-bord px-4 py-3">
          <IcDrive size={16} />
          <span className="text-[14px] font-bold">{tx.googleDriveCloudStorage}</span>
          <div className="flex-1" />
          <button className="icon-btn" aria-label={dx.close} title={dx.close} onClick={() => setOpen(false)}>
            <IcX size={14} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {hasGoogleAuth ? <DrivePanel /> : <SetupInstructions />}
        </div>
      </div>
    </div>
  )
}

/** Shown when the build has no Google client id. */
function SetupInstructions() {
  const tx = previewCopy[useLocale()]
  const dx = driveDialogCopy[useLocale()]
  return (
    <div className="py-2">
      <div className="mb-3 flex items-start gap-2 rounded-lg border border-[#ffa629]/40 bg-[#ffa629]/10 p-3">
        <IcAlert size={14} className="mt-0.5 flex-none text-warn" />
        <p className="text-[12px] leading-relaxed">{dx.unavailable}</p>
      </div>
      <details className="rounded-lg border border-bord px-3 py-2 text-[12px]">
        <summary className="min-h-6 cursor-pointer leading-6 text-muted">{dx.forHosts}</summary>
        <p className="mt-2 mb-2 font-semibold">{tx.toEnableDriveSync}</p>
        <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed text-muted">
          {dx.setup(window.location.origin).map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </details>
    </div>
  )
}

function DrivePanel() {
  const locale = useLocale()
  const tx = previewCopy[locale]
  const dx = driveDialogCopy[locale]
  const { account, signIn, error: accountError } = useAccount()
  const sync = useSyncStore()
  const [report, setReport] = useState<DriveDiagnosticsReport | null>(null)
  const [busy, setBusy] = useState<'test' | 'connect' | 'disconnect' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const connected = sync.provider === 'google-drive'
  const hasToken = authService.peekToken() !== null

  const runTest = async () => {
    setBusy('test')
    setActionError(null)
    try {
      setReport(await runDriveDiagnostics())
    } catch (err) {
      setActionError(err instanceof Error ? err.message : dx.testFailed)
    } finally {
      setBusy(null)
    }
  }

  // run a passive diagnostics pass when the panel opens
  useEffect(() => {
    void runTest()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connect = async () => {
    setBusy('connect')
    setActionError(null)
    try {
      if (!account) {
        await signIn() // signIn requests the Drive scope and starts sync
      } else {
        await authService.connectDrive() // fresh consent token
        await syncEngine.restart() // re-verify, then start syncing
      }
      setReport(await runDriveDiagnostics())
    } catch (err) {
      setActionError(err instanceof Error ? err.message : dx.connectFailed)
    } finally {
      setBusy(null)
    }
  }

  const disconnect = async () => {
    setBusy('disconnect')
    setActionError(null)
    try {
      syncEngine.stop()
      await authService.disconnectDrive()
      setReport(await runDriveDiagnostics())
    } catch (err) {
      setActionError(err instanceof Error ? err.message : dx.disconnectFailed)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <p className="mb-3 text-[12px] leading-relaxed text-muted">
        {dx.about(env.driveAppFolder)}
      </p>

      {/* actions */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy !== null} onClick={() => void connect()}>
          <IcDrive size={13} />
          {busy === 'connect'
            ? tx.connecting
            : connected
              ? tx.reconnectDrive
              : hasToken
                ? tx.reconnectDrive
                : tx.connectGoogleDrive}
        </button>
        <button className="btn" disabled={busy !== null} onClick={() => void runTest()}>
          <IcRefresh size={13} className={busy === 'test' ? 'animate-spin' : ''} />
          {busy === 'test' ? tx.testing : tx.testDriveConnection}
        </button>
        {(connected || hasToken) && (
          <button
            className="btn text-danger"
            disabled={busy !== null}
            onClick={() => void disconnect()}
          >
            <IcX size={13} />
            {busy === 'disconnect' ? tx.disconnecting : tx.disconnectDrive}
          </button>
        )}
      </div>

      {(actionError ?? accountError) && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-[#f24822]/40 bg-[#f24822]/10 p-2.5 text-[12px] leading-relaxed">
          <IcAlert size={13} className="mt-0.5 flex-none text-danger" />
          {actionError ?? accountError}
        </div>
      )}

      {/* diagnostics checklist */}
      <div className="insp-h">{tx.diagnostics}</div>
      {report ? (
        <>
          <div className="overflow-hidden rounded-lg border border-bord">
            {report.checks.map((c) => (
              <CheckRow key={c.id} check={c} />
            ))}
          </div>
          <p className="mt-2 text-[10px] text-muted">
            {dx.checkedAt(new Date(report.checkedAt).toLocaleTimeString(locale))}
            {report.healthy ? tx.allChecksPassed : ''}
          </p>
        </>
      ) : (
        <p className="text-[12px] text-muted">{tx.runningChecks}</p>
      )}
    </div>
  )
}

function CheckRow({ check }: { check: DriveCheck }) {
  const icon =
    check.state === 'ok' ? (
      <IcCheck size={11} className="text-ok" />
    ) : check.state === 'fail' ? (
      <IcX size={11} className="text-danger" />
    ) : (
      <span className="text-[10px] text-muted">—</span>
    )
  return (
    <div className="flex items-start gap-2 border-b border-bord px-2.5 py-1.5 text-[12px] last:border-b-0">
      <span className="flex h-4 w-4 flex-none items-center justify-center pt-0.5">{icon}</span>
      <span className="w-44 flex-none font-medium">{check.label}</span>
      <span className={`min-w-0 flex-1 ${check.state === 'fail' ? 'text-danger' : 'text-muted'}`}>
        {check.detail}
      </span>
    </div>
  )
}
