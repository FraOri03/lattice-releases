import type { PitchBody } from '../model'
import { PitchPlayer } from './player'
import { readState, type PitchPosition } from './protocol'

/**
 * The audience window of a presenter session (43.5, frames 557:110410 and
 * 589:114056).
 *
 * It follows the presenter live. Someone at the audience screen can step out
 * and browse the deck on their own — the presenter's moves are then only
 * remembered — and come back to wherever the presenter is now. Keys pressed
 * here while live (a clicker plugged into the projector's machine) still
 * move the deck, and the presenter follows them.
 *
 * The labels come from the app in the page's language: the runtime carries
 * no copy of its own.
 */

export interface AudienceLabels {
  title: string
  live: string
  browse: string
  browsing: string
  returnLive: string
  previous: string
  next: string
  scene: string
  step: string
  reduceMotion: string
  on: string
  off: string
  fullScreen: string
}


const pad = (n: number) => String(n).padStart(2, '0')

export function mountAudience(root: HTMLElement, body: PitchBody, opts: { token: string; labels: AudienceLabels; start?: { scene: number; step?: number }; hash?: boolean }): PitchPlayer {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const L = opts.labels
  let live = true
  let livePos: Pick<PitchPosition, 'scene' | 'step'> | null = null
  // the player reports its first position from inside its constructor, before the bar exists
  let ready = false

  root.classList.add('pitch-audience')
  const player = new PitchPlayer(root, body, {
    token: opts.token,
    start: opts.start,
    hash: opts.hash,
    // blackout is the presenter's to decide, live or not
    acceptRemote: (cmd) => live || cmd.command === 'blackout',
    stateExtra: () => ({ role: 'audience', live }),
    onChange: () => ready && render(),
  })

  const bar = doc.createElement('div')
  bar.className = 'pitch-bar'
  const title = doc.createElement('span')
  title.className = 'pb-title'
  title.textContent = L.title
  const pill = doc.createElement('span')
  pill.className = 'pb-pill'
  const toggle = doc.createElement('button')
  const prev = doc.createElement('button')
  prev.textContent = L.previous
  const pos = doc.createElement('span')
  pos.className = 'pb-pos'
  const step = doc.createElement('span')
  step.className = 'pb-step'
  const next = doc.createElement('button')
  next.textContent = L.next
  const motion = doc.createElement('button')
  motion.className = 'pb-plain'
  const full = doc.createElement('button')
  full.className = 'pb-plain'
  full.textContent = L.fullScreen
  bar.append(title, pill, toggle, prev, pos, step, next, motion, full)
  root.append(bar)

  // the bar's buttons are not the stage: a click on them must not also advance
  bar.addEventListener('pointerdown', (e) => e.stopPropagation())
  bar.addEventListener('pointerup', (e) => e.stopPropagation())

  const goLive = () => {
    live = true
    if (livePos) player.goto(livePos.scene, livePos.step)
    render()
    player.announce()
  }
  toggle.addEventListener('click', () => {
    if (live) {
      live = false
      render()
      player.announce()
    } else goLive()
  })
  prev.addEventListener('click', () => player.prev())
  next.addEventListener('click', () => player.next())
  motion.addEventListener('click', () => player.setMotion(!player.motionOn))
  full.addEventListener('click', () => void player.toggleFullscreen())

  const onMessage = (e: MessageEvent) => {
    const s = readState(e.data, opts.token)
    if (s?.role === 'presenter') livePos = { scene: s.scene, step: s.step }
  }
  win.addEventListener('message', onMessage)

  function render(): void {
    const p = player.position
    pill.dataset.live = String(live)
    pill.textContent = live ? L.live : L.browsing
    toggle.textContent = live ? L.browse : L.returnLive
    toggle.className = live ? '' : 'pb-primary'
    // browsing needs its own way around; live, the presenter drives
    prev.hidden = live
    next.hidden = live
    pos.textContent = `${L.scene} ${pad(p.scene + 1)} / ${pad(p.scenes)}`
    step.textContent = `${L.step} ${p.step + 1} / ${p.steps}`
    motion.textContent = `${L.reduceMotion}: ${player.motionOn ? L.off : L.on}`
  }
  ready = true
  render()
  return player
}
