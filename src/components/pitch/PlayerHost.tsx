import { useEffect, useRef } from 'react'
import type { PitchBody } from '@/lib/pitch/model'
import { PitchPlayer } from '@/lib/pitch/runtime/player'
import type { PitchPosition } from '@/lib/pitch/runtime/protocol'
import { RUNTIME_CSS } from '@/lib/pitch/runtime/styles'
import { loadAppMapRuntimes } from '@/lib/pitch/appMapRuntime'

/**
 * The runtime's player inside the app (43.5): the presenter's own copy of the
 * deck. It is the same player as the audience window, so the two land on the
 * same step for the same clicks. Keys, the address and Ctrl+P stay the app's;
 * sound stays in the audience window.
 */
export function PlayerHost({
  body,
  start,
  onReady,
  onChange,
  className,
}: {
  body: PitchBody
  start?: { scene: number; step?: number }
  onReady: (player: PitchPlayer | null) => void
  onChange: (position: PitchPosition) => void
  className?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const changed = useRef(onChange)
  changed.current = onChange
  const ready = useRef(onReady)
  ready.current = onReady

  useEffect(() => {
    const el = host.current
    if (!el) return
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = `${RUNTIME_CSS}:host{all:initial;display:block;position:relative}.root{position:absolute;inset:0;background:#0b0b0d;pointer-events:none}`
    const root = document.createElement('div')
    root.className = 'root'
    shadow.replaceChildren(style, root)
    let player: PitchPlayer | null = null
    let alive = true
    /*
     * The maps' runtimes first: the audience window has them in its page, and
     * without them here a world map is its poster and a globe its stand-in,
     * so the presenter watched a tour stand still that the room saw fly.
     */
    void loadAppMapRuntimes(body).then(({ engineCss }) => {
      if (!alive) return
      if (engineCss) {
        const engine = document.createElement('style')
        engine.textContent = engineCss
        shadow.prepend(engine)
      }
      player = new PitchPlayer(root, body, {
        start,
        keyboard: false,
        hash: false,
        print: false,
        muted: true,
        onChange: (p) => changed.current(p),
      })
      ready.current(player)
    })
    return () => {
      alive = false
      ready.current(null)
      player?.destroy()
    }
    // one player per deck: the session keeps its place by keeping the host
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body])

  return <div ref={host} className={className} />
}
