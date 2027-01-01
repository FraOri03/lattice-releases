import { memo, useEffect, useRef, useState } from 'react'
import { useTimeAgo } from '@/lib/i18n'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { placedComments, type PlacedComment } from '@/lib/creative/modes/trace/editor/comments'
import { creativeAnchorOf, type CreativeCommentAnchor } from '@/lib/creative/services/comments'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Comments on a drawing (26.13): the panel, and the composer the Comment tool
 * opens on the canvas.
 *
 * The threads are Lattice comment threads — the same service, mentions,
 * notifications and role rules as a comment on a board — so this is a view of
 * them, not a store. Each says where it is in words ("On “Logo”", "On an
 * area", "Detached: the object … was deleted"), carries the number its pin
 * shows on the canvas, and can be shown there: the view is brought to it and
 * its pin is ringed. Who may resolve or delete is the service's answer.
 *
 * As the v2 frame draws it (37.7): *Show resolved* on top, and with nothing to
 * show a card — the comment glyph on a tile, what is missing, how to add one,
 * and the note that resolved comments are hidden by default. Each thread is a
 * card of its own, its actions framed.
 */

const BUTTON =
  'cursor-pointer rounded px-1 py-0.5 text-[10px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40'
/** A thread's actions (37.7): the frames' framed buttons, a step smaller than a field. */
const THREAD_BUTTON =
  'flex h-6 cursor-pointer items-center rounded-lg border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40'

export function anchorText(c: TraceCatalog['comments'], anchor: CreativeCommentAnchor | null, state: PlacedComment['at']['state'] | null, liveName: string | null): string {
  if (state === 'orphaned') return c.orphaned
  if (state === 'object' || anchor?.objectId) return c.onObject(liveName ?? anchor?.objectName ?? '')
  // a new comment has no resolved state yet: its anchor says whether it is an area
  if (state === 'area' || (anchor?.width && anchor?.height)) return c.onArea
  return c.onPoint
}

export const TraceCommentsPanel = memo(function TraceCommentsPanel({ editor }: { editor: TraceEditor }) {
  usePanelVersion(editor)
  const { tt } = useTraceText()
  const c = tt.comments
  const ago = useTimeAgo()
  const service = editor.commentService
  const all = placedComments(editor, true)
  const shown = editor.showResolvedComments ? all : all.filter((p) => !p.thread.resolved)
  // every comment resolved, and resolved ones hidden: the card says so rather than that there are none
  const hidden = !shown.length && all.length > 0
  return (
    <div className="flex flex-col gap-3 text-[11px]">
      <label className="flex items-center gap-2.5 text-muted">
        <input type="checkbox" className="check" checked={editor.showResolvedComments} onChange={(e) => editor.setShowResolvedComments(e.target.checked)} />
        <span>{c.showResolved}</span>
      </label>
      {!editor.canComment && <p className="text-muted">{c.cannot}</p>}
      {!shown.length && (
        <section aria-label={hidden ? c.allResolved : c.noneTitle} className="flex flex-col gap-3 rounded-xl border border-bord bg-panel2 p-4">
          <div className="flex items-center gap-3">
            <span aria-hidden className="flex size-9 flex-none items-center justify-center rounded-[10px] border border-bord bg-panel text-muted">
              <CreativeIcon id="tool.comments" size={18} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h3 className="text-[13px] leading-[18px] font-semibold text-ink">{hidden ? c.allResolved : c.noneTitle}</h3>
              <p className="leading-[15px] text-muted">{hidden ? c.allResolvedHint : c.none}</p>
            </div>
          </div>
          <p className="flex items-center gap-2 rounded-[10px] border border-bord bg-panel px-2.5 py-2 leading-[15px] text-muted">
            <span aria-hidden className="flex size-[18px] flex-none items-center justify-center rounded-full bg-panel2">
              <CreativeIcon id="ui.info" size={12} />
            </span>
            <span className="min-w-0 flex-1">{c.resolvedHidden}</span>
          </p>
        </section>
      )}
      <ol className="flex flex-col gap-2">
        {shown.map((p) => (
          <Thread key={p.thread.id} editor={editor} placed={p} ago={ago} canResolve={!!service?.canResolve(editor.projectId, p.thread)} canRemove={!!service?.canRemove(editor.projectId, p.thread)} />
        ))}
      </ol>
    </div>
  )
})

function Thread({ editor, placed, ago, canResolve, canRemove }: { editor: TraceEditor; placed: PlacedComment; ago: (ts: number) => string; canResolve: boolean; canRemove: boolean }) {
  const { tt } = useTraceText()
  const c = tt.comments
  const { thread, n, at } = placed
  const [reply, setReply] = useState('')
  const ref = useRef<HTMLLIElement>(null)
  const focused = editor.focusedComment === thread.id
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [focused])
  const anchor = creativeAnchorOf(thread)
  const live = anchor?.objectId ? (editor.payload?.tree.objects[anchor.objectId]?.name ?? null) : null
  const where = anchorText(c, anchor, at.state, live)
  const state = at.state === 'orphaned' ? c.orphanedShort : thread.resolved ? c.resolvedShort : ''
  const service = editor.commentService
  const send = () => {
    if (!reply.trim() || !service) return
    if (service.reply(editor.projectId, thread.id, reply)) setReply('')
  }
  return (
    <li
      ref={ref}
      aria-label={c.pin(n, thread.authorName, state)}
      className={`flex flex-col gap-1.5 rounded-xl border bg-panel2 p-3 ${focused ? 'border-accent' : 'border-bord'} ${thread.resolved ? 'border-dashed' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <span className={`flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-semibold ${at.state === 'orphaned' || thread.resolved ? 'border border-dashed border-ink text-ink' : 'bg-ink text-panel'}`} aria-hidden>
          {n}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{thread.authorName}</span>
        <span className="text-[10px] text-muted">{ago(thread.createdAt)}</span>
      </div>
      <p className={`text-[10px] ${at.state === 'orphaned' ? 'font-medium text-ink' : 'text-muted'}`}>{where}</p>
      <p className="leading-snug whitespace-pre-wrap text-ink">{thread.body}</p>
      {thread.replies.length > 0 && (
        <ul className="flex flex-col gap-1 border-l border-bord pl-2" aria-label={c.replies(thread.replies.length)}>
          {thread.replies.map((r) => (
            <li key={r.id} className="flex flex-col">
              <span className="text-[10px] text-muted">{`${r.authorName} · ${ago(r.createdAt)}`}</span>
              <span className="leading-snug whitespace-pre-wrap text-ink">{r.body}</span>
            </li>
          ))}
        </ul>
      )}
      {editor.canComment && !thread.resolved && (
        <div className="flex items-center gap-1">
          <input
            className="field h-7 min-w-0 flex-1 rounded-lg px-2 text-[11px]"
            value={reply}
            placeholder={c.replyPlaceholder}
            aria-label={c.reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send()
            }}
          />
          <button type="button" className={THREAD_BUTTON} disabled={!reply.trim()} onClick={send}>
            {c.send}
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={THREAD_BUTTON} onClick={() => editor.focusComment(thread.id, { x: at.x, y: at.y })}>
          {c.show}
        </button>
        {canResolve && (
          <button type="button" className={THREAD_BUTTON} onClick={() => service?.setResolved(editor.projectId, thread.id, !thread.resolved)}>
            {thread.resolved ? c.reopen : c.resolve}
          </button>
        )}
        {canRemove && (
          <button type="button" className={THREAD_BUTTON} onClick={() => service?.remove(editor.projectId, thread.id)}>
            {c.remove}
          </button>
        )}
      </div>
    </li>
  )
}

/** The composer the Comment tool opens where it was pressed: one field, and Comment or Cancel. */
export function CommentComposer({ editor, anchor, x, y, onClose }: { editor: TraceEditor; anchor: CreativeCommentAnchor; x: number; y: number; onClose: () => void }) {
  const { tt } = useTraceText()
  const c = tt.comments
  const [body, setBody] = useState('')
  const submit = () => {
    if (!body.trim()) return
    if (editor.addComment(body, anchor)) onClose()
  }
  const where = anchorText(c, anchor, null, anchor.objectName ?? null)
  return (
    <div
      role="dialog"
      aria-label={c.composer}
      className="absolute z-20 flex w-60 flex-col gap-1 rounded-md border border-bord bg-panel p-1.5 text-[11px] shadow-lg"
      style={{ left: x + 14, top: y - 8 }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit()
      }}
    >
      <p className="text-[10px] text-muted">{where}</p>
      {editor.canComment ? (
        <>
          <textarea
            autoFocus
            rows={3}
            className="field min-h-12 resize-none rounded p-1 text-[11px]"
            placeholder={c.placeholder}
            aria-label={c.placeholder}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex justify-end gap-1">
            <button type="button" className={BUTTON} onClick={onClose}>
              {c.cancel}
            </button>
            <button type="button" className={`${BUTTON} border border-accent text-ink`} disabled={!body.trim()} onClick={submit}>
              {c.add}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-muted">{c.cannot}</p>
          <div className="flex justify-end">
            <button type="button" className={BUTTON} onClick={onClose}>
              {c.cancel}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
