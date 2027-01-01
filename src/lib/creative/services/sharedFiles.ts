/**
 * The bulk of shared documents (45.1): an image's tiles, a scene's meshes.
 *
 * Content never goes through the CRDT (`core/persistence.ts`): the shared state
 * names it, by its hash, and this is where somebody who does not have it gets
 * it. The app gives the Core the channel, as it does for sync and presence.
 */
export interface CreativeFiles {
  has(id: string): boolean
  /** The content, or null when nobody has put it here. */
  get(id: string): Promise<Blob | null>
  /** Put content others will ask for. Resolves once they can have it. */
  put(documentId: string, files: ReadonlyMap<string, Blob>): Promise<void>
  /** Let go of what was put for a document and it does not name any more. */
  keepOnly(documentId: string, ids: ReadonlySet<string>): Promise<void>
  /** More of it can be had now. */
  onArrive(fn: () => void): () => void
}

export type CreativeFilesProvider = (projectId: string) => Promise<CreativeFiles | null>

let provider: CreativeFilesProvider | null = null

export function setCreativeFiles(next: CreativeFilesProvider | null): void {
  provider = next
}

/** The project's files, or null when there is nowhere to put them: no backend, or it has not answered. */
export async function creativeFiles(projectId: string): Promise<CreativeFiles | null> {
  return (await provider?.(projectId)) ?? null
}

/**
 * How one kind of document is shared, for what is not its editor: the list that
 * brings a project's documents to a device that has never seen them, and sends
 * the ones the room has never had.
 */
export interface DocumentShare {
  isEmpty(doc: import('yjs').Doc): boolean
  /** Write a stored payload into an empty shared state. */
  seed(doc: import('yjs').Doc, raw: unknown, schema: number): void
  /** The shared state as a payload to store, or null when there is nothing to read. */
  read(doc: import('yjs').Doc): { raw: unknown; schema: number } | null
  /** The content a stored payload names. */
  files(raw: unknown): Iterable<string>
  /** This device's copy of one. */
  local(documentId: string, id: string): Promise<Blob | null>
}
