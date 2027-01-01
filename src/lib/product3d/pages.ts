import { finishesOn, linkTo, partOf, type SourceDocument, type SurfaceLink } from './model'
import { drawPart } from './sources'
import { holdPicture, pictureOf } from './stage/pictures'

/**
 * The pages a book is leafed through (28.18): drawn as they come near, kept in
 * memory and never in the project. The pair it is left at is taken for good by
 * the product itself.
 */
const LONGEST = 1400
const MOST = 40
const made = new Map<string, SurfaceLink>()
const asked = new Set<string>()
let queue: { key: string; run: () => Promise<void> }[] = []
let working = false

const keyOf = (source: SourceDocument, view: string): string => {
  const part = partOf(source, view)
  return `passing|${source.documentId}|${view}|${part?.stamp || source.modifiedAt}`
}

/** The page as it was drawn, while each of its pictures is still held: a page with a finish has two, so they go sooner than the pages do. */
function whole(key: string): SurfaceLink | null {
  const link = made.get(key)
  return link && [link, ...link.finishing].every((p) => pictureOf(p.blobId)) ? link : null
}

/** Those of these pages that are drawn already, by their ids. */
export function passing(source: SourceDocument | null, views: readonly string[]): ReadonlyMap<string, SurfaceLink> {
  const out = new Map<string, SurfaceLink>()
  if (source) {
    for (const view of views) {
      const link = whole(keyOf(source, view))
      if (link) out.set(view, link)
    }
  }
  return out
}

/** Have these pages drawn, in this order: what was wanted before and is not any more is not. */
export function bringPages(source: SourceDocument, views: readonly string[]): void {
  for (const { key } of queue) asked.delete(key)
  queue = []
  for (const view of views) {
    const key = keyOf(source, view)
    if (whole(key) || asked.has(key)) continue
    asked.add(key)
    queue.push({ key, run: () => draw(source, view, key) })
  }
  void work()
}

async function draw(source: SourceDocument, view: string, key: string): Promise<void> {
  const part = partOf(source, view)
  const drawn = part && (await drawPart(source, view, LONGEST))
  if (!part || !drawn) return
  const finishing = []
  for (const f of drawn.finishing) {
    const blobId = `${key}|${f.name}`
    await holdPicture(blobId, f.image)
    finishing.push({ name: f.name, blobId })
  }
  // said before the picture is: whoever hears of it finds the page
  made.set(key, linkTo(source, part, key, finishing.length === finishesOn(source, part.page).size ? finishing : []))
  while (made.size > MOST) made.delete(made.keys().next().value as string)
  await holdPicture(key, drawn.image)
}

async function work(): Promise<void> {
  if (working) return
  working = true
  try {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await next.run().catch(() => undefined)
      asked.delete(next.key)
      // the page in the air goes first
      await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    working = false
  }
}
