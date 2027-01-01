import { ContextMenu, menuTriggerProps, useMenu } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { isMutable, type WorkMode } from '@/lib/creative/shell/workMode'
import { IcPlus } from '@/components/Icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { RenderStats, ViewMode } from '@/lib/creative/modes/trace/render/gl/glRenderer'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { selectionBadge } from './selectionText'
import { editEntries, imageSelected, keyOf, objectEntries, pathEntries, selectEntries, transformEntries, typeEntries } from './traceMenus'
import { specialChild } from '@/lib/creative/modes/trace/editor/structure'
import { missingFonts } from '@/lib/creative/modes/trace/editor/typeOps'
import { DrawIntent } from './DrawIntent'
import { resolveSymbol } from '@/lib/creative/modes/trace/model/symbols'
import { symbolRefusalText } from './TraceSymbols'
import { alignEntries } from './TraceAlign'
import { useEffect, useRef, useState } from 'react'
import { useTraceText } from './useTraceText'
import { usePanelVersion } from './usePanelVersion'
import { TracePeople } from './TracePeople'

/**
 * The context bar above the Trace canvas (26.1).
 *
 * In 26.1 it carries what the engine offers before any authoring tool exists:
 * the view — preview, outline, bitmap preview (36.23) — the view rotation, fit and
 * actual size, and an honest note while a large document's view is still
 * being refined after a zoom. Later subphases add what a tool and a selection
 * offer (26.2 onwards), in the same bar, which is the prototype's contract:
 * the bar changes with the tool *and* the selection.
 *
 * View mode is a segmented control whose pressed state is `aria-pressed` and
 * a filled background, never a colour alone.
 *
 * 26.2 adds the selection: its level in a word (Object, Group, 3 points —
 * never a colour), the entered group with a way out, the Select menu with
 * every structured selection and transform, and the snapping switch.
 */

const MODES: ViewMode[] = ['preview', 'outline', 'pixel']

/**
 * The drawing's name (37.23), which its tab carries: a click edits it in
 * place, Enter or leaving the field keeps it, Escape leaves it as it was. In
 * Review it is only said.
 */
function DrawingTitle({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const [draft, setDraft] = useState<string | null>(null)
  // kept or let go once: the field leaving the page may still say it lost focus
  const settled = useRef(false)
  if (readOnly) {
    return (
      <span className="max-w-48 flex-none truncate font-medium text-ink" title={editor.title}>
        {editor.title}
      </span>
    )
  }
  if (draft === null) {
    return (
      <button
        type="button"
        className="h-6 min-w-6 max-w-48 flex-none cursor-text truncate rounded px-1 font-medium text-ink hover:bg-panel focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        title={tt.doc.rename}
        onClick={() => {
          settled.current = false
          setDraft(editor.title)
        }}
      >
        {editor.title}
      </button>
    )
  }
  const keep = () => {
    if (!settled.current) editor.renameDrawing(draft)
    settled.current = true
    setDraft(null)
  }
  return (
    <input
      autoFocus
      aria-label={tt.doc.renameField}
      className="field h-6 w-48 px-1.5 text-[11px]"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={keep}
      onKeyDown={(e) => {
        // the field's keys, not the canvas's
        e.stopPropagation()
        if (e.key === 'Enter') {
          e.preventDefault()
          keep()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          settled.current = true
          setDraft(null)
        }
      }}
    />
  )
}

const BUTTON =
  'flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export function TraceContextBar({
  editor,
  stats,
  workMode,
  activeTool,
  intent,
  onNewDrawing,
}: {
  editor: TraceEditor
  stats: RenderStats | null
  workMode: WorkMode
  activeTool: string
  /** What the Pen's next click does, as the canvas last computed it. */
  intent: string | null
  /** 37.23: start another drawing, in a tab of its own. */
  onNewDrawing?: () => void
}) {
  const { t, tt } = useTraceText()
  const menu = useMenu()
  const editMenu = useMenu()
  const pathMenu = useMenu()
  const objectMenu = useMenu()
  const typeMenu = useMenu()
  const alignMenu = useMenu()
  // the rail's Align tool opens this menu (26.10)
  const alignRequests = useRef(editor.alignMenuRequests)
  useEffect(() => {
    if (editor.alignMenuRequests === alignRequests.current) return
    alignRequests.current = editor.alignMenuRequests
    if (!alignMenu.open) alignMenu.toggle()
  })
  const summary = editor.summary()
  const badge = selectionBadge(summary, tt)
  const degrees = Math.round((((editor.viewport.rotation ?? 0) * 180) / Math.PI) * 10) / 10
  const labels: Record<ViewMode, string> = { preview: tt.view.preview, outline: tt.view.outline, pixel: tt.view.pixel }
  const objects = editor.payload ? Object.keys(editor.payload.tree.objects).length : 0
  const missing = editor.payload ? missingFonts(editor.payload).length : 0
  const only = editor.payload && editor.selection.objects.length === 1 ? editor.payload.tree.objects[editor.selection.objects[0]] : undefined
  const symbolOf = only?.domain.type === 'trace.instance' && editor.payload ? resolveSymbol(editor.payload.tree, only.domain.symbolId) : null
  const instance = only?.domain.type === 'trace.instance' ? { name: symbolOf?.name ?? only.name } : null
  return (
    <div
      className="scroll-edges flex h-8 flex-none items-center gap-2 overflow-x-auto border-b border-bord bg-panel2 px-2 text-[11px] whitespace-nowrap text-muted"
      role="toolbar"
      aria-label={t.creative.shell.contextBar}
    >
      <DrawingTitle editor={editor} readOnly={!isMutable(workMode)} />
      {onNewDrawing && isMutable(workMode) && (
        <button
          type="button"
          className={BUTTON}
          aria-label={tt.doc.newDrawing}
          title={keyOf('trace.newDrawing') ? `${tt.doc.newDrawing} (${keyOf('trace.newDrawing')})` : tt.doc.newDrawing}
          onClick={onNewDrawing}
        >
          <IcPlus size={12} aria-hidden />
        </button>
      )}
      <span>{tt.doc.objects(objects)}</span>

      <span className="mx-1 h-4 w-px bg-bord" aria-hidden />

      <div className="flex rounded-md border border-bord bg-panel p-0.5" role="group" aria-label={tt.view.mode}>
        {MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={editor.viewMode === mode}
            onClick={() => editor.setViewMode(mode)}
            className={`${BUTTON} ${editor.viewMode === mode ? 'bg-panel2 text-ink shadow-sm' : ''}`}
          >
            {labels[mode]}
          </button>
        ))}
      </div>

      <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'trace.view.rotateLeft')} aria-label={tt.view.rotateLeft} title={tt.view.rotateLeft}>
        <CreativeIcon id="ui.rotate" size={13} className="-scale-x-100" />
      </button>
      <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'trace.view.rotateRight')} aria-label={tt.view.rotateRight} title={tt.view.rotateRight}>
        <CreativeIcon id="ui.rotate" size={13} />
      </button>
      {degrees !== 0 && (
        <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'trace.view.resetRotation')} title={tt.view.resetRotation}>
          {tt.view.rotation(degrees)}
        </button>
      )}

      <span className="mx-1 h-4 w-px bg-bord" aria-hidden />

      <button type="button" {...menuTriggerProps(menu)} className={BUTTON}>
        {tt.select.menu}
      </button>
      <ContextMenu
        menu={menu}
        label={tt.select.menu}
        entries={[
          ...selectEntries(editor, tt),
          { id: 'sep-transform', separator: true },
          ...transformEntries(editor, tt, workMode, t.creative.workMode.blocked),
        ]}
      />
      <button type="button" {...menuTriggerProps(editMenu)} className={BUTTON}>
        {tt.edit.menu}
      </button>
      <ContextMenu menu={editMenu} label={tt.edit.menu} entries={editEntries(editor, tt, workMode, t.creative.workMode.blocked)} />
      <button type="button" {...menuTriggerProps(pathMenu)} className={BUTTON}>
        {tt.path.menu}
      </button>
      <ContextMenu
        menu={pathMenu}
        label={tt.path.menu}
        entries={pathEntries(editor, tt, workMode, t.creative.workMode.blocked)}
      />
      <button type="button" {...menuTriggerProps(objectMenu)} className={BUTTON}>
        {tt.structure.menu}
      </button>
      <ContextMenu
        menu={objectMenu}
        label={tt.structure.menu}
        entries={objectEntries(editor, tt, workMode, t.creative.workMode.blocked)}
      />
      <button type="button" {...menuTriggerProps(typeMenu)} className={BUTTON}>
        {tt.text.menu}
      </button>
      <ContextMenu menu={typeMenu} label={tt.text.menu} entries={typeEntries(editor, tt, workMode, t.creative.workMode.blocked)} />
      <button type="button" {...menuTriggerProps(alignMenu)} className={BUTTON}>
        {tt.align.menu}
      </button>
      <ContextMenu menu={alignMenu} label={tt.align.menu} entries={alignEntries(editor, tt, workMode, t.creative.workMode.blocked)} />
      {badge && (
        <span className="rounded border border-bord px-1.5 py-px text-[10px] text-ink" title={tt.select.level}>
          {badge}
        </span>
      )}
      {imageSelected(editor) && isMutable(workMode) && (
        // a placed image selected: Image Trace one click away, as Illustrator's control bar has it
        <button type="button" className={`${BUTTON} border border-bord`} onClick={() => runTraceCommand(editor, 'trace.image.trace')}>
          <CreativeIcon id="trace.ui.imageTrace" size={12} />
          {tt.imageTrace.action}
        </button>
      )}
      <DrawIntent editor={editor} activeTool={activeTool} intent={intent} />
      {activeTool === 'eyedropper' && (
        // the shared Eyedropper samples a colour; Trace can also take a whole appearance (26.5)
        <span role="radiogroup" aria-label={tt.paint.eyedropper} title={tt.paint.eyedropperHint} className="flex items-center gap-1">
          <span className="text-[10px] text-muted">{tt.paint.eyedropper}</span>
          {(['color', 'appearance'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={editor.preferences.eyedropper === mode}
              className={`${BUTTON} ${editor.preferences.eyedropper === mode ? 'bg-panel text-ink shadow-sm' : ''}`}
              onClick={() => editor.setPreferences({ eyedropper: mode })}
            >
              {tt.paint.eyedropperModes[mode]}
            </button>
          ))}
        </span>
      )}
      {activeTool === 'trace.gradient' && (
        <span className="text-[10px] text-muted">{tt.toolHint.gradient}</span>
      )}
      {instance && (
        // an instance says so, and its main component is one click away (26.9, 37.10)
        <span className="flex items-center gap-1 rounded border border-bord px-1 py-px text-[10px] text-ink">
          <CreativeIcon id="trace.layers.instance" size={11} />
          <span className="max-w-40 truncate">{tt.symbols.instanceOf(instance.name)}</span>
          <button type="button" className={BUTTON} title={tt.symbols.goToMainHint} onClick={() => runTraceCommand(editor, 'trace.symbol.edit')}>
            {tt.symbols.goToMain}
          </button>
          <button type="button" className={BUTTON} title={tt.symbols.breakLinkHint} onClick={() => runTraceCommand(editor, 'trace.symbol.break')}>
            {tt.symbols.breakLink}
          </button>
        </span>
      )}
      {editor.symbolNotice && (
        <span role="status" className="flex items-center gap-1 rounded border border-bord bg-panel px-1.5 py-px text-[10px] text-ink">
          {symbolRefusalText(tt, editor.symbolNotice, (id) => (editor.drawing ? resolveSymbol(editor.drawing.tree, id)?.name : undefined) ?? id)}
          <button type="button" className={BUTTON} onClick={() => editor.dismissSymbolNotice()}>
            {tt.symbols.dismiss}
          </button>
        </span>
      )}
      {missing > 0 && (
        // fonts a text asks for and cannot have: said, with where to resolve them (26.8)
        <span role="status" className="rounded border border-red-500/70 px-1.5 py-px text-[10px] text-ink" title={tt.text.missing(missing)}>
          {tt.text.missing(missing)}
        </span>
      )}
      {editor.notice && (
        <span role="status" className="flex items-center gap-1 rounded border border-bord bg-panel px-1.5 py-px text-[10px] text-ink">
          {editor.notice === 'expanded'
            ? tt.shape.expanded
            : editor.notice === 'locked'
              ? tt.structure.locked
              : editor.notice === 'needsTwo'
                ? tt.structure.needsTwo
                : editor.notice === 'instanceContent'
                  ? tt.symbols.instanceContent
                  : editor.notice === 'pasteLoss'
                    ? tt.edit.pasteLoss
                    : editor.notice === 'copyNothing'
                      ? tt.edit.copyNothing
                      : editor.notice === 'pasteEmpty'
                        ? tt.edit.pasteEmpty
                        : editor.notice === 'pasteNowhere'
                          ? tt.edit.pasteNowhere
                          : tt.structure.clipNotPath}
          <button type="button" className={BUTTON} onClick={() => editor.dismissNotice()}>
            {editor.notice === 'expanded' ? tt.shape.dismiss : tt.structure.dismiss}
          </button>
        </span>
      )}

      <span className="flex-1" />

      <button
        type="button"
        aria-pressed={editor.preferences.snapping}
        className={`${BUTTON} ${editor.preferences.snapping ? 'bg-panel text-ink shadow-sm' : ''}`}
        onClick={() => runTraceCommand(editor, 'trace.snap.toggle')}
        aria-label={tt.transform.snapping}
        title={tt.transform.snapping}
      >
        <CreativeIcon id="ui.snap" size={13} />
      </button>

      {stats?.stale && (
        <span role="status" className="text-[10px]">
          {stats.refining ? tt.canvas.refiningAt(Math.round(stats.progress * 100)) : tt.canvas.refining}
        </span>
      )}
      <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'trace.view.actualSize')}>
        {tt.view.actualSize}
      </button>
      <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'shell.fit')}>
        {tt.view.fit}
      </button>
      {/* 26.13: who else is here, and what carries a change made here */}
      <TracePeople editor={editor} />
    </div>
  )
}

/**
 * Isolation mode, said (26.7): which group or layer is being worked inside,
 * the way out, and — in a clipping or masked group — whether the clip or the
 * mask is being edited, or what it applies to. A pressed segment and words,
 * never a tint. It sits over the top of the canvas, not in the context bar,
 * which scrolls sideways when narrow: entering isolation must be obvious
 * whatever the window's width.
 */
export function IsolationBanner({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const name = editor.summary().scopeName
  if (!name) return null
  const payload = editor.payload
  const scope = editor.selection.scope
  const group = scope && payload ? payload.tree.objects[scope] : undefined
  const special = payload ? specialChild(payload.tree, group) : null
  const editingSpecial = !!special && editor.selection.objects.includes(special.id)
  const isClip = group?.domain.type === 'trace.group' && !!group.domain.clip
  return (
    <span
      role="group"
      aria-label={tt.structure.isolation(name)}
      className="pointer-events-auto absolute top-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-md border border-accent bg-panel px-1.5 py-0.5 text-[11px] whitespace-nowrap text-ink shadow"
      // Escape leaves, here as on the canvas
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        runTraceCommand(editor, 'trace.select.exitGroup')
      }}
    >
      <span>{tt.structure.isolation(name)}</span>
      {special && (
        <span role="radiogroup" aria-label={tt.structure.editing} className="flex items-center gap-0.5 rounded bg-panel p-0.5">
          <button
            type="button"
            role="radio"
            aria-checked={!editingSpecial}
            className={`${BUTTON} ${!editingSpecial ? 'bg-panel2 text-ink shadow-sm' : ''}`}
            onClick={() => editor.setSelection({ objects: [], parts: {}, scope })}
          >
            {tt.structure.editContents}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={editingSpecial}
            className={`${BUTTON} ${editingSpecial ? 'bg-panel2 text-ink shadow-sm' : ''}`}
            onClick={() => editor.setSelection({ objects: [special.id], parts: {}, scope })}
          >
            {isClip ? tt.structure.editClip : tt.structure.editMask}
          </button>
        </span>
      )}
      <button
        type="button"
        className={BUTTON}
        onClick={() => runTraceCommand(editor, 'trace.select.exitGroup')}
        aria-label={tt.structure.exitIsolation}
        title={tt.structure.exitIsolation}
      >
        <CreativeIcon id="trace.ui.up" size={11} />
      </button>
    </span>
  )
}

