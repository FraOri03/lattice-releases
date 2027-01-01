import { normalizePitchBody } from '../sanitize'
import { PitchPlayer } from './player'
import { mountAudience, type AudienceLabels } from './audience'

/**
 * The bootstrap compiled into every Pitch file (43.2).
 *
 * It reads the deck from `<script type="application/json" id="pitch-deck">`,
 * mounts the player on `#pitch-root`, and takes the presenter channel's token
 * from `?session=` — the same way the owner's speaker scripts open their
 * decks — or from the page's own `data-token`.
 */
function boot(): void {
  const source = document.getElementById('pitch-deck')
  const root = document.getElementById('pitch-root')
  if (!source || !root) return
  let raw: unknown
  try {
    raw = JSON.parse(source.textContent ?? '')
  } catch {
    root.textContent = 'This presentation could not be read.'
    return
  }
  const body = normalizePitchBody(raw)
  const params = new URLSearchParams(location.search)
  const token = params.get('session') ?? root.dataset.token ?? undefined
  // a frame with no address of its own (the editor's preview) starts where it is told
  const [scene, step] = root.dataset.start ? root.dataset.start.split('/').map(Number) : []
  const start = scene !== undefined && Number.isInteger(scene) ? { scene, ...(step !== undefined && Number.isInteger(step) ? { step } : {}) } : undefined
  // an audience window of a presenter session carries its bar's labels (43.5)
  let labels: AudienceLabels | null = null
  try {
    labels = root.dataset.audience ? (JSON.parse(root.dataset.audience) as AudienceLabels) : null
  } catch {
    labels = null
  }
  const player =
    labels && token
      ? mountAudience(root, body, { token, labels, start, hash: !root.dataset.start })
      : new PitchPlayer(root, body, { token: token || undefined, start, hash: !root.dataset.start })
  ;(window as unknown as { pitch: PitchPlayer }).pitch = player
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true })
else boot()
