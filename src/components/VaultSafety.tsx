import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast, useToastStore } from '@/components/ui/Toaster'
import { useAccount } from '@/lib/auth/AccountProvider'
import { currentOwnContent } from '@/lib/onboarding/starterOffer'
import { askOnce, backupDue, downloadVault, restartBackupClock } from '@/lib/storage/keepData'
import { subscribeVaultSave, vaultUnsaved } from '@/lib/storage/vaultStorage'
import { useLocale } from '@/lib/i18n'
import { vaultSafetyCopy } from '@/lib/i18n/vaultSafetyMessages'
import { useSyncStore } from '@/lib/sync/syncStore'

/** How long after the app opens it asks for anything. */
const SETTLE_MS = 20_000

/**
 * What stands between somebody's work and losing it (40.9): the warning that
 * the vault is not being saved, the request that the browser keep it, and the
 * offer of a copy to whoever has no Drive. Loaded just after the first load.
 */
export default function VaultSafety() {
  const unsaved = useSyncExternalStore(subscribeVaultSave, vaultUnsaved)
  const locale = useLocale()
  const t = vaultSafetyCopy[locale]
  const { authKind } = useAccount()
  const provider = useSyncStore((s) => s.provider)
  const onDrive = authKind === 'google' && provider === 'google-drive'
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      if (currentOwnContent() === 0) return
      void askOnce()
      if (onDrive || !backupDue()) return
      restartBackupClock()
      // not `toast.info`: an offer that leaves after four seconds is one nobody read
      useToastStore.getState().push({
        kind: 'info',
        title: t.backupTitle,
        detail: t.backupBody,
        action: { label: t.download, run: () => void downloadVault().catch(() => toast.error(t.downloadFailed)) },
      })
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [onDrive, t])

  // closing the tab is what loses the work, so the browser asks first
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  if (!unsaved) return null
  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-[95] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-[#f24822]/60 bg-panel px-4 py-2 text-[12px] shadow-xl"
    >
      <span>
        <b className="text-danger">{t.unsavedTitle}</b> {t.unsavedBody}
      </span>
      <button
        className="btn"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void downloadVault()
            .catch(() => toast.error(t.downloadFailed))
            .finally(() => setBusy(false))
        }}
      >
        {t.download}
      </button>
    </div>
  )
}
