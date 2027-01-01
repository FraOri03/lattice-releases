import { pitchFromSlides } from './fromSlides'
import { createPitchBody, type PitchBody } from './model'
import { isPitchBody, normalizePitchBody } from './sanitize'

/**
 * Open whatever a presentation file holds as a Pitch deck (43.1).
 *
 * A Pitch body is repaired; a slide body (any version) is migrated; anything
 * else becomes a new deck. The caller keeps the bytes it read — version
 * history holds the slide body a migration started from.
 */
export function loadPitchBody(raw: unknown): PitchBody {
  if (isPitchBody(raw)) return normalizePitchBody(raw)
  if (raw && typeof raw === 'object' && (raw as { app?: unknown }).app === 'lattice-present') return pitchFromSlides(raw)
  return createPitchBody()
}

/** True when opening `raw` would migrate it — the editor says so once. */
export const needsMigration = (raw: unknown): boolean =>
  !!raw && typeof raw === 'object' && (raw as { app?: unknown }).app === 'lattice-present'
