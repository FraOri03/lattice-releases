import { presentableScenes, sceneAssetIds, stepLength, timingOf, type PitchBody, type PitchScene } from '../model'
import { clampStep, clickStops, sceneStateAt, settledStep, type ResolvedComponent, type SceneParams } from '../steps'
import { createAssetResolver, type AssetResolver } from './assets'
import { loadDeckFonts } from './fonts'
import { PITCH_MESSAGE_APP, keyAction, readCommand, type PitchCommand, type PitchPosition } from './protocol'
import type { CaptureMode } from '../capture'
import { PRINT_ID, buildPrintView, settled } from './print'
import { applyState, renderComponent, renderScene, type RenderContext } from './render'
import { PARAM_EVENT, type ParamEventDetail } from './interactive'
import { liveOf, type LiveNode } from './dom'
import { componentMotion } from './motion'
import { easeFn } from './ease'
import { sceneTransition } from './transitions'

/**
 * The Pitch player (43.2): one deck on one stage.
 *
 * It is the only thing that plays a deck. The editor's preview, the live
 * session and the exported file all mount this class, so a step looks the
 * same in each of them — what is rehearsed is what is shown.
 *
 * Positions come from `steps.ts`: a step's state is recomputed, never
 * undone, so going back is always exact. Animation is decoration on top: it
 * runs from the state on screen to the computed one and then the computed one
 * is written, so an interrupted or skipped animation still ends right.
 */

export interface PlayerOptions {
  resolver?: AssetResolver
  /** session token for the presenter channel; no channel without one */
  token?: string
  /** first position; otherwise the URL hash, otherwise the start */
  start?: { scene: number; step?: number }
  /** 'reduced' also follows the viewer's own setting */
  motion?: 'full' | 'reduced'
  keyboard?: boolean
  /** keep `#scene/step` in the address so a reload lands in place */
  hash?: boolean
  onChange?: (position: PitchPosition & { blackout: boolean; motion: boolean }) => void
  /** whether a command from the channel is obeyed now — an audience browsing on its own says no (43.5) */
  acceptRemote?: (command: PitchCommand) => boolean
  /** fields added to every state message: who is speaking, whether it follows live */
  stateExtra?: () => Record<string, unknown>
  /** false: leave Ctrl+P to the page around it (a player embedded in the app) */
  print?: boolean
  /** start every video and sound muted — a presenter's own copy of the deck */
  muted?: boolean
}

const INTERACTIVE = 'a,button,input,select,textarea,video,audio,iframe,[data-interactive]'

export class PitchPlayer {
  readonly body: PitchBody
  readonly scenes: PitchScene[]
  private readonly doc: Document
  private readonly win: Window
  private readonly viewport: HTMLElement
  private readonly stage: HTMLElement
  private readonly black: HTMLElement
  private readonly resolver: AssetResolver
  private readonly ctx: RenderContext
  private readonly opts: PlayerOptions
  private sceneEl: HTMLElement | null = null
  private sceneIndex = 0
  private step = 0
  private blackout = false
  private motion: boolean
  private running: Animation[] = []
  private mapTimers: number[] = []
  /** the frames of what the browser cannot animate: counts, charts, pictures in their frames (after 43) */
  private tweens = new Set<number>()
  /** parameters a viewer set with a control in this scene (43.9) */
  private params: SceneParams = {}
  private peers = new Set<Window>()
  private cleanup: (() => void)[] = []

  constructor(root: HTMLElement, body: PitchBody, opts: PlayerOptions = {}) {
    this.body = body
    this.scenes = presentableScenes(body)
    this.doc = root.ownerDocument
    this.win = this.doc.defaultView ?? window
    this.opts = opts
    this.resolver = opts.resolver ?? createAssetResolver(this.doc, body)
    this.ctx = { doc: this.doc, body, resolveAsset: (id) => this.resolver.resolve(id), still: false }
    void loadDeckFonts(this.doc, body, (id) => this.resolver.resolve(id))
    const prefersReduced = this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    this.motion = !prefersReduced && (opts.motion ?? body.settings.motion) !== 'reduced'

    this.viewport = this.doc.createElement('div')
    this.viewport.className = 'pitch-viewport'
    this.stage = this.doc.createElement('div')
    this.stage.className = 'pitch-stage'
    this.stage.style.width = `${body.stage.w}px`
    this.stage.style.height = `${body.stage.h}px`
    this.black = this.doc.createElement('div')
    this.black.className = 'pitch-black'
    this.black.hidden = true
    this.viewport.append(this.stage, this.black)
    root.append(this.viewport)

    this.fit()
    this.listen()
    const start = opts.start ?? this.fromHash()
    this.show(start?.scene ?? 0, start?.step, 'jump')
  }

  /* ---------------- reading ---------------- */

  get position(): PitchPosition {
    const scene = this.scenes[this.sceneIndex]
    return {
      scene: this.sceneIndex,
      sceneId: scene?.id ?? '',
      step: this.step,
      steps: scene?.steps.length ?? 0,
      scenes: this.scenes.length,
    }
  }

  get isBlackout(): boolean {
    return this.blackout
  }

  get motionOn(): boolean {
    return this.motion
  }

  /* ---------------- moving ---------------- */

  next(): void {
    const scene = this.scenes[this.sceneIndex]
    if (!scene) return
    // a chain that has not played yet plays first: a step that follows on its own is never skipped
    const settled = settledStep(scene, this.step)
    if (settled > this.step) return this.play(this.step, settled)
    const nextStop = clickStops(scene).find((s) => s > this.step)
    if (nextStop !== undefined) this.play(this.step, settledStep(scene, nextStop))
    else if (this.sceneIndex < this.scenes.length - 1) this.show(this.sceneIndex + 1, undefined, 'forward')
  }

  prev(): void {
    const scene = this.scenes[this.sceneIndex]
    if (!scene) return
    const stops = clickStops(scene)
    const current = stops.filter((s) => s <= this.step).pop() ?? 0
    const earlier = stops.filter((s) => s < current).pop()
    if (earlier !== undefined) this.jumpTo(settledStep(scene, earlier))
    else if (this.sceneIndex > 0) {
      const before = this.scenes[this.sceneIndex - 1]
      this.show(this.sceneIndex - 1, settledStep(before, clickStops(before).pop() ?? 0), 'back')
    }
  }

  goto(scene: number, step?: number): void {
    this.show(scene, step, 'jump')
  }

  first(): void {
    this.show(0, undefined, 'jump')
  }

  last(): void {
    const i = this.scenes.length - 1
    const s = this.scenes[i]
    if (s) this.show(i, settledStep(s, clickStops(s).pop() ?? 0), 'jump')
  }

  setBlackout(on = !this.blackout): void {
    this.blackout = on
    this.black.hidden = !on
    if (on) this.pauseMedia(this.sceneEl)
    this.emit()
  }

  setMotion(on: boolean): void {
    this.motion = on
    if (!on) this.finishAnimations()
    this.emit()
  }

  async toggleFullscreen(): Promise<void> {
    try {
      if (this.doc.fullscreenElement) await this.doc.exitFullscreen()
      else await this.doc.documentElement.requestFullscreen()
    } catch {
      /* not allowed here (an iframe, a file the browser restricts): F11 still works */
    }
  }

  /**
   * Lay every scene out as a page and wait for its pictures (43.3). The
   * browser's own print reads this view; Lattice's Print and PDF buttons call
   * `print`, which waits, where Ctrl+P cannot.
   */
  async preparePrint(mode: CaptureMode = 'declared'): Promise<HTMLElement> {
    const view = buildPrintView(this.doc, this.body, this.resolver, mode)
    await settled(view)
    return view
  }

  async print(mode: CaptureMode = 'declared'): Promise<void> {
    await this.preparePrint(mode)
    this.win.print()
  }

  /** Say where the deck is again, to the page and the channel: after something outside the player changed. */
  announce(): void {
    this.emit()
  }

  /** Follow another window — a presenter or a script — over postMessage. */
  connect(peer: Window): void {
    this.peers.add(peer)
    this.emit()
  }

  destroy(): void {
    this.finishAnimations()
    this.pauseMedia(this.sceneEl)
    for (const fn of this.cleanup) fn()
    this.doc.getElementById(PRINT_ID)?.remove()
    this.resolver.releaseAll()
    this.viewport.remove()
  }

  /* ---------------- internals ---------------- */

  private show(index: number, step: number | undefined, how: 'forward' | 'back' | 'jump'): void {
    if (!this.scenes.length) return
    const i = Math.max(0, Math.min(this.scenes.length - 1, Math.floor(index) || 0))
    const scene = this.scenes[i]
    const changing = i !== this.sceneIndex || !this.sceneEl
    // entering forward plays the scene's opening chain; any other entry lands settled
    const entry = step === undefined ? (how === 'forward' ? 0 : settledStep(scene, 0)) : clampStep(scene, step)
    if (!changing) {
      this.jumpTo(entry)
      // opening the scene again from its entry runs what follows it on its own
      if (how === 'jump' && entry === 0 && settledStep(scene, 0) > 0) this.play(0, settledStep(scene, 0))
      return
    }
    this.finishAnimations()
    const old = this.sceneEl
    this.pauseMedia(old)
    this.sceneIndex = i
    // a viewer's choices belong to the visit: a scene opens as the deck saved it
    this.params = {}
    this.step = entry
    const next = renderScene(scene, this.stateAt(scene, entry), this.ctx)
    this.stage.append(next)
    this.sceneEl = next
    this.transition(old, next, scene, how)
    this.loadMedia(next)
    this.manageMemory()
    // a scene opened from its entry — going forward, or started there — runs its opening chain;
    // a step asked for by number is landed on as it is, and the next click finishes its chain
    if (entry === 0 && how !== 'back') {
      const settled = settledStep(scene, 0)
      if (settled > 0) this.play(0, settled)
    }
    this.writeHash()
    this.emit()
  }

  /** Land on a step with no animation: what going back and jumping do. */
  private jumpTo(step: number): void {
    const scene = this.scenes[this.sceneIndex]
    if (!scene || !this.sceneEl) return
    this.finishAnimations()
    this.leaveStep(scene, clampStep(scene, step))
    this.step = clampStep(scene, step)
    this.write(this.stateAt(scene, this.step))
    this.writeHash()
    this.emit()
  }

  /** A step can ask for the scene's media to stop when it is left, either way (43.7). */
  private leaveStep(scene: PitchScene, to: number): void {
    if (to !== this.step && scene.steps[this.step]?.pauseMediaOnLeave) this.pauseMedia(this.sceneEl)
  }

  /** A scene's state with the viewer's control choices (43.9). */
  private stateAt(scene: PitchScene, step: number): ResolvedComponent[] {
    return sceneStateAt(scene, step, this.params)
  }

  /** A control changed a parameter: redraw what follows it, and keep the focus on the control. */
  private setParam(param: string, value: string): void {
    const scene = this.scenes[this.sceneIndex]
    if (!scene || !this.sceneEl) return
    this.finishAnimations()
    const focused = (this.sceneEl.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null
    const hadFocus = !!focused?.closest?.('.pk')
    this.params = { ...this.params, [param]: value }
    for (const c of this.stateAt(scene, this.step)) {
      const follows = (c.type === 'control' && c.param === param) || c.bind?.param === param
      const old = follows ? this.boxOf(c.id) : null
      if (!old) continue
      // a control shows its new value in place, so a slider being dragged stays under the pointer (after 43)
      const live = c.type === 'control' && !c.bind ? liveOf(old) : null
      if (live?.pitchUpdate) {
        live.pitchUpdate(c, false)
        continue
      }
      const fresh = renderComponent(c, this.ctx)
      old.replaceWith(fresh)
      this.loadMedia(fresh)
      if (hadFocus && c.type === 'control') fresh.querySelector<HTMLElement>('[aria-checked=true]')?.focus()
    }
  }

  private boxOf(id: string): HTMLElement | null {
    if (!this.sceneEl) return null
    for (const child of this.sceneEl.children) {
      if ((child as HTMLElement).dataset?.cid === id) return child as HTMLElement
    }
    return null
  }

  private write(state: ResolvedComponent[]): void {
    if (!this.sceneEl) return
    for (const c of state) {
      const box = this.boxOf(c.id)
      if (box) applyState(box, c)
    }
  }

  /** Play steps from+1..to in order, each from the state the one before left. */
  private play(from: number, to: number): void {
    const scene = this.scenes[this.sceneIndex]
    if (!scene || !this.sceneEl) return
    this.finishAnimations()
    this.leaveStep(scene, to)
    const final = this.stateAt(scene, to)
    this.step = to
    if (!this.motion) {
      this.write(final)
      this.writeHash()
      this.emit()
      return
    }
    let end = 0
    let lastStart = 0
    let previous = this.stateAt(scene, from)
    for (let i = from + 1; i <= to; i++) {
      const s = scene.steps[i]
      const start = s.trigger === 'with-previous' && i > from + 1 ? lastStart : end + (s.delayMs ?? 0)
      end = Math.max(end, start + stepLength(s))
      lastStart = start
      const state = this.stateAt(scene, i)
      const before = new Map(previous.map((c) => [c.id, c]))
      for (const c of state) {
        const was = before.get(c.id)
        if (!was) continue
        const box = this.boxOf(c.id)
        if (!box || typeof box.animate !== 'function') continue
        // each component keeps its own place inside the step (43.7)
        const t = timingOf(s, c.id)
        const tracks = componentMotion(was, c, s, c.id, this.body.theme.accent)
        if (tracks.length) box.style.visibility = 'visible'
        for (const track of tracks) {
          // `forwards` only: a later step's frames must not hold their start over this step's (after 43)
          this.running.push(
            box.animate(track.frames, {
              duration: Math.max(1, t.durationMs / track.iterations),
              iterations: track.iterations,
              delay: start + t.delayMs,
              easing: track.easing,
              fill: 'forwards',
              composite: track.composite,
            }),
          )
        }
        // what the browser cannot animate, the drawing poses frame by frame on the same curve
        const live = c.type === 'map' ? null : liveOf(box)
        if (live?.pitchPose && s.patches[c.id]) this.tween(live, was, c, start + t.delayMs, t.durationMs, s.patches[c.id].motion?.easing ?? s.easing)
      }
      // a map's camera travels to the step's stop on its own clock (43.10): the
      // timing its bar has on the timeline when the step changes it (after 43)
      for (const c of state) {
        if (c.type !== 'map') continue
        const live = liveOf(this.boxOf(c.id))
        if (!live?.pitchUpdate) continue
        const t = s.patches[c.id] ? timingOf(s, c.id) : { delayMs: 0, durationMs: stepLength(s) }
        const update = () => live.pitchUpdate?.(c, true, t.durationMs)
        if (start + t.delayMs > 0) this.mapTimers.push(this.win.setTimeout(update, start + t.delayMs))
        else update()
      }
      previous = state
    }
    const settle = () => {
      if (this.step === to && this.scenes[this.sceneIndex] === scene) this.finishAnimations()
    }
    // A map-only step has no WAAPI frames. Do not write the final camera
    // while a later checkpoint is still waiting for its turn.
    if (this.mapTimers.length || this.tweens.size) this.mapTimers.push(this.win.setTimeout(settle, end + 16))
    else if (this.running.length) void Promise.all(this.running.map((a) => a.finished.catch(() => undefined))).then(settle)
    else this.write(final)
    this.writeHash()
    this.emit()
  }

  /** Pose a drawing from one state to the next over `ms`, after `delay`, on the step's curve. */
  private tween(node: LiveNode, from: ResolvedComponent, to: ResolvedComponent, delay: number, ms: number, easing: string): void {
    const curve = easeFn(easing)
    const raf = this.win.requestAnimationFrame?.bind(this.win)
    if (!raf || !node.pitchPose) return
    const begin = performance.now() + delay
    node.pitchPose(from, to, 0)
    const tick = (now: number) => {
      this.tweens.delete(id)
      const t = ms <= 0 ? 1 : Math.max(0, Math.min(1, (now - begin) / ms))
      if (now >= begin) node.pitchPose?.(from, to, curve(t))
      if (t < 1) {
        id = raf(tick)
        this.tweens.add(id)
      }
    }
    let id = raf(tick)
    this.tweens.add(id)
  }

  private finishAnimations(): void {
    for (const timer of this.mapTimers) this.win.clearTimeout(timer)
    this.mapTimers = []
    for (const id of this.tweens) this.win.cancelAnimationFrame?.(id)
    this.tweens.clear()
    const scene = this.scenes[this.sceneIndex]
    for (const a of this.running) a.cancel()
    this.running = []
    if (scene && this.sceneEl) this.write(this.stateAt(scene, this.step))
  }

  private transition(old: HTMLElement | null, next: HTMLElement, scene: PitchScene, how: 'forward' | 'back' | 'jump'): void {
    const kind = scene.transition ?? 'none'
    const ms = Math.max(0, Math.min(3000, scene.transitionMs ?? 450))
    if (!old) return
    const plan = sceneTransition(kind, how === 'back' ? -1 : 1)
    if (!this.motion || !plan || ms === 0 || typeof next.animate !== 'function') {
      old.remove()
      return
    }
    const options: KeyframeAnimationOptions = { duration: ms, easing: plan.easing, fill: 'both' }
    const a = next.animate(plan.next, options)
    if (plan.old) old.animate(plan.old, options)
    const done = () => {
      old.remove()
      // the new scene holds no frame of its own once it has arrived
      a.cancel()
    }
    void a.finished.catch(() => undefined).then(done)
  }

  private loadMedia(sceneEl: HTMLElement): void {
    for (const media of sceneEl.querySelectorAll<HTMLMediaElement>('video[data-asset],audio[data-asset]')) {
      const id = media.dataset.asset
      if (!id) continue
      void this.resolver.resolve(id).then((url) => {
        if (!url || !media.isConnected) return
        media.src = url
        if (this.opts.muted) media.muted = true
        if (media.dataset.autoplay && this.motion && !this.blackout) void media.play?.().catch(() => undefined)
      })
    }
  }

  private pauseMedia(sceneEl: HTMLElement | null): void {
    if (!sceneEl) return
    for (const media of sceneEl.querySelectorAll<HTMLMediaElement>('video,audio')) media.pause?.()
  }

  /** Keep decoded media for this scene and its neighbours only; warm the next one. */
  private manageMemory(): void {
    const keep = new Set<string>()
    for (const i of [this.sceneIndex - 1, this.sceneIndex, this.sceneIndex + 1]) {
      const s = this.scenes[i]
      if (s) for (const id of sceneAssetIds(s)) keep.add(id)
    }
    this.scenes.forEach((s, i) => {
      if (Math.abs(i - this.sceneIndex) > 1) for (const id of sceneAssetIds(s)) if (!keep.has(id)) this.resolver.release(id)
    })
    const upcoming = this.scenes[this.sceneIndex + 1]
    if (upcoming) for (const id of sceneAssetIds(upcoming)) if (this.body.assets[id]?.kind === 'image') void this.resolver.resolve(id)
  }

  private fit(): void {
    const { w, h } = this.body.stage
    const box = this.viewport.getBoundingClientRect()
    const width = box.width || this.win.innerWidth || w
    const height = box.height || this.win.innerHeight || h
    const s = Math.min(width / w, height / h) || 1
    this.stage.style.transform = `translate(-50%, -50%) scale(${s})`
  }

  private run(command: PitchCommand): void {
    switch (command.command) {
      case 'next': return this.next()
      case 'prev': return this.prev()
      case 'goto': return this.goto(command.scene, command.step)
      case 'blackout': return this.setBlackout(command.on)
      case 'motion': return this.setMotion(command.on)
      case 'poll': return this.emit()
    }
  }

  private listen(): void {
    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      this.win.addEventListener(type, fn as EventListener)
      this.cleanup.push(() => this.win.removeEventListener(type, fn as EventListener))
    }
    on('resize', () => this.fit())
    // Ctrl+P cannot wait: build the pages at once, pictures already decoded show
    if (this.opts.print !== false) on('beforeprint', () => {
      if (!this.doc.getElementById(PRINT_ID)) buildPrintView(this.doc, this.body, this.resolver, 'declared')
    })
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => this.fit())
      ro.observe(this.viewport)
      this.cleanup.push(() => ro.disconnect())
    }
    if (this.opts.keyboard !== false) {
      on('keydown', (e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return
        const t = e.target as HTMLElement | null
        if (t?.closest?.('input,select,textarea,[contenteditable]')) return
        // Space and Enter press a component's buttons rather than advance (43.9)
        if ((e.key === ' ' || e.key === 'Enter') && t?.closest?.('button,[role=tab],[role=radio]')) return
        const action = keyAction(e.key)
        if (!action) return
        e.preventDefault()
        if (e.repeat && (action === 'blackout' || action === 'fullscreen' || action === 'motion')) return
        if (action === 'next') this.next()
        else if (action === 'prev') this.prev()
        else if (action === 'first') this.first()
        else if (action === 'last') this.last()
        else if (action === 'blackout') this.setBlackout()
        else if (action === 'fullscreen') void this.toggleFullscreen()
        else if (action === 'print') void this.print()
        else this.setMotion(!this.motion)
      })
    }
    let downX: number | null = null
    const down = (e: PointerEvent) => { downX = e.clientX }
    const up = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (downX === null || t?.closest?.(INTERACTIVE)) { downX = null; return }
      const dx = e.clientX - downX
      downX = null
      if (Math.abs(dx) > 60) (dx < 0 ? this.next() : this.prev())
      else if (e.button === 0) this.next()
    }
    const param = (e: Event) => {
      const d = (e as CustomEvent<ParamEventDetail>).detail
      if (d && typeof d.param === 'string' && typeof d.value === 'string') this.setParam(d.param, d.value)
    }
    this.viewport.addEventListener(PARAM_EVENT, param)
    this.cleanup.push(() => this.viewport.removeEventListener(PARAM_EVENT, param))
    this.viewport.addEventListener('pointerdown', down)
    this.viewport.addEventListener('pointerup', up)
    this.cleanup.push(() => {
      this.viewport.removeEventListener('pointerdown', down)
      this.viewport.removeEventListener('pointerup', up)
    })
    const token = this.opts.token
    if (token) {
      on('message', (e) => {
        const cmd = readCommand(e.data, token)
        if (!cmd) return
        if (e.source && 'postMessage' in e.source) this.peers.add(e.source as Window)
        if (cmd.command !== 'poll' && this.opts.acceptRemote && !this.opts.acceptRemote(cmd)) return
        this.run(cmd)
      })
    }
  }

  /** Imported blocks with steps of their own follow the player's (43.12). */
  private tellFrames(): void {
    if (!this.sceneEl) return
    const step = this.step
    for (const frame of this.sceneEl.querySelectorAll<HTMLIFrameElement>('iframe.pcu')) {
      const send = () => frame.contentWindow?.postMessage({ pitch: 'step', step: this.step }, '*')
      if (!frame.dataset.pitchStep) frame.addEventListener('load', send)
      frame.dataset.pitchStep = String(step)
      send()
    }
  }

  private emit(): void {
    const state = { ...this.position, blackout: this.blackout, motion: this.motion }
    this.tellFrames()
    this.opts.onChange?.(state)
    const token = this.opts.token
    if (!token) return
    const message = { app: PITCH_MESSAGE_APP, token, type: 'state', ...state, ...this.opts.stateExtra?.() }
    const targets = new Set(this.peers)
    if (this.win.opener) targets.add(this.win.opener as Window)
    if (this.win.parent && this.win.parent !== this.win) targets.add(this.win.parent)
    for (const t of targets) {
      try {
        t.postMessage(message, '*')
      } catch {
        this.peers.delete(t)
      }
    }
  }

  private fromHash(): { scene: number; step?: number } | undefined {
    if (this.opts.hash === false) return undefined
    const raw = decodeURIComponent(this.win.location?.hash?.slice(1) ?? '')
    if (!raw) return undefined
    const [id, step] = raw.split('/')
    const scene = this.scenes.findIndex((s) => s.id === id)
    if (scene < 0) return undefined
    const n = Number(step)
    return { scene, ...(step !== undefined && Number.isInteger(n) ? { step: n } : {}) }
  }

  private writeHash(): void {
    if (this.opts.hash === false) return
    const scene = this.scenes[this.sceneIndex]
    if (!scene) return
    try {
      this.win.history?.replaceState(null, '', `#${encodeURIComponent(scene.id)}${this.step ? `/${this.step}` : ''}`)
    } catch {
      /* a srcdoc frame has no address to write */
    }
  }
}
