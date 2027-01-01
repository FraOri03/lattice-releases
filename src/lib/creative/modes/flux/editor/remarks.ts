import type { CommentThread } from '@/types/collab'
import { creativeAnchorOf, creativeComments, type CreativeCommentAnchor, type CreativeCommentChannel } from '../../../services/comments'
import { framesToSeconds, secondsToFrame } from '../model/time'
import { isClip, isSequence, type ClipObject, type SequenceObject } from '../model/types'
import type { FluxEditor } from './editor'

/**
 * Comments on a film (30.3, 30.13): the app's own (`services/comments.ts`), said
 * of a time and not of a place.
 *
 * | on | is kept by | and when that goes |
 * |---|---|---|
 * | a clip | the clip, and how far along it | *detached*: shown at the moment it was |
 * | a stretch, or a moment | the sequence, and its seconds | detached with the sequence |
 *
 * `x` is seconds of the sequence and `width` how many: a sequence that changes its
 * rate keeps its comments where they were.
 */

export type RemarkPlace = 'clip' | 'range' | 'moment' | 'orphaned'

export interface PlacedRemark {
  thread: CommentThread
  n: number
  on: RemarkPlace
  /** The sequence it is in; null when that is gone. */
  sequenceId: string | null
  /** Frames of that sequence. */
  at: number
  to: number
}

const sequenceOf = (e: FluxEditor, c: ClipObject): SequenceObject | null => {
  const objects = e.payload?.tree.objects
  const s = objects?.[objects[c.parentId ?? '']?.parentId ?? '']
  return isSequence(s) ? s : null
}

function placed(e: FluxEditor, a: CreativeCommentAnchor): Omit<PlacedRemark, 'thread' | 'n'> {
  const o = a.objectId ? e.payload?.tree.objects[a.objectId] : undefined
  if (isClip(o)) {
    const at = o.domain.start + Math.min(o.domain.duration - 1, Math.floor((a.u ?? 0) * o.domain.duration))
    return { on: 'clip', sequenceId: sequenceOf(e, o)?.id ?? null, at, to: at }
  }
  if (isSequence(o)) {
    const frame = (seconds: number) => Math.max(0, secondsToFrame(seconds, o.domain.rate))
    const at = frame(a.x)
    return a.width ? { on: 'range', sequenceId: o.id, at, to: frame(a.x + a.width) } : { on: 'moment', sequenceId: o.id, at, to: at }
  }
  const s = e.sequence
  const at = s ? Math.max(0, secondsToFrame(a.x, s.domain.rate)) : 0
  return { on: 'orphaned', sequenceId: null, at, to: at }
}

/** Which one the app is asked for: a test gives its own. */
const channels = new WeakMap<FluxEditor, CreativeCommentChannel>()
export const giveComments = (e: FluxEditor, channel: CreativeCommentChannel): void => void channels.set(e, channel)
export const commentsOf = (e: FluxEditor): CreativeCommentChannel | null => channels.get(e) ?? creativeComments()

/** Every comment there is on the project, in the order they were made. */
export function remarksOf(e: FluxEditor, solved = false): PlacedRemark[] {
  const channel = commentsOf(e)
  if (!channel || !e.documentId || !e.payload) return []
  return [...channel.threads(e.projectId, e.documentId)]
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .flatMap((thread, i) => {
      const a = creativeAnchorOf(thread)
      return a && (solved || !thread.resolved) ? [{ thread, n: i + 1, ...placed(e, a) }] : []
    })
}

/** What one made now is about: the clip selected, when it is looked at; the stretch marked; or the moment. */
export function newRemark(e: FluxEditor): { anchor: CreativeCommentAnchor; on: RemarkPlace; at: number; to: number } | null {
  const s = e.sequence
  if (!s || !e.documentId) return null
  const base = { documentId: e.documentId, documentTitle: e.title, y: 0 }
  const chosen = e.selection()
  const [c] = chosen
  if (c && chosen.every((x) => x.domain.link === c.domain.link || chosen.length === 1)) {
    const along = e.frame - c.domain.start
    const inside = along >= 0 && along < c.domain.duration ? along : 0
    const at = c.domain.start + inside
    return { on: 'clip', at, to: at, anchor: { ...base, objectId: c.id, objectName: c.name, u: (inside + 0.5) / c.domain.duration, v: 0.5, x: framesToSeconds(at, s.domain.rate) } }
  }
  const { in: from, out: to } = s.domain.range
  const on = { ...base, objectId: s.id, objectName: s.name }
  if (from !== null && to !== null && to > from) return { on: 'range', at: from, to, anchor: { ...on, x: framesToSeconds(from, s.domain.rate), width: framesToSeconds(to - from, s.domain.rate), height: 1 } }
  return { on: 'moment', at: e.frame, to: e.frame, anchor: { ...on, x: framesToSeconds(e.frame, s.domain.rate) } }
}

/** Say something about it. Not an edit of the film: nothing to save, nothing to undo. */
export function addRemark(e: FluxEditor, body: string, anchor: CreativeCommentAnchor): CommentThread | null {
  return e.documentId ? (commentsOf(e)?.add(e.projectId, e.documentId, body, anchor) ?? null) : null
}

/** Go to what one is about. */
export function goToRemark(e: FluxEditor, r: PlacedRemark): void {
  if (r.sequenceId && r.sequenceId !== e.sequenceId) e.openSequence(r.sequenceId)
  const id = creativeAnchorOf(r.thread)?.objectId
  if (r.on === 'clip' && id) e.select([id])
  e.goTo(r.at)
  e.reveal(r.at)
}
