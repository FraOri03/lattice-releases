import type * as Y from 'yjs'
import type { CommentThread, VersionEntry } from '@/types/collab'
import { stateVectorOf, unseenVector, creativePresence, creativeSync, followView, hasSeen, peersIn, selectionPresence, type CollaborationStatus, type CreativePeer, type CreativePresence, type CreativePresenceChannel, type CreativeSyncHandle, type CreativeSyncProvider } from '../../../services/collaboration'
import { creativeComments, type CreativeCommentAnchor, type CreativeCommentChannel } from '../../../services/comments'
import { plainText } from '../../../services/richText'
import { SharedImages } from '../../../services/sharedImages'
import type { TextMove } from '../../../services/sharedText'
import { creativeVersions, type CreativeVersionChannel } from '../../../services/versions'
import type { Point } from '../../../object/transform'
import { visibleRect } from '../../../shell/viewport'
import { FolioCrdt } from '../model/crdt'
import { diffPayloads } from '../model/diff'
import { applyFolioPatch, type FolioPatch } from '../model/patch'
import { filesNamed } from '../model/share'
import { overMoves, rebaseHistory, rebasePatch } from '../model/rebase'
import { FOLIO_MODE_ID, type FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import type { Author } from './review'
import { ENGLISH_VERSIONS, type VersionWords } from './versions'

/**
 * Who else is at the publication (29.14): the shared state it is bound to, the
 * people in it, their comments and its versions.
 *
 * The publication opens from its own copy, at once; joining the others happens
 * behind that, and adds what the two copies do not share. A change by somebody
 * else is not a step of this person's history: it is put under it
 * ({@link rebaseHistory}), so that undo takes back one's own work and leaves
 * theirs. While a gesture is under way what arrives waits for it to end.
 */

export interface CompanyOptions {
  /** The shared state's provider: the app's by default, `null` for none. */
  sync?: CreativeSyncProvider | null
  presence?: CreativePresenceChannel | null
  comments?: CreativeCommentChannel | null
  versions?: CreativeVersionChannel | null
}

/** How long the backend's copy is waited for before this device's is taken as the start. */
const SYNC_WAIT_MS = 2500
/** Presence is said at most this often. */
const PRESENCE_MS = 50

const pick = <T,>(given: T | null | undefined, own: () => T | null): T | null => (given === undefined ? own() : given)

/** What changed between two readings of a text, as one stretch: for when nobody says it change by change. */
function moveBetween(a: string, b: string): TextMove | null {
  if (a === b) return null
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return { at: head, removed: a.length - head - tail, added: b.length - head - tail }
}

/** What of the texts changed from one publication to another, where nobody said (`known`) what was done to them. */
function movesBetween(before: FolioPayload, next: FolioPayload, known?: ReadonlyMap<string, readonly TextMove[] | null>): Map<string, readonly TextMove[]> {
  const all = new Map<string, readonly TextMove[]>()
  for (const [id, s] of Object.entries(before.stories)) {
    const now = next.stories[id]
    if (!now || now.content === s.content) continue
    const said = known?.get(id)
    const move = said ? null : moveBetween(plainText(s.content), plainText(now.content))
    const list = said ?? (move ? [move] : [])
    if (list.length) all.set(id, list)
  }
  return all
}

const NOTHING: FolioPatch = { op: 'batch', patches: [] }

export class Company {
  status: CollaborationStatus | null = null
  peers: readonly CreativePeer[] = []
  /** The person whose view this one is kept on. */
  following: string | null = null
  threads: readonly CommentThread[] = []
  focused: string | null = null
  showResolved = false
  /** What the comment being written on the canvas is about. */
  composing: CreativeCommentAnchor | null = null
  versions: readonly VersionEntry[] = []
  /** Steps since the last version, and when that was. */
  readonly since = { edits: 0, at: 0, base: null as FolioPayload | null }
  /** This person, as the others know them. */
  me: Author = { by: 'me', name: '' }
  /** Text written and deleted is marked, to be accepted or not, instead of changed. */
  suggesting = false
  /** What a version says of itself, in the reader's language. */
  versionWords: VersionWords = ENGLISH_VERSIONS

  readonly comments: CreativeCommentChannel | null
  readonly versionService: CreativeVersionChannel | null
  private readonly sync: CreativeSyncProvider | null
  private readonly presence: CreativePresenceChannel | null
  private readonly origin = {}
  private bound: { crdt: FolioCrdt; handle: CreativeSyncHandle; off: () => void; offReplaced: () => void } | null = null
  private pictures: SharedImages | null = null
  private opened: FolioPayload | null = null
  /** What the copy opened had seen of the shared state. */
  private seen: string | null = null
  /** Something was changed here that no shared state was told of. */
  private alone: string | null = null
  private waiting = false
  private offs: (() => void)[] = []
  private offPresence: (() => void) | null = null
  private cursor: Point | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private saidAt = 0
  private ended = false

  constructor(
    private readonly editor: FolioEditor,
    options: CompanyOptions,
    private readonly now: () => number,
  ) {
    this.sync = pick(options.sync, creativeSync)
    this.presence = pick(options.presence, creativePresence)
    this.comments = pick(options.comments, creativeComments)
    this.versionService = pick(options.versions, creativeVersions)
  }

  /* ------------------------------ the shared state ------------------------------ */

  /** Somebody who may look at the publication and not change it. */
  private get readOnly(): boolean {
    return this.sync?.readOnly?.(this.editor.projectId) ?? false
  }

  get shared(): boolean {
    return !!this.bound
  }

  /** The publication is open: join whoever is there. */
  start(): void {
    const { editor } = this
    const documentId = editor.documentId
    if (!documentId) return
    this.opened = editor.payload
    this.seen = editor.syncedAt
    this.since.at = this.now()
    this.offs.push(editor.subscribe(() => this.announce()))
    const read = (channel: { subscribe(fn: () => void): () => void } | null, refresh: () => void) => {
      if (!channel) return
      const go = () => {
        if (this.ended) return
        refresh()
        editor.touch()
      }
      this.offs.push(channel.subscribe(go))
      refresh()
    }
    read(this.comments, () => {
      this.threads = [...this.comments!.threads(editor.projectId, documentId)].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
      if (this.focused && !this.threads.some((t) => t.id === this.focused)) this.focused = null
    })
    read(this.versionService, () => (this.versions = this.versionService!.list(editor.projectId, documentId)))
    this.enter()
    void this.bind(documentId)
  }

  private async bind(documentId: string): Promise<void> {
    const { sync, editor } = this
    if (!sync) return
    const pictures = (this.pictures = new SharedImages({ projectId: editor.projectId, documentId, named: () => (editor.payload ? filesNamed(editor.payload) : []), readOnly: () => this.readOnly }))
    let shown = editor.payload?.tree
    this.offs.push(
      () => pictures.release(),
      editor.subscribe(() => {
        const tree = editor.payload?.tree
        if (tree !== shown && this.bound) pictures.changed()
        shown = tree
      }),
    )
    const said = () => {
      this.status = sync.status(editor.projectId)
      if (this.bound) pictures.status(this.status)
      editor.touch()
    }
    this.offs.push(sync.subscribe(() => !this.ended && said()))
    said()
    let handle: CreativeSyncHandle
    try {
      handle = await sync.open(editor.projectId, documentId)
    } catch (error) {
      if (this.ended) return
      this.status = { state: 'error', pending: 0, detail: (error as Error)?.message ?? null }
      return editor.touch()
    }
    if (this.ended) return handle.release()
    // the backend's copy, if one is coming, before deciding whose the start is
    await handle.whenSynced(SYNC_WAIT_MS)
    if (this.ended) return handle.release()
    const offReplaced = handle.onReplaced((doc) => !this.ended && this.attach(handle, doc, offReplaced))
    this.attach(handle, handle.doc, offReplaced)
  }

  private attach(handle: CreativeSyncHandle, doc: Y.Doc, offReplaced: () => void): void {
    const { editor } = this
    const again = !!this.bound
    this.bound?.off()
    this.bound?.crdt.destroy()
    this.bound = null
    editor.setPreview(null)
    const mine = editor.payload
    if (!mine) return
    const crdt = new FolioCrdt(doc, this.origin)
    // somebody who may only look does not start it
    if (crdt.isEmpty && !this.readOnly) crdt.seed(mine)
    if (crdt.isEmpty) return crdt.destroy()
    this.bound = { crdt, handle, off: crdt.onRemote(() => this.arrived()), offReplaced }
    if (this.sync) this.pictures?.status(this.sync.status(editor.projectId))
    const theirs = crdt.project(mine)
    const { opened, seen } = this
    this.opened = null
    this.seen = null
    this.alone = null
    const apart = !again && !!seen && !hasSeen(doc, seen)
    // the copy on the shelf is to say that it has met the others
    if (editor.syncedAt && !hasSeen(doc, editor.syncedAt)) editor.keep()
    if (theirs === mine) return editor.touch()
    // work of this copy the shared state never had: all of it, when it was made where the others could not be reached — and then
    // nothing of theirs is taken for deleted — or what was done here since it was opened
    if (apart) {
      this.adopt(theirs)
      return void editor.applyAsIs(diffPayloads(theirs, mine, { keep: true }), editor.text.joined)
    }
    // the same publication under another state: theirs, and what of this person's it does not have yet
    const lacking = again ? diffPayloads(theirs, mine, { keep: true }) : opened && opened !== mine ? overMoves(diffPayloads(opened, mine) ?? NOTHING, movesBetween(opened, theirs)) : null
    const patch = lacking && rebasePatch(theirs, lacking)
    // each of those is already a step of this person's history
    this.adopt(patch ? this.write(theirs, patch, applyFolioPatch(theirs, patch)) : theirs)
  }

  /** Write a change made here where the others read it, and say what the publication is after it. */
  write(before: FolioPayload, patch: FolioPatch, after: FolioPayload): FolioPayload {
    const { bound } = this
    if (this.readOnly) return after
    if (!bound) {
      this.alone ??= unseenVector()
      return after
    }
    return bound.crdt.commit(before, patch, after) ? bound.crdt.project(after) : after
  }

  /** Bring a change up to what has arrived since it was thought of. */
  upToDate(patch: FolioPatch): FolioPatch | null {
    if (!this.waiting) return patch
    const moves = this.takeIn()
    const p = this.editor.payload!
    const over = overMoves(patch, moves)
    return over && rebasePatch(p, over)
  }

  /** A step of the history, on the publication as others have changed it. */
  onNow(patch: FolioPatch): FolioPatch | null {
    return this.bound ? rebasePatch(this.editor.payload!, patch) : patch
  }

  private arrived(): void {
    this.waiting = true
    if (!this.editor.busy) this.takeIn()
  }

  /** The gesture is over: what waited for it. */
  resumeReading(): void {
    if (this.waiting) this.takeIn()
  }

  private takeIn(): ReadonlyMap<string, readonly TextMove[] | null> {
    this.waiting = false
    const { bound, editor } = this
    if (!bound || !editor.payload) return new Map()
    const moves = bound.crdt.takeMoves()
    this.adopt(bound.crdt.project(editor.payload), moves)
    return moves
  }

  /** The publication becomes what everybody has: a step in nobody's history. */
  private adopt(next: FolioPayload, moves?: ReadonlyMap<string, readonly TextMove[] | null>): void {
    const { editor } = this
    const before = editor.payload!
    if (next === before) return
    const all = movesBetween(before, next, moves)
    let { history } = editor
    for (const [id, list] of all) history = rebaseHistory(history, id, list)
    editor.history = history
    editor.receive(next, all)
  }

  /** What the copy about to be saved has seen of the shared state; when it was changed apart from it, that nobody has seen that. */
  get stateVector(): string | null {
    return this.bound ? stateVectorOf(this.bound.crdt.doc) : this.alone
  }

  textOf(storyId: string): Y.Text | null {
    return this.bound?.crdt.text(storyId) ?? null
  }

  /* ------------------------------ the people ------------------------------ */

  /** Be seen in the publication, and see who else is. */
  enter(): void {
    const { presence, editor } = this
    if (!presence || this.offPresence || !editor.documentId) return
    const refresh = () => {
      if (this.ended) return
      this.peers = peersIn(presence.peers(), editor.documentId!)
      if (this.following && !this.followed) this.following = null
      this.keepUp()
      editor.touch()
    }
    this.offPresence = presence.subscribe(refresh)
    refresh()
    this.announce(true)
  }

  leave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.offPresence?.()
    this.offPresence = null
    this.presence?.publish(null)
    this.peers = []
    this.following = null
  }

  get followed(): CreativePeer | null {
    return this.peers.find((p) => p.sessionId === this.following) ?? null
  }

  /** Keep the view on somebody's, or with `null` stop. Moving it oneself stops it too. */
  follow(sessionId: string | null): void {
    this.following = sessionId
    if (sessionId && !this.followed) this.following = null
    this.keepUp()
    this.editor.touch()
  }

  private keepUp(): void {
    const { followed, editor } = this
    const view = followed && followView(editor.viewport, followed)
    if (!view) return
    // somebody else's view is not this person moving theirs
    const { following } = this
    editor.setViewport(view)
    this.following = following
  }

  private state(): CreativePresence | null {
    const { editor } = this
    const { documentId } = editor
    if (!documentId) return null
    // a master's pages are nowhere in the publication's
    const here = editor.scope.kind === 'document'
    const ids = here ? [...editor.selected] : []
    return { modeId: FOLIO_MODE_ID, documentId, ...selectionPresence(ids, here ? editor.boundsOf(ids) : null), ...(here && this.cursor ? { cursor: this.cursor } : {}), ...(here ? { view: visibleRect(editor.viewport) } : {}) }
  }

  private said = ''
  private announce(now = false): void {
    const { presence } = this
    if (!presence || !this.offPresence || this.ended || this.editor.phase.kind !== 'ready') return
    const send = () => {
      this.timer = null
      const state = this.state()
      const words = JSON.stringify(state)
      if (!state || words === this.said) return
      this.said = words
      this.saidAt = this.now()
      presence.publish(state)
    }
    const wait = PRESENCE_MS - (this.now() - this.saidAt)
    if (now) this.said = ''
    if (now) send()
    else this.timer ??= setTimeout(send, Math.max(0, wait))
  }

  /** Where the pointer is on the pasteboard, or `null` when it has left it. */
  point(at: Point | null): void {
    this.cursor = at
    this.announce()
  }

  end(): void {
    if (this.ended) return
    this.leave()
    this.ended = true
    for (const off of this.offs) off()
    this.offs = []
    this.bound?.off()
    this.bound?.offReplaced()
    this.bound?.crdt.destroy()
    this.bound?.handle.release()
    this.bound = null
  }
}
