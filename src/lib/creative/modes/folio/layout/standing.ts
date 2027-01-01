import { compose, invert } from '../../../object/transform'
import type { RichText } from '../../../services/richText'
import type { FlowBlock, FlowBlocks, FlowFloats, FlowRegion } from '../../../services/textFlow'
import { OBJECT, objectsIn } from '../model/anchors'
import { cellStories } from '../model/tables'
import type { Pagination, PlacedPage } from '../model/spreads'
import { threadOf } from '../model/threads'
import type { FolioTable } from '../model/tableTypes'
import { isFrame, type FolioFrame, type FolioPayload } from '../model/types'
import { inColumn, stand, upright, wrapShape, type Place } from './around'
import { hasVariables, type PageWords, type Speaker } from './say'
import { speaks, TableLayout, type TablePart, type TableParts, type TableRest } from './tableLayout'

/**
 * What the frames standing in a text do to it (29.3, 29.10): one that text goes
 * round pushes aside the text that carries it, and a table that is a paragraph
 * by itself is divided by the ends of its columns.
 *
 * The text engine asks for both as it sets a column, since it is only then that
 * where such a frame is can be known.
 */

/** A part of a divided table: what of it one column shows. */
export interface TablePiece {
  /** The frame it is a part of. */
  id: string
  table: TablePart
  xs: readonly number[]
  height: number
  first: boolean
  last: boolean
}

interface Host {
  placed: PlacedPage
  frame: FolioFrame
  column: Place
}

interface Asking {
  payload(): FolioPayload
  pages(): Pagination
  words(placed: PlacedPage | undefined): PageWords
  speaker(words: PageWords): Speaker
  version(): number
  set(columns: number): void
}

export interface Stands {
  floats: FlowFloats | null
  blocks: FlowBlocks | null
  /** The same for as long as nothing they are made of has changed. */
  key: readonly unknown[]
}

const NONE: Stands = { floats: null, blocks: null, key: [] }

export const sameKeys = (a: readonly unknown[], b: readonly unknown[]) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]))

export class Standing {
  private readonly hosts = new WeakMap<FlowRegion, Host>()
  private readonly tables = new Map<string, { block: FlowBlock; layout: TableLayout }>()
  private known: { now: readonly unknown[]; stands: WeakMap<RichText, Stands> } = { now: [], stands: new WeakMap() }

  constructor(private readonly ask: Asking) {}

  /** Remember where a column is, for what will stand in it. */
  at(host: Host, region: FlowRegion): FlowRegion {
    const { frame, placed } = host
    const made = { ...region, stamp: `${frame.transform.join()}|${placed.width}|${placed.height}|${!!frame.domain.text?.ignoreWrap}` }
    this.hosts.set(made, host)
    return made
  }

  /** What a region is a column of. */
  hostOf(region: FlowRegion): Host | undefined {
    return this.hosts.get(region)
  }

  of(content: RichText): Stands {
    const objects = objectsIn(content)
    if (!objects.size) return NONE
    const now = [this.ask.payload(), this.ask.pages(), this.ask.version()]
    if (!sameKeys(now, this.known.now)) this.known = { now, stands: new WeakMap() }
    let made = this.known.stands.get(content)
    if (!made) this.known.stands.set(content, (made = this.read([...objects.keys()])))
    return made
  }

  private read(ids: readonly string[]): Stands {
    const { tree } = this.ask.payload()
    const pushing = new Map<string, FolioFrame>()
    const blocks = new Map<string, FlowBlock>()
    for (const id of ids) {
      const f = tree.objects[id]
      if (!isFrame(f) || !f.domain.anchor) continue
      if (wrapShape(f)) pushing.set(id, f)
      else {
        const b = this.block(id)
        if (b) blocks.set(id, b)
      }
    }
    if (!pushing.size && !blocks.size) return NONE
    return {
      key: [...pushing.values(), ...[...blocks.values()].flatMap((b) => b.key)],
      floats: pushing.size ? this.floats(pushing) : null,
      blocks: blocks.size ? { of: (p) => (p.text === OBJECT ? (blocks.get(p.runs[0]?.attributes?.object?.id ?? '') ?? null) : null), set: (...a) => this.set(...a) } : null,
    }
  }

  private floats(frames: ReadonlyMap<string, FolioFrame>): FlowFloats {
    return {
      of: (p) =>
        p.runs.flatMap((r) => {
          const f = frames.get(r.attributes?.object?.id ?? '')
          return f ? [{ id: f.id, key: f }] : []
        }),
      place: (region, line, id) => {
        const f = frames.get(id)
        const host = this.hosts.get(region)
        const o = line.objects?.find((q) => q.id === id)
        if (!f || !host || !o || host.frame.domain.text?.ignoreWrap) return null
        const a = f.domain.anchor!
        // what a text carries is where that text will put it: the page is not to be measured from there yet
        if (host.frame.domain.anchor && a.mode === 'custom' && (a.overX === 'page' || a.overY === 'page')) return null
        const on = stand(f, host.placed, host.frame, host.column, 0, line, o)
        const back = invert(host.frame.transform)
        // in the host's own space, since that is where its lines run straight
        const shape = back && wrapShape({ ...on, transform: compose(back, on.transform) })
        const exclusion = shape && inColumn(shape, shape.x - host.column.x, shape.y - host.column.y, host.column)
        return exclusion && { exclusion, inline: a.mode === 'inline' }
      },
    }
  }

  /** The table a frame shows, when a column's end may divide it: upright, in its line, and in no other frame. */
  block(id: string): FlowBlock | null {
    const p = this.ask.payload()
    const f = p.tree.objects[id]
    if (!isFrame(f)) return null
    const { anchor, text, shape, content, override, wrap } = f.domain
    const story = text && p.stories[text.storyId]
    if (!story?.table || content !== 'text' || anchor?.mode !== 'inline' || anchor.shift || shape !== 'rect' || override || wrap.mode !== 'none') return null
    if (!upright(f) || f.transform[0] !== 1 || f.transform[3] !== 1 || threadOf(p.tree, story.id).length !== 1) return null
    const cells = cellStories(story.table).map((c) => p.stories[c])
    const said = cells.some((c) => c && (speaks(c.content) || hasVariables(c.content)))
    const key = [f, story, p.styles, p.tableStyles, p.cellStyles, said ? this.ask.version() : 0, said ? this.ask.pages() : 0, ...cells]
    const have = this.tables.get(id)
    if (have && sameKeys(have.block.key, key)) return have.block
    const block: FlowBlock = { id, width: f.domain.width, key }
    this.tables.set(id, { block, layout: new TableLayout({ story, stories: p.stories, styles: p.styles, looks: { tables: p.tableStyles, cells: p.cellStyles }, frames: [], speech: this.ask.version(), speaker: this.ask.speaker, set: this.ask.set }) })
    return block
  }

  private readonly set: FlowBlocks['set'] = (region, { id }, room, rest, must) => {
    const f = this.ask.payload().tree.objects[id]
    const layout = this.tables.get(id)?.layout
    if (!layout || !isFrame(f)) return null
    const { insets } = f.domain.text!
    const around = insets.top + insets.bottom
    const words = this.ask.words(this.hosts.get(region)?.placed)
    // as it is in its frame, while that shows all of it and there is room for the frame
    if (!rest && f.domain.height <= room + 1e-6 && layout.piece(layout.start, { words, height: f.domain.height - around }, true)?.rest === null) return 'whole'
    const got = layout.piece((rest as TableRest | null) ?? layout.start, { words, height: room - around }, must)
    if (!got) return null
    const height = got.part.height + around
    return { height, rest: got.rest, part: { id, table: got.part, xs: layout.xs, height, first: !rest, last: !got.rest } satisfies TablePiece }
  }
}

const FRAMES = new WeakMap<TablePiece, { of: FolioFrame; frame: FolioFrame }>()
const PIECES = new WeakMap<FolioFrame, TablePiece>()

/** The frame a part of a table is in: the table's, as high as the part. `put` says where. */
export function pieceFrame(f: FolioFrame, piece: TablePiece, put: (f: FolioFrame) => FolioFrame): FolioFrame {
  let have = FRAMES.get(piece)
  if (have?.of !== f) FRAMES.set(piece, (have = { of: f, frame: { ...f, domain: { ...f.domain, height: piece.height } } }))
  const made = put(have.frame)
  PIECES.set(made, piece)
  return made
}

/** The part of a table that is all a frame shows. */
export const pieceOf = (f: FolioFrame): TablePiece | undefined => PIECES.get(f)

/** A table whose parts are in the columns of a text. */
export class PiecedTable implements TableParts {
  readonly xs: readonly number[]
  readonly done = true

  constructor(
    private readonly pieces: readonly TablePiece[],
    private readonly table: FolioTable,
  ) {
    this.xs = pieces[0].xs
  }

  get known(): number {
    return this.pieces.length
  }

  get complete(): boolean {
    return this.pieces[this.pieces.length - 1].last
  }

  get rowsLeft(): number {
    const shown = new Set(this.pieces.flatMap((p) => p.table.rows.filter((r) => !r.again && !r.goesOn).map((r) => r.index)))
    return this.table.rows.length - shown.size
  }

  part(i: number): TablePart | null {
    return this.pieces[i]?.table ?? null
  }

  partOf(row: number): number {
    return this.pieces.findIndex((p) => p.table.rows.some((r) => r.index === row))
  }
}
