import { lazy, Suspense, useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react'
import { downloadBlob } from '@/lib/download'
import { useLinkPart } from '@/lib/nav/linkPart'
import { openIdOf } from '@/lib/tabs/openEntity'
import { useStore } from '@/store/useStore'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { creativeAssets } from '@/lib/creative/services/assets'
import { takeOpenRequest } from '@/lib/creative/shell/openRequests'
import type { CreativeWorkbenchProps, WorkbenchContribution } from '@/lib/creative/shell/workbench'
import { isMutable } from '@/lib/creative/shell/workMode'
import { runFluxCommand, setHost } from '@/lib/creative/modes/flux/editor/commands'
import { FluxEditor, UNDO_UNDER_PRESSURE } from '@/lib/creative/modes/flux/editor/editor'
import { retouch, sendFrame } from '@/lib/creative/modes/flux/editor/frameOut'
import { conformTo, importFiles, importNumbered, relink } from '@/lib/creative/modes/flux/editor/ops'
import { hasWaiting, makingsOf } from '@/lib/creative/modes/flux/making/making'
import { offerVersions } from '@/lib/creative/modes/flux/editor/versions'
import { toolOf } from '@/lib/creative/modes/flux/editor/tools'
import type { FluxCatalog } from '@/lib/creative/modes/flux/i18n/messages'
import { installFlux } from '@/lib/creative/modes/flux/install'
import { rateLabel } from '@/lib/creative/modes/flux/model/time'
import { mediaOf } from '@/lib/creative/modes/flux/model/document'
import type { EffectKind } from '@/lib/creative/modes/flux/model/look'
import { FLUX_DOCUMENT_KIND, FLUX_MODE_ID, isClip, isSequence } from '@/lib/creative/modes/flux/model/types'
import { Monitors } from '@/lib/creative/modes/flux/playback/monitors'
import { relieve } from '@/lib/creative/modes/flux/playback/relief'
import { stillOf } from '@/lib/creative/modes/flux/render/still'
import { EDIT_WORKSPACE, KEYED_WORKSPACES } from '@/lib/creative/modes/flux/workspaces'
import { KeptEditor } from '@/lib/creative/modes/trace/editor/kept'
import { freeTitle } from '@/lib/entities/freeTitle'
import { DrawingSlot, latestDocument } from '../trace/drawingSlot'
import { NoneOpen } from '../NoneOpen'
import { watchMothers } from '@/lib/creative/modes/flux/twins/twins'
import { FluxAgentStrip } from './FluxAgent'
import { FluxClipPanel, FluxMarkersPanel, FluxTrimBar, FluxTrimPanel } from './FluxClipPanels'
import { FluxScopesPanel } from './FluxColourPanels'
import { FluxWheelsPanel } from './FluxGradePanels'
import { FluxCurvesPanel } from './FluxCurvesPanel'
import { FluxDialogs } from './FluxDialogs'
import { FluxExportPanel, FluxQueuePanel } from './FluxExportPanels'
import { FluxGeneratePanel } from './FluxGeneratePanel'
import { FluxLoudnessPanel, FluxMixerPanel } from './FluxSoundPanels'
import { FluxEffectsPanel } from './FluxEffectsPanel'
import { Action } from './fluxFields'
import { FluxMediaPanel, FluxSequencesPanel } from './FluxMediaPanel'
import { FluxMonitor } from './FluxMonitor'
import { FluxLayersPanel } from './FluxMotionPanels'
import { FluxTimeline } from './FluxTimeline'
import { FluxTextPanel, FluxTitlesPanel } from './FluxTitlePanels'
import { FluxToolbar } from './FluxToolbar'
import { ownKeys, useFlux, useFluxText } from './useFlux'

/** With the thumbnails and a hundred and sixty presets, fetched when it is first looked at. */
const FluxCommentsPanel = lazy(() => import('./FluxComments'))
const FluxSwatchesPanel = lazy(() => import('./FluxSwatches'))
const FluxLibraryPanel = lazy(() => import('./FluxLibraryPanel'))

/**
 * The Flux workbench (30.1), installed like the others: evaluating this module
 * fills the Core's registries, before the shell lays out a workspace. A video
 * project is a tab of the project's strip, and the slot shows the one selected.
 */
installFlux()

/** The last project's editor, kept while Flux is not shown (26.14). */
const keptEditor = new KeptEditor<FluxEditor>()

export default function FluxWorkbench(props: CreativeWorkbenchProps) {
  const { projectId } = props
  const text = useFluxText()
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const words = useRef(text)
  words.current = text
  const slotRef = useRef<DrawingSlot<FluxEditor> | null>(null)
  const openId = useStore((s) => openIdOf(s, 'film'))

  useEffect(() => {
    const slot = new DrawingSlot<FluxEditor>({
      projectId,
      kept: keptEditor,
      latest: () => latestDocument(projectId, FLUX_DOCUMENT_KIND),
      make: () => {
        const editor = new FluxEditor(projectId)
        // what a new project's first sequence is called is said in the reader's language
        editor.names = words.current.names
        return editor
      },
      names: () => {
        const taken = Object.values(useStore.getState().drawings).filter((d) => d.projectId === projectId && d.kind === 'film').map((d) => d.title)
        return { title: freeTitle(words.current.doc.untitled, words.current.doc.untitledN, taken), layer: '' }
      },
      select: (documentId) => useStore.getState().openCreativeDocument(FLUX_MODE_ID, documentId, 'film'),
      attach: () => {},
      detach: () => {},
      changed,
    })
    slotRef.current = slot
    slot.enter(openIdOf(useStore.getState(), 'film'), takeOpenRequest(FLUX_MODE_ID, projectId)?.documentId)
    return () => {
      slot.leave()
      if (slotRef.current === slot) slotRef.current = null
    }
  }, [projectId])

  useEffect(() => {
    slotRef.current?.show(openId)
  }, [openId])

  const slot = slotRef.current
  const create = () => slotRef.current?.create()
  if (slot?.empty) {
    return (
      <NoneOpen
        modeId={FLUX_MODE_ID}
        kind="film"
        projectId={projectId}
        bridge={props.bridge}
        readOnly={!isMutable(props.workMode)}
        title={text.doc.noneOpen}
        body={text.doc.noneOpenBody}
        newLabel={text.doc.newDocument}
        commands={{ 'flux.newDocument': create }}
      />
    )
  }
  if (!slot?.editor) return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />
  return <Workbench key={projectId} {...props} editor={slot.editor} onNew={create} />
}

/** A file taken in is in the project's library too, where another environment finds it. */
function register(projectId: string) {
  return (name: string, m: { hash: string; mimeType: string; bytes: number; width?: number; height?: number }): string => {
    const id = creativeAssets.idFor(projectId, m.hash)
    if (!creativeAssets.get(id)) creativeAssets.register({ id, projectId, name, mimeType: m.mimeType, versions: [{ version: 1, hash: m.hash, bytes: m.bytes, createdAt: Date.now() }], ...(m.width && m.height ? { intrinsic: { width: m.width, height: m.height } } : {}) })
    return id
  }
}

function Workbench(props: CreativeWorkbenchProps & { editor: FluxEditor; onNew: () => void }) {
  const text = useFluxText()
  const { editor, bridge, workMode, activeTool, setTool, workspaceId } = props
  // the history's words, in the reader's language: the editor is not React and cannot ask
  editor.text = text.steps
  editor.names = text.names
  const readOnly = !isMutable(workMode)
  const editing = workspaceId === EDIT_WORKSPACE
  const keyed = !!workspaceId && KEYED_WORKSPACES.includes(workspaceId)
  const file = useRef<HTMLInputElement | null>(null)
  const numbered = useRef<HTMLInputElement | null>(null)
  const relinking = useRef<string | null>(null)
  const live = useRef({ onNew: props.onNew, text, setTool })
  live.current = { onNew: props.onNew, text, setTool }
  const monitors = useMonitorsOf(editor)
  useFlux(editor)

  // the AI panel's link to this project: the sequence open and the clips selected in it (44.7)
  useLinkPart(
    editor.phase.kind === 'ready' ? editor.documentId : null,
    () => ({ ...(editor.sequenceId ? { at: editor.sequenceId } : {}), items: [...editor.selected] }),
    ({ at, items }) => {
      const objects = editor.payload?.tree.objects
      const clips = items.filter((id) => isClip(objects?.[id]))
      if (at && isSequence(objects?.[at])) editor.openSequence(at)
      if (!clips.length) return
      editor.select(clips)
      const [first] = editor.selection()
      if (first) editor.goTo(first.domain.start), editor.reveal(first.domain.start)
    },
  )

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __flux?: FluxEditor }
    w.__flux = editor
    return () => {
      if (w.__flux === editor) delete w.__flux
    }
  }, [editor])

  const ready = editor.phase.kind === 'ready'
  const mayChange = useRef(!readOnly)
  mayChange.current = !readOnly
  // the originals of its linked copies, while it is on screen
  useEffect(() => (ready ? watchMothers(editor, () => mayChange.current) : undefined), [editor, ready])

  useEffect(() => (ready ? offerVersions(editor) : undefined), [editor, ready])

  // what was being generated when the project was last closed is brought in, whichever panel is open
  useEffect(() => {
    if (ready && editor.documentId && hasWaiting(editor.documentId)) makingsOf(editor)
  }, [editor, ready])

  useEffect(
    () =>
      creativeMemory.onRelief((step) => {
        relieve(step)
        if (step.actions.includes('trim-undo-history')) editor.trimHistory(UNDO_UNDER_PRESSURE)
      }),
    [editor],
  )

  // the tool in hand is the shell's, which remembers it by environment
  useEffect(() => editor.setTool(toolOf(activeTool) ?? 'select'), [editor, activeTool])

  useEffect(() => {
    if (!monitors) return
    setHost(editor, {
      transport: monitors,
      program: monitors.program,
      pickFiles: (mediaId) => {
        const input = file.current
        if (!input) return
        relinking.current = mediaId ?? null
        input.multiple = !mediaId
        input.click()
      },
      takeFiles: async (files) => (await importFiles(editor, files, register(editor.projectId))).added,
      register: register(editor.projectId),
      saveFrame: () =>
        void stillOf(editor).then(
          (still) => {
            if (!still) return editor.say('frameFailed')
            downloadBlob(still.name, still.blob)
            editor.say('frameSaved', still.name)
          },
          () => editor.say('frameFailed'),
        ),
      sendFrame: (to) => {
        const { text: t } = live.current
        const words = { effect: (k: EffectKind) => t.effects.kinds[k], title: t.exchange.frameTitle, note: t.exchange.note }
        const kind = to === 'folio' ? 'folio.document' : 'forge.document'
        const made = to === 'retouch' ? retouch(editor, kind, words) : sendFrame(editor, kind, words).then((m) => m?.id ?? null)
        void made.then((id) => {
          const owner = id && creativeModes.ownerOf(kind)
          if (id && owner) useStore.getState().openCreativeDocument(owner.id, id)
        })
      },
      pickNumbered: () => numbered.current?.click(),
    })
    return () => setHost(editor, null)
  }, [editor, monitors])

  useEffect(() => {
    let said = ''
    const publish = () => {
      const s = editor.sequence?.domain
      const w = live.current.text
      const { state } = monitors?.program ?? {}
      const status: WorkbenchContribution['status'] = {
        health: editor.health(),
        persistence: editor.persistence(),
        mode: {
          fluxSequence: s ? `${editor.sequence!.name} · ${s.width} × ${s.height} · ${rateLabel(s.rate)} ${w.time.fps} ${s.dropFrame ? w.time.drop : w.time.nonDrop} · ${w.sequence.colorSpace}` : null,
          fluxPlayback: state?.playing ? (state.dropped ? w.monitor.dropped(state.dropped) : w.status.playback) : proxied(editor) ? w.working.playsProxies(proxied(editor)) : w.status.noProxies,
        },
      }
      // the panels read the editor themselves: the shell around them is drawn again only for what it says itself
      const next = JSON.stringify([editor.phase.kind, status])
      if (next === said) return
      said = next
      bridge.set({
        renderPanel: (id) => <div onKeyDown={ownKeys} className="contents">{renderFluxPanel(id, editor, readOnly, editing, keyed, (tool) => live.current.setTool(tool))}</div>,
        renderToolbar: () => <FluxToolbar editor={editor} readOnly={readOnly} setTool={(tool) => live.current.setTool(tool)} />,
        exportSource: () => (editor.payload ? { payload: editor.payload, documentName: editor.title, activeTarget: editor.sequenceId } : null),
        status,
        runCommand: (id) => {
          if (id === 'flux.newDocument') {
            if (!readOnly) live.current.onNew()
            return true
          }
          return runFluxCommand(editor, id, !readOnly)
        },
      })
    }
    publish()
    let was = editor.panelVersion()
    let save = editor.autosave
    const offs = [
      editor.subscribe(() => {
        if (editor.panelVersion() === was && editor.autosave === save) return
        was = editor.panelVersion()
        save = editor.autosave
        publish()
      }),
      ...(monitors ? [monitors.subscribe(publish)] : []),
    ]
    return () => offs.forEach((off) => off())
  }, [bridge, editor, monitors, readOnly, editing, keyed, text])

  if (editor.phase.kind !== 'ready') return <Refusal editor={editor} text={text} />
  if (!monitors) return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <FluxAgentStrip editor={editor} readOnly={readOnly} />
      <div className="flex min-h-0 flex-1 gap-px bg-bord">
        {(editing || editor.source) && <FluxMonitor editor={editor} monitors={monitors} name="source" readOnly={readOnly} />}
        <FluxMonitor editor={editor} monitors={monitors} name="program" readOnly={readOnly} />
      </div>
      {editing && <FluxTrimBar editor={editor} readOnly={readOnly} />}
      <Notice editor={editor} readOnly={readOnly} />
      <FluxDialogs editor={editor} />
      <input
        ref={file}
        type="file"
        accept="video/*,audio/*,image/*,.mkv,.mov,.mxf,.ts,.mts"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          const mediaId = relinking.current
          relinking.current = null
          if (mediaId && files[0]) void relink(editor, mediaId, files[0], !readOnly)
          else if (files.length) void importFiles(editor, files, register(editor.projectId))
        }}
      />
      <input
        ref={numbered}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (files.length) void importNumbered(editor, files, register(editor.projectId), (name, n) => text.exchange.pictures(n, name))
        }}
      />
    </div>
  )
}

/** The monitors live as long as the editor is on screen. */
function useMonitorsOf(editor: FluxEditor): Monitors | null {
  const holder = useMemo(() => ({ made: null as Monitors | null, listeners: new Set<() => void>() }), [])
  useEffect(() => {
    const made = new Monitors(editor)
    holder.made = made
    for (const fn of holder.listeners) fn()
    return () => {
      holder.made = null
      made.dispose()
    }
  }, [editor, holder])
  return useSyncExternalStore(
    (fn) => {
      holder.listeners.add(fn)
      return () => void holder.listeners.delete(fn)
    },
    () => holder.made,
  )
}

/** Films of this project shown by their proxies. */
const proxied = (e: FluxEditor): number => (e.preferences.proxies && e.preferences.quality !== 'full' && e.payload ? mediaOf(e.payload.tree).filter((m) => e.media.proxyOf(m.domain.file.hash)).length : 0)

export function renderFluxPanel(id: string, editor: FluxEditor, readOnly: boolean, tall: boolean, keys: boolean, setTool: (tool: string) => void) {
  if (editor.phase.kind !== 'ready') return null
  switch (id) {
    case 'flux.media':
      return <FluxMediaPanel editor={editor} readOnly={readOnly} />
    case 'flux.sequences':
      return <FluxSequencesPanel editor={editor} readOnly={readOnly} />
    case 'flux.clip':
      return <FluxClipPanel editor={editor} readOnly={readOnly} />
    case 'flux.trim':
      return <FluxTrimPanel editor={editor} readOnly={readOnly} setTool={setTool} />
    case 'flux.markers':
      return <FluxMarkersPanel editor={editor} readOnly={readOnly} />
    case 'flux.timeline':
      return <FluxTimeline editor={editor} readOnly={readOnly} tall={tall} keys={keys} />
    case 'flux.layers':
      return <FluxLayersPanel editor={editor} readOnly={readOnly} />
    case 'flux.curves':
      return <FluxCurvesPanel editor={editor} readOnly={readOnly} />
    case 'flux.effects':
      return <FluxEffectsPanel editor={editor} readOnly={readOnly} />
    case 'flux.library':
      return (
        <Suspense fallback={null}>
          <FluxLibraryPanel editor={editor} readOnly={readOnly} />
        </Suspense>
      )
    case 'flux.swatches':
      return (
        <Suspense fallback={null}>
          <FluxSwatchesPanel editor={editor} readOnly={readOnly} />
        </Suspense>
      )
    case 'flux.titles':
      return <FluxTitlesPanel editor={editor} readOnly={readOnly} />
    case 'flux.text':
      return <FluxTextPanel editor={editor} readOnly={readOnly} />
    case 'flux.wheels':
      return <FluxWheelsPanel editor={editor} readOnly={readOnly} />
    case 'flux.mixer':
      return <FluxMixerPanel editor={editor} readOnly={readOnly} />
    case 'flux.export':
      return <FluxExportPanel editor={editor} readOnly={readOnly} />
    case 'flux.generate':
      return <FluxGeneratePanel editor={editor} readOnly={readOnly} />
    case 'flux.queue':
      return <FluxQueuePanel editor={editor} />
    case 'flux.loudness':
      return <FluxLoudnessPanel editor={editor} readOnly={readOnly} />
    case 'core.comments':
      return (
        <Suspense fallback={null}>
          <FluxCommentsPanel editor={editor} />
        </Suspense>
      )
    case 'flux.scopes':
      return <FluxScopesPanel editor={editor} />
    default:
      return null
  }
}

/** In the place of a project that is not open: it is being opened, or why it was not. */
export function Refusal({ editor, text }: { editor: FluxEditor; text: FluxCatalog }) {
  const { phase } = editor
  const refused = phase.kind === 'refused'
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6" aria-busy={!refused}>
      <p className="max-w-md text-center text-xs leading-relaxed text-muted" role={refused ? 'alert' : 'status'}>
        {refused ? text.doc[phase.reason] : text.doc.opening}
      </p>
    </div>
  )
}

/** What a notice says, in words; the editor only names it. */
export function noticeWords(editor: FluxEditor, text: FluxCatalog): string | null {
  const { notice } = editor
  if (!notice) return null
  const { kind, detail = '' } = notice
  if (kind.startsWith('refused.')) return text.refused[kind.slice(8) as keyof typeof text.refused] ?? null
  if (kind.startsWith('import.')) return (text.notice.import[kind.slice(7)] ?? text.notice.import.failed)(detail)
  const words = text.notice[kind as Exclude<keyof typeof text.notice, 'import'>]
  // a source is named by its id: what it is called is asked now
  return typeof words === 'function' ? words(kind === 'mismatch' ? (editor.payload?.tree.objects[detail]?.name ?? '') : detail) : (words ?? null)
}

/** A sentence about what has just happened, or what is waited for. It goes by itself, unless it asks something. */
function Notice({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )
  const text = useFluxText()
  const { notice, importing } = editor
  const asks = notice?.kind === 'mismatch' && !readOnly
  const close = () => {
    editor.notice = null
    editor.touch()
  }
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => {
      if (editor.notice !== notice) return
      editor.notice = null
      editor.touch()
    }, notice.kind === 'mismatch' ? 20_000 : 6000)
    return () => clearTimeout(timer)
  }, [editor, notice])
  const say = importing ? text.importing(importing.name, importing.done, importing.total) : noticeWords(editor, text)
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 bottom-16 z-10 flex justify-center px-4">
      {say && (
        <div className="pointer-events-auto flex max-w-xl flex-col gap-1.5 rounded-md border border-bord bg-panel px-3 py-2 text-[12px] text-ink shadow-lg">
          <span>{say}</span>
          {importing && <progress className="h-1 w-full accent-[var(--accent)]" max={1} value={importing.part || undefined} aria-label={say} />}
          {!importing && asks && (
            <span className="flex justify-end gap-1">
              <Action label={text.common.close} onClick={close} />
              <Action
                label={text.notice.useClip}
                onClick={() => {
                  const id = notice!.detail!
                  close()
                  conformTo(editor, id)
                }}
              />
            </span>
          )}
        </div>
      )}
    </div>
  )
}

