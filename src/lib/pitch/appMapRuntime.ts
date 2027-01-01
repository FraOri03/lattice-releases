import type { PitchBody } from './model'
import { needs3d, streamsWorld } from './mapNeeds'
import { loadEngine } from './worldLoader'

/**
 * The map runtimes in the app's own window, for the presenter's player.
 *
 * Preview, the audience window and an export run the player in a page of its
 * own, and `playerDocument` writes the 3D runtime and the world player into
 * it. The presenter's copy (`PlayerHost`, 43.5) runs the same player inside
 * the app, where neither was ever loaded: a world map stayed its poster and a
 * globe its SVG stand-in, so a tour the audience watched fly sat still on the
 * presenter's screen — "the map loses its animations in present mode".
 *
 * The runtimes are the same texts the page gets, run from a blob: the app's
 * CSP allows `blob:` scripts and not inline ones, as `worldLoader` already
 * does for MapLibre. Each loads once per page, and only for a deck that draws
 * what it draws.
 */

const scripts = new Map<string, Promise<void>>()

function runOnce(name: string, code: () => Promise<string>): Promise<void> {
  let pending = scripts.get(name)
  if (!pending) {
    pending = code().then(
      (text) =>
        new Promise<void>((resolve, reject) => {
          const script = document.createElement('script')
          const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }))
          script.src = url
          script.onload = () => { URL.revokeObjectURL(url); script.remove(); resolve() }
          script.onerror = () => { URL.revokeObjectURL(url); script.remove(); reject(Error(name)) }
          document.head.append(script)
        }),
    )
    // a failed load may be tried again by the next deck
    pending.catch(() => scripts.delete(name))
    scripts.set(name, pending)
  }
  return pending
}

type MapWindow = Window & { __pitch3d?: unknown; __pitchWorld?: unknown }

/**
 * Load what the deck's maps need into this window. Resolves when they are
 * there — or could not be, in which case the maps keep their still pictures,
 * as they do without WebGL. Returns MapLibre's stylesheet when a world map
 * streams, for a player in a shadow root to adopt. `worldOnly` is the
 * editor's timeline preview, which keeps a globe on its SVG (after 43).
 */
export async function loadAppMapRuntimes(body: PitchBody, worldOnly = false): Promise<{ engineCss?: string }> {
  const win = window as MapWindow
  const jobs: Promise<unknown>[] = []
  if (!worldOnly && needs3d(body) && !win.__pitch3d) jobs.push(runOnce('pitch-3d', async () => (await import('virtual:pitch-runtime-3d')).default))
  const streaming = streamsWorld(body)
  if (streaming) {
    // the player reads Google's key from the tab, as in an exported deck
    jobs.push(import('./mapKeys').then((m) => m.mapKey('google')))
    if (!win.__pitchWorld) jobs.push(loadEngine().then(() => runOnce('pitch-world', async () => (await import('virtual:pitch-runtime-world')).default)))
  }
  await Promise.allSettled(jobs)
  return streaming ? { engineCss: (await import('./mapEngine')).engineCss } : {}
}
