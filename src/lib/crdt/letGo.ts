import type * as Y from 'yjs'

/** What is used of `LiveblocksYjsProvider`, and what it does not say it leaves behind. */
interface Provider {
  getYDoc(): Y.Doc
  subdocHandlers: Map<string, unknown>
  destroy(): void
}

/**
 * End a provider and keep the documents it was on (45.1).
 *
 * `LiveblocksYjsProvider.destroy()` destroys the document it was given, and with
 * it every subdocument. Ours outlive a connection: a room stays when another
 * project is opened, or when the connection is made again because the session
 * settled while it was being made. A destroyed `Y.Doc` keeps its content and
 * loses every listener, for good: the next provider, the copy on this device
 * and the other tabs stop hearing about edits, and nothing says so — the project
 * shows as live, and what each person does stays with them.
 */
export function letGo(provider: Provider): void {
  const root = provider.getYDoc()
  const docs = new Set<Y.Doc>([root, ...root.subdocs])
  for (const handler of provider.subdocHandlers.values()) docs.add((handler as { doc: Y.Doc }).doc)
  for (const doc of docs) doc.destroy = () => undefined
  try {
    provider.destroy()
  } finally {
    // back to the class's own: whoever owns the document can still end it
    for (const doc of docs) delete (doc as { destroy?: unknown }).destroy
  }
  // the one listener `destroy` leaves, counting on the document going with it
  const { handleSubdocs } = provider as unknown as { handleSubdocs?: (e: unknown) => void }
  if (handleSubdocs) root.off('subdocs', handleSubdocs as never)
}
