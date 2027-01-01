import type { ViewMode } from './model.js'

/* ---------------- roles & members (Phase 7) ---------------- */

export type CollabRole = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer'

export const ROLE_LABEL: Record<CollabRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  commenter: 'Commenter',
  viewer: 'Viewer',
}

export const ROLE_DESCRIPTION: Record<CollabRole, string> = {
  owner: 'Full access — delete project, transfer ownership, manage everything',
  admin: 'Manage files and members (except the owner), edit all content',
  editor: 'Create, edit and delete boards, docs, sheets, presentations and code',
  commenter: 'View everything, add comments, resolve own comments',
  viewer: 'Read-only access',
}

export type MemberStatus = 'active' | 'pending' | 'removed'

export interface ProjectMember {
  userId: string
  name: string
  email: string
  avatarUrl: string
  role: CollabRole
  joinedAt: number
  invitedBy: string
  status: MemberStatus
  /** last presence heartbeat we know of (any provider) */
  lastActiveAt?: number
  updatedAt: number
}

/* ---------------- invitations ---------------- */

/**
 * `declined` is the recipient's answer; `revoked` is the sender's. They were
 * one value until 18.1, which meant an audit trail could not tell "they said
 * no" from "we changed our mind" (#88).
 */
export type InviteStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'revoked'
  | 'expired'

export interface ProjectInvite {
  id: string
  projectId: string
  email: string
  role: CollabRole
  /**
   * SHA-256 of the token the link carries. This is what the server stores
   * and compares against, and it is safe to hand to anyone who may see the
   * invitation: it grants nothing.
   */
  tokenHash: string
  /**
   * The token itself, present ONLY on the copy held by whoever minted it.
   *
   * The server returns it exactly once, in the reply to `create` and
   * `resend`, because that reply is the one moment a link can be built. It
   * is never on an invitation loaded from the server afterwards — that copy
   * carries the digest and nothing else, which is what makes listing
   * invitations safe.
   */
  token?: string
  createdAt: number
  invitedBy: string
  invitedByName: string
  status: InviteStatus
  /**
   * When this invitation stops being acceptable. Always set from 18.1: an
   * invitation without a deadline is a permanent grant to whoever ends up
   * holding the mailbox.
   */
  expiresAt: number
  resentAt?: number
  acceptedAt?: number
  /** The userId that accepted. Set by 18.3, which is what verifies it. */
  acceptedBy?: string
  updatedAt: number
}

/* ---------------- presence ---------------- */

export interface PresenceLocation {
  mode: ViewMode
  boardId?: string
  entityKind?: 'doc' | 'code' | 'sheet' | 'note' | 'asset'
  entityId?: string
  entityTitle?: string
}

export interface PresencePeer {
  /** unique per tab/session — one user can appear from several tabs */
  sessionId: string
  userId: string
  name: string
  avatarUrl?: string
  /** stable per-user accent color for cursors/outlines */
  color: string
  projectId: string
  location: PresenceLocation
  /** live cursor in board flow coordinates */
  cursor?: { boardId: string; x: number; y: number }
  /** board node ids this peer has selected */
  selection?: string[]
  /** entity the peer is actively editing right now */
  editing?: { kind: 'doc' | 'code' | 'sheet'; id: string; title: string; detail?: string }
  /**
   * transient drag state (Phase 8): node geometry while the peer drags,
   * rendered as a live outline; the final position arrives as a CRDT op
   * on drag end. Never persisted.
   */
  dragging?: {
    boardId: string
    nodes: Record<string, { x: number; y: number; w?: number; h?: number }>
  }
  /** selected cell/range in a spreadsheet (Phase 8 presence) */
  sheetCell?: { sheetId: string; sheetName: string; r: number; c: number }
  /** cursor line in a code file (Phase 8 presence) */
  codeLine?: { codeId: string; line: number }
  /**
   * Where this peer is in a creative document (26.13): its selection (ids up
   * to a cap, the full count and the bounds), its pointer and the rectangle
   * it sees, all in document space. Transient, like every field here.
   */
  creative?: {
    modeId: string
    documentId: string
    selection: string[]
    selectionCount: number
    selectionBounds?: { x: number; y: number; width: number; height: number }
    cursor?: { x: number; y: number }
    view?: { x: number; y: number; width: number; height: number }
  }
  /**
   * An AI generation this peer is running right now (Phase 21.7).
   *
   * Presence rather than durable state, and that is the whole design: a job
   * is interesting while it runs and uninteresting the moment it ends,
   * because what it produced is an asset and the asset speaks for itself. It
   * also costs nothing to add while the room is open and is impossible to
   * retrofit onto a job that has already finished.
   *
   * It carries no prompt and no parameters. What a collaborator needs to
   * know is that something is being generated, by whom, and on what — not
   * what somebody typed.
   */
  generating?: {
    /** The catalogue action, so the surface can name it in the reader's language. */
    actionId: string
    /** The correlation id (21.11), so two people can talk about the same job. */
    traceId: string
    /** The asset or object it is working on, when the action has one. */
    targetId?: string
    startedAt: number
  }
  lastSeenAt: number
}

/* ---------------- soft file locks (code collaboration) ---------------- */

export interface FileLock {
  fileId: string
  projectId: string
  userId: string
  userName: string
  sessionId: string
  acquiredAt: number
  /** heartbeat — locks expire when this goes stale */
  renewedAt: number
}

/** Lock freshness window: a lock older than this is considered released. */
export const LOCK_TTL_MS = 45_000

/* ---------------- comments ---------------- */

export type CommentTargetType =
  | 'board' // free pin on the canvas (anchor.x/y in flow coords)
  | 'area' // rectangular region of a board (thread.area holds geometry)
  | 'card' // any board card (pin follows the card)
  | 'section'
  | 'doc'
  | 'code'
  | 'sheet'
  | 'asset'
  | 'webembed'
  /** an object, a point or an area of a creative document (26.13); targetId is the document */
  | 'creative'

/**
 * Area comment geometry (Phase 8): a translucent rectangle drawn over
 * the board in FLOW coordinates. Lives on its thread (thread.area), so
 * it persists, merges and syncs exactly like every other comment.
 */
export interface CommentArea {
  id: string
  boardId: string
  projectId: string
  x: number
  y: number
  width: number
  height: number
  threadId: string
  authorId: string
  createdAt: number
  updatedAt: number
  resolved: boolean
  color: string
  metadata: Record<string, unknown>
}

export interface CommentAnchor {
  /** board the pin lives on (board/card/section targets) */
  boardId?: string
  /** free-pin position in flow coordinates (board target) */
  x?: number
  y?: number
  /** 1-based line for code comments */
  line?: number
  /** spreadsheet cell (Phase 8) */
  cell?: { r: number; c: number; sheetName?: string }
  /**
   * Where on a creative document (26.13): on an object — kept as fractions
   * of its bounds, so the pin follows it — on a point, or on an area, both in
   * document space. See `lib/creative/services/comments.ts`.
   */
  creative?: {
    documentId: string
    documentTitle?: string
    objectId?: string
    objectName?: string
    u?: number
    v?: number
    x: number
    y: number
    width?: number
    height?: number
    /**
     * On words (29.14): which of the document's texts, where in it they were,
     * what they said, and — as Yjs relative positions, base64 — the letters
     * they begin and end at. See `modes/folio/editor/comments.ts`.
     */
    text?: { storyId: string; start: number; end: number; quote: string; from?: string; to?: string }
  }
}

export interface CommentReply {
  id: string
  authorId: string
  authorName: string
  authorAvatar?: string
  body: string
  createdAt: number
  updatedAt: number
}

export interface CommentThread {
  id: string
  projectId: string
  targetType: CommentTargetType
  targetId: string
  anchor?: CommentAnchor
  authorId: string
  authorName: string
  authorAvatar?: string
  body: string
  /** @mentioned member names (lowercased) */
  mentions: string[]
  createdAt: number
  updatedAt: number
  resolved: boolean
  resolvedBy?: string
  resolvedByName?: string
  replies: CommentReply[]
  /** rectangle geometry when targetType === 'area' */
  area?: CommentArea
  /* ---- Comments 2.0 (Phase 8) ---- */
  /** member this thread is assigned to */
  assigneeId?: string
  assigneeName?: string
  /** epoch ms due date */
  dueAt?: number
  /** emoji → user ids who reacted */
  reactions?: Record<string, string[]>
  /**
   * Deleted at this moment (#773): the thread is a tombstone, kept only so
   * the deletion outranks the live copies other tabs and devices still hold.
   * Never shown; see `collabStore.deletedComments`.
   */
  deletedAt?: number
}

/* ---------------- notifications (Phase 8) ---------------- */

export type NotificationType =
  | 'mention'
  | 'reply'
  | 'assignment'
  | 'invite'
  | 'comment-resolved'
  | 'version-restored'
  | 'drive-failure'
  | 'realtime-failure'
  | 'github-sync'
  | 'conversion'
  /** An AI generation reached a terminal state (21.3). */
  | 'ai-job'

/**
 * A local, per-user notification. Derived from synced state (comments,
 * invites, sync status) on THIS device — read state never leaves it.
 * `link` deep-links to the target: threads focus (and area comments
 * zoom), code lines reveal, sheet cells select.
 */
export interface AppNotification {
  id: string
  projectId: string
  type: NotificationType
  title: string
  body: string
  createdAt: number
  read: boolean
  link?: {
    kind: 'thread' | 'doc' | 'sheet' | 'code' | 'board'
    id: string
    threadId?: string
  }
}

/* ---------------- activity log ---------------- */

export type ActivityType =
  | 'project.created'
  | 'member.invited'
  | 'member.joined'
  | 'member.role-changed'
  | 'member.removed'
  | 'file.imported'
  | 'doc.edited'
  | 'code.edited'
  | 'sheet.edited'
  | 'present.edited'
  | 'board.card-moved'
  | 'board.card-added'
  | 'board.card-deleted'
  | 'comment.added'
  | 'comment.resolved'
  | 'version.created'
  | 'version.restored'
  | 'github.sync'
  | 'drive.sync'
  | 'export'

export interface ActivityEvent {
  id: string
  projectId: string
  type: ActivityType
  actorId: string
  actorName: string
  at: number
  /** human-readable one-liner, already resolved (“Ada moved ‘Roadmap’”) */
  message: string
  targetId?: string
}

/* ---------------- version history ---------------- */

export type VersionTargetType =
  | 'board'
  | 'doc'
  | 'code'
  | 'sheet'
  | 'present'
  | 'project'
  /** a creative document (26.13): captured and restored by its environment */
  | 'creative'

export interface VersionEntry {
  id: string
  projectId: string
  targetType: VersionTargetType
  targetId: string
  targetTitle: string
  createdAt: number
  createdBy: string
  createdByName: string
  label: string
  changeSummary: string
  /** StorageProvider document key holding the snapshot payload */
  snapshotRef: string
  /**
   * The body was too large to mirror into the collab room (26.13 says so in
   * the list): restorable on the device that took it, listed everywhere.
   */
  deviceOnly?: boolean
}

/* ---------------- provider messages ---------------- */

export type CollabMessageType =
  | 'presence' // full peer state (heartbeat)
  | 'presence-bye' // tab closing
  | 'board-op' // node moved/resized/added/removed
  | 'doc-update' // a document body was saved
  | 'lock' // file lock acquired/renewed
  | 'unlock'
  | 'lock-request' // "may I edit?" ping to the lock holder
  | 'collab-state' // members/invites/comments/activity/versions changed
  | 'access-changed' // server: somebody's role on this project just changed

export interface CollabMessage {
  type: CollabMessageType
  projectId: string
  /** sending session (never echo back to the sender) */
  senderId: string
  at: number
  payload: unknown
}

/**
 * The payload of an `access-changed` frame (22.15).
 *
 * Broadcast by `/api/realtime/rooms` after it rewrites an ACL, so a member
 * whose role just changed learns it within the second rather than at the
 * next reconnect. `senderId` is the literal string `'server'`: this is the
 * one frame no browser produces.
 *
 * It is a courtesy, not the enforcement. The enforcement is the token
 * revocation the same endpoint performs, which a tampered client cannot
 * decline — this frame only decides whether the person sees an explanation
 * or a mystery disconnection.
 */
export interface AccessChangedPayload {
  email: string
  role: CollabRole | null
}

/** What a provider can honestly deliver — surfaced in the UI. */
export interface CollabCapabilities {
  presence: boolean
  liveCursors: boolean
  liveBoardOps: boolean
  liveDocuments: boolean
  /** how quickly peers see changes */
  latency: 'instant' | 'seconds' | 'minutes' | 'none'
  scope: 'this browser' | 'same Google Drive' | 'anywhere'
  /* ---- Phase 8: CRDT-era capabilities ---- */
  /** granular CRDT board operations (not full-board rebroadcast) */
  boardRealtime: boolean
  /** rich documents merge through Yjs (no last-writer-wins) */
  documentCRDT: boolean
  /** code files merge through Yjs */
  codeCRDT: boolean
  /** comments/areas appear on peers without polling */
  commentsRealtime: boolean
  /** the backend independently rejects unauthorized operations */
  serverPermissions: boolean
  /** offline edits are queued and deterministically merged on reconnect */
  offlineRecovery: boolean
}

/* ---------------- realtime connection state (Phase 8) ---------------- */

export type RealtimeStatus =
  | 'unconfigured' // no realtime backend in this build — honest setup state
  | 'no-account' // backend configured but user is not signed in with Google
  | 'inactive' // configured but not currently attached to a project room
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'unauthorized' // server rejected this user for the project room
  | 'error'
