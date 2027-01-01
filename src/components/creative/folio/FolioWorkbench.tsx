import { lazy, Suspense, useEffect, useReducer, useRef, useSyncExternalStore } from 'react'
import { useStore } from '@/store/useStore'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { useLinkPart } from '@/lib/nav/linkPart'
import { openIdOf } from '@/lib/tabs/openEntity'
import { freeTitle } from '@/lib/entities/freeTitle'
import { useLocale } from '@/lib/i18n'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { takeOpenRequest } from '@/lib/creative/shell/openRequests'
import type { CreativeWorkbenchProps } from '@/lib/creative/shell/workbench'
import { isMutable } from '@/lib/creative/shell/workMode'
import { formatInUnit } from '@/lib/creative/services/measure'
import { hyphenationEpoch } from '@/lib/creative/services/hyphenation'
import { followDictionaries } from '@/lib/creative/services/hyphenationDictionaries'
import { projectHyphenation } from '@/lib/creative/services/projectHyphenation'
import { projectFonts } from '@/lib/creative/services/projectFonts'
import { KeptEditor } from '@/lib/creative/modes/trace/editor/kept'
import { FolioEditor, UNDO_UNDER_PRESSURE } from '@/lib/creative/modes/folio/editor/editor'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { iccProfiles } from '@/lib/creative/services/colorManagement'
import { projectProfiles } from '@/lib/creative/services/projectProfiles'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { fileName } from '@/lib/creative/modes/folio/editor/collect'
import { pdfDialog, pdfSource } from '@/lib/creative/modes/folio/editor/pdf'
import { FolioPdfDialog } from './FolioPdfDialog'
import { runPrintChecks } from '@/lib/creative/modes/folio/editor/output'
import { checkGenerated } from '@/lib/creative/modes/folio/editor/generate'
import { checkTables } from '@/lib/creative/modes/folio/editor/tableSource'
import { placePicture } from '@/lib/creative/modes/folio/editor/place'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'
import { installFolio } from '@/lib/creative/modes/folio/install'
import { familiesIn, onFontsArrived, requestFonts } from '@/lib/creative/modes/folio/layout/fonts'
import { masterName, pagesUsing } from '@/lib/creative/modes/folio/model/masters'
import { pagesOf } from '@/lib/creative/modes/folio/model/spreads'
import { FOLIO_DOCUMENT_KIND, FOLIO_MODE_ID, isMaster } from '@/lib/creative/modes/folio/model/types'
import { DrawingSlot, latestDocument } from '../trace/drawingSlot'
import { NoneOpen } from '../NoneOpen'
import { projectSheets } from './folioSheets'
import { FolioCanvas, placeFiles } from './FolioCanvas'
import { followHandoff } from '@/lib/creative/modes/folio/editor/handoff'
import { onHandoff, rememberOrdinary, takeHandoff } from '@/lib/product3d/handoff'
import { PRODUCT_WORKSPACE } from '@/lib/product3d/workspace'
import { FolioColorWell } from './FolioColorWell'
import { Action } from './folioFields'
import { FolioOptionsBar } from './FolioOptionsBar'
import { FolioOutline } from './FolioOutline'
import { renderFolioPanel } from './FolioPanels'
import { readAsset } from './FolioPicturePanels'
import { FolioQuickApply } from './FolioStylesPanel'
import { savedUnit } from './FolioSetupPanels'
import { FolioRefusal } from './FolioRefusal'
import { useFolioText } from './useFolioText'

/**
 * The Folio workbench (29.1), installed like Trace's: evaluating this module
 * fills the Core's registries, before the shell lays out a workspace. A
 * publication is a tab of the project's strip, and the slot shows the one
 * selected (37.23).
 */
installFolio()

/** The last publication's editor, kept while Folio is not shown (26.14). */
const keptEditor = new KeptEditor<FolioEditor>()

/** What is made of a publication, in 3D (28.18): fetched when its workspace is entered. */
const FolioProduct = lazy(() => import('../product/Sides').then((m) => ({ default: m.FolioProduct })))

export default function FolioWorkbench(props: CreativeWorkbenchProps) {
  const { projectId, workspaceId = '', bridge } = props
  const openId = useStore((s) => openIdOf(s, 'layout'))
  const product = workspaceId === PRODUCT_WORKSPACE && openId
  useEffect(() => rememberOrdinary(FOLIO_MODE_ID, projectId, workspaceId), [projectId, workspaceId])
  // the pages' own tools have nothing to act on there
  useEffect(() => {
    if (product) bridge.set({})
  }, [product, bridge])
  if (product) {
    return (
      <Suspense fallback={<div className="flex min-h-0 flex-1 bg-bg" aria-busy />}>
        <FolioProduct projectId={projectId} publicationId={product} readOnly={!isMutable(props.workMode)} />
      </Suspense>
    )
  }
  // with none open, how to start one is the same wherever it is asked from
  return <Publication {...props} />
}

function Publication(props: CreativeWorkbenchProps) {
  const { projectId } = props
  const text = useFolioText()
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const words = useRef(text.doc)
  words.current = text.doc
  const slotRef = useRef<DrawingSlot<FolioEditor> | null>(null)
  const openId = useStore((s) => openIdOf(s, 'layout'))

  useEffect(() => {
    const slot = new DrawingSlot<FolioEditor>({
      projectId,
      kept: keptEditor,
      latest: () => latestDocument(projectId, FOLIO_DOCUMENT_KIND),
      make: () => new FolioEditor(projectId),
      names: () => {
        const taken = Object.values(useStore.getState().drawings).filter((d) => d.projectId === projectId && d.kind === 'layout').map((d) => d.title)
        return { title: freeTitle(words.current.untitled, words.current.untitledN, taken), layer: words.current.masterA }
      },
      select: (documentId) => useStore.getState().openCreativeDocument(FOLIO_MODE_ID, documentId, 'layout'),
      attach: () => {},
      detach: () => {},
      changed,
    })
    slotRef.current = slot
    slot.enter(openIdOf(useStore.getState(), 'layout'), takeOpenRequest(FOLIO_MODE_ID, projectId)?.documentId)
    void projectFonts.activate(projectId)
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
        modeId={FOLIO_MODE_ID}
        kind="layout"
        projectId={projectId}
        bridge={props.bridge}
        readOnly={!isMutable(props.workMode)}
        title={text.doc.noneOpen}
        body={text.doc.noneOpenBody}
        newLabel={text.doc.newDocument}
        commands={{ 'folio.newDocument': create }}
      />
    )
  }
  if (!slot?.editor) return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />
  return <Workbench key={projectId} {...props} editor={slot.editor} onNew={create} />
}

function Workbench(props: CreativeWorkbenchProps & { editor: FolioEditor; onNew: () => void }) {
  const text = useFolioText()
  const { editor, bridge, workMode, activeTool, setTool } = props
  // the history's words, in the reader's language: the editor is not React and cannot ask
  editor.text = text.steps
  editor.company.versionWords = text.review.versions
  const { userId, name } = currentIdentity()
  editor.company.me = { by: userId, name }
  const readOnly = !isMutable(workMode)
  const file = useRef<HTMLInputElement | null>(null)
  const place = () => file.current?.click()
  const live = useRef({ onNew: props.onNew, text, place })
  live.current = { onNew: props.onNew, text, place }
  // the same for as long as this is on screen: a panel given another would be rendered again for it
  const actions = useRef({ place: () => live.current.place() })
  // the AI panel's link to this publication, to the page in view and the frames selected on it (44.7)
  useLinkPart(
    editor.phase.kind === 'ready' ? editor.documentId : null,
    () => ({ ...(editor.scope.kind === 'document' && editor.currentPageId ? { at: editor.currentPageId } : {}), items: [...editor.selected] }),
    ({ at, items }) => {
      const objects = editor.payload?.tree.objects
      const there = items.filter((id) => objects?.[id])
      if (there.length) editor.select(there)
      const page = there.length ? editor.currentPageId : at
      if (!page || !objects?.[page]) return
      // before the canvas has a size, its first fit is on the page in view
      if (editor.viewport.width > 0) editor.revealPage(page)
      else editor.setCurrentPage(page)
    },
  )
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )

  // for benchmarks and scripted checks, as Trace has; a production build has none of it
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __folio?: FolioEditor }
    w.__folio = editor
    return () => {
      if (w.__folio === editor) delete w.__folio
    }
  }, [editor])

  useEffect(() => {
    const unit = savedUnit(live.current.text.document.units)
    if (unit) editor.unit = unit
    return creativeMemory.onRelief((step) => {
      if (step.actions.includes('trim-undo-history')) editor.trimHistory(UNDO_UNDER_PRESSURE)
    })
  }, [editor])

  // what the mockup made of this publication asks of it: a page to show, a snapshot to place
  const { documentId } = editor
  const opened = editor.phase.kind === 'ready'
  useEffect(() => {
    if (!opened || !documentId) return
    const look = () => {
      const handoff = takeHandoff(documentId)
      if (handoff && !(readOnly && handoff.type === 'snapshot')) void followHandoff(editor, handoff)
    }
    look()
    return onHandoff(look)
  }, [editor, documentId, opened, readOnly])

  // tables filled from the project's spreadsheets, looked at when one changes
  useEffect(() => {
    editor.sheets = projectSheets(editor.projectId)
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = (wait: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => void checkTables(editor, !readOnly), wait)
    }
    look(0)
    const off = editor.sheets.subscribe(() => look(400))
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [editor, readOnly, editor.phase.kind])

  // what the pages say that is not written in them, and the texts made of them looked at when they come to rest
  const ready = editor.phase.kind === 'ready'
  const { title } = editor
  const locale = useLocale()
  // dates are said by the day: a keystroke does not change what the pages say
  const day = (t: number) => new Date(t).setHours(12, 0, 0, 0)
  const [modifiedAt, now] = [day(editor.modifiedAt), day(Date.now())]
  useEffect(() => {
    editor.phrases = { see: text.long.see, symbols: text.long.symbols }
    if (ready) editor.tell({ title, modifiedAt, now, locale, broken: text.long.broken })
  }, [editor, ready, title, modifiedAt, now, locale, text])
  useEffect(() => editor.onSettled(() => checkGenerated(editor, editor.phrases)), [editor])
  // the project's colour profiles, so that its colours mean what they do in the other environments
  useEffect(() => void projectProfiles.activate(editor.projectId), [editor])
  useEffect(() => iccProfiles.subscribe(() => editor.touch()), [editor])
  // the print profile, when it is kept an eye on: all but the ink, which is weighed when asked
  useEffect(() => editor.onSettled(() => editor.payload?.print.profile.live && !(editor.printed && !editor.printed.done) && void runPrintChecks(editor, { ink: false })), [editor])

  // the faces the publication names, asked for as they are named; the text is set again when one arrives
  useEffect(() => onFontsArrived(() => editor.fontsChanged()), [editor])
  useEffect(() => {
    const before = hyphenationEpoch()
    void projectHyphenation.activate(editor.projectId).then(() => {
      if (hyphenationEpoch() !== before) editor.recompose()
    })
  }, [editor])
  // and the dictionaries its languages are divided by, as each is needed
  useEffect(() => followDictionaries(() => editor.recompose()), [editor])
  const payload = editor.payload
  const [stories, styles] = [payload?.stories, payload?.styles]
  useEffect(() => {
    if (stories && styles) requestFonts(familiesIn({ stories, styles }))
  }, [stories, styles])

  useEffect(() => {
    const publish = () => {
      const ready = editor.phase.kind === 'ready'
      const page = ready ? editor.currentPage : null
      const w = live.current.text
      const n = (v: number) => formatInUnit(v, editor.unit, 1)
      const spread = page && editor.layout.pages.spreads[page.spread]
      bridge.set({
        renderPanel: (id) => renderFolioPanel(id, editor, readOnly, actions.current),
        renderRailFooter: () => <FolioColorWell editor={editor} readOnly={readOnly} />,
        renderOptionsBar: () => <FolioOptionsBar editor={editor} readOnly={readOnly} />,
        unit: editor.unit,
        exportSource: () => {
          const payload = pdfSource(editor)
          return payload && { payload, documentName: fileName(editor.title), activeTarget: page?.page.id ?? null }
        },
        status: {
          zoomPercent: Math.round((editor.viewport.scale * 100) / (96 / 72)),
          health: editor.health(),
          persistence: editor.persistence(),
          mode: {
            folioPages: spread ? w.status.pages(spread.pages.map((q) => q.label).join('–'), editor.layout.pages.pages.length) : null,
            folioSize: page ? w.status.size(n(page.width), n(page.height), editor.unit) : null,
            ...companyStatus(editor, w.review.collab),
          },
        },
        runCommand: (id) => {
          if (id === 'folio.newDocument') {
            if (!readOnly) live.current.onNew()
            return true
          }
          // a tool is the shell's to choose: it asks here first, and `setTool` asks the shell
          return runFolioCommand(editor, id, !readOnly)
        },
      })
    }
    publish()
    return editor.subscribe(publish)
  }, [bridge, editor, readOnly])

  if (editor.phase.kind !== 'ready') {
    return <FolioRefusal phase={editor.phase} text={text} />
  }
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <Banner editor={editor} />
      <FolioCanvas editor={editor} readOnly={readOnly} activeTool={activeTool} setTool={setTool} onPlace={place} onDropAsset={(id, at) => void readAsset(editor, id, 'link').then((image) => (image ? placePicture(editor, image, { at }) : editor.say('notHere', '')))} />
      <FolioOutline editor={editor} />
      {pdfDialog(editor) && <FolioPdfDialog editor={editor} readOnly={readOnly} onOpen={(panelId) => requestPanel({ panelId })} />}
      <Notice editor={editor} />
      {editor.quickApply && (
        <FolioQuickApply
          editor={editor}
          readOnly={readOnly}
          onClose={() => {
            editor.quickApply = false
            editor.touch()
          }}
        />
      )}
      <input
        ref={file}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          void placeFiles(editor, files)
        }}
      />
    </div>
  )
}

/** The status bar's word on who is reached by what is done here. */
function companyStatus(editor: FolioEditor, c: FolioCatalog['review']['collab']): { collab: string | null; collabSeverity: string } {
  const { status, peers } = editor.company
  if (!status) return { collab: null, collabSeverity: 'none' }
  const { state, pending } = status
  const words = [c.state[state], ...(pending > 0 && state !== 'live' && state !== 'this-browser' ? [c.waiting(pending)] : []), ...(peers.length ? [peers.map((p) => p.name).join(', ')] : [])]
  return { collab: words.join(' · '), collabSeverity: state === 'refused' || state === 'error' ? 'error' : state === 'offline' || state === 'signed-out' ? 'warning' : 'none' }
}

/** What the canvas shows when it is not the pages as usual: a master, or the preview. */
function Banner({ editor }: { editor: FolioEditor }) {
  const text = useFolioText()
  const c = text.canvas
  const p = editor.payload!
  if (editor.preview) {
    return (
      <Strip title={c.previewTitle(editor.title)} note={c.previewNote} back={c.leavePreview} onBack={() => void runFolioCommand(editor, 'folio.preview', false)} />
    )
  }
  const master = editor.scope.kind === 'master' ? p.tree.objects[editor.scope.masterId] : undefined
  if (!isMaster(master)) return null
  const { basedOn } = master.domain
  const note = [basedOn ? c.basedOn(masterName(p.tree, basedOn)) : '', c.appliedTo(pagesUsing(p, master.id, pagesOf(p.tree)).length)].filter(Boolean).join(' · ')
  return <Strip title={c.masterTitle(masterName(p.tree, master.id))} note={note} back={c.backToPages} onBack={() => editor.editMaster(null)} />
}

function Strip({ title, note, back, onBack }: { title: string; note: string; back: string; onBack: () => void }) {
  return (
    <div role="status" className="flex h-10 flex-none items-center gap-3 border-b border-bord bg-panel px-3 text-[12px] text-ink">
      <span className="truncate font-semibold">{title}</span>
      <span className="truncate text-[11px] text-muted">{note}</span>
      <span className="flex-1" />
      <Action label={back} onClick={onBack} />
    </div>
  )
}

/** A sentence about what has just happened, or what is waited for. It goes by itself. */
function Notice({ editor }: { editor: FolioEditor }) {
  const text = useFolioText()
  const { notice } = editor
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => {
      if (editor.notice !== notice) return
      editor.notice = null
      editor.touch()
    }, 6000)
    return () => clearTimeout(timer)
  }, [editor, notice])
  const words = notice ? text.notices[notice.kind] : null
  const say = editor.loaded.length ? text.pictures.place.loaded(editor.loaded[0].name, editor.loaded.length) : editor.threading ? text.canvas.threading : typeof words === 'function' ? words(notice?.detail ?? '') : words
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 bottom-6 z-10 flex justify-center">
      {say && <p className="rounded-md border border-bord bg-panel px-3 py-2 text-[12px] text-ink shadow-lg">{say}</p>}
    </div>
  )
}
