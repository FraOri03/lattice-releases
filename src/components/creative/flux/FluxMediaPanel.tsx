import { useMemo, useState, type ReactNode } from 'react'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { deleteItems, moveToBin, newBin, putFromMonitor, putSource, renameObject, sequenceFrom, sourceMarks, usesOfAll } from '@/lib/creative/modes/flux/editor/ops'
import { sequenceLength, sequencesOf, sourceOf, usesOf } from '@/lib/creative/modes/flux/model/document'
import { formatTime, rateLabel, secondsToFrame } from '@/lib/creative/modes/flux/model/time'
import { isBin, isMedia, isSequence, isTwin, type BinObject, type ClipSource, type FluxObject, type MediaObject, type SequenceObject, type TwinObject } from '@/lib/creative/modes/flux/model/types'
import { canHaveProxy } from '@/lib/creative/modes/flux/media/derived'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { carries } from './fluxDrag'
import { useWork } from './FluxDevice'
import { BringIn } from './FluxTwins'
import { Action, FOCUS, Heading, Nothing, Panel, Primary, Section } from './fluxFields'
import { useFlux, useFluxText, useTimes } from './useFlux'

/** What the project has: its media, its sequences, and the bins they are sorted in (30.1). */

type Item = MediaObject | SequenceObject | TwinObject
type Filter = 'all' | 'video' | 'audio'

const sourceFor = (o: Item): ClipSource => (isMedia(o) ? { kind: 'media', mediaId: o.id } : isTwin(o) ? { kind: 'twin', twinId: o.id, layers: null } : { kind: 'sequence', sequenceId: o.id })

export function FluxMediaPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.media
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const tree = editor.payload?.tree
  const offline = new Set(editor.offline().map((m) => m.id))
  const wanted = search.trim().toLocaleLowerCase()
  const items = useMemo(() => {
    const all = Object.values(tree?.objects ?? {}).filter((o): o is Item => isMedia(o) || isSequence(o) || isTwin(o))
    return all
      .filter((o) => !wanted || o.name.toLocaleLowerCase().includes(wanted))
      .filter((o) => filter === 'all' || (isMedia(o) ? (filter === 'audio' ? o.domain.kind === 'audio' : o.domain.kind !== 'audio') : filter === 'video'))
      .sort((a, b) => (a.order < b.order ? -1 : 1))
  }, [tree, wanted, filter])
  if (!tree) return null
  const bins = Object.values(tree.objects).filter(isBin).sort((a, b) => (a.order < b.order ? -1 : 1))
  const groups: { bin: BinObject | null; items: Item[] }[] = [{ bin: null, items: items.filter((o) => !isBin(tree.objects[o.parentId ?? ''])) }, ...bins.map((bin) => ({ bin, items: items.filter((o) => o.parentId === bin.id) }))]
  const bare = !Object.values(tree.objects).some((o) => isMedia(o) || isTwin(o))
  return (
    <div
      className="flex min-h-full flex-col"
      onDragOver={(e) => {
        if (readOnly || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(e) => {
        if (readOnly || !e.dataTransfer.files.length) return
        e.preventDefault()
        void hostOf(editor)?.takeFiles([...e.dataTransfer.files])
      }}
    >
      <Panel>
        <input type="search" value={search} placeholder={w.search} aria-label={w.search} onChange={(e) => setSearch(e.currentTarget.value)} className={`h-8 w-full rounded-md border border-bord bg-panel2 px-2 text-[12px] outline-none placeholder:text-muted ${FOCUS}`} />
        <div role="group" aria-label={w.filter} className="flex gap-1">
          {(['all', 'video', 'audio'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`h-7 cursor-pointer rounded-md border px-2.5 text-[11px] ${filter === f ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink'} ${FOCUS}`}>
              {w.filters[f]}
            </button>
          ))}
        </div>
        {bare && !wanted && filter === 'all' && <Nothing title={w.empty} body={w.emptyBody} />}
        {!items.length && (wanted || filter !== 'all') && <p className="py-6 text-center text-muted">{w.noMatch}</p>}
        {groups.map(({ bin, items: inside }) =>
          bin || inside.length ? (
            <section key={bin?.id ?? 'root'} aria-label={bin?.name ?? w.root} className="flex flex-col">
              {bin && (
                <BinRow
                  editor={editor}
                  bin={bin}
                  count={inside.length}
                  open={!closed.has(bin.id)}
                  readOnly={readOnly}
                  onToggle={() => {
                    const next = new Set(closed)
                    if (!next.delete(bin.id)) next.add(bin.id)
                    setClosed(next)
                  }}
                />
              )}
              {(!bin || !closed.has(bin.id) || !!wanted) && <ul>{inside.map((o) => (isMedia(o) && offline.has(o.id) ? <OfflineRow key={o.id} editor={editor} media={o} readOnly={readOnly} /> : <ItemRow key={o.id} editor={editor} item={o} bins={bins} readOnly={readOnly} />))}</ul>}
            </section>
          ) : null,
        )}
        <BringIn editor={editor} readOnly={readOnly} />
      </Panel>
      <footer className="sticky bottom-0 mt-auto flex items-center justify-between gap-2 border-t border-bord bg-panel px-1 py-2">
        <Primary icon="flux.import" label={w.import} disabled={readOnly || !!editor.importing} onClick={() => hostOf(editor)?.pickFiles()} />
        <span className="flex items-center gap-1 text-[11px] text-muted">
          <Working editor={editor} />
          <Action icon="flux.bin" label={w.newBin} hideLabel disabled={readOnly} onClick={() => void newBin(editor)} />
          {w.count(items.length)}
        </span>
      </footer>
    </div>
  )
}

/** Something is being made: how much, and where to look at it. */
function Working({ editor }: { editor: FluxEditor }) {
  const w = useFluxText().working
  const items = useWork(editor).filter((x) => x.state === 'waiting' || x.state === 'running')
  return items.length ? <Action label={w.under(items.length)} onClick={() => requestPanel({ panelId: 'flux.queue' })} /> : null
}

function useFacts() {
  const text = useFluxText()
  return (editor: FluxEditor, o: Item): { size: string; length: string } => {
    const s = editor.sequence?.domain
    const { timeFormat } = editor.preferences
    if (isSequence(o)) {
      const d = o.domain
      return { size: `${d.width} × ${d.height} · ${rateLabel(d.rate)} ${text.time.fps}`, length: formatTime(sequenceLength(editor.payload!.tree, o.id), d.rate, d.dropFrame, timeFormat) }
    }
    if (isTwin(o)) {
      const { width, height, vector, documentKind } = o.domain
      return { size: `${Math.round(width)} × ${Math.round(height)} · ${vector ? text.twins.vector : text.twins.bitmap}`, length: editor.staleTwins.has(o.id) ? text.twins.stale : text.twins.linked(text.twins.kinds[documentKind] ?? documentKind) }
    }
    const { file, kind } = o.domain
    const r = file.video?.rate ?? s?.rate
    const lasts = kind === 'image' ? text.media.still : r ? formatTime(secondsToFrame(file.durationUs / 1e6, r), r, false, timeFormat) : ''
    const size = file.video ? [`${file.video.width} × ${file.video.height}`, ...(file.video.rate && kind === 'video' ? [`${rateLabel(file.video.rate)} ${text.time.fps}`] : [])].join(' · ') : file.audio ? `${text.media.channels(file.audio.channels)} · ${file.audio.sampleRate / 1000} kHz` : ''
    const codec = (kind === 'audio' ? file.audio?.codec : file.video?.codec) ?? file.format
    return { size, length: [lasts, kind === 'image' ? file.format : codec?.toUpperCase(), ...(kind === 'video' && !file.audio ? [text.media.silent] : []), ...(file.converted ? [text.media.converted] : []), ...(editor.media.proxyOf(file.hash) ? [text.working.hasProxy] : [])].filter(Boolean).join(' · ') }
  }
}

function useItemMenu(editor: FluxEditor, item: FluxObject, readOnly: boolean, rename: () => void, bins: readonly BinObject[] = []): MenuEntry[] {
  const text = useFluxText()
  const w = text.media
  const remove = async () => {
    const ids = editor.chosen.has(item.id) ? [...editor.chosen] : [item.id]
    const uses = usesOfAll(editor, ids).length
    if (uses && !(await confirmDialog({ title: w.deleteTitle(ids.length), body: w.deleteUsed(uses), confirmLabel: text.common.delete, cancelLabel: text.common.cancel, danger: true }))) return
    deleteItems(editor, ids)
  }
  const ids = () => (editor.chosen.has(item.id) ? [...editor.chosen] : [item.id])
  const source = isMedia(item) || isSequence(item) || isTwin(item) ? sourceFor(item) : null
  return [
    ...(source
      ? [
          { id: 'open', label: w.open, onSelect: () => editor.openSource(source) },
          { id: 'insert', label: text.sequences.insert, disabled: readOnly, onSelect: () => void putSource(editor, source, 'insert') },
          { id: 'overwrite', label: text.sequences.overwrite, disabled: readOnly, onSelect: () => void putSource(editor, source, 'overwrite') },
          { id: 'from', label: w.sequenceFrom, disabled: readOnly, onSelect: () => void sequenceFrom(editor, source) },
          { id: 'rule', separator: true as const },
          { id: 'move', label: w.moveTo, disabled: readOnly || !bins.length, submenu: [{ id: 'root', label: w.root, onSelect: () => void moveToBin(editor, ids(), null) }, ...bins.map((b) => ({ id: b.id, label: b.name, onSelect: () => void moveToBin(editor, ids(), b.id) }))] },
        ]
      : []),
    { id: 'rename', label: text.common.rename, disabled: readOnly, onSelect: rename },
    ...(isMedia(item) ? [{ id: 'relink', label: text.commands.relink, onSelect: () => hostOf(editor)?.pickFiles(item.id) }] : []),
    ...(isMedia(item) && canHaveProxy(item.domain.file) ? [editor.media.proxyOf(item.domain.file.hash) ? { id: 'proxy', label: text.working.dropProxy, onSelect: () => void editor.media.purge([item.domain.file], 'proxies') } : { id: 'proxy', label: text.working.makeProxy, disabled: !editor.media.file(item.domain.file.hash), onSelect: () => void editor.media.makeProxy(item.domain.file, item.name) }] : []),
    { id: 'rule2', separator: true as const },
    { id: 'delete', label: text.common.delete, disabled: readOnly, onSelect: () => void remove() },
  ]
}

function Renaming({ value, label, onDone }: { value: string; label: string; onDone: (name: string | null) => void }) {
  return (
    <input
      autoFocus
      defaultValue={value}
      aria-label={label}
      className="h-6 w-full min-w-0 rounded border border-accent bg-bg px-1 text-[12px] outline-none"
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') onDone(null)
      }}
    />
  )
}

function Row({ editor, item, menu, children, onOpen, className }: { editor: FluxEditor; item: Item; menu: ReturnType<typeof useMenu>; children: ReactNode; onOpen: () => void; className: string }) {
  const chosen = editor.chosen.has(item.id)
  return (
    <li {...carries(sourceFor(item), true)} className={`flex cursor-default items-center gap-3 rounded-md px-2 ${chosen ? 'bg-panel2' : 'hover:bg-panel2'} ${className}`} onContextMenu={menu.onContextMenu} onDoubleClick={onOpen}>
      <button
        type="button"
        aria-pressed={chosen}
        className={`flex min-w-0 flex-1 cursor-default items-center gap-3 rounded text-left ${FOCUS}`}
        onClick={(e) => {
          const next = new Set(e.ctrlKey || e.metaKey ? editor.chosen : [])
          if (!next.delete(item.id)) next.add(item.id)
          editor.choose(next)
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), onOpen())}
      >
        {children}
      </button>
    </li>
  )
}

function ItemRow({ editor, item, bins, readOnly }: { editor: FluxEditor; item: Item; bins: readonly BinObject[]; readOnly: boolean }) {
  const text = useFluxText()
  const facts = useFacts()(editor, item)
  const menu = useMenu()
  const [naming, setNaming] = useState(false)
  const entries = useItemMenu(editor, item, readOnly, () => setNaming(true), bins)
  const uses = usesOf(editor.payload!.tree, item.id).length
  return (
    <>
      <Row editor={editor} item={item} menu={menu} className="h-[72px]" onOpen={() => editor.openSource(sourceFor(item))}>
        <Thumb editor={editor} item={item} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {naming ? <Renaming value={item.name} label={text.common.rename} onDone={(name) => (setNaming(false), name && renameObject(editor, item.id, name))} /> : <span className="truncate text-[12px]" title={item.name}>{item.name}</span>}
          <span className="truncate text-[10px] text-muted">{facts.size}</span>
          <span className="truncate text-[10px] text-muted" title={uses ? text.media.used(uses) : text.media.unused}>
            {facts.length}
          </span>
        </span>
      </Row>
      <ContextMenu menu={menu} entries={entries} label={item.name} />
    </>
  )
}

function Thumb({ editor, item }: { editor: FluxEditor; item: Item }) {
  const poster = isMedia(item) ? editor.media.poster(item.domain.file) : null
  return (
    <span aria-hidden className="flex h-[60px] w-[90px] flex-none items-center justify-center overflow-hidden rounded bg-bg text-muted">
      {poster ? <img src={poster} alt="" draggable={false} className="h-full w-full object-cover" /> : <CreativeIcon id={isSequence(item) ? 'flux.sequence' : isTwin(item) ? (item.domain.vector ? 'flux.path' : 'flux.mask') : isMedia(item) && item.domain.kind === 'audio' ? 'flux.sound' : 'flux.clip'} size={20} />}
    </span>
  )
}

function OfflineRow({ editor, media, readOnly }: { editor: FluxEditor; media: MediaObject; readOnly: boolean }) {
  const text = useFluxText()
  const menu = useMenu()
  const [naming, setNaming] = useState(false)
  const entries = useItemMenu(editor, media, readOnly, () => setNaming(true))
  return (
    <li className="flex h-[34px] items-center gap-2 rounded-md px-2 text-muted hover:bg-panel2" onContextMenu={menu.onContextMenu}>
      {naming ? (
        <Renaming value={media.name} label={text.common.rename} onDone={(name) => (setNaming(false), name && renameObject(editor, media.id, name))} />
      ) : (
        <span className="min-w-0 flex-1 truncate" title={media.name}>
          {text.media.offline(media.name)}
        </span>
      )}
      <Action icon="flux.import" label={text.media.relink} onClick={() => hostOf(editor)?.pickFiles(media.id)} />
      <ContextMenu menu={menu} entries={entries} label={media.name} />
    </li>
  )
}

function BinRow({ editor, bin, count, open, readOnly, onToggle }: { editor: FluxEditor; bin: BinObject; count: number; open: boolean; readOnly: boolean; onToggle: () => void }) {
  const text = useFluxText()
  const menu = useMenu()
  const [naming, setNaming] = useState(false)
  const entries = useItemMenu(editor, bin, readOnly, () => setNaming(true))
  return (
    <div className="flex h-8 items-center gap-2" onContextMenu={menu.onContextMenu}>
      {naming ? (
        <Renaming value={bin.name} label={text.common.rename} onDone={(name) => (setNaming(false), name && renameObject(editor, bin.id, name))} />
      ) : (
        <button type="button" aria-expanded={open} onClick={onToggle} className={`flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded text-left ${FOCUS}`}>
          <CreativeIcon id="ui.next" size={12} className={`flex-none text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
          <CreativeIcon id="flux.bin" size={14} className="flex-none text-muted" />
          <span className="truncate">{text.sequences.binOf(bin.name, count)}</span>
        </button>
      )}
      <ContextMenu menu={menu} entries={entries} label={bin.name} />
    </div>
  )
}

/* --------------------------- sequences and sources --------------------------- */

export function FluxSequencesPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.sequences
  const [closed, setClosed] = useState<ReadonlySet<string> | null>(null)
  const tree = editor.payload?.tree
  if (!tree) return null
  const bins = Object.values(tree.objects).filter(isBin).sort((a, b) => (a.order < b.order ? -1 : 1))
  // closed to begin with: their contents are the other panel's
  const shut = closed ?? new Set(bins.map((b) => b.id))
  const offline = new Set(editor.offline().map((m) => m.id))
  return (
    <Panel>
      <Section title={w.title}>
        <ul>
          {sequencesOf(tree).map((s) => (
            <SequenceRow key={s.id} editor={editor} sequence={s} bins={bins} readOnly={readOnly} />
          ))}
        </ul>
        <Action
          icon="flux.add"
          label={w.newSequence}
          disabled={readOnly}
          onClick={() => {
            editor.dialog = { kind: 'sequence', id: null }
            editor.touch()
          }}
        />
      </Section>
      <Section title={w.bins}>
        {!bins.length && <p className="text-[11px] text-muted">{w.noBins}</p>}
        {bins.map((bin) => {
          const inside = Object.values(tree.objects).filter((o): o is Item => o.parentId === bin.id && (isMedia(o) || isSequence(o) || isTwin(o)))
          return (
            <div key={bin.id}>
              <BinRow
                editor={editor}
                bin={bin}
                count={inside.length}
                open={!shut.has(bin.id)}
                readOnly={readOnly}
                onToggle={() => {
                  const next = new Set(shut)
                  if (!next.delete(bin.id)) next.add(bin.id)
                  setClosed(next)
                }}
              />
              {!shut.has(bin.id) && <ul className="pl-2">{inside.map((o) => (isMedia(o) && offline.has(o.id) ? <OfflineRow key={o.id} editor={editor} media={o} readOnly={readOnly} /> : <ItemRow key={o.id} editor={editor} item={o} bins={bins} readOnly={readOnly} />))}</ul>}
            </div>
          )
        })}
      </Section>
      <Selection editor={editor} readOnly={readOnly} />
    </Panel>
  )
}

function SequenceRow({ editor, sequence, bins, readOnly }: { editor: FluxEditor; sequence: SequenceObject; bins: readonly BinObject[]; readOnly: boolean }) {
  const text = useFluxText()
  const menu = useMenu()
  const [naming, setNaming] = useState(false)
  const own = useItemMenu(editor, sequence, readOnly, () => setNaming(true), bins)
  const settings: MenuEntry = {
    id: 'settings',
    label: text.commands.sequenceSettings,
    disabled: readOnly,
    onSelect: () => {
      editor.dialog = { kind: 'sequence', id: sequence.id }
      editor.touch()
    },
  }
  const open = editor.sequenceId === sequence.id
  const d = sequence.domain
  return (
    <li {...carries({ kind: 'sequence', sequenceId: sequence.id }, true)} onContextMenu={menu.onContextMenu}>
      {naming ? (
        <Renaming value={sequence.name} label={text.common.rename} onDone={(name) => (setNaming(false), name && renameObject(editor, sequence.id, name))} />
      ) : (
        <button type="button" aria-current={open || undefined} onClick={() => editor.openSequence(sequence.id)} className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left ${open ? 'bg-panel2' : 'hover:bg-panel2'} ${FOCUS}`}>
          <CreativeIcon id="flux.sequence" size={14} className={`flex-none ${open ? 'text-accent' : 'text-muted'}`} />
          <span className="min-w-0 flex-1 truncate">{sequence.name}</span>
          <span className="text-[10px] text-muted tabular-nums">{formatTime(sequenceLength(editor.payload!.tree, sequence.id), d.rate, d.dropFrame, editor.preferences.timeFormat)}</span>
        </button>
      )}
      <ContextMenu menu={menu} entries={[settings, ...own]} label={sequence.name} />
    </li>
  )
}

/** What the source monitor holds, or what is chosen: ready to go in. */
function Selection({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  const text = useFluxText()
  const w = text.sequences
  const facts = useFacts()
  const times = useTimes(editor)
  const tree = editor.payload!.tree
  const [only] = editor.chosen
  const picked = only ? tree.objects[only] : undefined
  const o = editor.source ? sourceOf(tree, editor.source.of) : isMedia(picked) || isSequence(picked) || isTwin(picked) ? picked : null
  if (!o)
    return (
      <Section title={w.selection}>
        <Nothing title={text.monitor.noSource} body={text.monitor.noSourceBody} />
      </Section>
    )
  const { in: from, out: to } = editor.source ? sourceMarks(editor) : { in: null, out: null }
  const f = facts(editor, o)
  return (
    <section aria-label={w.selection} className="flex flex-col gap-2">
      <Heading>{w.selection}</Heading>
      <Thumb editor={editor} item={o} />
      <p className="truncate font-medium" title={o.name}>
        {o.name}
      </p>
      <p className="text-[10px] leading-relaxed text-muted">
        {f.size}
        <br />
        {from !== null || to !== null ? text.monitor.marked(times.lasts(from ?? 0), Number.isFinite(to ?? editor.sourceSpan) ? times.lasts(to ?? editor.sourceSpan) : '—') : f.length}
      </p>
      <Primary wide icon="flux.insert" label={w.insert} disabled={readOnly} onClick={() => void (editor.source ? putFromMonitor(editor, 'insert') : putSource(editor, sourceFor(o), 'insert'))} />
      <Action icon="flux.overwrite" label={w.overwrite} disabled={readOnly} onClick={() => void (editor.source ? putFromMonitor(editor, 'overwrite') : putSource(editor, sourceFor(o), 'overwrite'))} />
    </section>
  )
}
