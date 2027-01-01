import { useEffect, useState } from 'react'
import { askProgram } from './program'

export type UpdateMode = 'ask' | 'auto' | 'never'

/** Where the program is with a newer version (`desktop/src/updates.rs`). */
export interface Updates {
  /** False in a program built by hand with no build number: it has nothing to compare. */
  possible: boolean
  mode: UpdateMode
  phase: 'quiet' | 'offered' | 'downloading' | 'ready' | 'failed'
  /** The site's server no longer works with this version. */
  old: boolean
  /** Whether the last look got an answer; `null` before the first. */
  reached: boolean | null
  version: string | null
  /** What changed, a few lines in each language. */
  news: { en?: string[]; it?: string[] } | null
  /** How much of it is here, from 0 to 1. */
  done: number | null
}

/** What can be pressed: an answer to an offer, a look now, or a choice to keep. */
export type Press = 'install' | 'later' | 'skip' | 'check' | UpdateMode

/** The program says when something changes; while it downloads, it is asked. */
export function useUpdates(): { updates: Updates | null; press: (what: Press) => Promise<Updates | null> } {
  const [updates, setUpdates] = useState<Updates | null>(null)
  useEffect(() => {
    let over = false
    const read = () =>
      askProgram<Updates>('update').then(
        (now) => !over && setUpdates(now),
        () => {},
      )
    void read()
    window.addEventListener('lattice-update', read)
    return () => {
      over = true
      window.removeEventListener('lattice-update', read)
    }
  }, [])
  const downloading = updates?.phase === 'downloading'
  useEffect(() => {
    if (!downloading) return
    const timer = window.setInterval(() => window.dispatchEvent(new Event('lattice-update')), 500)
    return () => window.clearInterval(timer)
  }, [downloading])
  const press = async (what: Press) => {
    const now = await askProgram<Updates>(`update/${what}`, 'POST').catch(() => null)
    // every place that shows it, the one pressed included
    window.dispatchEvent(new Event('lattice-update'))
    return now
  }
  return { updates, press }
}
