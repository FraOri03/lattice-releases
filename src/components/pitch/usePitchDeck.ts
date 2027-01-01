import { savesWhenAsked } from '@/lib/storage/handOver'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { useReadOnly } from '@/lib/collab/useCollab'
import type { PresentationDocMeta } from '@/types/model'
import {
  canRedo as histCanRedo,
  canUndo as histCanUndo,
  commit as histCommit,
  initHistory,
  rebase as histRebase,
  redo as histRedo,
  seal as histSeal,
  undo as histUndo,
  type HistoryState,
} from '@/lib/present/history'
import { loadPitchBody, needsMigration } from '@/lib/pitch/load'
import type { PitchBody } from '@/lib/pitch/model'
import { diffDecks, mergeDecks, type MergeResult } from '@/lib/pitch/merge'
import { reuse } from '@/lib/pitch/parts'
import { dropDraft, readDraft, writeDraft } from '@/lib/pitch/drafts'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { useOnline } from '@/lib/net/useOnline'
import { detached } from '@/lib/async/detached'
import type { DeckRoom } from '@/lib/crdt/pitchDocs'
import type { AgentSession } from '@/lib/pitch/agentSession'
import { useCrdtStore } from '@/lib/crdt/crdtStore'

/**
 * A Pitch deck with undo (43.6): load, migrate, edit, save.
 *
 * The same contract the slide editor had — a bounded history with coalescing,
 * persistence debounced to commit boundaries, "unsaved" derived from the
 * queue — over the new body. A slide deck opened here is migrated in memory
 * and written as a Pitch deck only on the first edit, so opening one to look
 * at it changes nothing on disk.
 *
 * ## The shared deck (44.2)
 *
 * The deck lives in the project's room, part by part (`lib/crdt/pitchDocs`).
 * This device's stored body is shown at once; the room's takes over when it is
 * there, and is given ours when it has none. An edit writes the parts it
 * changed. Somebody else's arrives under the edits made here: what is being
 * typed stays, and undo takes back this session's changes, never theirs.
 */

const SAVE_DEBOUNCE_MS = 600
/** How long the backend is given to say whether it has the deck, before the next connection asks again. */
const ROOM_ANSWER_MS = 10_000

export type PitchPatch = (body: PitchBody) => PitchBody

export interface AgentChange {
  before: PitchBody
  after: PitchBody
}

export interface PitchDeck {
  body: PitchBody | null
  apply: (patch: PitchPatch, opts?: { coalesceKey?: string }) => void
  undo: () => void
  redo: () => void
  seal: () => void
  flush: () => void
  canUndo: boolean
  canRedo: boolean
  readOnly: boolean
  unsaved: boolean
  /** the stored body was a slide deck, migrated when it was opened */
  migrated: boolean
  /** the browser can reach the network (43.14) */
  online: boolean
  /** edits are kept on this device until synced (43.14) */
  localOnly: boolean
  /** the shared deck the local changes were made on */
  base: PitchBody | null
  /** the shared deck as it is now, others' saves included */
  shared: PitchBody | null
  /** merge the local changes into the shared deck and write it (43.14) */
  sync: (prefer: 'local' | 'remote') => Promise<MergeResult | null>
  /** drop the changes kept on this device and take the shared deck (undoable) */
  discardLocal: () => void
  /** what an agent did last in the shared deck (44.5) */
  agent: AgentSession | null
  /** the shared deck before and after the agent's last write, when that came in while the deck was open (44.6) */
  agentChange: AgentChange | null
  /** take that back, or bring it back; how many parts moved */
  swapAgent: () => number
}

const holdsInline = (b: PitchBody) => Object.values(b.assets).some((a) => !a.assetId && a.src?.startsWith('data:'))

/** The copy written to the shared deck says who wrote it. */
function stamped(body: PitchBody, from: PitchBody | null): PitchBody {
  const me = currentIdentity()
  return { ...body, editedBy: { id: me.userId, name: me.name, at: Date.now() }, revision: Math.max(from?.revision ?? 0, body.revision ?? 0) + 1 }
}

export function usePitchDeck(meta: PresentationDocMeta): PitchDeck {
  const persist = useStore((s) => s.persistPresentBody)
  const readOnly = useReadOnly()
  const [unsaved, setUnsaved] = useState(false)
  const [migrated, setMigrated] = useState(false)
  const [agent, setAgent] = useState<AgentSession | null>(null)
  const [agentChange, setAgentChange] = useState<AgentChange | null>(null)
  const agentAt = useRef<number | null>(null)
  const [hist, setHist] = useState<HistoryState<PitchBody> | null>(null)
  /** the deck `hist` was read for: right after a switch it is still the last one, which must not go into this deck's room */
  const [histOf, setHistOf] = useState<string | null>(null)
  const pending = useRef<PitchBody | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const online = useOnline()
  const onlineRef = useRef(online)
  onlineRef.current = online
  // offline-first (43.14): a draft on this device, the shared copy it started from, and the shared copy now
  const [localOnly, setLocalOnly] = useState(false)
  const localOnlyRef = useRef(false)
  const draftOffline = useRef(false)
  const [base, setBase] = useState<PitchBody | null>(null)
  const baseRef = useRef<PitchBody | null>(null)
  const [shared, setSharedState] = useState<PitchBody | null>(null)
  const sharedRef = useRef<PitchBody | null>(null)
  const setShared = (b: PitchBody | null) => {
    sharedRef.current = b
    setSharedState(b)
  }
  const histRef = useRef<HistoryState<PitchBody> | null>(null)
  histRef.current = hist
  const setLocal = (on: boolean) => {
    localOnlyRef.current = on
    setLocalOnly(on)
  }
  const setBaseBody = (b: PitchBody | null) => {
    baseRef.current = b
    setBase(b)
  }

  useEffect(() => {
    let alive = true
    setHist(null)
    setHistOf(null)
    setAgent(null)
    setAgentChange(null)
    agentAt.current = null
    pending.current = null
    void Promise.all([storage.getDocument(meta.id).catch(() => undefined), readDraft(meta.id).catch(() => null)]).then(([raw, draft]) => {
      if (!alive) return
      const sharedBody = loadPitchBody(raw)
      setMigrated(needsMigration(raw))
      setShared(sharedBody)
      // changes left on this device come back as they were, still waiting to sync
      setBaseBody(draft ? draft.base : sharedBody)
      setLocal(!!draft)
      draftOffline.current = draft?.offline ?? false
      setHist(initHistory(draft ? draft.body : sharedBody))
      setHistOf(meta.id)
    })
    return () => {
      alive = false
    }
  }, [meta.id])

  const projectId = meta.projectId
  const room = useRef<DeckRoom | null>(null)
  /** edits saved here before the shared deck was there to take them */
  const unsent = useRef(false)
  const turn = useRef(0)
  const mirror = useRef<number | undefined>(undefined)
  const moving = useRef(false)

  /** The shared deck changed under this session: another person's edit, another device's, an agent's. */
  const follow = useCallback(
    (read: PitchBody) => {
      const before = sharedRef.current
      const now = before ? reuse(before, read) : read
      setShared(now)
      // the copy other surfaces read; whoever wrote the change logs it
      window.clearTimeout(mirror.current)
      mirror.current = window.setTimeout(() => void storage.putDocument(meta.id, now).catch(console.error), SAVE_DEBOUNCE_MS)
      const from = baseRef.current
      if (localOnlyRef.current || !from) return
      setBaseBody(now)
      const mine = (b: PitchBody) => mergeDecks(from, b, now, 'local').body
      if (pending.current) pending.current = mine(pending.current)
      setHist((h) => {
        if (!h) return initHistory(now)
        const next = histRebase(h, mine, (b) => mergeDecks(from, b, now, 'remote').body)
        if (pending.current) pending.current = next.present
        return next
      })
    },
    [meta.id],
  )

  /** Pictures an edit put inside the deck become project files, then the deck is written. */
  const moveOut = useCallback(async (body: PitchBody) => {
    if (moving.current) return
    moving.current = true
    const mine = turn.current
    try {
      const { moveInlineOut } = await import('@/lib/crdt/pitchDocs')
      const { assets } = await moveInlineOut(body)
      if (mine !== turn.current) return
      const swap = (b: PitchBody): PitchBody => {
        const out = { ...b.assets }
        for (const id of Object.keys(out)) if (!out[id].assetId && out[id].src?.startsWith('data:') && assets[id]?.assetId) out[id] = assets[id]
        return { ...b, assets: out }
      }
      pending.current = swap(pending.current ?? histRef.current?.present ?? body)
      setHist((h) => h && histRebase(h, swap, swap))
      setUnsaved(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => flushRef.current(), 0)
    } finally {
      moving.current = false
    }
  }, [])
  const flushRef = useRef<() => void>(() => {})

  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    const body = pending.current
    pending.current = null
    setUnsaved(false)
    if (!body) return
    if (!onlineRef.current || localOnlyRef.current) {
      const from = baseRef.current ?? body
      // back where the shared deck is: nothing left to sync
      if (localOnlyRef.current && diffDecks(from, body).length === 0) {
        setLocal(false)
        void dropDraft(meta.id)
        return
      }
      if (!localOnlyRef.current) draftOffline.current = !onlineRef.current
      setLocal(true)
      void writeDraft(meta.id, { body, base: from, savedAt: Date.now(), offline: draftOffline.current }).catch(console.error)
      return
    }
    const out = stamped(body, sharedRef.current)
    if (!room.current) {
      // still joining: kept here, and written as a change to `base` once the shared deck is there
      unsent.current = !!projectId
      persist(meta.id, out)
      if (!projectId) setBaseBody(body)
      setShared(out)
      return
    }
    if (holdsInline(body)) {
      // safe on this device meanwhile
      persist(meta.id, out)
      void moveOut(body).catch(detached('usePitchDeck: move pictures out of the deck'))
      return
    }
    const written = reuse(out, room.current.write(baseRef.current, out))
    persist(meta.id, written)
    setBaseBody(written)
    setShared(written)
  }, [meta.id, projectId, persist, moveOut])
  flushRef.current = flush

  // join the shared deck once this device's copy is on screen
  const loaded = hist !== null && histOf === meta.id
  const connected = useCrdtStore((s) => s.status === 'connected' && !!projectId && s.attachedProjectId === projectId)
  const offer = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    if (!loaded || !projectId) return
    let alive = true
    let deck: DeckRoom | null = null
    let off: (() => void) | undefined
    const join = async () => {
      const docs = await import('@/lib/crdt/pitchDocs')
      // somebody who may only read has nothing to bring
      if (!alive || (readOnly && !(await docs.isListed(projectId, meta.id))) || !alive) return
      const opened = await docs.openDeck(projectId, meta.id, { editor: true })
      if (!alive) return opened.release()
      deck = opened
      const take = () => {
        const now = alive ? opened.read() : null
        if (!now) return
        room.current = opened
        const did = opened.agent()
        // the first look at the room tells what was there; only what comes after it is news
        // two states of the shared deck, so nothing this person is typing counts as the agent's
        const before = sharedRef.current
        if (agentAt.current !== null && before && did && !did.undone && did.lastAt !== agentAt.current) setAgentChange({ before, after: now })
        else if (did?.undone) setAgentChange(null)
        agentAt.current = did?.lastAt ?? 0
        setAgent((was) => (was?.id === did?.id && was?.lastAt === did?.lastAt && was?.undone === did?.undone ? was : did))
        const early = unsent.current && !localOnlyRef.current
        unsent.current = false
        if (early) pending.current ??= histRef.current?.present ?? null
        follow(now)
        if (early) timer.current = window.setTimeout(() => flushRef.current(), 0)
      }
      off = opened.onRemote(take)
      take()
      const offerOurs = async () => {
        if (room.current || readOnly || !(await docs.roomAnswered(opened, ROOM_ANSWER_MS)) || !alive || room.current) return
        const mine = sharedRef.current
        if (!mine) return
        await docs.shareDeck(projectId, meta.id, opened, mine)
        // as it is there: pictures it held inside are project files now
        take()
      }
      offer.current = offerOurs
      await offerOurs()
    }
    void join().catch(detached('usePitchDeck: join the shared deck'))
    return () => {
      // a counter, not a node: the newest value is the one wanted
      turn.current += 1
      offer.current = null
      const last = pending.current ?? (unsent.current ? (histRef.current?.present ?? null) : null)
      const from = baseRef.current
      if (last && from && !localOnlyRef.current && onlineRef.current && (!room.current || holdsInline(last))) {
        // leaving before the shared deck took this session's edits: hand it the edits, not the deck
        flush()
        void import('@/lib/crdt/pitchDocs').then((m) => m.replaceDeck(projectId, meta.id, last, from)).catch(detached('usePitchDeck: hand over the last edits'))
      } else flush()
      unsent.current = false
      alive = false
      off?.()
      deck?.release()
      room.current = null
    }
  }, [loaded, projectId, meta.id, readOnly, follow, flush])

  // a new connection asks again whether the room has the deck
  useEffect(() => {
    if (connected) void offer.current?.().catch(detached('usePitchDeck: share the deck'))
  }, [connected])

  // another session saved this deck: follow it, unless this one has changes of its own (43.14)
  useEffect(() => {
    let alive = true
    let off: (() => void) | undefined
    void import('@/lib/collab/RealtimeDocumentSync').then(({ realtimeDocumentSync }) => {
      if (!alive) return
      off = realtimeDocumentSync.onRemoteUpdate(meta.id, () => {
        // with the room, the change itself arrives (above)
        if (room.current) return
        void storage.getDocument(meta.id).then((raw) => {
          if (!alive || !raw) return
          const remote = loadPitchBody(raw)
          setShared(remote)
          if (localOnlyRef.current || pending.current) return
          setBaseBody(remote)
          setHist(initHistory(remote))
        }).catch(console.error)
      })
    }).catch(console.error)
    return () => {
      alive = false
      off?.()
    }
  }, [meta.id])

  const sync = useCallback(
    async (prefer: 'local' | 'remote'): Promise<MergeResult | null> => {
      const h = histRef.current
      const from = baseRef.current
      if (!h || !from) return null
      window.clearTimeout(timer.current)
      pending.current = null
      const remote = room.current?.read() ?? loadPitchBody(await storage.getDocument(meta.id).catch(() => undefined))
      const result = mergeDecks(from, h.present, remote, prefer)
      const stampedBody = stamped(result.body, remote)
      const out = room.current ? room.current.write(remote, stampedBody) : stampedBody
      persist(meta.id, out)
      await dropDraft(meta.id)
      setLocal(false)
      draftOffline.current = false
      setBaseBody(result.body)
      setShared(out)
      setUnsaved(false)
      setHist((cur) => (cur ? histCommit(cur, result.body) : cur))
      return result
    },
    [meta.id, persist],
  )

  useEffect(() => () => flush(), [flush])
  useEffect(() => savesWhenAsked(flush), [flush])

  const schedule = useCallback(
    (body: PitchBody) => {
      pending.current = body
      setUnsaved(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, SAVE_DEBOUNCE_MS)
    },
    [flush],
  )

  const apply = useCallback(
    (patch: PitchPatch, opts?: { coalesceKey?: string }) => {
      if (readOnly) return
      setHist((h) => {
        if (!h) return h
        const next = patch(h.present)
        if (Object.is(next, h.present)) return h
        const nh = histCommit(h, next, opts?.coalesceKey)
        schedule(nh.present)
        return nh
      })
    },
    [readOnly, schedule],
  )

  const undo = useCallback(() => {
    setHist((h) => {
      if (!h || !histCanUndo(h)) return h
      const nh = histUndo(h)
      schedule(nh.present)
      return nh
    })
  }, [schedule])

  const redo = useCallback(() => {
    setHist((h) => {
      if (!h || !histCanRedo(h)) return h
      const nh = histRedo(h)
      schedule(nh.present)
      return nh
    })
  }, [schedule])

  const discardLocal = useCallback(() => {
    const now = shared
    if (!now) return
    const { editedBy: _who, ...plain } = now
    void _who
    window.clearTimeout(timer.current)
    pending.current = null
    void dropDraft(meta.id)
    setLocal(false)
    draftOffline.current = false
    setBaseBody(plain as PitchBody)
    setUnsaved(false)
    setHist((cur) => (cur ? histCommit(cur, plain as PitchBody) : cur))
  }, [meta.id, shared])

  const swapAgent = useCallback((): number => {
    // what is being typed goes in first, so that it counts as this person's
    flush()
    const moved = room.current?.swapAgent() ?? 0
    const now = moved ? room.current?.read() : null
    if (now) persist(meta.id, now)
    return moved
  }, [flush, persist, meta.id])

  const seal = useCallback(() => setHist((h) => (h ? histSeal(h) : h)), [])

  return {
    body: loaded ? hist.present : null,
    apply,
    undo,
    redo,
    seal,
    flush,
    canUndo: !!hist && histCanUndo(hist),
    canRedo: !!hist && histCanRedo(hist),
    readOnly,
    unsaved,
    migrated,
    online,
    localOnly,
    base,
    shared,
    sync,
    discardLocal,
    agent,
    agentChange,
    swapAgent,
  }
}
