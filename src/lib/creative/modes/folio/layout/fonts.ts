import { BUNDLED_FACES, creativeFonts, faceKey, fontBytes, registerBundledFaces } from '../../../services/fonts'
import { harfBuzz, loadHarfBuzz } from '../../../services/harfbuzz'
import type { FolioPayload } from '../model/types'

/** The shaping engine and the faces a publication names, asked for once each; whoever listens hears when one arrives (29.4). */

const requested = new Set<string>()
const listeners = new Set<() => void>()
let watching = false
let epoch = 0

function arrived(): void {
  epoch++
  for (const fn of [...listeners]) fn()
}

export const fontsArrived = (): number => epoch

export function onFontsArrived(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

export function requestFonts(families: Iterable<string>): void {
  if (!watching) {
    watching = true
    registerBundledFaces()
    fontBytes.subscribe(arrived)
  }
  if (!harfBuzz()) void loadHarfBuzz().then(arrived, () => {})
  const wanted = new Set(families)
  // what text falls back to is always wanted
  for (const f of BUNDLED_FACES) wanted.add(f.family)
  for (const face of creativeFonts.available()) {
    const key = faceKey(face)
    if (!wanted.has(face.family) || requested.has(key) || fontBytes.get(face)) continue
    requested.add(key)
    void fontBytes.load(face)
  }
}

export function familiesIn(payload: Pick<FolioPayload, 'stories' | 'styles'>): Set<string> {
  const out = new Set<string>()
  for (const story of Object.values(payload.stories)) for (const s of story.content) if (s.attributes?.family) out.add(s.attributes.family)
  for (const s of payload.styles.paragraph) if (s.character.family) out.add(s.character.family)
  for (const s of payload.styles.character) if (s.attributes.family) out.add(s.attributes.family)
  return out
}
