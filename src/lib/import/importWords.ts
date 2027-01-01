import { importCopy, type ImportWords } from '@/lib/i18n/importMessages'
import { useStore } from '@/store/useStore'
import { ImportError } from './importError'

/** The words of an import, for what is not a component. */
export const importWords = (): ImportWords => importCopy[useStore.getState().locale]

/**
 * Why a file did not come in, for the person who opened it. A refusal of
 * Lattice's own already says it in their language; what a library or the
 * browser threw is written for a developer, in English, and stays in the log.
 */
export function importReason(err: unknown): string {
  if (err instanceof ImportError) return err.message
  console.error('Import failed', err)
  return (err as { name?: string } | null)?.name === 'QuotaExceededError' ? importWords().noSpace : importWords().unreadable
}
