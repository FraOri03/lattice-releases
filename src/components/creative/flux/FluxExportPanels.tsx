import { useEffect, useState, useSyncExternalStore } from 'react'
import { downloadBlob, downloadText } from '@/lib/download'
import { formatBytes } from '@/lib/media'
import { TARGET_NAMES, type TargetName } from '@/lib/creative/modes/flux/audio/loudness'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { captionsOf } from '@/lib/creative/modes/flux/model/captions'
import { mediaIn } from '@/lib/creative/modes/flux/model/evaluate'
import { fpsOf, framesToSeconds, rateLabel, RATES, sameRate } from '@/lib/creative/modes/flux/model/time'
import { codecsFor, estimate, FORMAT_NAMES, FORMATS, hasPicture, hasSound, KEY_EVERY, PRESET_NAMES, presetOf, settingsFor, settled, videoRateFor, type FormatName, type OutputSettings, type PresetName } from '@/lib/creative/modes/flux/output/formats'
import { fluxFilms, type QueuedFilm } from '@/lib/creative/modes/flux/output/queue'
import { rangeOf } from '@/lib/creative/modes/flux/output/render'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { FluxDevice } from './FluxDevice'
import { Action, Note, Nothing, Num, Pair, Panel, Primary, Section, Select, Toggle, Words } from './fluxFields'
import { useFlux, useFluxText, useNumbers, useTimes } from './useFlux'

/** What a film is made into, and the films being made (30.13). */

/** How each sequence was last exported, for as long as the page is open. */
const chosen = new Map<string, { settings: OutputSettings; name: string }>()
const cleaned = (name: string) => name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim() || 'export'

type SavePicker = (o: { suggestedName: string }) => Promise<FileSystemFileHandle>
const picker = (): SavePicker | null => (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker ?? null

/** Those exported at once are saved when they are ready; the ones of the queue wait for a hand. */
const atOnce = new Set<string>()
function save(job: QueuedFilm): void {
  if (job.blob) downloadBlob(job.name, job.blob)
  if (job.srt) downloadText(job.name.replace(/\.[^.]+$/, '.srt'), job.srt, 'application/x-subrip')
}
fluxFilms.onDone = (job) => {
  if (atOnce.delete(job.id)) save(job)
}

const useFilms = () => useSyncExternalStore((fn) => fluxFilms.subscribe(fn), () => fluxFilms.jobs)

/** Settings of the sequence that is open, as they were left. */
function useSettings(editor: FluxEditor) {
  const [, again] = useState(0)
  const s = editor.sequence
  if (!s) return null
  const key = `${editor.documentId}/${s.id}`
  const { settings, name } = chosen.get(key) ?? { settings: settingsFor('sequence', s.domain), name: cleaned(s.name) }
  const put = (to: Partial<OutputSettings>, called = name) => {
    chosen.set(key, { settings: { ...settings, ...to }, name: called })
    again((n) => n + 1)
  }
  return { s, settings, name, put }
}

type Codecs = Awaited<ReturnType<typeof codecsFor>>

/** What this browser would write it with: null when it cannot, undefined while it is asked. */
function useCodecs(o: OutputSettings | undefined): Codecs | undefined {
  const key = o ? JSON.stringify([o.format, o.width, o.height, o.rate, o.videoRate, o.audioRate, o.picture, o.sound]) : ''
  const [known, setKnown] = useState<{ key: string; codecs: Codecs } | null>(null)
  useEffect(() => {
    if (!o) return
    let on = true
    void codecsFor(o)
      .catch(() => null)
      .then((c) => on && setKnown({ key, codecs: c }))
    return () => void (on = false)
    // the key is what they come to
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return known?.key === key ? known.codecs : undefined
}

/** The film is asked for with the files it takes, so that the project may be closed meanwhile. */
function enqueue(editor: FluxEditor, settings: OutputSettings, name: string, file: FileSystemFileHandle | null = null, first = false): string | null {
  const [tree, sequence] = [editor.payload?.tree, editor.sequence]
  if (!tree || !sequence) return null
  const files = new Map([...mediaIn(tree, sequence.id)].flatMap((id) => {
    const o = tree.objects[id]
    const hash = o && 'file' in o.domain ? (o.domain as { file: { hash: string } }).file.hash : null
    const blob = hash ? editor.media.file(hash) : null
    return hash && blob ? [[hash, blob] as const] : []
  }))
  return fluxFilms.add({ tree, sequence, settings, name: `${cleaned(name)}.${FORMATS[settings.format].extension}`, media: { file: (hash) => files.get(hash) ?? null }, file }, first)
}

export function FluxExportPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.output
  const times = useTimes(editor)
  const [direct, setDirect] = useState(false)
  const now = useSettings(editor)
  const number = useNumbers()
  const codecs = useCodecs(now?.settings)
  const ok = codecs === undefined ? null : !!codecs
  if (!now || !editor.payload) return null
  const { s, settings: o, name, put } = now
  const tree = editor.payload.tree
  const real = settled(o)
  const [picture, sound] = [hasPicture(o.format), hasSound(o.format)]
  const range = rangeOf(tree, s, o.marked)
  const seconds = framesToSeconds(range.to - range.from, s.domain.rate)
  const captions = captionsOf(tree, s.id).length > 0
  const used = mediaIn(tree, s.id)
  const missing = editor.offline().filter((m) => used.has(m.id)).length
  const preset = presetOf(o, s.domain)
  const none = editor.length === 0
  const ready = !none && !missing && ok === true && !(picture && !o.picture && !(sound && o.sound))
  const resize = (to: Partial<OutputSettings>) => {
    const next = { ...o, ...to }
    put({ ...to, videoRate: videoRateFor(next.format, next.width, next.height, next.rate) })
  }
  const exportNow = async () => {
    const pick = direct && FORMATS[o.format].container ? picker() : null
    let file: FileSystemFileHandle | null = null
    if (pick) {
      // the person thought better of it: nothing is begun
      file = await pick({ suggestedName: `${cleaned(name)}.${FORMATS[o.format].extension}` }).catch(() => null)
      if (!file) return
    }
    const id = enqueue(editor, o, name, file, true)
    if (!id) return
    atOnce.add(id)
    fluxFilms.start()
    requestPanel({ panelId: 'flux.queue' })
  }
  return (
    <Panel>
      <Section title={w.settings}>
        <Select<FormatName>
          label={w.settings}
          value={o.format}
          options={FORMAT_NAMES.map((f) => ({ value: f, label: w.formats[f] }))}
          onChange={(format) => resize({ format, ...(hasPicture(format) && !hasPicture(o.format) ? { picture: true } : {}) })}
        />
        <Select<PresetName | 'custom'>
          label={w.preset}
          value={preset ?? 'custom'}
          options={[...PRESET_NAMES.map((p) => ({ value: p, label: w.presets[p] })), ...(preset ? [] : [{ value: 'custom' as const, label: w.custom }])]}
          onChange={(p) => p !== 'custom' && put(settingsFor(p, s.domain, o))}
        />
        {picture && (
          <>
            <Pair>
              <Num label={w.width} value={real.width} whole min={16} max={7680} step={2} suffix="px" onCommit={(width) => resize({ width })} />
              <Num label={w.height} value={real.height} whole min={16} max={7680} step={2} suffix="px" onCommit={(height) => resize({ height })} />
            </Pair>
            <Pair>
              <Select label={w.rate} value={rateLabel(real.rate)} options={[...RATES, ...(RATES.some((r) => sameRate(r, real.rate)) ? [] : [real.rate])].filter((r) => o.format !== 'gif' || fpsOf(r) <= 25).map((r) => ({ value: rateLabel(r), label: rateLabel(r) }))} onChange={(l) => resize({ rate: RATES.find((r) => rateLabel(r) === l) ?? o.rate })} />
              {FORMATS[o.format].video && <Num label={w.quality} value={o.videoRate} whole min={100} max={200000} step={500} suffix={w.kbps} onCommit={(videoRate) => put({ videoRate })} />}
            </Pair>
            {Math.abs(real.width / real.height - s.domain.width / s.domain.height) > 0.01 && <Select label={w.fit} value={o.fit} options={(['contain', 'cover'] as const).map((f) => ({ value: f, label: w.fits[f] }))} onChange={(fit) => put({ fit })} />}
          </>
        )}
        {FORMATS[o.format].video && (
          <>
            <Select label={w.keyEvery} value={String(o.keyEvery)} options={KEY_EVERY.map((k) => ({ value: String(k), label: w.everySeconds(number(k)) }))} onChange={(k) => put({ keyEvery: Number(k) })} />
            <Toggle label={w.hardware} on={o.hardware} onChange={(hardware) => put({ hardware })} />
            <Toggle label={w.picture} on={o.picture} onChange={(on) => put({ picture: on })} />
            <Toggle label={w.sound} on={o.sound} onChange={(on) => put({ sound: on })} />
          </>
        )}
        {sound && (!picture || o.sound) && (
          <Pair>
            {o.format !== 'wav' && o.format !== 'flac' && <Select label={w.soundRate} value={String(o.audioRate)} options={['96', '128', '192', '256', '320'].map((v) => ({ value: v, label: `${v} ${w.kbps}` }))} onChange={(v) => put({ audioRate: Number(v) })} />}
            <Select<TargetName | '-'> label={w.loudness} value={o.loudness ?? '-'} options={[{ value: '-', label: w.asIs }, ...TARGET_NAMES.map((t) => ({ value: t, label: text.mixer.targets[t] }))]} onChange={(t) => put({ loudness: t === '-' ? null : t })} />
          </Pair>
        )}
        <Select label={w.range} value={o.marked ? 'marked' : 'all'} options={(['all', 'marked'] as const).map((r) => ({ value: r, label: w.ranges[r] }))} onChange={(r) => put({ marked: r === 'marked' })} />
        {captions && picture && <Toggle label={w.burn} on={o.burn} onChange={(burn) => put({ burn })} />}
        {captions && <Toggle label={w.captions} on={o.srt} onChange={(srt) => put({ srt })} />}
      </Section>
      <Section title={w.where}>
        <Words label={w.name} value={name} onCommit={(called) => put({}, cleaned(called))} />
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-muted">
          <dt>{w.lasts}</dt>
          <dd className="text-right text-ink tabular-nums">{times.lasts(range.to - range.from)}</dd>
          <dt>{w.weight}</dt>
          <dd className="text-right text-ink tabular-nums">{formatBytes(estimate(real, seconds))}</dd>
        </dl>
        <p role="status" className={`text-[11px] leading-relaxed ${none || missing || ok === false ? 'text-danger' : 'text-muted'}`}>
          {none ? w.empty : missing ? w.offline(missing) : ok === null ? w.checking : ok ? w.supported : w.unsupported}
        </p>
        {codecs?.audio === 'opus' && FORMATS[o.format].audio?.[0] === 'aac' && <Note>{w.opus}</Note>}
        {picker() && FORMATS[o.format].container && (
          <>
            <Toggle label={w.disk} on={direct} onChange={setDirect} />
            <Note>{w.diskNote}</Note>
          </>
        )}
        <Pair>
          <Action icon="flux.panel.queue" label={w.add} disabled={!ready} onClick={() => enqueue(editor, o, name) && requestPanel({ panelId: 'flux.queue' })} />
          <Primary label={w.now} disabled={!ready} onClick={() => void exportNow()} />
        </Pair>
        {readOnly || !hostOf(editor) ? null : <Note>{text.output.noJobsBody}</Note>}
      </Section>
    </Panel>
  )
}

export function FluxQueuePanel({ editor }: { editor: FluxEditor }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.output
  const jobs = useFilms()
  const now = useSettings(editor)
  const number = useNumbers()
  const waiting = jobs.some((j) => j.state === 'waiting')
  const { working, paused } = fluxFilms
  // a film half made goes with the page
  useEffect(() => {
    if (!working) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [working])
  const left = (j: QueuedFilm) => (j.left === null ? '' : w.minutes(Math.floor(j.left / 60), Math.round(j.left % 60)))
  return (
    <div className="flex h-full min-w-0 gap-3 p-2 text-[12px] text-ink">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-none flex-wrap items-center gap-1">
        {paused ? <Primary label={w.resume} onClick={() => fluxFilms.resume()} /> : working ? <Action label={w.pause} onClick={() => fluxFilms.pause()} /> : <Primary label={w.start} disabled={!waiting} onClick={() => fluxFilms.start()} />}
        <Action icon="flux.panel.export" label={w.addSequence} disabled={!now || editor.length === 0} onClick={() => now && void enqueue(editor, now.settings, now.name)} />
      </div>
      {jobs.length === 0 ? (
        <Nothing title={w.noJobs} body={w.noJobsBody} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead className="sticky top-0 bg-panel text-[10px] tracking-wide text-muted">
              <tr>
                {(['output', 'preset', 'lasts', 'size', 'state', 'actions'] as const).map((c) => (
                  <th key={c} scope="col" className="px-2 py-1 font-medium">
                    {w.columns[c]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const busy = j.state === 'running' || j.state === 'paused'
                const done = j.state === 'done'
                const wrong = done && j.missed.length + (j.faults?.length ?? 0) > 0
                return (
                  <tr key={j.id} className="border-t border-bord">
                    <td className="max-w-60 truncate px-2 py-1 font-medium" title={j.name}>
                      {j.name}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap text-muted">
                      {w.formats[j.settings.format]}
                      {hasPicture(j.settings.format) && ` ${j.settings.width}×${j.settings.height}`}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap text-muted tabular-nums">{w.minutes(Math.floor(j.seconds / 60), Math.round(j.seconds % 60))}</td>
                    <td className="px-2 py-1 whitespace-nowrap text-muted tabular-nums">{j.state === 'done' ? formatBytes(j.bytes) : `≈ ${formatBytes(estimate(settled(j.settings), j.seconds))}`}</td>
                    <td className="w-48 px-2 py-1">
                      <span className={j.state === 'failed' || wrong ? 'text-danger' : done ? 'text-ink' : 'text-muted'} title={j.state === 'failed' ? `${w.copyError} ${j.error === 'unsupported' ? w.unsupported : j.error}` : undefined}>
                        {w.states[j.state]}
                        {busy && ` ${w.progress(Math.floor(j.part * 100), left(j))}`}
                      </span>
                      {done && (
                        <span className="block text-[11px] leading-snug text-muted">
                          {j.took > 0 && `${w.speed(number(j.seconds / (j.took / 1000)))} `}
                          {wrong ? [...(j.faults ?? []).map((f) => w.faults[f]), ...j.missed.map((m) => w.missed[m])].join(' ') : j.faults && w.checked}
                        </span>
                      )}
                      {busy && (
                        <span role="progressbar" aria-label={j.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(j.part * 100)} className="mt-1 block h-1 overflow-hidden rounded-full bg-panel2">
                          <span className="block h-full origin-left bg-accent" style={{ transform: `scaleX(${j.part})` }} />
                        </span>
                      )}
                    </td>
                    <td className="px-1 py-0.5">
                      <span className="flex gap-1">
                        {(busy || j.state === 'waiting') && <Action label={w.cancel} onClick={() => fluxFilms.cancel(j.id)} />}
                        {j.state === 'done' && (j.blob || j.srt) && <Action label={w.download} onClick={() => save(j)} />}
                        {(j.state === 'failed' || j.state === 'cancelled') && <Action label={w.again} onClick={() => fluxFilms.again(j.id)} />}
                        {!busy && <Action label={w.remove} onClick={() => fluxFilms.remove(j.id)} />}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
      <aside className="w-64 flex-none overflow-auto border-l border-bord pl-3">
        <FluxDevice editor={editor} />
      </aside>
    </div>
  )
}
