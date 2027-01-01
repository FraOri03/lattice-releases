import { useEffect, useRef, useState } from 'react'
import { useModal } from '@/lib/ui/focusTrap'
import { pitchMapScripts } from '@/lib/pitch/mapScripts'
import type { PitchBody } from '@/lib/pitch/model'
import { needsLand, streamsWorld } from '@/lib/pitch/mapNeeds'
import { withResolvedSources } from '@/lib/pitch/appAssets'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import type { AudienceLabels } from '@/lib/pitch/runtime/audience'

/**
 * Preview and present (43.6).
 *
 * Both run the exported player, not an editor imitation of it: the preview
 * in a frame over the editor, starting at the scene and step on screen; the
 * audience window as a page of its own. The presenter's own window (script,
 * timers, cues) is 43.5's; this opens what the audience sees.
 */

export interface PlayerStart {
  /** index among the scenes that present */
  scene: number
  step?: number
}

export async function playerHtml(body: PitchBody, title: string, start?: PlayerStart, extra: { token?: string; audience?: AudienceLabels } = {}): Promise<string> {
  const [{ default: runtime }, { playerDocument }, { exportBody }] = await Promise.all([
    import('virtual:pitch-runtime'),
    import('@/lib/pitch/runtime/document'),
    import('@/lib/pitch/export'),
  ])
  // hidden scenes stay out, the way they stay out of an export
  const shown = await withResolvedSources({ ...exportBody(body), assets: body.assets })
  // three.js comes only with a deck that draws a globe or a terrain (43.10)
  const runtime3d = await pitchMapScripts(shown)
  // a live world map asks for Google's key in the tab: put the account's there first (mapKeys)
  if (streamsWorld(shown)) (await import('@/lib/pitch/mapKeys')).mapKey('google')
  // and the continents only with a globe that paints them
  const land = needsLand(shown) ? (await import('@/lib/pitch/runtime/worldLand')).LAND_110M : undefined
  return playerDocument(shown, { runtime, runtime3d, land, title, start, ...extra })
}

/**
 * Open the deck in a window of its own, for a second screen or a projector.
 * A session's audience window carries the channel token and its bar's labels,
 * and a `name`, so opening it again brings the same window back.
 */
export async function openAudienceWindow(
  body: PitchBody,
  title: string,
  start?: PlayerStart,
  opts: { token?: string; audience?: AudienceLabels; name?: string; target?: Window | null } = {},
): Promise<Window | null> {
  // the window opens at once, inside the click: a pop-up opened after an await is blocked
  const win = opts.target ?? window.open('', opts.name ?? '_blank')
  if (!win) return null
  const html = await playerHtml(body, title, start, opts)
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  win.location.href = url
  // the window has read the document by the time it reports loaded
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return win
}

export function PreviewDialog({ tx, body, start, onClose }: { tx: PitchCopy; body: PitchBody; start: PlayerStart; onClose: () => void }) {
  const [html, setHtml] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useModal({ open: true, surface: panel, onClose: onClose })

  useEffect(() => {
    let alive = true
    void playerHtml(body, tx.preview, start).then((h) => alive && setHtml(h))
    return () => {
      alive = false
    }
    // a preview shows the deck as it was when opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/80 p-6">
      <div ref={panel} role="dialog" aria-modal="true" aria-label={tx.preview} className="flex min-h-0 flex-1 flex-col">
        <div className="mb-2 flex items-center gap-3 text-[12px] text-white/80">
          <span className="font-semibold text-white">{tx.preview}</span>
          <span className="flex-1" />
          <button className="btn" onClick={onClose}>
            {tx.closeEsc}
          </button>
        </div>
        {html && (
          <iframe
            ref={frame}
            title={tx.preview}
            className="min-h-0 w-full flex-1 rounded-lg border-0 bg-black"
            srcDoc={html}
            allow="fullscreen; autoplay"
            onLoad={() => {
              const win = frame.current?.contentWindow
              if (!win) return
              // the player has the keys while it has focus: Escape there closes the preview too
              win.addEventListener('keydown', (e) => e.key === 'Escape' && onClose())
              win.focus()
            }}
          />
        )}
      </div>
    </div>
  )
}
