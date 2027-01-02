import { useLocale } from '@/lib/i18n'
import { useDesktopCopy } from './desktopMessages'
import { useUpdates } from './updates'

/** A newer Lattice, and what to do about it (47.7). */
export default function UpdateCard() {
  const t = useDesktopCopy()
  const locale = useLocale()
  const { updates, press } = useUpdates()
  // a window opened from the main one leaves the question to it
  if (!updates || window.opener) return null
  const { phase, mode, version, news, done, old } = updates
  // it cannot wait like the rest: nothing that needs the server works until then
  const refused = old && (phase === 'quiet' || phase === 'offered')
  // one that goes in by itself has nothing to ask, unless it is waited for; Settings, Program says it is there
  if (!refused && (phase === 'quiet' || (mode === 'auto' && !old))) return null
  const busy = phase === 'downloading'
  const lines = news?.[locale === 'it' ? 'it' : 'en'] ?? []

  return (
    <section
      aria-label={t.updateTitle}
      data-look="page"
      className="toast-in flex flex-col gap-3 rounded-2xl border border-bord bg-panel p-4 text-[12.5px] leading-[1.45] text-ink shadow-xl"
    >
      <div role="status" className="flex flex-col gap-1">
        <h2 className="text-[14px] font-bold">{refused ? t.oldTitle : phase === 'ready' ? t.updateReady : phase === 'failed' ? t.updateFailed : t.updateTitle}</h2>
        <p className="text-muted">
          {refused ? t.oldBody : phase === 'failed' ? t.updateFailedBody : phase === 'ready' ? t.updateReadyBody : t.updateBody(version ?? '')}
        </p>
      </div>
      {phase === 'offered' && lines.length > 0 && (
        <ul className="flex max-h-40 list-disc flex-col gap-1 overflow-y-auto pl-4">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {busy ? (
        <progress aria-label={t.updateDownloading} className="h-1.5 w-full accent-[var(--accent)]" value={done ?? undefined} max={1} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn dh-primary" onClick={() => void press(phase === 'quiet' ? 'check' : 'install')}>
            {phase === 'quiet' ? t.oldLook : phase === 'failed' ? t.updateAgain : t.updateNow}
          </button>
          {!refused && (
            <button type="button" className="btn" onClick={() => void press('later')}>
              {t.updateLater}
            </button>
          )}
          {!refused && phase === 'offered' && (
            <button type="button" className="btn" onClick={() => void press('skip')}>
              {t.updateSkip}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
