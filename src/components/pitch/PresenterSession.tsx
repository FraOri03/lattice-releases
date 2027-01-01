import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PresentationDocMeta } from '@/types/model'
import { useLocale } from '@/lib/i18n'
import { presenterCopy } from '@/lib/i18n/presenterMessages'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { toast } from '@/components/ui/Toaster'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { presentableScenes, type PitchBody } from '@/lib/pitch/model'
import { loadPitchBody } from '@/lib/pitch/load'
import { withResolvedSources } from '@/lib/pitch/appAssets'
import { PITCH_MESSAGE_APP, newToken, readState, type PitchCommand, type PitchPosition } from '@/lib/pitch/runtime/protocol'
import type { PitchPlayer } from '@/lib/pitch/runtime/player'
import { cueAt, formatClock, plannedSeconds, scriptDocument, upNext } from '@/lib/pitch/presenter'
import { PlayerHost } from './PlayerHost'
import { openAudienceWindow } from './PreviewDialog'

/**
 * The presenter session (43.5, frames 556:110702, 599:113921).
 *
 * One or more decks, each with its own audience window and its own place,
 * under one session timer. The presenter's copy of each deck is the runtime
 * player; the audience windows follow it over the token-keyed channel the
 * exported files already speak, and a clicker pressed at an audience window
 * moves the presenter's copy too.
 */

interface SessionDeck {
  id: string
  title: string
  body: PitchBody
  token: string
  position: PitchPosition | null
  audience: 'closed' | 'open' | 'connected'
  blackout: boolean
}

const SCRIPT_SIZES = [16, 18, 20, 24, 28, 32, 40]

export function PresenterSession({
  meta,
  body,
  start,
  hidden,
  onBack,
  onEnd,
}: {
  meta: PresentationDocMeta
  body: PitchBody
  start: { scene: number; step: number }
  /** back in the editor: the session keeps running out of sight */
  hidden: boolean
  onBack: () => void
  onEnd: () => void
}) {
  const tx = presenterCopy[useLocale()]
  const locale = useLocale()
  const [decks, setDecks] = useState<SessionDeck[]>([])
  const [active, setActive] = useState(0)
  const players = useRef(new Map<string, PitchPlayer>())
  const windows = useRef(new Map<string, Window>())
  const [sizeIndex, setSizeIndex] = useState(3)
  const [autoScroll, setAutoScroll] = useState(false)
  const [ending, setEnding] = useState(false)
  const [adding, setAdding] = useState(false)
  const scriptBox = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  // the whole window is the session's: focus starts on it, not on a button, so Space and the arrows drive the slides
  useFocusTrap({ open: !hidden, surface, initial: surface })

  // the first deck: the one being edited, already in memory
  useEffect(() => {
    let alive = true
    void withResolvedSources(body).then((resolved) => {
      if (alive) setDecks([{ id: meta.id, title: meta.title, body: resolved, token: newToken(), position: null, audience: 'closed', blackout: false }])
    })
    return () => {
      alive = false
    }
    // the session presents the deck as it was when it started
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------------- timers ---------------- */

  const [now, setNow] = useState(() => Date.now())
  const [clock, setClock] = useState({ startedAt: Date.now(), pausedAt: null as number | null, pausedFor: 0 })
  const [sceneSince, setSceneSince] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(t)
  }, [])
  const elapsed = ((clock.pausedAt ?? now) - clock.startedAt - clock.pausedFor) / 1000
  const planned = useMemo(() => plannedSeconds(decks.map((d) => d.body)), [decks])

  /* ---------------- channel ---------------- */

  const post = useCallback((deck: SessionDeck, message: Record<string, unknown>) => {
    const win = windows.current.get(deck.id)
    if (!win || win.closed) return
    try {
      win.postMessage({ app: PITCH_MESSAGE_APP, token: deck.token, ...message }, '*')
    } catch {
      /* the window went away between the check and the post */
    }
  }, [])

  const patchDeck = useCallback((id: string, patch: Partial<SessionDeck>) => {
    setDecks((all) => all.map((d) => (d.id === id ? { ...d, ...patch } : d)))
  }, [])

  // audience windows report where they are; a clicker there moves us too
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      for (const d of decks) {
        const s = readState(e.data, d.token)
        if (!s || s.role !== 'audience') continue
        if (d.audience !== 'connected') patchDeck(d.id, { audience: 'connected' })
        const p = players.current.get(d.id)
        if (s.live && p && (p.position.scene !== s.scene || p.position.step !== s.step)) p.goto(s.scene, s.step)
      }
    }
    window.addEventListener('message', onMessage)
    // a closed audience window says nothing: look
    const t = window.setInterval(() => {
      for (const d of decks) {
        const w = windows.current.get(d.id)
        if (d.audience !== 'closed' && (!w || w.closed)) patchDeck(d.id, { audience: 'closed' })
      }
    }, 1000)
    return () => {
      window.removeEventListener('message', onMessage)
      window.clearInterval(t)
    }
  }, [decks, patchDeck])

  const deck = decks[active]
  const player = deck ? players.current.get(deck.id) : undefined

  const command = (cmd: PitchCommand) => {
    if (!deck) return
    post(deck, { type: 'command', ...cmd })
  }
  const next = () => {
    player?.next()
    command({ command: 'next' })
  }
  const prev = () => {
    player?.prev()
    command({ command: 'prev' })
  }
  const toggleBlackout = () => {
    if (!deck) return
    const on = !deck.blackout
    patchDeck(deck.id, { blackout: on })
    command({ command: 'blackout', on })
  }

  const openAudience = (d: SessionDeck) => {
    const existing = windows.current.get(d.id)
    if (existing && !existing.closed) {
      existing.focus()
      return
    }
    const p = players.current.get(d.id)?.position
    // opened inside the click, filled once the page is built
    void openAudienceWindow(d.body, d.title, p ? { scene: p.scene, step: p.step } : undefined, {
      token: d.token,
      audience: { title: d.title, ...tx.audience },
      name: `lattice-pitch-${d.id}`,
    }).then((win) => {
      if (!win) {
        toast.warning(tx.popupBlocked)
        return
      }
      windows.current.set(d.id, win)
      patchDeck(d.id, { audience: 'open' })
    })
  }

  const switchTo = (i: number) => {
    setActive(i)
    setSceneSince(Date.now())
    const d = decks[i]
    const w = d && windows.current.get(d.id)
    if (w && !w.closed) w.focus()
  }

  const addDeck = async (m: PresentationDocMeta) => {
    setAdding(false)
    const raw = await storage.getDocument(m.id).catch(() => undefined)
    const resolved = await withResolvedSources(loadPitchBody(raw))
    setDecks((all) => (all.some((d) => d.id === m.id) ? all : [...all, { id: m.id, title: m.title, body: resolved, token: newToken(), position: null, audience: 'closed', blackout: false }]))
  }

  const end = () => {
    for (const w of windows.current.values()) if (!w.closed) w.close()
    windows.current.clear()
    onEnd()
  }

  const printScript = () => {
    const html = scriptDocument(decks.map((d) => ({ title: d.title, body: d.body })), tx.script, locale)
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const win = window.open(url, '_blank')
    if (!win) {
      URL.revokeObjectURL(url)
      toast.warning(tx.popupBlocked)
      return
    }
    win.addEventListener('load', () => {
      win.print()
      URL.revokeObjectURL(url)
    }, { once: true })
  }

  /* ---------------- keys ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hidden || ending || adding || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input,textarea,select,[contenteditable="true"]')) return
      // a focused button already answers Space and Enter with its own click
      if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button')) return
      if (['ArrowDown', 'ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault()
        next()
      } else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) {
        e.preventDefault()
        prev()
      } else if (e.key === 'b' || e.key === 'B' || e.key === '.') {
        e.preventDefault()
        toggleBlackout()
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        if (document.fullscreenElement) void document.exitFullscreen()
        else void surface.current?.requestFullscreen?.().catch(() => undefined)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /* ---------------- what is on screen ---------------- */

  const pos = deck?.position
  const scenes = deck ? presentableScenes(deck.body) : []
  const scene = pos ? scenes[pos.scene] : undefined
  const sceneElapsed = (now - sceneSince) / 1000
  const coming = deck && pos ? upNext(deck.body, pos.scene, pos.step) : null
  const cue = cueAt(scene, pos?.step ?? 0)
  const scriptSize = SCRIPT_SIZES[sizeIndex]

  // auto scroll keeps the part of the script for this step in view
  useEffect(() => {
    const box = scriptBox.current
    if (!autoScroll || !box || !pos) return
    const ratio = pos.steps > 1 ? pos.step / (pos.steps - 1) : 0
    box.scrollTo({ top: (box.scrollHeight - box.clientHeight) * ratio, behavior: 'smooth' })
  }, [autoScroll, pos?.step, pos?.steps, pos])

  const onPosition = (d: SessionDeck) => (p: PitchPosition) => {
    setDecks((all) => {
      const was = all.find((x) => x.id === d.id)?.position
      if (was && was.scene !== p.scene && all[active]?.id === d.id) setSceneSince(Date.now())
      return all.map((x) => (x.id === d.id ? { ...x, position: p } : x))
    })
    // the audience remembers where live is, even while it browses
    post(d, { type: 'state', role: 'presenter', blackout: false, motion: true, ...p })
  }

  const audienceLabel = deck?.audience === 'connected' ? tx.audienceConnected : deck?.audience === 'open' ? tx.audienceWaiting : tx.audienceClosed
  const project = useStore((s) => s.presentDocs)
  const others = Object.values(project).filter((m) => !decks.some((d) => d.id === m.id))

  return (
    <div ref={surface} tabIndex={-1} className={`absolute inset-0 z-40 flex-col bg-bg text-ink outline-none ${hidden ? 'hidden' : 'flex'}`} role="dialog" aria-modal="true" aria-label={tx.presenterSession}>
      <div className="flex flex-none items-center gap-3 border-b border-bord bg-panel px-4 py-2">
        <span className="text-[13px] font-semibold">{tx.presenterSession}</span>
        <span className="truncate text-[11px] text-muted">
          {decks.map((d) => d.title).join(' + ')} · {audienceLabel}
        </span>
        <span className="flex-1" />
        <button className="btn" onClick={onBack}>{tx.backToEditor}</button>
        {deck && (
          <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" onClick={() => openAudience(deck)}>
            {deck.audience === 'closed' ? tx.openAudience : tx.showAudienceWindow}
          </button>
        )}
        <button className="btn" onClick={() => setEnding(true)}>{tx.endSession}</button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* session */}
        <aside className="flex w-[260px] flex-none flex-col gap-3 overflow-y-auto border-r border-bord bg-panel p-4" aria-label={tx.session}>
          <h2 className="text-[14px] font-semibold">{tx.session}</h2>
          <span className="w-fit rounded bg-[#ff9a3c]/15 px-2 py-0.5 text-[11px] text-pitch">{tx.presenterYou}</span>
          <ul className="space-y-3">
            {decks.map((d, i) => {
              const sc = presentableScenes(d.body).length
              return (
                <li key={d.id}>
                  <button
                    className={`w-full truncate rounded-md px-3 py-2 text-center text-[12px] ${i === active ? 'bg-[#ff9a3c]/15 text-pitch' : 'bg-panel2 text-ink hover:bg-bord'}`}
                    aria-current={i === active ? 'true' : undefined}
                    onClick={() => switchTo(i)}
                  >
                    {d.title}
                  </button>
                  <p className="mt-1.5 text-[11px] text-muted">
                    {d.position ? tx.sceneStep(d.position.scene + 1, sc, d.position.step + 1, d.position.steps) : tx.readyAt(1, sc)}
                  </p>
                </li>
              )
            })}
          </ul>
          <div className="relative border-t border-bord pt-3">
            <button className="w-full rounded-md py-2 text-[12px] text-muted hover:bg-panel2 hover:text-ink" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              + {tx.addDeck}
            </button>
            {adding && <DeckPicker tx={tx} decks={others} onPick={(m) => void addDeck(m)} onClose={() => setAdding(false)} />}
          </div>
          <div className="rounded-lg bg-panel2 p-3 text-[11.5px]">
            <p className="font-semibold">{tx.switchTitle}</p>
            <p className="mt-1 text-muted">{tx.switchBody}</p>
          </div>
          <span className="flex-1" />
          <button className="btn" onClick={printScript}>{tx.printScript}</button>
        </aside>

        {/* stage + script */}
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex items-center gap-3">
            <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">
              {deck?.title}
              {scene ? ` · ${scene.title}` : ''}
            </h1>
            <span className={`rounded px-2 py-0.5 text-[11px] ${deck?.audience === 'connected' ? 'bg-[#14ae5c]/15 text-ok' : 'bg-panel2 text-muted'}`}>{audienceLabel}</span>
          </div>
          <div className="relative w-full max-w-[1100px]" style={{ aspectRatio: deck ? `${deck.body.stage.w} / ${deck.body.stage.h}` : '16 / 9' }}>
            {decks.map((d, i) => (
              <PlayerHost
                key={d.id}
                body={d.body}
                start={d.id === meta.id ? start : undefined}
                className={`absolute inset-0 overflow-hidden rounded-lg ${i === active ? '' : 'invisible'}`}
                onReady={(p) => (p ? players.current.set(d.id, p) : players.current.delete(d.id))}
                onChange={onPosition(d)}
              />
            ))}
            {!deck && <div className="grid h-full place-items-center text-[12px] text-muted">{tx.loadingDeck}</div>}
            {deck?.blackout && <div className="absolute inset-0 grid place-items-center rounded-lg bg-black/80 text-[12px] text-white/70">{tx.hideAudience}</div>}
          </div>
          <div className="flex max-w-[1100px] flex-wrap items-center gap-2">
            <button className="btn" onClick={prev}>{tx.previous}</button>
            {pos && <span className="rounded bg-[#ff9a3c]/15 px-2 py-1 text-[11px] text-pitch tabular-nums">{tx.sceneOf(pos.scene + 1, pos.scenes)}</span>}
            {pos && <span className="rounded bg-panel2 px-2 py-1 text-[11px] text-muted tabular-nums">{tx.stepOf(pos.step + 1, pos.steps)}</span>}
            <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" onClick={next}>{tx.nextStep}</button>
            <span className="flex-1" />
            <button className="btn" aria-pressed={!!deck?.blackout} onClick={toggleBlackout}>
              {deck?.blackout ? tx.showAudience : tx.hideAudience}
            </button>
          </div>
          <section className="max-w-[1100px] rounded-xl border border-bord bg-panel p-5" aria-label={tx.speakerScript}>
            <div className="mb-3 flex items-center gap-2">
              <h2 className="flex-1 text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.speakerScript}</h2>
              <span className="text-[11px] text-muted tabular-nums">{scriptSize} px</span>
              <button className="btn !px-2" aria-label={tx.smaller} title={tx.smaller} disabled={sizeIndex === 0} onClick={() => setSizeIndex((i) => i - 1)}>{tx.smallerGlyph}</button>
              <button className="btn !px-2" aria-label={tx.larger} title={tx.larger} disabled={sizeIndex === SCRIPT_SIZES.length - 1} onClick={() => setSizeIndex((i) => i + 1)}>{tx.largerGlyph}</button>
              <button className="btn" aria-pressed={autoScroll} onClick={() => setAutoScroll((v) => !v)}>{tx.autoScroll(autoScroll)}</button>
            </div>
            <div ref={scriptBox} className="max-h-[38vh] overflow-y-auto whitespace-pre-wrap" style={{ fontSize: scriptSize, lineHeight: 1.45 }}>
              {scene?.script.trim() ? scene.script : <span className="text-[13px] text-muted">{tx.noScript}</span>}
            </div>
            <p className="mt-3 text-[11px] text-muted">{tx.scriptNote}</p>
          </section>
        </div>

        {/* timers, cue, up next */}
        <aside className="flex w-[300px] flex-none flex-col gap-5 overflow-y-auto border-l border-bord bg-panel p-5" aria-live="polite">
          <section>
            <h2 className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.sessionTimer}</h2>
            <p className="mt-2 text-[44px] leading-none font-light tabular-nums" role="timer">{formatClock(elapsed)}</p>
            <p className="mt-2 text-[12px] text-muted">{planned ? tx.ofPlanned(formatClock(planned)) : tx.noPlan}</p>
            <div className="mt-3 flex gap-2">
              <button
                className="btn"
                onClick={() =>
                  setClock((c) => (c.pausedAt === null ? { ...c, pausedAt: Date.now() } : { ...c, pausedAt: null, pausedFor: c.pausedFor + Date.now() - c.pausedAt }))
                }
              >
                {clock.pausedAt === null ? tx.pause : tx.resume}
              </button>
              <button className="btn" onClick={() => {
                setClock({ startedAt: Date.now(), pausedAt: null, pausedFor: 0 })
                setSceneSince(Date.now())
              }}>{tx.resetTimer}</button>
            </div>
          </section>
          <section className="border-t border-bord pt-4">
            <h2 className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.onThisScene}</h2>
            <p className="mt-2 text-[28px] leading-none font-light tabular-nums">{formatClock(sceneElapsed)}</p>
            {scene?.durationSec ? (
              scene.durationSec >= sceneElapsed ? (
                <p className="mt-2 text-[12px] text-ok">{tx.remaining(formatClock(scene.durationSec - sceneElapsed))}</p>
              ) : (
                <p className="mt-2 text-[12px] text-danger">{tx.over(formatClock(sceneElapsed - scene.durationSec))}</p>
              )
            ) : null}
          </section>
          <section className="rounded-lg bg-panel2 p-3">
            <h2 className="text-[12px] font-semibold text-pitch">{tx.yourCue}</h2>
            <p className="mt-1.5 text-[12px] text-muted">{cue || tx.noCue}</p>
          </section>
          <section className="border-t border-bord pt-4">
            {coming?.kind === 'step' && (
              <>
                <h2 className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.upNextStep(coming.index, coming.of)}</h2>
                <p className="mt-2 text-[18px] font-semibold">{coming.label}</p>
                <p className="mt-1 text-[12px] text-muted">{coming.sceneTitle}</p>
              </>
            )}
            {coming?.kind === 'scene' && (
              <>
                <h2 className="text-[10.5px] font-semibold tracking-[0.08em] text-muted uppercase">{tx.upNextScene(coming.index)}</h2>
                <p className="mt-2 text-[18px] font-semibold">{coming.title}</p>
              </>
            )}
            {!coming && pos && <p className="text-[12px] text-muted">{tx.theEnd}</p>}
          </section>
          <p className="mt-auto text-[11px] whitespace-pre-line text-muted">{tx.keys}</p>
        </aside>
      </div>

      <div className="flex flex-none items-center gap-3 border-t border-bord bg-panel px-3 py-1 text-[10.5px] text-muted">
        {pos && <span className="tabular-nums">{tx.sceneStep(pos.scene + 1, pos.scenes, pos.step + 1, pos.steps)}</span>}
        <span className="text-pitch">{tx.webDeck}</span>
        <span className="flex-1" />
        <span>{audienceLabel}</span>
      </div>

      {ending && <EndDialog tx={tx} onKeep={() => setEnding(false)} onEnd={end} />}
    </div>
  )
}

function DeckPicker({ tx, decks, onPick, onClose }: { tx: typeof presenterCopy.en; decks: PresentationDocMeta[]; onPick: (m: PresentationDocMeta) => void; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useDismissLayer({ open: true, onDismiss: onClose, surface: panel })
  return (
    <div ref={panel} className="popover-in absolute bottom-full left-0 z-10 mb-1 w-full rounded-lg border border-bord bg-panel p-1 shadow-xl" role="menu" aria-label={tx.addDeckTitle}>
      {decks.length === 0 && <p className="p-2 text-[11.5px] text-muted">{tx.noOtherDecks}</p>}
      {decks.map((m) => (
        <button key={m.id} role="menuitem" className="block w-full truncate rounded px-2 py-1.5 text-left text-[12px] hover:bg-panel2" onClick={() => onPick(m)}>
          {m.title}
        </button>
      ))}
    </div>
  )
}

function EndDialog({ tx, onKeep, onEnd }: { tx: typeof presenterCopy.en; onKeep: () => void; onEnd: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  useDismissLayer({ open: true, onDismiss: onKeep, surface: panel })
  useFocusTrap({ open: true, surface: panel, initial: keep })
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/50">
      <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby="pitch-end-title" className="popover-in w-[360px] rounded-xl border border-bord bg-panel p-5 shadow-2xl">
        <h2 id="pitch-end-title" className="text-[15px] font-semibold">{tx.endTitle}</h2>
        <p className="mt-2 text-[12px] text-muted">{tx.endBody}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={keep} className="btn" onClick={onKeep}>{tx.keepPresenting}</button>
          <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black" onClick={onEnd}>{tx.endSession}</button>
        </div>
      </div>
    </div>
  )
}
