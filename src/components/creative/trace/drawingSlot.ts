import type { Keepable, KeptEditor } from '@/lib/creative/modes/trace/editor/kept'
import { creativeDocuments } from '@/lib/creative/core/persistence'

/**
 * Which drawing Trace shows (37.23): the one whose tab is selected.
 *
 * A drawing is a tab, as a note or a sheet is, so the strip is the truth about
 * what is open and the workbench follows it — selecting another drawing's tab
 * shows that drawing, closing the last one leaves Trace with none. What only
 * Trace knows stays here: entering with no drawing selected shows the one
 * kept when Trace was left (26.14) or the project's most recent, and selects
 * its tab — in a project with no drawings it shows none, because looking at a
 * tool makes no file; a new drawing is made only when asked for, and its tab
 * selected once it exists; a drawing still opening is never shown as another
 * one.
 *
 * Plain, over an editor interface, so the rules are tested without a canvas.
 */

export interface SlotEditor extends Keepable {
  readonly documentId: string | null
  readonly phase: { kind: string }
  subscribe(fn: () => void): () => void
  open(documentId?: string, names?: { title?: string; layer?: string }, options?: { create?: boolean }): Promise<void>
}

export interface SlotHost<E extends Keepable> {
  projectId: string
  /** The editor kept while Trace is not shown — one, for one project (26.14). */
  kept: KeptEditor<E>
  /** The project's most recent drawing, if it has one. */
  latest(): Promise<string | null>
  /** A new editor for the project, not yet open. */
  make(): E
  /** What a new drawing and its first layer are called. */
  names(): { title: string; layer: string }
  /** Select the drawing's tab: the strip says what Trace shows. */
  select(documentId: string): void
  /** Wire an editor in, and out again. */
  attach(editor: E): void
  detach(editor: E): void
  /** What the workbench draws has changed. */
  changed(): void
}

/** What is being opened: a drawing by its id, a new one, or the project's default. */
type Pending = string | typeof NEW | typeof DEFAULT
const NEW = Symbol('new drawing')
const DEFAULT = Symbol('the default drawing')

export class DrawingSlot<E extends SlotEditor> {
  /** The editor shown, or opening. */
  editor: E | null = null
  /** No drawing is shown: the project has none, or the last one's tab was closed while Trace was shown. */
  empty = false
  private pending: Pending | null = null
  private afterOpen: ((editor: E) => void) | null = null

  constructor(private readonly host: SlotHost<E>) {}

  /**
   * Trace is shown. The drawing asked for, or the one selected; with none
   * selected, the one kept when Trace was left or the project's most recent —
   * and its tab is then selected — or, in a project that has none, none.
   * `then` runs in it once it is open.
   */
  enter(selected: string | null, asked?: string | null, then?: (editor: E) => void): void {
    const target = asked ?? selected
    this.afterOpen = then ?? null
    const kept = this.host.kept.take(this.host.projectId)
    if (kept && (!target || kept.documentId === target)) {
      this.adopt(kept, kept.documentId ?? DEFAULT)
      return
    }
    if (kept) void kept.dispose()
    if (target) this.openNew(target)
    else void this.openLatest()
  }

  private async openLatest(): Promise<void> {
    this.pending = DEFAULT
    const latest = await this.host.latest().catch(() => null)
    // a tab selected, a new one asked for, or Trace left while it was looked for
    if (this.pending !== DEFAULT || this.editor) return
    if (latest) {
      this.openNew(latest)
      return
    }
    this.pending = null
    this.empty = true
    this.host.changed()
  }

  /** The strip's selection, whenever it changes while Trace is shown. */
  show(selected: string | null): void {
    if (selected === null) {
      // entering with none selected, or making one: its tab comes when it is open
      if (this.pending !== null) return
      if (this.editor) {
        // the last drawing's tab was closed: none is shown, and it is kept a while, as on leaving
        const editor = this.editor
        this.editor = null
        this.host.detach(editor)
        this.host.kept.keep(this.host.projectId, editor)
      }
      this.empty = true
      this.host.changed()
      return
    }
    if (this.pending === selected || (this.pending === null && this.editor?.documentId === selected)) return
    this.replace()
    const kept = this.host.kept.take(this.host.projectId)
    if (kept && kept.documentId === selected) {
      this.adopt(kept, selected)
      return
    }
    if (kept) void kept.dispose()
    this.openNew(selected)
  }

  /** A new drawing, beside the others, in a tab of its own. */
  create(): void {
    this.replace()
    this.openNew(undefined, true)
  }

  /** Show another drawing, then do something in it — 37.10's Go to main component. */
  goTo(documentId: string, then: (editor: E) => void): void {
    if (this.pending === null && this.editor?.documentId === documentId) {
      then(this.editor)
      return
    }
    this.afterOpen = then
    // the tab first: what Trace shows follows the strip
    this.host.select(documentId)
  }

  /** Trace is no longer shown: the drawing is kept for coming back (26.14). */
  leave(): void {
    const editor = this.editor
    this.editor = null
    this.pending = null
    this.afterOpen = null
    if (!editor) return
    this.host.detach(editor)
    this.host.kept.keep(this.host.projectId, editor)
  }

  /** The drawing shown gives way to another: written, and let go. */
  private replace(): void {
    const editor = this.editor
    this.editor = null
    this.pending = null
    if (!editor) return
    this.host.detach(editor)
    void editor.dispose()
  }

  private openNew(documentId: string | undefined, create = false): void {
    const editor = this.host.make()
    this.adopt(editor, documentId ?? (create ? NEW : DEFAULT))
    void editor.open(documentId, this.host.names(), create ? { create: true } : {})
  }

  /** Show `editor`; once it is open, select its tab and do what waited for it. */
  private adopt(editor: E, pending: Pending): void {
    this.editor = editor
    this.empty = false
    this.host.attach(editor)
    this.pending = editor.phase.kind === 'opening' ? pending : null
    this.host.changed()
    const opened = () => {
      if (this.editor !== editor) return
      this.pending = null
      if (editor.documentId) this.host.select(editor.documentId)
      const then = this.afterOpen
      this.afterOpen = null
      if (editor.phase.kind === 'ready') then?.(editor)
      this.host.changed()
    }
    if (editor.phase.kind !== 'opening') {
      opened()
      return
    }
    const off = editor.subscribe(() => {
      if (editor.phase.kind === 'opening') return
      off()
      opened()
    })
  }
}

/** The project's most recently changed document of a kind, from the Core's own envelopes: the store's mirror of them may not be read yet. */
export async function latestDocument(projectId: string, kind: string): Promise<string | null> {
  return (await creativeDocuments.listProject(projectId)).find((m) => m.kind === kind)?.id ?? null
}
