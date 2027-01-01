import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { askAdmin } from '@/lib/admin/adminClient'
import { WEIGHT_KINDS, kindOfFolder, type WeightKind } from '@/lib/ai/modelFolders'
import type { IntakeRequest, IntakeView } from '@/lib/infra/modelIntake'
import { LIBRARY_PREFIX } from '@/lib/infra/objectKeys'
import { Badge, Button, Caption, Card, Meter, SelectField } from './ui'
import { formatSize } from './format'

/**
 * Bringing a model in (41.4, #858), for an administrator looking at the whole
 * bucket: adopting a file in `library/`, importing one from Hugging Face, and
 * how each is going. The server does the work in slices and this asks for the
 * next one, so leaving the page pauses it and coming back goes on.
 */

/** After this many slices in a row that got nowhere, stop asking and say so. */
const STUCK_AFTER = 4
const BUSY_WAIT_MS = 15_000

const isOpen = (i: IntakeView) => i.state === 'reading' || i.state === 'copying'

/** A revision's name from a file's: what the registry's grammar leaves of it. */
export function suggestedId(path: string): string {
  const file = path.split('/').pop() ?? ''
  return file
    .replace(/\.safetensors$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
}

export function useIntakes(active: boolean, onDone: () => void) {
  const [intakes, setIntakes] = useState<readonly IntakeView[]>([])
  const [error, setError] = useState('')
  const [runningIds, setRunningIds] = useState<readonly string[]>([])
  const running = useRef(new Set<string>())
  const alive = useRef(true)
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  const keep = useCallback((view: IntakeView) => setIntakes((was) => [view, ...was.filter((i) => i.id !== view.id)]), [])

  const run = useCallback(
    async (id: string) => {
      if (running.current.has(id)) return
      running.current.add(id)
      setRunningIds([...running.current])
      try {
        for (let stuck = 0; alive.current && running.current.has(id); ) {
          const reply = await askAdmin<{ intake: IntakeView; busy: boolean }>({ action: 'model-intake-run', id })
          if (!alive.current) return
          if (reply.ok && reply.data.busy) {
            await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS))
            continue
          }
          if (reply.ok) {
            keep(reply.data.intake)
            if (!isOpen(reply.data.intake)) {
              if (reply.data.intake.state === 'done') done.current()
              return
            }
            stuck = reply.data.intake.detail ? stuck + 1 : 0
          } else {
            if (reply.refused) return
            setError(reply.error)
            stuck += 1
          }
          if (stuck >= STUCK_AFTER) return
        }
      } finally {
        running.current.delete(id)
        setRunningIds([...running.current])
      }
    },
    [keep],
  )

  useEffect(() => {
    if (!active) return
    alive.current = true
    const ids = running.current
    void (async () => {
      const reply = await askAdmin<{ intakes: IntakeView[] }>({ action: 'model-intakes' })
      if (!alive.current || !reply.ok) return
      const found = reply.data.intakes ?? []
      setIntakes(found)
      for (const i of found) if (isOpen(i)) void run(i.id)
    })()
    return () => {
      alive.current = false
      ids.clear()
    }
  }, [active, run])

  const started = useCallback(
    (view: IntakeView) => {
      keep(view)
      void run(view.id)
    },
    [keep, run],
  )

  const drop = useCallback(async (id: string) => {
    running.current.delete(id)
    const reply = await askAdmin({ action: 'model-intake-drop', id })
    if (!alive.current) return
    if (reply.ok) setIntakes((was) => was.filter((i) => i.id !== id))
    else if (!reply.refused) setError(reply.error)
  }, [])

  return { intakes, error, started, run, drop, runningIds }
}

export function IntakeList({ intakes, error, run, drop, runningIds }: Omit<ReturnType<typeof useIntakes>, 'started'>) {
  const c = useStorageCopy()
  const locale = useLocale()
  if (intakes.length === 0 && !error) return null
  return (
    <Card title={c.intake.running}>
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {intakes.map((i) => (
          <li key={i.id} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] leading-5 font-medium text-ink">{i.ref}</span>
              <Badge tone={i.state === 'done' ? 'success' : i.state === 'refused' ? 'warning' : 'neutral'}>{c.intake.states[i.state]}</Badge>
              <span className="flex-1" />
              {isOpen(i) && !runningIds.includes(i.id) && <Button onClick={() => void run(i.id)}>{c.intake.resume}</Button>}
              <Button onClick={() => void drop(i.id)}>{isOpen(i) ? c.intake.stop : c.intake.dismiss}</Button>
            </div>
            {isOpen(i) && (
              <Meter
                label={c.intake.states[i.state]}
                fraction={i.bytesTotal > 0 ? i.bytesDone / i.bytesTotal : 0}
                value={`${formatSize(i.bytesDone, locale)} / ${formatSize(i.bytesTotal, locale)}`}
              />
            )}
            {i.detail && <Caption>{i.detail}</Caption>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

type Form = { registryId: string; revision: string; displayName: string; link: string; licence: string; licenceUrl: string }

/** What a file is, as the registry asks: for one in `library/` when `fileKey` is given, or from a link. */
export function IntakeForm({ fileKey, onDone }: { fileKey?: string; onDone: (started: IntakeView | null) => void }) {
  const c = useStorageCopy()
  const guessed = suggestedId(fileKey ?? '')
  const [form, setForm] = useState<Form>({ registryId: guessed, revision: '1', displayName: guessed, link: '', licence: '', licenceUrl: '' })
  const [kind, setKind] = useState<WeightKind>(() => (fileKey ? kindOfFolder(fileKey.slice(LIBRARY_PREFIX.length).split('/')[0]) : null) ?? 'lora')
  const [use, setUse] = useState<IntakeRequest['licence']['commercialUse']>('forbidden')
  const [attribution, setAttribution] = useState(false)
  const [travel, setTravel] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setBusy(true)
    setError('')
    const request: IntakeRequest = {
      registryId: form.registryId,
      revision: form.revision,
      kind,
      displayName: form.displayName,
      licence: { id: form.licence, url: form.licenceUrl, commercialUse: use, attributionRequired: attribution, restrictionsTravel: travel },
    }
    const reply = await askAdmin<{ intake: IntakeView }>(
      fileKey ? { action: 'model-adopt', key: fileKey, ...request } : { action: 'model-import', link: form.link, ...request },
    )
    if (reply.ok) {
      onDone(reply.data.intake)
      return
    }
    setError(reply.refused ? c.operator.notAdmin : reply.error)
    setBusy(false)
  }

  const fields = (['link', 'displayName', 'registryId', 'revision', 'licence', 'licenceUrl'] as const).filter((f) => f !== 'link' || !fileKey)
  return (
    <form
      className="flex flex-col gap-3"
      aria-label={fileKey ? c.intake.adopt : c.intake.import}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {fields.map((field) => (
        <label key={field} className="flex flex-col gap-1 text-[12px] leading-[18px] text-muted">
          {c.intake.fields[field]}
          <input
            className="field"
            required
            type={field === 'link' || field === 'licenceUrl' ? 'url' : 'text'}
            value={form[field]}
            onChange={(e) => {
              const value = e.target.value
              // A link says what to call it, until somebody says otherwise.
              const id = field === 'link' && form.registryId === suggestedId(form.link) ? { registryId: suggestedId(value), displayName: suggestedId(value) } : {}
              setForm({ ...form, ...id, [field]: value })
            }}
          />
        </label>
      ))}
      <SelectField label={c.intake.fields.kind} value={kind} onChange={setKind} options={WEIGHT_KINDS.map((k) => ({ value: k, label: c.models.kinds[k] }))} />
      <SelectField
        label={c.intake.fields.use}
        value={use}
        onChange={setUse}
        options={(Object.keys(c.intake.uses) as (typeof use)[]).map((u) => ({ value: u, label: c.intake.uses[u] }))}
      />
      <label className="flex items-center gap-2 text-[12px] text-muted">
        <input type="checkbox" checked={attribution} onChange={() => setAttribution(!attribution)} />
        {c.intake.fields.attribution}
      </label>
      <label className="flex items-center gap-2 text-[12px] text-muted">
        <input type="checkbox" checked={travel} onChange={() => setTravel(!travel)} />
        {c.intake.fields.travel}
      </label>
      <Caption>{c.intake.note}</Caption>
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" type="submit" disabled={busy}>
          {c.intake.start}
        </Button>
        <Button onClick={() => onDone(null)}>{c.library.cancel}</Button>
      </div>
    </form>
  )
}
