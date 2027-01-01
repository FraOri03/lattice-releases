import type * as Engine from './setText'
import { BUNDLED_FACES, creativeFonts, faceKey, fontBytes, type FontFaceRecord } from '../../../services/fonts'

/**
 * The faces a title is set in (30.10), given to the page so that a canvas can
 * write with them. What is set in one that has not come yet is written in the
 * next of its stack, and again when it comes.
 */

const given = new Map<string, Promise<boolean>>()
const listeners = new Set<() => void>()

/** The first family of a stack: the one that is meant. */
export const familyOf = (font: string): string => font.split(',')[0].trim().replace(/^["']|["']$/g, '')
export const stackOf = (family: string): string => (/^[a-z-]+$/i.test(family) ? `${family}, system-ui, sans-serif` : `"${family}", system-ui, sans-serif`)

const facesOf = (family: string): FontFaceRecord[] => {
  const seen = new Set<string>()
  return [...creativeFonts.available(), ...BUNDLED_FACES].filter((f) => f.family === family && f.source !== 'system' && !seen.has(faceKey(f)) && !!seen.add(faceKey(f)))
}

/** The families a title can be set in: the ones that ship, the project's own, and two every machine has. */
export function families(): string[] {
  return [...new Set([...BUNDLED_FACES.map((f) => f.family), ...creativeFonts.available().map((f) => f.family), 'Georgia', 'ui-monospace'])]
}

let engine: typeof Engine | null = null
/** The suite's text engine, once a title has asked for it. */
export const textEngine = (): typeof Engine | null => engine
const told = () => {
  for (const fn of [...listeners]) fn()
}
async function openText(): Promise<void> {
  engine ??= await import('./setText')
  await engine.openEngine(told)
}

async function give(face: FontFaceRecord): Promise<boolean> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return false
  const bytes = await fontBytes.load(face)
  if (!bytes) return false
  const made = new FontFace(face.family, bytes, { style: face.italic ? 'italic' : 'normal', weight: face.weightRange ? face.weightRange.join(' ') : String(face.weight) })
  await made.load()
  document.fonts.add(made)
  return true
}

/** Have a stack's family ready; resolved once it is, or cannot be. */
export async function wantFont(font: string): Promise<void> {
  const faces = facesOf(familyOf(font))
  await Promise.all([
    // a face the machine has is one the engine cannot read
    ...(faces.length ? [openText().catch(() => undefined)] : []),
    ...faces.map((face) => {
      const key = faceKey(face)
      let job = given.get(key)
      if (!job) {
        job = give(face).catch(() => false)
        given.set(key, job)
        void job.then((ok) => {
          if (ok) told()
          // one that did not come is asked for again the next time
          else given.delete(key)
        })
      }
      return job
    }),
  ])
}

export function onFont(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}
