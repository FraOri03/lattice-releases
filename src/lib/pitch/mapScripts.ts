import type { PitchBody } from './model'
import { needs3d, streamsWorld } from './mapNeeds'

/** Only decks streaming map data carry the map engine. */
export async function pitchMapScripts(body: PitchBody) {
  const streaming = streamsWorld(body)
  const parts: string[] = []
  if (needs3d(body)) parts.push((await import('virtual:pitch-runtime-3d')).default)
  if (streaming) {
    const [{engine}, {default:mount}] = await Promise.all([import('./mapEngine'),import('virtual:pitch-runtime-world')])
    parts.push(engine,mount)
  }
  return parts.length ? parts.join('\n;\n') : undefined
}
