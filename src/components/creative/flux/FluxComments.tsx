import { useState, useSyncExternalStore } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { addRemark, commentsOf, goToRemark, newRemark, remarksOf, type PlacedRemark } from '@/lib/creative/modes/flux/editor/remarks'
import { useLocale } from '@/lib/i18n'
import { Action, FOCUS, Note, Nothing, Panel, Primary, Toggle } from './fluxFields'
import { useFlux, useFluxLive, useFluxText, useTimes } from './useFlux'

/** What people say about the film, each at its moment (30.3). */

let ticks = 0
/** Read the comments again when one comes or changes. */
export function useRemarks(editor: FluxEditor): void {
  const channel = commentsOf(editor)
  useSyncExternalStore(
    (fn) => channel?.subscribe(() => (ticks++, fn())) ?? (() => undefined),
    () => ticks,
  )
}

export default function FluxCommentsPanel({ editor }: { editor: FluxEditor }) {
  useFlux(editor)
  useRemarks(editor)
  const w = useFluxText().working.comments
  const [solved, setSolved] = useState(false)
  const list = remarksOf(editor, solved)
  const canAdd = !!commentsOf(editor)?.canAdd(editor.projectId)
  return (
    <Panel>
      {canAdd ? <Compose editor={editor} /> : <Note>{w.cannot}</Note>}
      <Toggle label={w.solved} on={solved} onChange={setSolved} />
      {!list.length && <Nothing title={w.none} body={w.noneBody} />}
      <ul className="flex flex-col gap-2">
        {list.map((r) => (
          <Thread key={r.thread.id} editor={editor} remark={r} canReply={canAdd} />
        ))}
      </ul>
    </Panel>
  )
}

const FIELD = `min-h-14 w-full resize-y rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[12px] outline-none placeholder:text-muted ${FOCUS}`

function Compose({ editor }: { editor: FluxEditor }) {
  useFluxLive(editor)
  const w = useFluxText().working.comments
  const times = useTimes(editor)
  const [body, setBody] = useState('')
  const about = newRemark(editor)
  const send = () => {
    if (about && body.trim() && addRemark(editor, body, about.anchor)) setBody('')
  }
  if (!about) return null
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <p className="truncate text-[11px] text-muted">
        {w.on[about.on]} · {about.on === 'clip' ? `${about.anchor.objectName} · ` : ''}
        {about.to > about.at ? w.going(times.at(about.at), times.at(about.to)) : times.at(about.at)}
      </p>
      <textarea
        value={body}
        aria-label={w.add}
        placeholder={w.write}
        className={FIELD}
        onChange={(e) => setBody(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.preventDefault(), send()
          e.stopPropagation()
        }}
      />
      <Primary label={w.send} disabled={!body.trim()} onClick={send} />
    </form>
  )
}

function Thread({ editor, remark, canReply }: { editor: FluxEditor; remark: PlacedRemark; canReply: boolean }) {
  const text = useFluxText()
  const w = text.working.comments
  const locale = useLocale()
  const times = useTimes(editor)
  const [reply, setReply] = useState<string | null>(null)
  const { thread: t } = remark
  const channel = commentsOf(editor)!
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })
  const send = () => {
    if (reply?.trim() && channel.reply(editor.projectId, t.id, reply)) setReply(null)
  }
  return (
    <li className={`flex flex-col gap-1 rounded-md border border-bord p-2 ${t.resolved ? 'border-dashed' : ''}`}>
      <button type="button" onClick={() => goToRemark(editor, remark)} className={`cursor-pointer truncate rounded text-left text-[11px] text-accent tabular-nums hover:underline ${FOCUS}`} title={w.on[remark.on]}>
        {remark.n} · {remark.to > remark.at ? w.going(times.at(remark.at), times.at(remark.to)) : times.at(remark.at)}
        {remark.on === 'orphaned' && ` · ${w.on.orphaned}`}
      </button>
      {[t, ...t.replies].map((x) => (
        <div key={x.id} className="min-w-0">
          <p className="truncate text-[10px] text-muted">
            <span className="font-medium text-ink">{x.authorName}</span> · {when(x.createdAt)}
          </p>
          <p className="text-[12px] leading-relaxed break-words whitespace-pre-wrap">{x.body}</p>
        </div>
      ))}
      {reply !== null && (
        <textarea
          autoFocus
          value={reply}
          aria-label={w.reply}
          className={FIELD}
          onChange={(e) => setReply(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.preventDefault(), send()
            if (e.key === 'Escape') setReply(null)
            e.stopPropagation()
          }}
        />
      )}
      <span className="flex flex-wrap gap-1">
        {canReply && <Action label={w.reply} onClick={() => (reply === null ? setReply('') : send())} />}
        {channel.canResolve(editor.projectId, t) && <Action label={t.resolved ? w.open : w.solve} onClick={() => void channel.setResolved(editor.projectId, t.id, !t.resolved)} />}
        {channel.canRemove(editor.projectId, t) && <Action danger label={text.common.delete} onClick={() => void channel.remove(editor.projectId, t.id)} />}
      </span>
    </li>
  )
}
