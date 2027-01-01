import { useEffect, useRef, useState } from 'react'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { useTimeAgo } from '@/lib/i18n'
import type { VersionEntry } from '@/types/collab'
import { creativeAnchorOf, type CreativeCommentAnchor } from '@/lib/creative/services/comments'
import { AUTO_VERSION_LABEL, BEFORE_RESTORE_LABEL } from '@/lib/creative/services/versions'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { addComment, focusComment, newAnchor, placedComments, type CommentPlace, type PlacedComment } from '@/lib/creative/modes/folio/editor/comments'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { changeRows, decideOn, goToChange, setSuggesting } from '@/lib/creative/modes/folio/editor/review'
import { compareVersions, saveCheckpoint } from '@/lib/creative/modes/folio/editor/versions'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'
import { isSame, type Comparison } from '@/lib/creative/modes/folio/model/compare'
import { pageAt } from '@/lib/creative/modes/folio/model/spreads'
import { Action, Note, Panel, Primary, Rule, Section, Select, Toggle } from './folioFields'
import { List, Row, type PanelProps } from './FolioLongPanels'
import { useFolio, useFolioText } from './useFolioText'

/** The Review workspace (29.14), after the owner's frames: comments, checkpoints and their comparison, changes to accept, and who is here. */

type Words = FolioCatalog['review']

/* ------------------------------ comments ------------------------------ */

function whereOf(c: Words['comments'], a: CreativeCommentAnchor | null, on: CommentPlace, page: string | null, overset = false): string {
  if (on === 'orphaned') return c.orphaned
  if (on === 'text') return overset ? c.overset : c.onText((a?.text?.quote ?? '').replace(/\s+/g, ' ').slice(0, 60))
  if (on === 'frame') return c.onFrame(a?.objectName ?? '')
  return on === 'area' ? c.onArea : page ? c.onPage(page) : c.onPoint
}

export function FolioCommentsPanel({ editor }: PanelProps) {
  useFolio(editor)
  const c = useFolioText().review.comments
  const { company } = editor
  const [anchor, setAnchor] = useState<CreativeCommentAnchor | null>(null)
  const all = placedComments(editor, true)
  const shown = company.showResolved ? all : all.filter((p) => !p.thread.resolved)
  const canAdd = !!company.comments?.canAdd(editor.projectId)
  const open = all.filter((p) => !p.thread.resolved).length
  return (
    <Panel>
      <div className="flex items-center gap-2">
        <CreativeIcon id="tool.comments" size={14} />
        <span className="min-w-0 flex-1 truncate font-semibold">{editor.title}</span>
        <span className="flex-none text-[11px] text-muted">{c.open(open)}</span>
      </div>
      {anchor ? (
        <Composer editor={editor} anchor={anchor} onClose={() => setAnchor(null)} />
      ) : canAdd ? (
        // the caret's words are what it is about: they are read before the field takes the focus
        <div onPointerDown={(e) => e.preventDefault()}>
          <Action icon="ui.add" label={c.composer} onClick={() => setAnchor(newAnchor(editor))} />
        </div>
      ) : (
        <Note>{c.cannot}</Note>
      )}
      <Toggle
        label={c.showResolved}
        on={company.showResolved}
        onChange={(on) => {
          company.showResolved = on
          editor.touch()
        }}
      />
      {!shown.length && <Note>{all.length ? c.allResolved : c.none}</Note>}
      <ol className="flex flex-col gap-2">
        {shown.map((p) => (
          <Thread key={p.thread.id} editor={editor} placed={p} canReply={canAdd} />
        ))}
      </ol>
    </Panel>
  )
}

function Thread({ editor, placed, canReply }: { editor: FolioEditor; placed: PlacedComment; canReply: boolean }) {
  const c = useFolioText().review.comments
  const ago = useTimeAgo()
  const [reply, setReply] = useState('')
  const ref = useRef<HTMLLIElement | null>(null)
  const { thread, n, on, page } = placed
  const channel = editor.company.comments!
  const focused = editor.company.focused === thread.id
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [focused])
  const status = c.status[on === 'orphaned' ? 'orphaned' : thread.resolved ? 'resolved' : 'open']
  const send = () => {
    if (reply.trim() && channel.reply(editor.projectId, thread.id, reply)) setReply('')
  }
  return (
    <li ref={ref} aria-label={c.pin(n, thread.authorName, status)} aria-current={focused || undefined} className={`flex flex-col gap-2 rounded-lg border bg-panel2 p-2.5 ${focused ? 'border-accent' : 'border-bord'}`}>
      <button type="button" className="flex cursor-pointer items-center gap-2 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={() => focusComment(editor, thread.id, true)}>
        <span aria-hidden className={`flex h-4 min-w-4 flex-none items-center justify-center rounded-full border px-1 text-[9px] font-semibold ${on === 'orphaned' ? 'border-dashed border-ink' : 'border-ink'}`}>
          {n}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{[thread.authorName, page && c.page(page)].filter(Boolean).join(' · ')}</span>
        <span className="flex-none text-[11px] text-muted">{status}</span>
      </button>
      <p className="text-[11px] text-muted">
        {whereOf(c, creativeAnchorOf(thread), on, page, on === 'text' && !placed.lines.length)} · {ago(thread.createdAt)}
      </p>
      <p className="leading-snug whitespace-pre-wrap">{thread.body}</p>
      {thread.replies.length > 0 && (
        <ul className="flex flex-col gap-1.5 border-l border-bord pl-2" aria-label={c.replies(thread.replies.length)}>
          {thread.replies.map((r) => (
            <li key={r.id}>
              <p className="text-[11px] text-muted">{`${r.authorName} · ${ago(r.createdAt)}`}</p>
              <p className="leading-snug whitespace-pre-wrap">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
      {focused && canReply && !thread.resolved && (
        <div className="flex items-center gap-1.5">
          <input className="field h-7 min-w-0 flex-1 rounded-md px-2 text-[12px]" value={reply} placeholder={c.replyPlaceholder} aria-label={c.reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
          <Action label={c.send} disabled={!reply.trim()} onClick={send} />
        </div>
      )}
      {focused && (
        <div className="flex flex-wrap gap-1.5">
          <Action label={c.show} onClick={() => focusComment(editor, thread.id, true)} />
          {channel.canResolve(editor.projectId, thread) && <Action label={thread.resolved ? c.reopen : c.resolve} onClick={() => void channel.setResolved(editor.projectId, thread.id, !thread.resolved)} />}
          {channel.canRemove(editor.projectId, thread) && <Action label={c.remove} danger onClick={() => void channel.remove(editor.projectId, thread.id)} />}
        </div>
      )}
    </li>
  )
}

function Composer({ editor, anchor, onClose }: { editor: FolioEditor; anchor: CreativeCommentAnchor; onClose: () => void }) {
  const c = useFolioText().review.comments
  const [body, setBody] = useState('')
  const submit = () => {
    if (body.trim() && addComment(editor, body, anchor)) onClose()
  }
  const page = anchor.objectId ? editor.layout.pages.byId.get(anchor.objectId) : undefined
  const on: CommentPlace = anchor.text ? 'text' : anchor.width ? 'area' : page ? 'page' : anchor.objectId ? 'frame' : 'point'
  return (
    <form
      aria-label={c.composer}
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
      }}
    >
      <p className="text-[11px] text-muted">{whereOf(c, anchor, on, page?.label ?? pageAt(editor.layout.pages, anchor.x, anchor.y)?.label ?? null)}</p>
      <textarea autoFocus rows={3} className="field resize-none rounded-md p-1.5 text-[12px]" placeholder={c.placeholder} aria-label={c.placeholder} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="flex justify-end gap-1.5">
        <Action label={c.cancel} onClick={onClose} />
        <Primary label={c.add} disabled={!body.trim()} onClick={submit} />
      </div>
    </form>
  )
}

/** The composer the Comment tool opens where it was used. */
export function CommentAtPointer({ editor, anchor, onClose }: { editor: FolioEditor; anchor: CreativeCommentAnchor; onClose: () => void }) {
  const c = useFolioText().review.comments
  const v = editor.viewport
  const at = { x: (anchor.x + (anchor.width ?? 0) - v.x) * v.scale, y: (anchor.y - v.y) * v.scale }
  const style = { left: Math.max(4, Math.min(at.x + 14, v.width - 260)), top: Math.max(4, Math.min(at.y - 8, v.height - 170)) }
  return (
    <div role="dialog" aria-label={c.composer} className="absolute z-20 w-62 rounded-lg border border-bord bg-panel p-2 text-[12px] text-ink shadow-lg" style={style} onPointerDown={(e) => e.stopPropagation()}>
      {editor.company.comments?.canAdd(editor.projectId) ? (
        <Composer editor={editor} anchor={anchor} onClose={onClose} />
      ) : (
        <>
          <Note>{c.cannot}</Note>
          <Action label={c.cancel} onClick={onClose} />
        </>
      )}
    </div>
  )
}

/* ------------------------------ checkpoints ------------------------------ */

const NOW = 'now'

/** Under the steps taken: the versions, each with its picture and what it changed, and the difference between two. */
export function FolioVersions({ editor }: { editor: FolioEditor }) {
  useFolio(editor)
  const v = useFolioText().review.versions
  const ago = useTimeAgo()
  const { versionService: service, versions } = editor.company
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [pictures, setPictures] = useState<Readonly<Record<string, string | null>>>({})
  const [compared, setCompared] = useState<{ from: VersionEntry; to: string } | null>(null)
  useEffect(() => {
    let gone = false
    for (const e of versions) if (!(e.id in pictures)) void service?.preview(e).then((p) => !gone && setPictures((all) => ({ ...all, [e.id]: p })))
    return () => {
      gone = true
    }
  }, [versions, pictures, service])
  if (!service) return null
  const label = (e: VersionEntry) => (e.label === AUTO_VERSION_LABEL ? v.auto : e.label === BEFORE_RESTORE_LABEL ? v.beforeRestore : e.label)
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await job()
    } finally {
      setBusy(false)
    }
  }
  const restore = async (e: VersionEntry) => {
    if (await confirmDialog({ title: v.restoreTitle, body: v.restoreConfirm(label(e)), confirmLabel: v.restore })) await run(() => service.restore(e))
  }
  const save = () => run(() => saveCheckpoint(editor, name).then(() => setName('')))
  return (
    <Section title={v.title}>
      {service.canSave(editor.projectId) && (
        <div className="flex items-center gap-1.5">
          <input className="field h-7 min-w-0 flex-1 rounded-md px-2 text-[12px]" aria-label={v.name} placeholder={`${v.checkpoint} ${versions.length + 1}`} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !busy && void save()} />
          <Action icon="ui.add" label={busy ? v.saving : v.save} disabled={busy} onClick={() => void save()} />
        </div>
      )}
      {!versions.length && <Note>{v.none}</Note>}
      {compared && (
        <Difference
          editor={editor}
          from={compared.from}
          to={compared.to}
          name={label}
          onTo={(to) => setCompared({ ...compared, to })}
          onClose={() => setCompared(null)}
        />
      )}
      <ol className="flex flex-col gap-2">
        {versions.map((e) => (
          <li key={e.id} className="flex gap-2 rounded-lg border border-bord bg-panel2 p-2">
            <div className="flex h-12 w-18 flex-none items-center justify-center overflow-hidden rounded-sm border border-bord bg-white">{pictures[e.id] ? <img src={pictures[e.id]!} alt={v.preview(label(e))} className="max-h-full max-w-full" /> : null}</div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[11px] text-muted">
              <span className="truncate text-[12px] font-medium text-ink" title={label(e)}>
                {label(e)}
              </span>
              <span>{v.by(e.createdByName, ago(e.createdAt))}</span>
              {e.changeSummary && <span>{e.changeSummary}</span>}
              {e.deviceOnly && <span>{v.deviceOnly}</span>}
              <div className="mt-1 flex flex-wrap gap-1.5">
                <Action label={v.compare} onClick={() => setCompared({ from: e, to: NOW })} />
                {service.canRestore(editor.projectId) && <Action label={v.restore} disabled={busy} onClick={() => void restore(e)} />}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  )
}

/** As much of a text as is around its changes. */
const AROUND = 40

function Difference({ editor, from, to, name, onTo, onClose }: { editor: FolioEditor; from: VersionEntry; to: string; name: (e: VersionEntry) => string; onTo: (to: string) => void; onClose: () => void }) {
  const text = useFolioText()
  const v = text.review.versions
  const { versions } = editor.company
  const other = versions.find((e) => e.id === to) ?? null
  const [result, setResult] = useState<Comparison | null | 'busy'>('busy')
  // compared as it was when it was asked for: a keystroke does not begin it again
  useEffect(() => {
    let gone = false
    setResult('busy')
    void compareVersions(editor, from, other).then((c) => !gone && setResult(c))
    return () => {
      gone = true
    }
  }, [editor, from, other])
  return (
    <section aria-label={v.comparison(name(from), other ? name(other) : v.now)} className="flex flex-col gap-2 rounded-lg border border-accent p-2.5">
      <p className="font-medium">{v.comparison(name(from), other ? name(other) : v.now)}</p>
      <Select label={v.compareWith} value={to} options={[{ value: NOW, label: v.now }, ...versions.filter((e) => e.id !== from.id).map((e) => ({ value: e.id, label: name(e) }))]} onChange={onTo} />
      {result === 'busy' ? (
        <Note>{v.comparing}</Note>
      ) : !result ? (
        <Note>{v.unreadable}</Note>
      ) : isSame(result) ? (
        <Note>{v.same}</Note>
      ) : (
        <>
          {result.pages.length > 0 && (
            <Section title={v.pages}>
              <List>
                {result.pages.map((p) => (
                  <Row key={p.id} label={text.common.page(p.label)} detail={p.frames ? v.frames(p.frames) : undefined} side={v.pageKinds[p.kind]} onClick={editor.layout.pages.byId.has(p.id) ? () => editor.revealPage(p.id) : undefined} />
                ))}
              </List>
            </Section>
          )}
          {result.stories.length > 0 && (
            <Section title={v.texts}>
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
                {result.stories.map((s) => (
                  <li key={s.storyId} className="flex flex-col gap-1">
                    <p className="flex justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">{s.page ? text.common.page(s.page) : s.title}</span>
                      <span className="flex-none">{v.words(s.added, s.removed)}</span>
                    </p>
                    <p className="leading-relaxed whitespace-pre-wrap">
                      {s.pieces.map((q, i) =>
                        q.kind === 'added' ? (
                          <ins key={i} className="font-medium underline">
                            {q.text}
                          </ins>
                        ) : q.kind === 'removed' ? (
                          <del key={i} className="text-muted line-through">
                            {q.text}
                          </del>
                        ) : (
                          <span key={i}>{q.text.length <= AROUND * 2 ? q.text : `${i ? q.text.slice(0, AROUND) : ''}…${i < s.pieces.length - 1 ? q.text.slice(-AROUND) : ''}`}</span>
                        ),
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {(result.masters > 0 || result.fields.length > 0) && <Note>{`${v.others}: ${[...(result.masters ? [v.masters(result.masters)] : []), ...result.fields.map((f) => v.fields[f])].join(', ')}`}</Note>}
        </>
      )}
      <Action label={v.close} onClick={onClose} />
    </section>
  )
}

/* ------------------------------ changes ------------------------------ */

/** The most changes shown at once: a chapter rewritten is not read in a list. */
const MOST = 200

export function FolioChangesPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const c = useFolioText().review.changes
  const ago = useTimeAgo()
  const rows = changeRows(editor)
  const te = editor.textEdit
  return (
    <Panel>
      <Toggle label={c.suggesting} on={editor.company.suggesting} disabled={readOnly} onChange={(on) => setSuggesting(editor, on)} />
      <Note>{c.hint}</Note>
      <Rule />
      <div className="flex items-center gap-1.5">
        <span className="flex-1 font-semibold">{rows.length ? c.waiting(rows.length) : c.none}</span>
        {rows.length > 0 && (
          <>
            <Action label={c.acceptAll} disabled={readOnly} onClick={() => void decideOn(editor, rows, true)} />
            <Action label={c.refuseAll} disabled={readOnly} onClick={() => void decideOn(editor, rows, false)} />
          </>
        )}
      </div>
      <ol className="flex flex-col gap-2">
        {rows.slice(0, MOST).map((r) => {
          const on = te?.storyId === r.storyId && te.caret.focus >= r.from && te.caret.focus <= r.to
          const words = r.words.replace(/\s+/g, ' ').slice(0, 140)
          return (
            <li key={`${r.storyId}:${r.from}:${r.kind}`} aria-current={on || undefined} className={`flex flex-col gap-1.5 rounded-lg border bg-panel2 p-2.5 ${on ? 'border-accent' : 'border-bord'}`}>
              <button type="button" className="flex cursor-pointer flex-col gap-1 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={() => void goToChange(editor, r)}>
                <span className="text-[11px] text-muted">{[c[r.kind], r.mark.name, ago(r.mark.at)].filter(Boolean).join(' · ')}</span>
                {r.kind === 'added' ? <ins className="underline">{words}</ins> : <del className="line-through">{words}</del>}
              </button>
              <div className="flex gap-1.5">
                <Action label={c.accept} disabled={readOnly} onClick={() => void decideOn(editor, [r], true)} />
                <Action label={c.refuse} disabled={readOnly} onClick={() => void decideOn(editor, [r], false)} />
              </div>
            </li>
          )
        })}
      </ol>
      {!!rows[MOST] && <Note>{c.more(rows.length - MOST)}</Note>}
    </Panel>
  )
}

/* ------------------------------ people ------------------------------ */

const FEW = 4

/** Who else is here, and where: pressing one keeps this view on theirs. */
export function FolioPeople({ editor }: { editor: FolioEditor }) {
  const c = useFolioText().review.collab
  const { peers, following, status } = editor.company
  if (!peers.length) return null
  return (
    <ul className="flex flex-none items-center gap-0.5" aria-label={c.people} title={status ? c.hint[status.state] : undefined}>
      {peers.slice(0, FEW).map((p) => {
        const on = p.sessionId === following
        const view = p.presence.view
        const page = view ? (pageAt(editor.layout.pages, view.x + view.width / 2, view.y + view.height / 2)?.label ?? null) : null
        const words = `${on ? c.stopFollowing : c.follow(p.name)} — ${c.at(p.name, page, p.presence.selectionCount)}`
        return (
          <li key={p.sessionId}>
            <button type="button" aria-pressed={on} aria-label={words} title={words} onClick={() => editor.company.follow(on ? null : p.sessionId)} className={`flex h-6 min-w-6 cursor-pointer items-center justify-center gap-1 rounded-full border-2 px-1 text-[10px] font-semibold text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${on ? 'bg-panel2 underline' : 'bg-panel'}`} style={{ borderColor: p.color }}>
              {p.initials}
              {page && <span className="font-normal text-muted">{page}</span>}
            </button>
          </li>
        )
      })}
      {!!peers[FEW] && <li className="px-1 text-[10px]">{c.more(peers.length - FEW)}</li>}
    </ul>
  )
}

export function FolioFollowing({ editor }: { editor: FolioEditor }) {
  const c = useFolioText().review.collab
  const { followed } = editor.company
  if (!followed) return null
  return (
    <span role="status" title={c.followHint} className="absolute top-2 right-2 z-10 flex items-center gap-1.5 rounded-md border-2 bg-panel px-1.5 py-0.5 text-[11px] whitespace-nowrap text-ink shadow-md" style={{ borderColor: followed.color }}>
      {c.following(followed.name)}
      <button type="button" className="cursor-pointer rounded-sm px-1 underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={() => editor.company.follow(null)}>
        {c.stopFollowing}
      </button>
    </span>
  )
}
