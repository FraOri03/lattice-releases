import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { askProgram } from './program'

/** One reading of the PC. `null` is what this PC does not say; loads go from 0 to 1, the rest is bytes. */
export interface PcReading {
  cpu: number | null
  latticeCpu: number | null
  memory: { used: number; total: number } | null
  latticeMemory: number | null
  /** The one with the most memory of its own first. */
  gpus: {
    name: string
    load: number | null
    lattice: number | null
    used: number | null
    latticeUsed: number | null
    total: number
    /** False for a card that works in the PC's memory. */
    own: boolean
  }[]
  disk: { name: string; free: number; total: number } | null
}

const KEY = 'lattice-pc-meters'

/** Whether the PC's meters are in the sidebar. This device's own choice. */
export const usePcMeters = create<{ shown: boolean; show: (shown: boolean) => void }>()((set) => ({
  shown: localStorage.getItem(KEY) !== 'off',
  show: (shown) => {
    if (shown) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, 'off')
    set({ shown })
  },
}))

/** The PC, read again every `every` milliseconds, and not at all while the window is out of sight. */
export function usePcReading(every: number): PcReading | null {
  const [reading, setReading] = useState<PcReading | null>(null)
  useEffect(() => {
    let timer = 0
    let over = false
    const look = async () => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const next = await askProgram<PcReading>('performance').catch(() => null)
      if (over) return
      setReading(next)
      window.clearTimeout(timer)
      timer = window.setTimeout(look, every)
    }
    void look()
    document.addEventListener('visibilitychange', look)
    return () => {
      over = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [every])
  return reading
}
