import { rosterSync } from '@/lib/collab/RosterSync'
import { realtimeCreativeSync } from '@/lib/collab/RealtimeCreativeSync'
import { realtimeFileSync } from '@/lib/collab/RealtimeFileSync'
import { realtimeDeckSync } from '@/lib/collab/RealtimeDeckSync'
import { watchDrawings } from '@/lib/creative/modes/drawingIndex'

/** Asked for from the store, and here so it is in this chunk: it needs what these do. */
export * as drawingTrash from '@/lib/creative/modes/drawingTrash'

/**
 * What the app runs from the start and the first screen does not wait for: the
 * drawings' titles for their tabs (37.23), and what is kept in step with the
 * project's room — the member list (45.1), its decks (44.2), its other files and
 * its drawings, images and scenes (45.1). One chunk, read just after the first
 * load, so neither the Creative Core's storage nor the deck model is in it.
 */
export function runAfterFirstLoad(onDrawings: Parameters<typeof watchDrawings>[0]): () => void {
  const stopDrawings = watchDrawings(onDrawings)
  rosterSync.start()
  realtimeDeckSync.start()
  realtimeFileSync.start()
  realtimeCreativeSync.start()
  return () => {
    stopDrawings()
    realtimeFileSync.stop()
    realtimeCreativeSync.stop()
    realtimeDeckSync.stop()
    rosterSync.stop()
  }
}
