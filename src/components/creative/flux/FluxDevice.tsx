import { useEffect, useState, useSyncExternalStore } from 'react'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { formatBytes } from '@/lib/media'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import type { Kept } from '@/lib/creative/modes/flux/media/library'
import { mediaOf } from '@/lib/creative/modes/flux/model/document'
import { fluxRendered } from '@/lib/creative/modes/flux/playback/rendered'
import { Action, Note, Section, Toggle } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

/** What is made in the background, and the room it all takes on this device (30.14). */

export const useWork = (editor: FluxEditor) => useSyncExternalStore(editor.media.work.subscribe, () => editor.media.work.items)

export function FluxDevice({ editor }: { editor: FluxEditor }) {
  useFlux(editor)
  const w = useFluxText().working
  const { preferences: p } = editor
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Background editor={editor} />
      <Room editor={editor} />
      <Section title={w.proxies}>
        <Toggle label={w.useProxies} on={p.proxies} onChange={(proxies) => editor.prefer({ proxies })} />
        <Toggle label={w.makeProxies} on={p.makeProxies} onChange={(makeProxies) => editor.prefer({ makeProxies })} />
        <Note>{w.useNote}</Note>
        <Toggle label={w.renderAhead} on={p.renderAhead} onChange={(renderAhead) => editor.prefer({ renderAhead })} />
        <Toggle label={w.thumbnails} on={p.thumbnails} onChange={(thumbnails) => editor.prefer({ thumbnails })} />
      </Section>
    </div>
  )
}

function Background({ editor }: { editor: FluxEditor }) {
  const w = useFluxText().working
  const items = useWork(editor)
  const { work } = editor.media
  return (
    <Section title={w.title}>
      {!items.length && <p className="text-[11px] text-muted">{w.none}</p>}
      <ul className="flex flex-col gap-1">
        {items.map((x) => {
          const going = x.state === 'waiting' || x.state === 'running'
          return (
            <li key={x.id} className="flex items-center gap-2 text-[11px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={x.name}>
                  {w.kinds[x.kind]} · {x.name}
                </span>
                <span className={x.state === 'failed' ? 'text-danger' : 'text-muted'}>
                  {w.states[x.state]}
                  {x.state === 'running' && ` ${Math.floor(x.part * 100)}%`}
                  {x.state === 'failed' && `. ${w.why[x.error as keyof typeof w.why] ?? w.why.other}`}
                </span>
                {x.state === 'running' && (
                  <span role="progressbar" aria-label={`${w.kinds[x.kind]} ${x.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(x.part * 100)} className="mt-1 block h-1 overflow-hidden rounded-full bg-panel2">
                    <span className="block h-full origin-left bg-accent" style={{ transform: `scaleX(${x.part})` }} />
                  </span>
                )}
              </span>
              {going && <Action icon="flux.delete" label={w.stop(x.name)} hideLabel onClick={() => work.cancel(x.id)} />}
            </li>
          )
        })}
      </ul>
      {items.some((x) => x.state === 'running' || x.state === 'waiting') ? <Note>{w.waits}</Note> : items.length > 0 && <Action label={w.clear} onClick={() => work.clear()} />}
    </Section>
  )
}

function Room({ editor }: { editor: FluxEditor }) {
  const text = useFluxText()
  const w = text.working
  const { media } = editor
  const [kept, setKept] = useState<(Kept & { free: number | null }) | null>(null)
  const [again, setAgain] = useState(0)
  const tree = editor.payload?.tree
  useEffect(() => {
    if (!tree) return
    let on = true
    const files = mediaOf(tree).map((m) => m.domain.file)
    const read = async () => {
      const [k, room] = await Promise.all([media.kept(files), navigator.storage?.estimate?.().catch(() => null)])
      if (on) setKept({ ...k, free: room?.quota ? room.quota - (room.usage ?? 0) : null })
    }
    void read()
    const off = media.subscribe(() => void read())
    return () => {
      on = false
      off()
    }
  }, [media, tree, again])
  if (!tree || !kept) return null
  const files = mediaOf(tree).map((m) => m.domain.file)
  const empty = async (name: string, run: () => unknown) => {
    if (!(await confirmDialog({ title: w.emptyOf(name), body: w.again, confirmLabel: text.common.delete, cancelLabel: text.common.cancel, danger: true }))) return
    await run()
    setAgain((n) => n + 1)
  }
  const row = (name: string, bytes: number, run?: () => unknown) => (
    <li className="flex min-h-7 items-center gap-2 text-[11px]">
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="text-muted tabular-nums">{formatBytes(bytes)}</span>
      {run && <Action icon="flux.delete" label={w.emptyOf(name)} hideLabel disabled={!bytes} onClick={() => void empty(name, run)} />}
    </li>
  )
  return (
    <Section title={w.room}>
      <ul>
        {row(w.files, kept.files)}
        {row(w.proxies, kept.proxies, () => media.purge(files, 'proxies'))}
        {row(w.looks, kept.looks, () => media.purge(files, 'looks'))}
        {row(w.frames, fluxRendered.bytes, () => fluxRendered.clear())}
      </ul>
      {kept.free !== null && <p className="text-[11px] text-muted">{w.free(formatBytes(kept.free))}</p>}
    </Section>
  )
}
