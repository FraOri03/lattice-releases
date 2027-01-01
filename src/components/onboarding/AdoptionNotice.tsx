import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import {
  summariseCensus,
  takeAdoption,
  type AdoptionRecord,
} from '@/lib/onboarding/guestVault'
import { IcAlert, IcCheck, IcX } from '@/components/Icons'

/**
 * What happened to the guest vault, said once, on the first screen after the
 * sign-in that decided it (23.3).
 *
 * Two outcomes, and until now neither of them was ever mentioned:
 *
 *  - **adopted.** The guest slot changed hands — the same bytes, now owned by
 *    the account. It costs one line to confirm, and the line is the difference
 *    between a local-first story somebody believes and one they have to test.
 *  - **refused.** The account already held a vault on this machine, so nothing
 *    moved. That is the honest behaviour (merging two vaults is a conflict
 *    problem nobody should guess at) and it used to be delivered as a **silent
 *    empty workspace** shown to somebody who had projects a moment earlier —
 *    the single worst thing this phase could leave in place.
 *
 * Read-and-clear: `takeAdoption` removes the record as it hands it over, so
 * this appears exactly once. A trust moment shown twice is a bug report.
 */
export function AdoptionNotice() {
  const t = useI18n()
  const [record, setRecord] = useState<AdoptionRecord | null>(null)

  useEffect(() => {
    const found = takeAdoption()
    if (!found) return
    setRecord(found)
    const summary = summariseCensus(found.census, t)
    announce(
      found.outcome === 'adopted'
        ? `${t.adoption.adoptedTitle}. ${t.adoption.adoptedBody(summary)}`
        : `${t.adoption.refusedTitle}. ${t.adoption.refusedBody}`,
    )
    // read once, on mount: the record is already gone by the second render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!record) return null
  const adopted = record.outcome === 'adopted'

  return (
    <div
      // a status rather than an alert: it is news about work that is safe,
      // and it must not interrupt whatever the user is already reading
      role="status"
      className={`anim-rise mx-auto mt-4 flex w-full max-w-5xl items-start gap-3 rounded-xl border px-4 py-3 ${
        adopted ? 'border-accent bg-panel2' : 'border-[#ffa629] bg-panel2'
      }`}
    >
      <span className={`mt-0.5 flex-none ${adopted ? 'text-accent' : 'text-warn'}`}>
        {adopted ? <IcCheck size={15} /> : <IcAlert size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-semibold">
          {adopted ? t.adoption.adoptedTitle : t.adoption.refusedTitle}
        </p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
          {adopted
            ? t.adoption.adoptedBody(summariseCensus(record.census, t))
            : t.adoption.refusedBody}
        </p>
        {/* The refusal owes a route to the data, not just an apology. */}
        {!adopted && (
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
            {t.adoption.refusedHow}
          </p>
        )}
      </div>
      <button
        className="icon-btn flex-none"
        aria-label={t.adoption.dismiss}
        onClick={() => setRecord(null)}
      >
        <IcX size={13} />
      </button>
    </div>
  )
}
