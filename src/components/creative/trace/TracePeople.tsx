import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { useTraceText } from './useTraceText'

/**
 * Who else is in the drawing (26.13) — the right end of the context bar. What
 * carries a change made here is in the status bar, which never scrolls away:
 * "Live", "This browser", "Offline · 3 changes waiting to be sent" — a word,
 * and a glyph when nothing is reaching anybody, never a coloured dot alone.
 *
 * Each person is a button with their initials *and* their name (as its label):
 * pressing it follows their view, pressing it again — or moving the view
 * oneself — stops; while following, a banner over the canvas says whose view
 * this is. Up to four are shown; the rest are counted.
 */

const SHOWN = 4

export function TracePeople({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  const c = tt.collab
  const status = editor.collaboration
  const peers = editor.peers
  if (!peers.length) return null
  const unshown = Math.max(0, peers.length - SHOWN)
  return (
    <div className="ml-auto flex flex-none items-center gap-1.5" role="group" aria-label={c.status} title={status ? c.hint[status.state] : undefined}>
      {peers.length > 0 && (
        <ul className="flex items-center gap-0.5" aria-label={c.people}>
          {peers.slice(0, SHOWN).map((peer) => {
            const on = peer.sessionId === editor.following
            const label = on ? `${c.stopFollowing} — ${c.peer(peer.name, peer.presence.selectionCount)}` : `${c.follow(peer.name)} — ${c.peer(peer.name, peer.presence.selectionCount)}`
            return (
              <li key={peer.sessionId}>
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={label}
                  title={label}
                  onClick={() => editor.follow(on ? null : peer.sessionId)}
                  className={`flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full border-2 px-1 text-[10px] font-semibold text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${on ? 'bg-panel2 underline' : 'bg-panel'}`}
                  style={{ borderColor: peer.color }}
                >
                  {peer.initials}
                </button>
              </li>
            )
          })}
          {unshown ? <li className="px-1 text-[10px]">{c.more(unshown)}</li> : null}
        </ul>
      )}
    </div>
  )
}

/** Whose view this is, over the canvas while following — whatever the window's width. */
export function FollowBanner({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  const c = tt.collab
  const followed = editor.following ? editor.peers.find((p) => p.sessionId === editor.following) : null
  if (!followed) return null
  return (
    <span
      role="status"
      title={c.followHint}
      className="pointer-events-auto absolute top-2 right-2 z-10 flex items-center gap-1.5 rounded-md border-2 bg-panel px-1.5 py-0.5 text-[11px] whitespace-nowrap text-ink shadow"
      style={{ borderColor: followed.color }}
    >
      <span className="font-semibold">{followed.initials}</span>
      <span>{c.following(followed.name)}</span>
      <button type="button" className="cursor-pointer rounded px-1 underline hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={() => editor.follow(null)}>
        {c.stopFollowing}
      </button>
    </span>
  )
}
