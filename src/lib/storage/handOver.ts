/**
 * Editors keep what was just typed for a moment before they save it. Whoever is
 * about to read everything, to put it in a file, asks them to save now.
 */
const savers = new Set<() => unknown>()

/** Called by an editor as it opens. Returns how to stop. */
export function savesWhenAsked(save: () => unknown): () => void {
  savers.add(save)
  return () => void savers.delete(save)
}

/** Every open editor has saved, or has said why it cannot. */
export async function handOver(): Promise<void> {
  await Promise.allSettled([...savers].map(async (save) => save()))
}
