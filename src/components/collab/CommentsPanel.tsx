import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useOpenId } from '@/lib/tabs/openEntity'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { commentService } from '@/lib/collab/CommentService'
import { focusAreaOnBoard } from './focusArea'
import { membersService } from '@/lib/collab/MembersService'
import { useCan, useMyRole, useRoleLookup } from '@/lib/collab/useCollab'
import { AdminMark } from '@/components/collab/AdminMark'
import { useI18n, useLocale, useTimeAgo } from '@/lib/i18n'
import { currentIdentity, colorForUser } from '@/lib/collab/CollaborationProvider'
import { displayAddress } from '@/lib/auth/addressAlias'
import { can } from '@/lib/collab/permissions'
import type { CommentTargetType, CommentThread } from '@/types/collab'
import { toast } from '@/components/ui/Toaster'
import {
  IcCheck,
  IcMessage,
  IcPin,
  IcReply,
  IcRestore,
  IcSend,
  IcTrash,
} from '@/components/Icons'
import { collabDrawerCopy, shownName } from '@/lib/i18n/collabDrawerMessages'

/**
 * CommentsPanel — every thread in the project, filterable, threaded,
 * resolvable. The composer attaches to whatever the user is looking at
 * (selected card, open document/code/sheet, else the board itself);
 * board pins are placed with the pin tool in the canvas toolbar.
 */

/** Human label for a thread's target ("card “Roadmap”", "code utils.ts"). */
function useTargetLabel() {
  const { on } = collabDrawerCopy[useLocale()]
  const boards = useStore((s) => s.boards)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const assets = useStore((s) => s.assets)
  const notes = useStore((s) => s.notes)
  return (t: CommentThread): string => {
    switch (t.targetType) {
      case 'board':
        return on.board(boards[t.targetId]?.name ?? '?')
      case 'area':
        return on.area(boards[t.targetId]?.name ?? '?')
      case 'doc':
        return on.doc(docs[t.targetId]?.title ?? '?')
      case 'code': {
        const c = codeDocs[t.targetId]
        return c ? on.code(`${c.title}.${c.extension}${t.anchor?.line ? `:${t.anchor.line}` : ''}`) : on.codeFile
      }
      case 'sheet':
        return on.sheet(sheetDocs[t.targetId]?.title ?? '?')
      case 'asset':
        return on.asset(assets[t.targetId]?.name ?? '?')
      case 'creative':
        return on.drawing(t.anchor?.creative?.documentTitle ?? '?')
      default: {
        const board = t.anchor?.boardId ? boards[t.anchor.boardId] : undefined
        const node = board?.nodes.find((n) => n.id === t.targetId)
        const title =
          node?.data.section?.title ??
          (node?.data.title as string | undefined) ??
          (node?.data.noteId ? notes[node.data.noteId]?.title : undefined) ??
          (node?.data.docId ? docs[node.data.docId]?.title : undefined) ??
          (node?.data.codeId ? codeDocs[node.data.codeId]?.title : undefined) ??
          (node?.data.sheetId ? sheetDocs[node.data.sheetId]?.title : undefined) ??
          (node?.data.assetId ? assets[node.data.assetId]?.name : undefined)
        return (t.targetType === 'section' ? on.section : on.card)(title)
      }
    }
  }
}

function Avatar({ userId, name, avatarUrl }: { userId: string; name: string; avatarUrl?: string }) {
  const roleOf = useRoleLookup()
  const t = useI18n()
  const projectName = useStore((s) => s.projects[s.activeProjectId]?.name ?? '')
  const role = roleOf(userId)
  return (
    <AdminMark
      role={role}
      size={24}
      label={role ? `${name} · ${t.share.adminMark(t.roles[role], projectName)}` : ''}
    >
      <span
        className="flex h-6 w-6 flex-none items-center justify-center overflow-hidden rounded-full border border-bord bg-panel2 text-[10px] font-bold"
        style={{ color: colorForUser(userId) }}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          name.slice(0, 1).toUpperCase()
        )}
      </span>
    </AdminMark>
  )
}

function ThreadCard({
  thread,
  label,
  focused,
}: {
  thread: CommentThread
  label: string
  focused: boolean
}) {
  const locale = useLocale()
  const tx = collabDrawerCopy[locale]
  const timeAgo = useTimeAgo()
  const projectId = useStore((s) => s.activeProjectId)
  const myRole = useMyRole()
  const identity = currentIdentity()
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focused])

  const own = thread.authorId === identity.userId
  const mayResolve =
    can(myRole, 'comments.resolve-any') || (own && can(myRole, 'comments.resolve-own'))
  const mayReply = can(myRole, 'comments.add')

  const sendReply = () => {
    if (commentService.reply(projectId, thread.id, reply)) {
      setReply('')
      setReplying(false)
    }
  }

  return (
    <div
      ref={ref}
      className={`mb-2 rounded-lg border p-2.5 ${
        focused ? 'border-accent bg-accent/5' : 'border-bord'
      } ${thread.resolved ? 'border-dashed' : ''}`}
    >
      <div className="mb-1 flex items-center gap-2">
        <Avatar userId={thread.authorId} name={thread.authorName} avatarUrl={thread.authorAvatar} />
        <div className="min-w-0 flex-1">
          <span className="text-[12px] font-semibold">{shownName(tx, thread.authorName)}</span>
          <span className="ml-1.5 text-[10px] text-muted">{timeAgo(thread.createdAt)}</span>
        </div>
        {thread.resolved ? (
          mayResolve && (
            <button
              className="icon-btn h-6 w-6"
              title={tx.reopen}
              aria-label={tx.reopenComment}
              onClick={() => commentService.setResolved(projectId, thread.id, false)}
            >
              <IcRestore size={11} />
            </button>
          )
        ) : (
          mayResolve && (
            <button
              className="icon-btn h-6 w-6"
              title={tx.resolve}
              aria-label={tx.resolveComment}
              onClick={() => commentService.setResolved(projectId, thread.id, true)}
            >
              <IcCheck size={11} />
            </button>
          )
        )}
        {own && (
          <button
            className="icon-btn h-6 w-6"
            title={tx.deleteThread}
            aria-label={tx.deleteCommentThread}
            onClick={() => commentService.remove(projectId, thread.id)}
          >
            <IcTrash size={11} />
          </button>
        )}
      </div>
      <div className="mb-1 flex items-center gap-1 text-[10px] text-muted">
        {thread.area ? (
          <button
            className="flex cursor-pointer items-center gap-1 hover:text-accent"
            title={tx.zoomToThisArea}
            aria-label={tx.zoomToArea(label)}
            onClick={() => focusAreaOnBoard(thread)}
          >
            <IcPin size={9} /> {label} · {tx.zoom}
          </button>
        ) : (
          <>
            <IcPin size={9} /> {label}
          </>
        )}
        {thread.resolved && thread.resolvedByName && (
          <span>· {tx.resolvedBy(shownName(tx, thread.resolvedByName))}</span>
        )}
      </div>
      <p className="text-[12px] leading-relaxed break-words whitespace-pre-wrap">{thread.body}</p>

      {/* Comments 2.0: reactions + assignment + due date */}
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {['👍', '✅', '❤️', '👀'].map((emoji) => {
          const users = thread.reactions?.[emoji] ?? []
          const mine = users.includes(identity.userId)
          if (!users.length && !mayReply) return null
          return (
            <button
              key={emoji}
              className={`flex h-5 items-center gap-0.5 rounded-full border px-1.5 text-[10.5px] ${
                mine ? 'border-accent bg-accent/10' : 'border-bord hover:border-accent'
              } ${mayReply ? 'cursor-pointer' : 'cursor-default'}`}
              title={mine ? tx.removeYourReaction : tx.react}
              aria-pressed={mine}
              aria-label={tx.reaction(emoji, users.length)}
              disabled={!mayReply}
              onClick={() => commentService.toggleReaction(projectId, thread.id, emoji)}
            >
              {emoji}
              {users.length > 0 && <span>{users.length}</span>}
            </button>
          )
        })}
        {(thread.dueAt || thread.assigneeName) && (
          <span className="ml-auto flex items-center gap-1 text-[10px] text-muted">
            {thread.assigneeName && <span>→ {thread.assigneeName}</span>}
            {thread.dueAt && (
              <span className={thread.dueAt < Date.now() && !thread.resolved ? 'font-semibold text-danger' : ''}>
                {tx.due(new Date(thread.dueAt).toLocaleDateString(locale))}
              </span>
            )}
          </span>
        )}
      </div>

      {focused && mayReply && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <select
            className="field !w-auto flex-1 cursor-pointer !px-1.5 !py-0.5 text-[11px]"
            value={thread.assigneeId ?? ''}
            aria-label={tx.assignCommentToMember}
            onChange={(e) => {
              const member = membersService
                .membersOf(projectId)
                .find((m) => m.userId === e.target.value)
              commentService.setAssignee(
                projectId,
                thread.id,
                member ? { userId: member.userId, name: member.name || member.email } : null,
              )
            }}
          >
            <option value="">{tx.unassigned}</option>
            {membersService.membersOf(projectId).map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || displayAddress(m.email)}
              </option>
            ))}
          </select>
          <input
            type="date"
            className="field !w-32 !px-1.5 !py-0.5 text-[11px]"
            aria-label={tx.dueDate}
            value={thread.dueAt ? new Date(thread.dueAt).toISOString().slice(0, 10) : ''}
            onChange={(e) =>
              commentService.setDueDate(
                projectId,
                thread.id,
                e.target.value ? new Date(e.target.value).getTime() : null,
              )
            }
          />
        </div>
      )}

      {thread.area && focused && commentService.canEditArea(projectId, thread) && (
        <fieldset className="mt-2 rounded-md border border-bord p-1.5">
          <legend className="px-1 text-[9.5px] font-semibold text-muted uppercase">
            {tx.areaGeometry}
          </legend>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['x', thread.area.x],
                ['y', thread.area.y],
                ['width', thread.area.width],
                ['height', thread.area.height],
              ] as const
            ).map(([field, value]) => (
              <label key={field} className="text-[9.5px] text-muted">
                {field === 'width' ? 'W' : field === 'height' ? 'H' : field.toUpperCase()}
                <input
                  type="number"
                  className="field mt-0.5 !px-1 !py-0.5 text-[11px]"
                  value={value}
                  aria-label={tx.areaField(field)}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (Number.isFinite(n))
                      commentService.updateAreaGeometry(projectId, thread.id, {
                        [field]: n,
                      })
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {thread.replies.map((r) => (
        <div key={r.id} className="mt-2 flex gap-2 border-l-2 border-bord pl-2">
          <Avatar userId={r.authorId} name={r.authorName} avatarUrl={r.authorAvatar} />
          <div className="min-w-0 flex-1">
            <div>
              <span className="text-[11.5px] font-semibold">{shownName(tx, r.authorName)}</span>
              <span className="ml-1.5 text-[10px] text-muted">{timeAgo(r.createdAt)}</span>
            </div>
            <p className="text-[11.5px] leading-relaxed break-words whitespace-pre-wrap">{r.body}</p>
          </div>
        </div>
      ))}

      {mayReply &&
        (replying ? (
          <div className="mt-2 flex gap-1.5">
            <input
              className="field !py-1 text-[12px]"
              placeholder={tx.replyNameToMention}
              value={reply}
              autoFocus
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendReply()
                if (e.key === 'Escape') setReplying(false)
              }}
            />
            <button className="icon-btn" aria-label={tx.sendReply} onClick={sendReply}>
              <IcSend size={12} />
            </button>
          </div>
        ) : (
          <button
            className="mt-1.5 flex cursor-pointer items-center gap-1 text-[11px] text-muted hover:text-accent"
            onClick={() => setReplying(true)}
          >
            <IcReply size={11} /> {tx.reply}
          </button>
        ))}
    </div>
  )
}

export function CommentsPanel() {
  const tx = collabDrawerCopy[useLocale()]
  const projectId = useStore((s) => s.activeProjectId)
  const viewMode = useStore((s) => s.viewMode)
  const split = useWorkspaceLayoutStore((s) => s.split)
  const secondaryContent = useWorkspaceLayoutStore((s) => s.secondaryContent)
  const activeBoardId = useStore((s) => s.activeBoardId)
  const activeDocId = useOpenId('doc')
  const activeCodeId = useOpenId('code')
  const activeSheetId = useOpenId('sheet')
  const activeAssetId = useOpenId('asset')
  const boards = useStore((s) => s.boards)
  const comments = useCollabStore((s) => s.comments[projectId]) ?? []
  const filter = useCollabStore((s) => s.commentFilter)
  const setFilter = useCollabStore((s) => s.setCommentFilter)
  const focusedThreadId = useCollabStore((s) => s.focusedThreadId)
  const [draft, setDraft] = useState('')
  const mayComment = useCan('comments.add')
  const labelOf = useTargetLabel()

  const visible = useMemo(
    () =>
      comments
        .filter((t) =>
          filter === 'all' ? true : filter === 'open' ? !t.resolved : t.resolved,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [comments, filter],
  )

  /** Where a new comment lands, based on what's on screen. */
  const target = useMemo((): {
    type: CommentTargetType
    id: string
    label: string
    anchor?: { boardId: string }
  } | null => {
    /**
     * What is on screen decides, not what is open in a tab (#802). A document
     * left open in the tab strip outranked the board in front of the user,
     * so "Comment on this card" posted to that document. A selected card on a
     * visible board is the most specific thing anyone can be pointing at, and
     * the board itself wins over hidden tabs when it is the whole view.
     */
    const boardOnScreen = viewMode === 'board' || (split && secondaryContent === 'board')
    const board = boardOnScreen ? boards[activeBoardId] : undefined
    if (board) {
      const selected = board.nodes.find((n) => n.selected)
      if (selected) {
        return {
          type: selected.type === 'section' ? 'section' : 'card',
          id: selected.id,
          label: tx.here.card,
          anchor: { boardId: activeBoardId },
        }
      }
      if (viewMode === 'board') {
        return { type: 'board', id: activeBoardId, label: tx.on.board(board.name) }
      }
    }
    if (activeDocId) return { type: 'doc', id: activeDocId, label: tx.here.doc }
    if (activeCodeId) return { type: 'code', id: activeCodeId, label: tx.here.code }
    if (activeSheetId) return { type: 'sheet', id: activeSheetId, label: tx.here.sheet }
    if (activeAssetId) return { type: 'asset', id: activeAssetId, label: tx.here.asset }
    if (board) return { type: 'board', id: activeBoardId, label: tx.on.board(board.name) }
    return null
  }, [
    activeDocId,
    activeCodeId,
    activeSheetId,
    activeAssetId,
    viewMode,
    split,
    secondaryContent,
    boards,
    activeBoardId,
    tx,
  ])

  const send = () => {
    if (!target || !draft.trim()) return
    const thread = commentService.add(projectId, target.type, target.id, draft, target.anchor)
    if (thread) {
      setDraft('')
      if (thread.mentions.length) toast.info(tx.mentioned(thread.mentions.join(', ')))
    }
  }

  const counts = {
    open: comments.filter((t) => !t.resolved).length,
    resolved: comments.filter((t) => t.resolved).length,
  }

  return (
    <div className="flex h-full flex-col">
      {/* filter chips */}
      <div className="flex gap-1.5 px-3 pt-2 pb-1">
        {(['open', 'resolved', 'all'] as const).map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`cursor-pointer rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
              filter === f
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-bord text-muted hover:text-ink'
            }`}
          >
            {tx.filters[f](f === 'all' ? comments.length : counts[f])}
          </button>
        ))}
      </div>

      {/* threads */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {visible.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-10 text-center text-muted">
            <IcMessage size={22} />
            <p className="text-[12px]">{tx.noComments[filter]}</p>
            <p className="max-w-52 text-[11px]">
              {mayComment
                ? tx.commentBelowOrUse
                : tx.yourRoleCanView}
            </p>
          </div>
        )}
        {visible.map((t) => (
          <ThreadCard key={t.id} thread={t} label={labelOf(t)} focused={t.id === focusedThreadId} />
        ))}
      </div>

      {/* composer */}
      {mayComment && target && (
        <div className="border-t border-bord p-2.5">
          <div className="mb-1 text-[10px] text-muted">
            {tx.commentingOn} <span className="font-medium">{target.label}</span>
          </div>
          <div className="flex gap-1.5">
            <input
              className="field text-[12px]"
              placeholder={tx.addACommentName}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') send()
              }}
              aria-label={tx.newComment}
            />
            <button className="icon-btn" aria-label={tx.sendComment} onClick={send} disabled={!draft.trim()}>
              <IcSend size={13} />
            </button>
          </div>
          {membersService.membersOf(projectId).length > 1 && (
            <div className="mt-1 truncate text-[9.5px] text-muted">
              {tx.mention}{' '}
              {membersService
                .membersOf(projectId)
                .slice(0, 4)
                .map((m) => `@${(m.name || displayAddress(m.email).split('@')[0]).toLowerCase().replace(/\s+/g, '')}`)
                .join(' ')}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
