import { isSeedId, seedBoards, seedNotes, STARTER_PROJECT_ID } from './seed'
import { useStore } from './useStore'

/**
 * A new device starts from a starter project of its own (40.4), and Drive then
 * brings the account's. Two identical starters side by side is what nobody
 * wants, so the new one goes — if it is exactly as the seed made it. Anything
 * written, added or moved in it and it stays: it is somebody's project.
 */

type State = ReturnType<typeof useStore.getState>
type Owned = Record<string, { projectId?: string }>

export function starterIsUntouched(s: State, id = STARTER_PROJECT_ID): boolean {
  const project = s.projects[id]
  if (!project?.starter || project.updatedAt !== project.createdAt) return false
  const others: Owned[] = [s.assets, s.docs, s.codeDocs, s.sheetDocs, s.presentDocs, s.folders, s.drawings, s.trashedDrawings]
  if (others.some((rec) => Object.values(rec).some((e) => e.projectId === id))) return false
  const notes = Object.values(s.notes).filter((n) => n.projectId === id)
  const seedCount = Object.keys(seedNotes()).length
  if (notes.length !== seedCount || notes.some((n) => !isSeedId(n.id) || n.updatedAt !== n.createdAt)) return false
  const boards = Object.values(s.boards).filter((b) => b.projectId === id)
  const layout = (b: { nodes: State['boards'][string]['nodes']; edges: unknown[] }) =>
    JSON.stringify([b.nodes.map((n) => [n.id, n.position, n.width, n.height, n.data.color, n.data.url]), b.edges.length])
  const seeded = seedBoards()
  return (
    boards.length === Object.keys(seeded).length &&
    boards.every((b) => seeded[b.id] && layout(b) === layout(seeded[b.id]))
  )
}

/** Remove this device's untouched starter, now that `arrived` is the account's. */
export function dropUntouchedStarter(arrived: string): void {
  const s = useStore.getState()
  if (arrived === STARTER_PROJECT_ID || !s.projects[arrived] || !starterIsUntouched(s)) return
  if (s.activeProjectId === STARTER_PROJECT_ID) useStore.setState({ activeProjectId: arrived })
  useStore.getState().purgeProject(STARTER_PROJECT_ID)
}
