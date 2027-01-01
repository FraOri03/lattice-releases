import { useSyncStore } from '@/lib/sync/syncStore'
import { useDesktopCopy } from './desktopMessages'
import { useDriveFolder } from './driveFolder'

/** Drive is connected and its folder is on this PC: may it be read (47.9)? Asked once; Settings, Program changes it. */
export default function DriveFolderCard() {
  const connected = useSyncStore((s) => s.provider === 'google-drive')
  return connected && !window.opener ? <Question /> : null
}

function Question() {
  const t = useDesktopCopy()
  const { drive, answer } = useDriveFolder()
  if (!drive?.folder || drive.use !== null) return null
  return (
    <section
      aria-label={t.driveTitle}
      data-look="page"
      className="toast-in flex flex-col gap-3 rounded-2xl border border-bord bg-panel p-4 text-[12.5px] leading-[1.45] text-ink shadow-xl"
    >
      <div role="status" className="flex flex-col gap-1">
        <h2 className="text-[14px] font-bold">{t.driveTitle}</h2>
        <p className="text-muted">{t.driveAsk}</p>
        <p className="break-words">{drive.folder}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn dh-primary" onClick={() => void answer(true)}>
          {t.driveYes}
        </button>
        <button type="button" className="btn" onClick={() => void answer(false)}>
          {t.driveNo}
        </button>
      </div>
    </section>
  )
}
