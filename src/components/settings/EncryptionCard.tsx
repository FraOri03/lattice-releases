import { useEffect, useId, useState } from 'react'
import { IcLock } from '@/components/Icons'
import { toast } from '@/components/ui/Toaster'
import { useLocale } from '@/lib/i18n'
import { encryptionCopy } from '@/lib/i18n/encryptionMessages'
import { downloadVault } from '@/lib/storage/keepData'
import { vaultLocks, vaultSeal } from '@/lib/storage/seal/session'
import { canListDatabases } from '@/lib/storage/slotNames'
import { vaultInIdb } from '@/lib/storage/vaultStorage'
import { wishFor } from '@/lib/storage/vaultWork'
import { Card } from './panels'

/** With whoever turned it on: the clock and its times come with the ciphers. */
const theClock = () => import('@/lib/storage/seal/idle')

function IdleLock() {
  const t = encryptionCopy[useLocale()]
  const id = useId()
  const [clock, setClock] = useState<Awaited<ReturnType<typeof theClock>> | null>(null)
  const [minutes, setMinutes] = useState(0)
  useEffect(() => {
    void theClock().then((m) => {
      setClock(m)
      setMinutes(m.idleMinutes())
    }).catch(console.error)
  }, [])
  if (!clock) return null
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-[12px]">
          {t.idle}
        </label>
        <select
          id={id}
          className="field w-auto"
          aria-describedby={`${id}-why`}
          value={minutes}
          onChange={(e) => {
            const chosen = Number(e.target.value)
            clock.setIdleMinutes(chosen)
            setMinutes(chosen)
          }}
        >
          {clock.IDLE_MINUTES.map((n) => (
            <option key={n} value={n}>
              {n ? t.after(n) : t.never}
            </option>
          ))}
        </select>
      </div>
      <p id={`${id}-why`} className="mt-1 text-[11px] text-muted">
        {t.idleWhy}
      </p>
    </div>
  )
}

/**
 * Settings → Security: encryption at rest, on and off (48.5).
 *
 * What is asked for here is done by the next page, before the app starts
 * (`seal/setup.ts`): nothing may write while the vault changes from one kind to
 * the other.
 */
export default function EncryptionCard() {
  const t = encryptionCopy[useLocale()]
  const on = vaultSeal() !== null
  const windows = on && !vaultLocks()
  const [lost, elsewhere, open] = t.points
  const points = windows ? [t.windowsLost, elsewhere, t.windowsOpen] : [lost, elsewhere, open]
  const possible = on || (vaultInIdb() && canListDatabases() && crypto.subtle !== undefined)

  return (
    <Card title={t.title} body={__DESKTOP__ ? t.bodyProgram : t.body}>
      <p className="text-[12px] font-medium">{windows ? t.onWindows : on ? t.on : __DESKTOP__ ? t.offProgram : t.off}</p>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-[11.5px] leading-relaxed text-muted">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      {!possible && <p className="mt-2 text-[11.5px]">{t.unavailable}</p>}
      {on ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {!windows && (
              <button className="btn" onClick={() => void import('@/lib/storage/seal/handover').then((m) => m.lockVault()).catch(console.error)}>
                <IcLock size={12} /> {t.lock}
              </button>
            )}
            <button className="btn" onClick={() => wishFor('password')}>
              {windows ? t.addPassword : t.password}
            </button>
            {__DESKTOP__ && !windows && (
              <button className="btn" onClick={() => wishFor('windows')}>
                {t.toWindows}
              </button>
            )}
            <button className="btn" onClick={() => wishFor('code')}>
              {t.code}
            </button>
            <button className="btn" onClick={() => wishFor('off')}>
              {t.turnOff}
            </button>
          </div>
          {!windows && <IdleLock />}
        </>
      ) : (
        possible && (
          <>
            <p className="mt-2 text-[11.5px] leading-relaxed text-muted">{t.before}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className="btn border-accent" onClick={() => wishFor('on')}>
                <IcLock size={12} /> {t.turnOn}
              </button>
              <button className="btn" onClick={() => void downloadVault().catch((err: unknown) => toast.error(t.copyFailed, err instanceof Error ? err.message : undefined))}>
                {t.copy}
              </button>
            </div>
          </>
        )
      )}
    </Card>
  )
}
