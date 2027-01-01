import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { hasByokKey } from '@/lib/ai/byok'
import { FILM_MODELS, FILM_RATIOS, filmPrice, nearestRatio, PICTURE_AREAS, picturePrice, PROMPT_MOST, settledFilm, type FilmRatio } from '@/lib/ai/minimax'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { useI18n, useLocale } from '@/lib/i18n'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { putSource } from '@/lib/creative/modes/flux/editor/ops'
import { frameToSend } from '@/lib/creative/modes/flux/making/frame'
import { makingsOf, type Making } from '@/lib/creative/modes/flux/making/making'
import { useStore } from '@/store/useStore'
import { Action, FOCUS, Note, Num, Pair, Panel, Primary, Section, Select, Toggle } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

/**
 * Films and pictures made by MiniMax from words, and from frames of the film they
 * go in (30.13). On the person's own key, with its price before it is asked for.
 */

interface Draft {
  kind: 'video' | 'image'
  prompt: string
  model: string
  resolution: string
  seconds: number
  ratio: FilmRatio | null
  area: string
  sound: boolean
  first?: string
  last?: string
}
/** What was being asked for, project by project, while the page is open. */
const drafts = new Map<string, Draft>()
const NEW: Draft = { kind: 'video', prompt: '', model: 'MiniMax-H3', resolution: '768P', seconds: 5, ratio: null, area: '2K', sound: true }

const REASONS: Record<string, keyof ReturnType<typeof useFluxText>['making']['errors']> = {
  'key-rejected': 'key',
  'no-credit': 'balance',
  'content-filtered': 'content',
  'rate-limited': 'busy',
  'no-capacity': 'busy',
  'invalid-parameters': 'invalid',
  'network-lost': 'network',
  'upstream-error': 'failed',
  'too-large': 'tooLarge',
}

const nameOf = (prompt: string) => prompt.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ').slice(0, 48) || 'MiniMax'

export function FluxGeneratePanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const w = useFluxText().making
  const locale = useLocale()
  const account = useOptionalAccount()
  const openSettings = useStore((s) => s.openSettings)
  // the key is given in the settings: looked for again when they close
  useStore((s) => s.settingsSection)
  const id = useId()
  const key = editor.documentId ?? ''
  const [d, setDraft] = useState<Draft>(() => drafts.get(key) ?? NEW)
  const [framing, setFraming] = useState<'first' | 'last' | null>(null)
  const [unframed, setUnframed] = useState(false)
  const making = makingsOf(editor)
  const jobs = useSyncExternalStore((fn) => making.subscribe(fn), () => making.jobs)
  const put = (to: Partial<Draft>) => {
    // on what is there now: a frame is taken while somebody writes
    const next = settledFilm({ ...(drafts.get(key) ?? NEW), ...to })
    drafts.set(key, next)
    setDraft(next)
  }
  const s = editor.sequence?.domain
  if (!s) return null
  const film = d.kind === 'video'
  const ratio = d.ratio ?? nearestRatio(s.width, s.height)
  const framed = film && !!(d.first || d.last)
  const price = film ? filmPrice(d) : picturePrice(d)
  const money = (v: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(v)
  const model = FILM_MODELS[d.model]

  if (!account || !hasByokKey('minimax')) {
    return (
      <Panel>
        <Section title={w.title}>
          <p className="text-[12px] font-medium text-ink">{account ? w.needsKey : w.signIn}</p>
          {account && (
            <>
              <Note>{w.needsKeyBody}</Note>
              <Primary label={w.openSettings} onClick={() => openSettings('keys')} />
            </>
          )}
        </Section>
        <Jobs editor={editor} jobs={jobs} readOnly={readOnly} />
      </Panel>
    )
  }

  const takeFrame = async (which: 'first' | 'last') => {
    setFraming(which)
    const frame = await frameToSend(editor).catch(() => null)
    setFraming(null)
    setUnframed(!frame)
    if (frame) put({ [which]: frame })
  }
  const generate = async () => {
    const what = film ? w.film(model.name, d.resolution, d.seconds) : w.picture(d.area)
    if (!(await confirmDialog({ title: w.title, body: `${w.confirm(what, money(price))} ${framed ? w.sentFrames : w.sent}`, confirmLabel: w.generate }))) return
    const { prompt, model: id, resolution, seconds, sound, first, last, area } = d
    void (film ? making.film({ prompt, model: id, resolution, seconds, ratio, sound, first, last }, nameOf(prompt)) : making.picture({ prompt, area, ratio }, nameOf(prompt)))
  }

  return (
    <Panel>
      <Section title={w.title}>
        <Select<Draft['kind']> label={w.kind} value={d.kind} options={(['video', 'image'] as const).map((k) => ({ value: k, label: w.kinds[k] }))} onChange={(kind) => put({ kind })} />
        <label htmlFor={id} className="text-[11px] text-muted">
          {w.prompt}
        </label>
        <textarea id={id} rows={5} value={d.prompt} maxLength={PROMPT_MOST} placeholder={w.promptHint} onChange={(e) => put({ prompt: e.target.value })} className={`w-full resize-y rounded-md border border-bord bg-panel2 p-2 text-[12px] leading-relaxed text-ink ${FOCUS}`} />
        {film ? (
          <>
            <Select label={w.model} value={d.model} options={Object.entries(FILM_MODELS).map(([value, m]) => ({ value, label: m.name }))} onChange={(to) => put({ model: to })} />
            <Pair>
              <Select label={w.resolution} value={d.resolution} options={Object.keys(model.price).map((r) => ({ value: r, label: r }))} onChange={(resolution) => put({ resolution })} />
              <Num label={w.seconds} value={d.seconds} whole min={model.seconds[0]} max={model.seconds[1]} onCommit={(seconds) => put({ seconds })} />
            </Pair>
          </>
        ) : (
          <Select label={w.resolution} value={d.area} options={Object.keys(PICTURE_AREAS).map((a) => ({ value: a, label: a }))} onChange={(area) => put({ area })} />
        )}
        {framed ? <Select label={w.ratio} value="frame" disabled options={[{ value: 'frame', label: w.fromSource }]} onChange={() => {}} /> : <Select<FilmRatio> label={w.ratio} value={ratio} options={FILM_RATIOS.map((r) => ({ value: r, label: r }))} onChange={(to) => put({ ratio: to })} />}
        {film && <Toggle label={w.sound} on={d.sound} onChange={(sound) => put({ sound })} />}
      </Section>
      {film && (
        <Section title={w.frames}>
          <Pair>
            {(['first', 'last'] as const).map((which) => (
              <figure key={which} className="flex min-w-0 flex-col gap-1">
                <figcaption className="text-[11px] text-muted">{w[which]}</figcaption>
                {d[which] ? <img src={d[which]} alt={w[which]} className="aspect-video w-full rounded-md border border-bord bg-black object-contain" /> : <div className="aspect-video w-full rounded-md border border-dashed border-bord" />}
                {d[which] ? <Action label={w.clear} onClick={() => put({ [which]: undefined })} /> : <Action label={w.useHere} disabled={!!framing || editor.length === 0} onClick={() => void takeFrame(which)} />}
              </figure>
            ))}
          </Pair>
          {unframed && (
            <p role="alert" className="text-[11px] text-danger">
              {w.noFrame}
            </p>
          )}
        </Section>
      )}
      <Section title={w.price}>
        <p className="text-[13px] font-medium text-ink tabular-nums">{money(price)}</p>
        <Note>{w.priceNote}</Note>
        <Primary label={w.generate} disabled={!d.prompt.trim() || readOnly} onClick={() => void generate()} />
      </Section>
      <Jobs editor={editor} jobs={jobs} readOnly={readOnly} />
    </Panel>
  )
}

function Jobs({ editor, jobs, readOnly }: { editor: FluxEditor; jobs: readonly Making[]; readOnly: boolean }) {
  const w = useFluxText().making
  const { failure } = useI18n().ai
  const locale = useLocale()
  // how long it has been: minutes go by with nothing else to see
  const [now, setNow] = useState(Date.now)
  const busy = jobs.some((j) => j.state !== 'done' && j.state !== 'failed')
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [busy])
  if (!jobs.length) return null
  const making = makingsOf(editor)
  const why = (reason: string) => (REASONS[reason] ? w.errors[REASONS[reason]] : (failure as Record<string, string>)[reason] ?? w.errors.failed)
  const clock = (ms: number) => new Date(Math.max(0, ms)).toISOString().slice(14, 19)
  return (
    <Section title={w.jobs}>
      <ul className="flex flex-col gap-2">
        {jobs.map((j) => (
          <li key={j.id} className="flex flex-col gap-1 rounded-md border border-bord p-2">
            <span className="truncate font-medium text-ink" title={j.name}>
              {j.name}
            </span>
            <span role="status" className={`text-[11px] ${j.state === 'failed' ? 'text-danger' : 'text-muted'}`}>
              {j.state === 'failed' ? why(j.reason ?? '') : w.states[j.state]}
              {j.state !== 'failed' && j.state !== 'done' && <span aria-hidden> · {clock(now - j.at)}</span>}
            </span>
            <div className="flex flex-wrap gap-1">
              {j.state === 'done' && !readOnly && <Action icon="flux.overwrite" label={w.insert} onClick={() => putSource(editor, { kind: 'media', mediaId: j.mediaId! }, 'overwrite', { at: editor.frame })} />}
              {j.state === 'failed' && j.taskId && <Action label={w.again} onClick={() => making.retry(j.id)} />}
              {(j.state === 'done' || j.state === 'failed') && <Action label={w.dismiss} onClick={() => making.dismiss(j.id)} />}
            </div>
            <span className="sr-only">{new Date(j.at).toLocaleString(locale)}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}
