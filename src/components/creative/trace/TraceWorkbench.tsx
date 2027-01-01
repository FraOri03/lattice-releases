import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { useStore } from '@/store/useStore'
import { openIdOf } from '@/lib/tabs/openEntity'
import { freeTitle } from '@/lib/entities/freeTitle'
import { TRACE_DOCUMENT_KIND, TRACE_MODE_ID } from '@/lib/creative/modes/trace/model/types'
import { installTrace } from '@/lib/creative/modes/trace/install'
import { TraceEditor, UNDO_UNDER_PRESSURE } from '@/lib/creative/modes/trace/editor/editor'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { KeptEditor } from '@/lib/creative/modes/trace/editor/kept'
import { takeOpenRequest } from '@/lib/creative/shell/openRequests'
import { scheduleArtboardSnapshots } from '@/lib/creative/modes/trace/io/snapshots'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import type { CreativeWorkbenchProps } from '@/lib/creative/shell/workbench'
import { isMutable } from '@/lib/creative/shell/workMode'
import type { RenderStats } from '@/lib/creative/modes/trace/render/gl/glRenderer'
import { TraceCanvas } from './TraceCanvas'
import { IsolationBanner, TraceContextBar } from './TraceContextBar'
import { renderTracePanel } from './TracePanels'
import { TraceFillStroke } from './TraceFillStroke'
import { useTraceText } from './useTraceText'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { installTraceDevHooks } from './devHooks'
import { projectFonts } from '@/lib/creative/services/projectFonts'
import { TraceImportDialog } from './TraceImportDialog'
import { TraceDocumentSetup } from './TraceDocumentSetup'
import { TraceImageTraceDialog } from './TraceImageTrace'
import { FollowBanner } from './TracePeople'
import { DrawingSlot, latestDocument } from './drawingSlot'
import { NoneOpen } from '../NoneOpen'
import { useLinkPart } from '@/lib/nav/linkPart'
import { objectSelection } from '@/lib/creative/modes/trace/model/selection'

/**
 * The Trace workbench (26.1) — the surface the creative shell hands the
 * canvas area to.
 *
 * Importing this module *is* Trace's installation: its words, commands and
 * keys go into the Core registries at module evaluation, before the shell
 * lays out a workspace (see `CreativeShell`'s workbench loader). So the first
 * frame of Trace already has everything Trace registers, with no loading state
 * in which a tool rail asks a registry that is not populated.
 */
installTrace()

/** The last drawing's editor, kept while Trace is not shown (26.14; see `kept.ts`). */
const keptEditor = new KeptEditor<TraceEditor>()

export default function TraceWorkbench(props: CreativeWorkbenchProps) {
  const { projectId } = props
  const { tt } = useTraceText()
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const names = useRef(tt.doc)
  names.current = tt.doc
  const slotRef = useRef<DrawingSlot<TraceEditor> | null>(null)
  // 37.23: the drawing shown is the one whose tab is selected
  const drawingId = useStore((s) => openIdOf(s, 'drawing'))

  // One slot per mount, showing the selected drawing — or the one kept when
  // Trace was last left, for this project (26.14): coming back shows the
  // drawing rather than reopening it. Created inside the effect, not
  // memoised: a development build mounts effects twice, and the first
  // cleanup keeps what the second mount takes.
  useEffect(() => {
    const devHooks = new Map<TraceEditor, () => void>()
    const slot: DrawingSlot<TraceEditor> = new DrawingSlot<TraceEditor>({
      projectId,
      kept: keptEditor,
      latest: () => latestDocument(projectId, TRACE_DOCUMENT_KIND),
      make: () => new TraceEditor(projectId),
      names: () => {
        const doc = names.current
        const s = useStore.getState()
        const taken = Object.values(s.drawings).filter((d) => d.projectId === projectId).map((d) => d.title)
        return { title: freeTitle(doc.untitled, doc.untitledN, taken), layer: doc.layerName(1) }
      },
      select: (documentId) => useStore.getState().openCreativeDocument(TRACE_MODE_ID, documentId),
      attach: (editor) => {
        // the artboards' pictures, a moment after each save (36.27)
        editor.afterSave = () => scheduleArtboardSnapshots(editor)
        // 37.10: Go to main component, when the main is in another drawing of the project — in its tab
        editor.openDrawing = (documentId, symbolId) => slot.goTo(documentId, (other) => other.goToMain(symbolId))
        devHooks.set(editor, installTraceDevHooks(editor))
      },
      detach: (editor) => {
        devHooks.get(editor)?.()
        devHooks.delete(editor)
      },
      changed,
    })
    slotRef.current = slot
    // the Board's artboard card asked for a drawing at an artboard (36.27): that drawing, there
    const request = takeOpenRequest('trace', projectId)
    const part = request?.partId
    slot.enter(openIdOf(useStore.getState(), 'drawing'), request?.documentId, part ? (editor) => editor.showArtboard(part) : undefined)
    // the project's own fonts (26.8): their bytes arrive, and every text lays out again
    void projectFonts.activate(projectId)
    return () => {
      slot.leave()
      if (slotRef.current === slot) slotRef.current = null
    }
  }, [projectId])

  // another drawing's tab selected, or the last one closed, while Trace is shown
  useEffect(() => {
    slotRef.current?.show(drawingId)
  }, [drawingId])

  const slot = slotRef.current
  if (slot?.empty) {
    return (
      <NoneOpen
        modeId={TRACE_MODE_ID}
        kind="drawing"
        projectId={projectId}
        bridge={props.bridge}
        readOnly={!isMutable(props.workMode)}
        title={tt.doc.noneOpen}
        body={tt.doc.noneOpenBody}
        newLabel={tt.doc.newDrawing}
        commands={{ 'trace.newDrawing': () => slotRef.current?.create() }}
      />
    )
  }
  const editor = slot?.editor
  if (!editor) return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />
  return <Workbench {...props} editor={editor} onNewDrawing={() => slotRef.current?.create()} />
}

function Workbench(props: CreativeWorkbenchProps & { editor: TraceEditor; onNewDrawing: () => void }) {
  const { tt } = useTraceText()
  const { editor, bridge, workMode, activeTool, onNewDrawing } = props
  const newDrawing = useRef(onNewDrawing)
  newDrawing.current = onNewDrawing
  // history labels in the reader's language: the editor is not React and
  // cannot ask for them, so it is handed them on every render
  editor.text = tt
  const readOnly = !isMutable(workMode)
  const [stats, setStats] = useState<RenderStats | null>(null)
  const [intent, setIntent] = useState<string | null>(null)
  // 26.12: import is a dialogue — a file to choose — so the workbench, not the editor, answers it
  const [importing, setImporting] = useState(false)
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )

  // the AI panel's link to this drawing, or to the objects selected in it (44.7)
  useLinkPart(
    editor.phase.kind === 'ready' ? editor.documentId : null,
    () => ({ items: [...editor.selectedIds] }),
    ({ items }) => {
      const objects = editor.payload?.tree.objects
      const there = items.filter((id) => objects?.[id])
      if (!there.length) return
      editor.setSelection(objectSelection(there))
      // before the canvas has a size, its first fit frames the selection
      if (editor.viewport.width > 0) editor.fitSelection()
    },
  )

  // memory critical (26.14): only the latest undo steps are kept — the status bar says so
  useEffect(
    () =>
      creativeMemory.onRelief((step) => {
        if (step.actions.includes('trim-undo-history')) editor.trimHistory(UNDO_UNDER_PRESSURE)
      }),
    [editor],
  )

  // what the shell renders beside the canvas comes from here
  useEffect(() => {
    const publish = () =>
      bridge.set({
        renderPanel: (panelId) => renderTracePanel(panelId, editor, readOnly),
        // 26.18: fill and stroke at the foot of the tool rail, as in every vector editor
        renderRailFooter: () => <TraceFillStroke editor={editor} readOnly={readOnly} />,
        unit: editor.payload?.settings.unit ?? 'px',
        status: {
          zoomPercent: Math.round(editor.viewport.scale * 100),
          // the reader's words as they are now: the editor holds the current catalogue
          colorMode: colorStatus(editor, editor.text),
          health: editor.health(),
          persistence: editor.persistence(),
          mode: {
            objects: editor.objectCount,
            // 26.13: what carries a change made here, and who else is here
            ...collabStatus(editor, editor.text),
          },
        },
        runCommand: (commandId) => {
          if (commandId === 'trace.import') {
            if (!readOnly) setImporting(true)
            return true
          }
          // 37.23: a new drawing, in a tab of its own
          if (commandId === 'trace.newDrawing') {
            if (!readOnly) newDrawing.current()
            return true
          }
          return runTraceCommand(editor, commandId)
        },
        // the document as it is now — a value, so editing on does not change an export already started
        exportSource: () => {
          const payload = editor.drawing ?? editor.payload
          if (!payload) return null
          return { payload, documentName: editor.title, activeTarget: editor.activeArtboard?.id ?? null, selection: [...editor.selectedIds] }
        },
      })
    publish()
    return editor.subscribe(publish)
  }, [bridge, editor, readOnly])

  if (editor.phase.kind === 'opening') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-bg" aria-busy>
        <p className="text-xs text-muted" role="status">
          {tt.doc.opening}
        </p>
      </div>
    )
  }
  if (editor.phase.kind === 'refused') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6">
        <p className="max-w-md text-center text-xs leading-relaxed text-muted" role="alert">
          {editor.phase.reason === 'newer' ? tt.doc.newerBuild : editor.phase.reason === 'corrupt' ? tt.doc.damaged : tt.doc.openFailed}
        </p>
      </div>
    )
  }

  return (
    <>
      <TraceContextBar editor={editor} stats={stats} workMode={workMode} activeTool={activeTool} intent={intent} onNewDrawing={() => newDrawing.current()} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <TraceCanvas editor={editor} workMode={workMode} activeTool={activeTool} onStats={setStats} onIntent={setIntent} />
        {/* isolation mode (26.7), over the canvas it changes */}
        <IsolationBanner editor={editor} />
        {/* 26.13: following a collaborator's view */}
        <FollowBanner editor={editor} />
      </div>
      {importing && <TraceImportDialog editor={editor} onClose={() => setImporting(false)} />}
      {editor.dialogRequest === 'documentSetup' && !readOnly && <TraceDocumentSetup editor={editor} onClose={() => editor.requestDialog(null)} />}
      {editor.dialogRequest === 'imageTrace' && !readOnly && <TraceImageTraceDialog editor={editor} onClose={() => editor.requestDialog(null)} />}
    </>
  )
}

/** The status bar's collaboration slot (26.13): the state in a word, what waits, who is here. */
function collabStatus(editor: TraceEditor, tt: TraceCatalog): { collab: string | null; collabSeverity: string } {
  const status = editor.collaboration
  if (!status) return { collab: null, collabSeverity: 'none' }
  const c = tt.collab
  const parts: string[] = [c.state[status.state]]
  if (status.pending > 0 && status.state !== 'live' && status.state !== 'this-browser') parts.push(c.waiting(status.pending))
  if (editor.peers.length) parts.push(editor.peers.map((p) => p.name).join(', '))
  const severity = status.state === 'refused' || status.state === 'error' ? 'error' : status.state === 'offline' || status.state === 'signed-out' ? 'warning' : 'none'
  return { collab: parts.join(' · '), collabSeverity: severity }
}

/**
 * The status bar's colour slot (26.11): the document's mode and what its
 * numbers are read through — said to be approximate when that is missing —
 * and whether the screen is proofing.
 */
function colorStatus(editor: TraceEditor, tt: TraceCatalog): string {
  const c = tt.color
  const doc = editor.documentColor
  const engine = editor.colorEngine
  let profile: string
  if (doc.mode === 'cmyk') profile = engine.cmykProfile ? engine.cmykProfile.name : doc.cmyk ? `${doc.cmyk.name}, ${c.statusApproximate}` : c.statusApproximate
  else if (doc.mode === 'gray') profile = doc.gray ? (engine.missing().some((m) => m.id === doc.gray!.id) ? `${doc.gray.name}, ${c.statusApproximate}` : engine.grayProfile.name) : c.builtInGray
  else profile = c.workingSpaces[doc.rgb === 'display-p3' ? 'display-p3' : 'srgb']
  const mode = c.statusMode(c.modes[doc.mode], profile)
  return editor.proof.on ? `${mode} · ${c.statusProof}` : mode
}
