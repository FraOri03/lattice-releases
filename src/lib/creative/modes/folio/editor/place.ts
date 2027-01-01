import type { Rect } from '../../../object/bounds'
import type { Point } from '../../../object/transform'
import { creativeImages } from '../../../services/images'
import { editDomains } from '../model/overrides'
import { applyFolioPatch, batch, type FolioPatch } from '../model/patch'
import { marginBox, pageAt, type PlacedPage } from '../model/spreads'
import type { FolioFrame, FolioPayload, FrameImage, ImageFit } from '../model/types'
import type { FolioEditor } from './editor'
import { frameFor, hitFrame, unlocked } from './frames'
import { fitImage, printedPpi } from './images'
import { gridOf } from './snap'

/**
 * Putting pictures on pages (29.8): one where it was dropped, several one click
 * at a time from the cursor that carries them, or all at once — into the frames
 * selected, in a grid, one to a page.
 *
 * Whichever way, it is one step to undo, and what the picture will not print
 * well at is said as it is placed, not found at the printer's.
 */

export type PlacedFit = Exclude<ImageFit, 'none' | 'center'>

const holds = (f: FolioFrame | undefined): f is FolioFrame => !!f && f.domain.content !== 'text' && !f.flags.locked

/** A picture in a frame that is there. */
function into(p: FolioPayload, id: string, image: FrameImage, fit: PlacedFit): FolioPatch | null {
  // a drawn shape's fill was only there to show it
  return editDomains(p, [id], (d) => ({ content: 'image', text: null, ...(d.content === 'graphic' ? { fill: null, gradient: null } : {}), image: { ...fitImage(image, d, fit), autoFit: fit } }))
}

/** A picture's size as its file gives it, no larger than `most`. */
function natural(image: FrameImage, most: { width: number; height: number }): { width: number; height: number; image: FrameImage } {
  const [w, h] = [image.width * image.scaleX, image.height * image.scaleY]
  const k = Math.min(1, most.width / w, most.height / h)
  return { width: w * k, height: h * k, image: { ...image, scaleX: image.scaleX * k, scaleY: image.scaleY * k, autoFit: 'fill' } }
}

const areaOf = (editor: FolioEditor, placed: PlacedPage): Rect => {
  const { margins } = gridOf(editor, placed)
  const a = marginBox(placed, margins, placed.side)
  return { x: placed.x + a.x, y: placed.y + a.y, width: a.width, height: a.height }
}

/** Several edits, each made on what the one before it left, as one. */
class Steps {
  private readonly patches: FolioPatch[] = []
  readonly ids: string[] = []
  constructor(public payload: FolioPayload) {}

  add(patch: FolioPatch | null | undefined, id: string): boolean {
    if (!patch) return false
    this.patches.push(patch)
    this.payload = applyFolioPatch(this.payload, patch)
    this.ids.push(id)
    return true
  }

  apply(editor: FolioEditor): string[] {
    if (!editor.apply(batch(this.patches), editor.text.placeImage)) return []
    editor.select(this.ids)
    warn(editor, this.ids)
    return this.ids
  }
}

/** Say what of the pictures just placed will not print as it looks. */
function warn(editor: FolioEditor, ids: readonly string[]): void {
  const p = editor.payload!
  let lowest = Infinity
  let colour = ''
  for (const id of ids) {
    const f = editor.locate(id)?.frame
    const image = f?.domain.image
    if (!f || !image) continue
    lowest = Math.min(lowest, printedPpi(image, f.transform))
    const info = creativeImages.info(image.source.blobId)
    if (info?.colorMode === 'cmyk') colour ||= 'CMYK'
    else if (info?.profile && !/srgb/i.test(info.profile)) colour ||= info.profile
  }
  if (Math.round(lowest) < p.setup.minPpi) editor.say('placedLow', String(Math.round(lowest)))
  else if (colour) editor.say('keptColour', colour)
}

/**
 * Place a picture: in the frame named, or the one under `at`, or the one
 * selected, when it can hold one; else in a new frame, at its own size or as
 * large as the margins allow.
 */
export function placePicture(editor: FolioEditor, image: FrameImage, where: { at?: Point; frameId?: string; rect?: Rect; keepTaken?: boolean } = {}): string | null {
  const p = editor.payload
  if (!p || !editor.canEdit) return null
  const steps = new Steps(p)
  const { at, rect } = where
  if (rect) {
    const made = frameFor(editor, { content: 'image', rect, image: { ...fitImage(image, rect, 'fill'), autoFit: 'fill' } })
    if (made) steps.add(made.patch, made.id)
    return steps.apply(editor)[0] ?? null
  }
  const [only] = editor.selected.size === 1 && !at ? unlocked(editor, editor.selected) : []
  const id = where.frameId ?? (at ? hitFrame(editor, at)?.id : only)
  const target = id ? editor.locate(id)?.frame : undefined
  if (holds(target) && !(where.keepTaken && target.domain.image)) {
    steps.add(into(p, target.id, image, 'fill'), target.id)
    return steps.apply(editor)[0] ?? null
  }
  const placed = (at && pageAt(editor.layout.pages, at.x, at.y)) || editor.currentPage
  if (!placed) return null
  const area = areaOf(editor, placed)
  const n = natural(image, area)
  const made = frameFor(editor, { content: 'image', rect: { ...(at ?? { x: area.x, y: area.y }), width: n.width, height: n.height }, image: n.image })
  if (made) steps.add(made.patch, made.id)
  return steps.apply(editor)[0] ?? null
}

/* ------------------------------ the loaded cursor ------------------------------ */

/** Give the cursor pictures to put down, after any it has. */
export function loadPictures(editor: FolioEditor, images: readonly FrameImage[]): void {
  if (!images.length || !editor.canEdit) return
  editor.loaded = [...editor.loaded, ...images]
  editor.threading = null
  editor.touch()
}

/** Put the next picture down: a click at a point, or a rectangle drawn for it. A frame with a picture in it keeps it, unless `replace`. */
export function placeLoaded(editor: FolioEditor, where: { at: Point; replace?: boolean } | { rect: Rect }): string | null {
  const [next, ...rest] = editor.loaded
  if (!next) return null
  const id = placePicture(editor, next, 'rect' in where ? { rect: where.rect } : { at: where.at, keepTaken: !where.replace })
  if (id) editor.loaded = rest
  editor.touch()
  return id
}

/** Let go of the next picture, or of all of them. */
export function dropLoaded(editor: FolioEditor, all = false): void {
  editor.loaded = all ? [] : editor.loaded.slice(1)
  editor.touch()
}

/* ------------------------------ many at once ------------------------------ */

/** Pictures into the frames selected, in the order they are read in. Returns the ones there was no frame for. */
export function placeInSelection(editor: FolioEditor, images: readonly FrameImage[], fit: PlacedFit): FrameImage[] {
  const p = editor.payload
  if (!p) return [...images]
  const frames = editor
    .selection()
    .filter((l) => holds(l.frame))
    .map((l) => ({ id: l.frame.id, page: l.placed.index, box: editor.boundsOf([l.frame.id])! }))
    // down the page, and along it where they stand side by side
    .sort((a, b) => a.page - b.page || (Math.abs(a.box.y - b.box.y) > Math.min(a.box.height, b.box.height) / 2 ? a.box.y - b.box.y : a.box.x - b.box.x))
  const steps = new Steps(p)
  frames.slice(0, images.length).forEach(({ id }, i) => steps.add(into(steps.payload, id, images[i], fit), id))
  return images.slice(steps.apply(editor).length)
}

export interface GridSpec {
  rows: number
  columns: number
  gutter: number
  fit: PlacedFit
}

/** Pictures in a grid that fills the margins of the current page, and of the ones after it until they are all placed. Returns the ones there was no page for. */
export function placeGrid(editor: FolioEditor, images: readonly FrameImage[], grid: GridSpec): FrameImage[] {
  const p = editor.payload
  const from = editor.currentPage
  if (!p || !from) return [...images]
  const rows = Math.max(1, Math.round(grid.rows))
  const columns = Math.max(1, Math.round(grid.columns))
  const steps = new Steps(p)
  const pages = editor.layout.pages.pages.slice(from.index)
  images.slice(0, pages.length * rows * columns).forEach((image, i) => {
    const area = areaOf(editor, pages[Math.floor(i / (rows * columns))])
    const at = i % (rows * columns)
    const width = Math.max(1, (area.width - grid.gutter * (columns - 1)) / columns)
    const height = Math.max(1, (area.height - grid.gutter * (rows - 1)) / rows)
    const rect = { x: area.x + (at % columns) * (width + grid.gutter), y: area.y + Math.floor(at / columns) * (height + grid.gutter), width, height }
    const made = frameFor(editor, { content: 'image', rect, image: { ...fitImage(image, rect, grid.fit), autoFit: grid.fit } }, steps.payload)
    if (made) steps.add(made.patch, made.id)
  })
  return images.slice(steps.apply(editor).length)
}
