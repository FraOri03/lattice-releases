import { useMemo, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { collabCopy } from '@/lib/i18n/pitchCollabMessages'
import { toast } from '@/components/ui/Toaster'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { usePeers } from '@/lib/collab/useCollab'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { loadPitchBody } from '@/lib/pitch/load'
import { diffDecks, mergeDecks, type DeckChange } from '@/lib/pitch/merge'
import type { PitchBody } from '@/lib/pitch/model'
import type { PresentationDocMeta } from '@/types/model'
import type { VersionEntry } from '@/types/collab'
import type { PitchDeck } from './usePitchDeck'

/**
 * Collaboration and recovery (43.14, frame 557:110678).
 *
 * What this device holds that the shared deck does not, listed by scene and
 * author; what others changed meanwhile; where the two overlap; and the deck's
 * versions — the local changes, the latest shared copy, the named and
 * automatic versions and the imported original — to preview or restore. A
 * restore is an edit like any other: it can be undone, and the state it
 * replaces is kept as a version first.
 */

interface Props {
  meta: PresentationDocMeta
  deck: PitchDeck
  sceneId: string
  onBack: () => void
  onPreview: (body: PitchBody) => void
}

type Selection = 'current' | 'shared' | string

const when = (at: number | undefined, locale: string) =>
  at ? new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : ''

/** The copy without the stamp of who wrote it: what the editor holds. */
const unstamped = (b: PitchBody): PitchBody => {
  const { editedBy: _who, ...rest } = b
  void _who
  return rest as PitchBody
}

export function CollabMode({ meta, deck, sceneId, onBack, onPreview }: Props) {
  const locale = useLocale()
  const tx = collabCopy[locale]
  const projectId = useStore((s) => s.activeProjectId)
  const members = useCollabStore((s) => s.members[projectId])
  const versions = useCollabStore((s) => s.versions[projectId])
  const peers = usePeers().filter((p) => p.editing?.id === meta.id)
  const me = currentIdentity()
  const [prefer, setPrefer] = useState<'local' | 'remote'>('local')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<Selection | null>(null)

  const { body, base, shared, localOnly, online } = deck
  const ours = useMemo(() => (body && base && localOnly ? diffDecks(base, body) : []), [body, base, localOnly])
  const theirs = useMemo(() => (shared && base && localOnly ? diffDecks(base, unstamped(shared)) : []), [shared, base, localOnly])
  const overlaps = useMemo(
    () => new Set(body && base && shared && localOnly ? mergeDecks(base, body, unstamped(shared), prefer).overlaps.map((o) => o.key) : []),
    [body, base, shared, localOnly, prefer],
  )
  const state: 'offline' | 'pending' | 'synced' = !online ? 'offline' : localOnly ? 'pending' : 'synced'
  const mine = (versions ?? []).filter((v) => v.targetId === meta.id)
  const choice: Selection = selected ?? (localOnly ? 'current' : 'shared')

  if (!body) return null

  /* ---------------- naming a change ---------------- */

  // a collaborator's change is named as it is in the shared deck, one's own as it is here
  const sceneName = (sid: string | undefined, theirs = false) => {
    for (const from of theirs ? [shared, body, base] : [body, shared, base]) {
      const i = from?.scenes.findIndex((s) => s.id === sid) ?? -1
      if (from && i >= 0) return tx.sceneLabel(i + 1, from.scenes[i].title)
    }
    return tx.sceneLabel(0, '')
  }
  const componentName = (sid: string, cid: string, theirs = false) => {
    for (const from of theirs ? [shared, body, base] : [body, shared, base]) {
      const c = from?.scenes.find((s) => s.id === sid)?.components.find((x) => x.id === cid)
      if (c) return c.name || tx.types[c.type] || c.type
    }
    return cid
  }
  const label = (c: DeckChange, theirs = false): string => {
    let what: string
    const sn = (sid: string | undefined) => sceneName(sid, theirs)
    if (c.part === 'component') what = `${sn(c.sceneId)} · ${componentName(c.sceneId!, c.componentId!, theirs)}`
    else if (c.part === 'scene') what = c.kind === 'edit' ? `${sn(c.sceneId)} · ${tx.part.scene}` : sn(c.sceneId)
    else if (c.part === 'steps') what = `${sn(c.sceneId)} · ${tx.part.steps}`
    else if (c.part === 'order') what = c.sceneId ? `${sn(c.sceneId)} · ${tx.part.order}` : tx.part.scenes
    else if (c.part === 'asset') what = tx.part.asset((body.assets[c.assetId!] ?? shared?.assets[c.assetId!] ?? base?.assets[c.assetId!])?.name ?? c.assetId!)
    else what = tx.part.deck(c.key.split(':')[1])
    return c.kind === 'add' ? tx.part.added(what) : c.kind === 'remove' ? tx.part.removed(what) : what
  }
  const sceneOf = (sid: string) => {
    const i = body.scenes.findIndex((s) => s.id === sid)
    return i < 0 ? '' : tx.sceneLabel(i + 1, body.scenes[i].title)
  }
  const theirName = shared?.editedBy && shared.editedBy.id !== me.userId ? shared.editedBy.name : tx.someone

  /* ---------------- actions ---------------- */

  const runSync = async () => {
    setBusy(true)
    try {
      const r = await deck.sync(prefer)
      if (r) toast.info(tx.synced(ours.length))
      setSelected(null)
    } finally {
      setBusy(false)
    }
  }

  const bodyOf = async (sel: Selection): Promise<PitchBody | null> => {
    if (sel === 'current') return body
    if (sel === 'shared') return shared ? unstamped(shared) : null
    const v = mine.find((x) => x.id === sel)
    if (!v) return null
    const { versionHistory } = await import('@/lib/collab/VersionHistoryService')
    const data = await versionHistory.dataOf(v)
    return data ? loadPitchBody(data) : null
  }

  const preview = async () => {
    const b = await bodyOf(choice)
    if (b) onPreview(b)
    else toast.warning(tx.restoreFailed)
  }

  const restore = async () => {
    const v = mine.find((x) => x.id === choice)
    const b = await bodyOf(choice)
    if (!b) return void toast.warning(tx.restoreFailed)
    setBusy(true)
    try {
      deck.flush()
      // the latest shared version over local changes: those changes are let go of (undo brings them back)
      if (choice === 'shared') {
        deck.discardLocal()
        toast.info(tx.restored(tx.latestShared))
        setSelected(null)
        return
      }
      // the shared state it replaces becomes a version first
      if (online && !localOnly) {
        const { versionHistory } = await import('@/lib/collab/VersionHistoryService')
        await versionHistory.create(projectId, 'present', meta.id, 'Before restore', `Before restoring “${v?.label ?? ''}”`)
      }
      deck.apply(() => b)
      toast.info(tx.restored(v?.label ?? tx.latestShared))
      setSelected(null)
    } finally {
      setBusy(false)
    }
  }

  const saveVersion = async () => {
    const label = name.trim() || tx.savedVersion
    setBusy(true)
    try {
      deck.flush()
      const { versionHistory } = await import('@/lib/collab/VersionHistoryService')
      if (await versionHistory.create(projectId, 'present', meta.id, label, '')) {
        toast.info(tx.versionSaved(label))
        setName('')
      }
    } finally {
      setBusy(false)
    }
  }

  /* ---------------- drawing ---------------- */

  const btn = 'h-9 rounded-md border border-bord bg-panel2 px-3 text-[13px] font-medium text-ink hover:bg-bord disabled:opacity-40'
  const primary = 'h-9 rounded-md bg-[#ff9a3c] px-3 text-[13px] font-medium text-[#1b1b1f] disabled:opacity-40'
  const chip = 'inline-flex h-[26px] flex-none items-center rounded-md bg-panel2 px-1.5 text-[12px] font-medium'
  const others = (members ?? []).filter((m) => m.status !== 'removed' && m.userId !== me.userId)
  const versionDetail = (v: VersionEntry) =>
    v.label === 'Imported original' ? tx.importedDetail : `${v.createdByName || tx.someone} · ${v.label === 'Auto snapshot' ? tx.autoVersion : when(v.createdAt, locale)}`
  // the labels the app writes itself are shown in the reader's language
  const versionTitle = (v: VersionEntry) =>
    ({ 'Imported original': tx.importedOriginal, 'Before restore': tx.beforeRestore, 'Before AI change': tx.beforeAi, 'Auto snapshot': tx.autoSnapshot } as Record<string, string>)[v.label] ?? v.label
  const cards: { id: Selection; title: string; detail: string }[] = [
    ...(localOnly ? [{ id: 'current', title: tx.current, detail: tx.currentDetail(ours.slice(0, 2).map((c) => label(c)).join(' · ') || tx.onDevice) }] : []),
    ...(shared ? [{ id: 'shared', title: tx.latestShared, detail: tx.latestDetail(shared.editedBy?.name ?? tx.someone, when(shared.editedBy?.at, locale)) }] : []),
    ...mine.map((v) => ({ id: v.id, title: versionTitle(v), detail: versionDetail(v) })),
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 flex-none items-center gap-2 border-b border-bord bg-panel px-3">
        <span className="text-[14px] font-semibold">{tx.title}</span>
        <span className="max-w-[300px] truncate text-[11px] text-muted">{tx.subtitle(meta.title, tx.stateWord[state])}</span>
        <span className="flex-1" />
        <button className="h-[30px] rounded-md border border-bord bg-panel2 px-2.5 text-[12px] font-medium hover:bg-bord" onClick={onBack}>{tx.back}</button>
        <button className="h-[30px] rounded-md border border-bord bg-panel2 px-2.5 text-[12px] font-medium hover:bg-bord" onClick={() => useUiStore.getState().setShareDialogOpen(true)}>{tx.share}</button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-10">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-[12px] font-semibold text-muted">{tx.eyebrow}</p>
            <h1 className="text-[28px] font-semibold leading-10">{state === 'synced' ? tx.heading.synced : tx.heading[state](ours.length)}</h1>
            <p className="text-[15px] leading-[21px] text-muted">{tx.lead[state]}</p>
          </div>
          <span className="flex-1" />
          <span className={`${chip} ${state === 'synced' ? 'text-ok' : 'text-pitch'}`} role="status">{tx.badge[state]}</span>
        </div>

        <div className="grid min-h-0 grid-cols-1 items-start gap-8 2xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-bord bg-panel p-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className={`${chip} text-[var(--kind-doc-ink)]`}>{tx.initials(me.name)} · {tx.you}</span>
              <span className="text-[14px] text-muted">{sceneOf(sceneId)}</span>
              <span className="flex-1" />
              {peers.length === 0 && <span className="text-[13px] text-muted">{tx.nobodyElse}</span>}
              {peers.map((p) => (
                <span key={p.sessionId} className="flex items-center gap-3">
                  <span className={chip} style={{ color: p.color }}>{tx.initials(p.name)} · {p.name.split(' ')[0]}</span>
                  {p.editing?.detail && <span className="text-[14px] text-muted">{p.editing.detail}</span>}
                </span>
              ))}
            </div>
            <div className="h-px bg-bord" />
            <div className="flex flex-col gap-2 rounded-md bg-panel2 p-4">
              <p className={`text-[14px] font-semibold ${ours.length ? 'text-ok' : 'text-muted'}`}>{tx.localBox(ours.length)}</p>
              <p className="text-[13px] leading-[19px] text-muted">{tx.localBoxBody(ours.length)}</p>
            </div>

            {(ours.length > 0 || theirs.length > 0) && (
              <div role="table" aria-label={tx.cols.change}>
                <div role="row" className="grid grid-cols-[600fr_240fr_250fr] bg-panel2 p-3 text-[12px] font-semibold">
                  <span role="columnheader">{tx.cols.change}</span>
                  <span role="columnheader" className="text-muted">{tx.cols.author}</span>
                  <span role="columnheader" className="text-muted">{tx.cols.state}</span>
                </div>
                {ours.map((c) => (
                  <div key={`l-${c.key}`} role="row" className="grid grid-cols-[600fr_240fr_250fr] border-b border-bord p-3 text-[13px] leading-[19px]">
                    <span role="cell" className="truncate pr-3">{label(c)}</span>
                    <span role="cell" className="text-muted">{tx.you} · {deck.online ? tx.onDevice : tx.savedOffline}</span>
                    <span role="cell" className={overlaps.has(c.key) ? 'text-pitch' : 'text-muted'}>{tx.stateLabel[overlaps.has(c.key) ? 'overlap' : 'ready']}</span>
                  </div>
                ))}
                {theirs.map((c) => (
                  <div key={`r-${c.key}`} role="row" className="grid grid-cols-[600fr_240fr_250fr] border-b border-bord p-3 text-[13px] leading-[19px]">
                    <span role="cell" className="truncate pr-3">{label(c, true)}</span>
                    <span role="cell" className="text-muted">{theirName}{peers.some((p) => p.name === theirName) ? ` · ${tx.online}` : ''}</span>
                    <span role="cell" className={overlaps.has(c.key) ? 'text-pitch' : 'text-muted'}>{tx.stateLabel[overlaps.has(c.key) ? 'overlap' : 'shared']}</span>
                  </div>
                ))}
              </div>
            )}

            {localOnly && (
              <div className="flex flex-wrap items-center gap-3">
                <p className={`text-[14px] ${overlaps.size ? 'text-pitch' : 'text-ok'}`}>{overlaps.size ? tx.overlaps(overlaps.size) : tx.noOverlap}</p>
                {overlaps.size > 0 && (
                  <span className="flex items-center gap-2 text-[13px]" role="radiogroup" aria-label={tx.keep}>
                    <span className="text-muted">{tx.keep}</span>
                    {(['local', 'remote'] as const).map((p) => (
                      <button key={p} role="radio" aria-checked={prefer === p} className={`h-7 rounded-md px-2 ${prefer === p ? 'bg-bord text-pitch' : 'text-muted hover:bg-panel2'}`} onClick={() => setPrefer(p)}>
                        {p === 'local' ? tx.keepMine : tx.keepTheirs}
                      </button>
                    ))}
                  </span>
                )}
                <span className="flex-1" />
                <button
                  className={btn}
                  disabled={!base || !shared}
                  onClick={() => base && shared && onPreview(mergeDecks(base, body, unstamped(shared), prefer).body)}
                >
                  {tx.review}
                </button>
                <button className={primary} disabled={!online || busy || deck.readOnly} onClick={() => void runSync()}>
                  {online ? tx.sync(ours.length) : tx.syncOffline}
                </button>
              </div>
            )}

            <div className="h-px bg-bord" />
            <p className="text-[12px] font-semibold text-muted">{tx.access}</p>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] font-medium">{me.name}</span>
              <span className={`${chip} ${others.length === 0 || (members ?? []).find((m) => m.userId === me.userId)?.role === 'owner' ? 'text-pitch' : 'text-muted'}`}>
                {tx.role[(members ?? []).find((m) => m.userId === me.userId)?.role ?? 'owner']}
              </span>
              {others.map((m) => (
                <span key={m.userId} className="flex items-center gap-3">
                  <span className="text-[15px] font-medium">{m.name || m.email}</span>
                  <span className={`${chip} ${m.role === 'owner' ? 'text-pitch' : 'text-muted'}`}>{tx.role[m.role]}</span>
                </span>
              ))}
            </div>
            <p className="text-[13px] text-muted">{others.length ? tx.accessNote : tx.onlyYou}</p>
          </section>

          <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-bord bg-panel p-6" aria-label={tx.history}>
            <h2 className="text-[24px] font-semibold leading-[34px]">{tx.history}</h2>
            <div className="flex max-h-[520px] flex-col gap-3 overflow-y-auto" role="listbox" aria-label={tx.history}>
              {cards.map((c) => (
                <button
                  key={c.id}
                  role="option"
                  aria-selected={choice === c.id}
                  className={`flex flex-col gap-2 rounded-md bg-panel2 p-4 text-left ${choice === c.id ? 'border-2 border-[#ff9a3c]' : 'border-2 border-transparent hover:border-bord'}`}
                  onClick={() => setSelected(c.id)}
                >
                  <span className="text-[17px] font-semibold leading-6">{c.title}</span>
                  <span className="truncate text-[13px] text-muted">{c.detail}</span>
                </button>
              ))}
              {mine.length === 0 && <p className="text-[13px] text-muted">{tx.noVersions}</p>}
            </div>
            <div className="flex flex-wrap gap-3">
              <button className={btn} onClick={() => void preview()}>{tx.preview}</button>
              {!deck.readOnly && (
                <button className={btn} disabled={busy || choice === 'current' || (choice === 'shared' && !localOnly)} onClick={() => void restore()}>{tx.restore}</button>
              )}
            </div>
            <p className="text-[14px] leading-5 text-muted">{tx.restoreNote[0]}<br />{tx.restoreNote[1]}</p>
            {!deck.readOnly && (
              <div className="flex items-center gap-2 border-t border-bord pt-4">
                <input className="field min-w-0 flex-1" aria-label={tx.versionName} placeholder={tx.versionPlaceholder} value={name} onChange={(e) => setName(e.target.value)} />
                <button className={btn} disabled={busy || localOnly} title={localOnly ? tx.saveFirst : undefined} onClick={() => void saveVersion()}>{tx.saveVersion}</button>
              </div>
            )}
          </section>
        </div>
      </div>

      <div className="flex h-8 flex-none items-center gap-4 bg-panel p-2 text-[12px] text-muted" role="status">
        <span>{tx.status.collaborators(others.length + 1)}</span>
        {localOnly && <span>{tx.status.retained}</span>}
        <span className="text-pitch">{tx.status.webDeck}</span>
        <span className="flex-1" />
        <span>{localOnly ? tx.status.pending(ours.length) : tx.status.synced}</span>
      </div>
    </div>
  )
}
