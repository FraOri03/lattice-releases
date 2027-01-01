import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { maskAddresses } from '@/lib/auth/addressAlias'
import { useI18n, useLocale } from '@/lib/i18n'
import { realtimePanelCopy } from '@/lib/i18n/realtimePanelMessages'

/** The realtime chip's panel: which state this is, and what it means for the person reading it. */
export default function RealtimeStatusPanel() {
  const tx = realtimePanelCopy[useLocale()]
  const t = useI18n()
  const status = useCrdtStore((s) => s.status)
  // the endpoints name the caller in prose ("<address> is not a member of
  // this project"), so the rename has to happen on the sentence
  const detail = maskAddresses(useCrdtStore((s) => s.detail)) || null
  const pendingUpdates = useCrdtStore((s) => s.pendingUpdates)
  const serverRole = useCrdtStore((s) => s.serverRole)

  return (
    <div className="flex flex-col gap-2 leading-relaxed text-muted">
      {serverRole && status === 'connected' && (
        <span className="self-start rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
          {tx.serverVerified(t.roles[serverRole])}
        </span>
      )}
      {detail && status !== 'no-account' && <p>{detail}</p>}
      {status === 'connected' && <p>{pendingUpdates > 0 ? tx.queued(pendingUpdates) : tx.synced}</p>}
      {status === 'offline' && <p>{tx.offline(pendingUpdates)}</p>}
      {status === 'no-account' && <p>{tx.noAccount}</p>}
      {status === 'unconfigured' && (
        <>
          <p>{tx.unconfigured}</p>
          <details>
            <summary className="min-h-6 cursor-pointer leading-6">{tx.forHosts}</summary>
            <ol className="mt-1 flex list-decimal flex-col gap-1 pl-4 text-[11px] leading-snug">
              {tx.setup.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        </>
      )}
    </div>
  )
}
