import type { CollaborationStatus } from '@/lib/creative/services/collaboration'
import { removeSlice, sliceFromSelection } from '@/lib/creative/modes/forge/editor/slices'
import { lazy, Suspense, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { useStore } from '@/store/useStore'
import { openEntityOf, openIdOf } from '@/lib/tabs/openEntity'
import { useLinkPart } from '@/lib/nav/linkPart'
import { useCreativeShellStore } from '@/store/creativeShellStore'
import { selectWorkspace } from '@/lib/creative/shell/workspaces'
import { lastRasterWorkspace, rememberRasterWorkspace, PRODUCT_WORKSPACE, sceneTabRule, STUDIO_3D_WORKSPACE, type ForgePlace } from '@/lib/creative/modes/forge/sceneTabs'
import { detached } from '@/lib/async/detached'
import { IcChevronDown } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { BAR_CONTROL, BAR_CONTROL_CURRENT, BAR_CONTROL_SQUARE, BAR_ICON, BAR_ICON_CURRENT } from '../barControls'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { creativeMemory } from '@/lib/creative/perf/memory'
import { takeOpenRequest } from '@/lib/creative/shell/openRequests'
import type { CreativeWorkbenchProps } from '@/lib/creative/shell/workbench'
import { isMutable } from '@/lib/creative/shell/workMode'
import { installForge } from '@/lib/creative/modes/forge/install'
import { FORGE_DOCUMENT_KIND, FORGE_MODE_ID } from '@/lib/creative/modes/forge/model/types'
import { ForgeEditor, UNDO_UNDER_PRESSURE, type HistoryWords } from '@/lib/creative/modes/forge/editor/editor'
import type { NewDocumentOptions } from '@/lib/creative/modes/forge/model/document'
import type { RenderStats } from '@/lib/creative/modes/forge/render/compositor'
import { KeptEditor } from '@/lib/creative/modes/trace/editor/kept'
import { freeTitle } from '@/lib/entities/freeTitle'
import { DrawingSlot, latestDocument } from '../trace/drawingSlot'
import { NoneOpen } from '../NoneOpen'
import { DEFAULT_TOOL_OPTIONS, ForgeCanvas, PAINT, type ForgeToolOptions } from './ForgeCanvas'
import { DevelopLibrary, DevelopView } from './ForgeDevelopView'
import { BrushOptions } from './ForgeBrushPanels'
import { RetouchOptions } from './ForgeRetouchPanels'
import { adjustmentMenu, exportAdjustmentLut } from './ForgeAdjustPanels'
import { DropArea, ImportTray, pickImageFiles, sourcesOf } from './ForgeImport'
import { forgeImports } from '@/lib/creative/modes/forge/editor/importJobs'
import type { ImportSource } from '@/lib/creative/modes/forge/editor/importing'
import { filterMenu } from './ForgeFilterPanels'
import { layerKindMenu, SmartEditBanner } from './ForgeLayerKindPanels'
import { FillOptions, GradientOptions } from './ForgeFillOptions'
import { ProfileDialog, SeparationsDialog } from './ForgeColorPanels'
import { ForgeColorWell } from './ForgeColorWell'
import { NewTextDialog, vectorMenu, vectorWords } from './ForgeVectorPanels'
import { creativeClipboard } from '@/lib/creative/services/clipboard'
import { pasteVectorShapes } from '@/lib/creative/modes/forge/editor/vectorPaste'
import { proofShowing } from '@/lib/creative/modes/forge/editor/proof'
import { toggleQuickMask } from '@/lib/creative/modes/forge/editor/quickMask'
import { separateLayerFrequencies } from '@/lib/creative/modes/forge/editor/retouching'
import { stepSize } from '@/lib/creative/modes/forge/editor/painting'
import {
  copySelected,
  cropTo,
  cropToSelection,
  deselect,
  fillSelection,
  growSelection,
  layerViaCopy,
  loadChannel,
  loadTransparency,
  modifySelection,
  pasteAsLayer,
  pixelClipboard,
  reselect,
  saveSelectionAsChannel,
  selectAll,
  selectColorRange,
  selectInverse,
  clearSelected,
  type Modification,
} from '@/lib/creative/modes/forge/editor/selection'
import { beginTransform, cancelTransform, commitTransform } from '@/lib/creative/modes/forge/editor/transformSession'
import { RESAMPLINGS, type Resampling } from '@/lib/creative/modes/forge/raster/resample'
import type { SelectionMode } from '@/lib/creative/modes/forge/raster/mask'
import { convert } from '@/lib/creative/services/color'
import { renderForgePanel } from './ForgePanels'
import { CanvasSizeDialog, ColorRangeDialog, ContentAwareFillDialog, FrequencyDialog, ImageSizeDialog, ModifySelectionDialog, NewImageDialog, PlaceLinkedDialog, PublishDialog } from './ForgeDialogs'
import { useForgeText } from './useForgeText'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { PHOTO_STUDIO_WORKSPACE } from '@/lib/photo/workspace'

/**
 * The Forge workbench — the surface the creative shell hands the canvas area
 * to. 28.0 drew it over a sample document; since 28.1 it shows the image whose
 * tab is selected, as Trace shows a drawing (37.23): a Forge image is a tab of
 * the project, opened, kept while Forge is not shown, and reopened by its tab.
 *
 * Importing this module *is* Forge's installation: its words, tools, keys,
 * panels and workspaces go into the Core registries at module evaluation,
 * before the shell lays out a workspace.
 */
installForge()

/** The last image's editor, kept while Forge is not shown (the Core's 26.14 arrangement). */
const keptEditor = new KeptEditor<ForgeEditor>()

type Dialog = 'newText' | 'newImage' | 'canvasSize' | 'imageSize' | 'colorRange' | 'contentAwareFill' | 'frequency' | 'placeLinked' | 'publish' | 'assignProfile' | 'convertProfile' | 'separations' | Modification | null

const COLLAB_SEVERITY: Partial<Record<CollaborationStatus['state'], string>> = { refused: 'error', error: 'error', offline: 'warning', 'signed-out': 'warning' }

export default function ForgeWorkbench(props: CreativeWorkbenchProps) {
  useSceneTabRule(props)
  if (props.workspaceId === STUDIO_3D_WORKSPACE) {
    return <Suspense fallback={null}><Studio3D key={props.projectId} projectId={props.projectId} readOnly={!isMutable(props.workMode)} /></Suspense>
  }
  if (props.workspaceId === PRODUCT_WORKSPACE) {
    return <Suspense fallback={null}><ForgeProduct key={props.projectId} projectId={props.projectId} readOnly={!isMutable(props.workMode)} /></Suspense>
  }
  if (props.workspaceId === PHOTO_STUDIO_WORKSPACE) {
    return <Suspense fallback={null}><PhotoWorkspace inForge readOnly={!isMutable(props.workMode)} /></Suspense>
  }
  return <RasterWorkbench {...props} />
}

/**
 * Keep the workspace and the selected tab in step (28.16.2): a scene's tab
 * shows the 3D Studio, an image's a raster workspace — see `sceneTabRule`.
 */
function useSceneTabRule({ modeId, projectId, workMode, workspaceId = '' }: CreativeWorkbenchProps) {
  const kind = useStore((s) => {
    const tab = openEntityOf(s)
    return tab?.kind === 'image' || tab?.kind === 'scene' || tab?.kind === 'product' ? tab.kind : null
  })
  const before = useRef<ForgePlace>({ workspace: workspaceId, kind })
  useEffect(() => {
    const was = before.current
    const now: ForgePlace = { workspace: workspaceId, kind }
    before.current = now
    rememberRasterWorkspace(projectId, workspaceId)
    const action = sceneTabRule(was, now, lastRasterWorkspace(projectId))
    if (!action) return
    if (action.type === 'workspace') {
      const shell = useCreativeShellStore.getState()
      shell.setWorkspace(modeId, projectId, workMode, selectWorkspace(shell.workspaceFor(modeId, projectId, workMode), action.id, modeId))
      return
    }
    const s = useStore.getState()
    const last = Object.entries(s.drawings)
      .filter(([, d]) => d.projectId === projectId && d.kind === 'image')
      .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)[0]
    const remembered = s.lastCreativeTab[`${projectId}:image`]
    const id = remembered && s.drawings[remembered]?.kind === 'image' ? remembered : last?.[0]
    if (id) s.openCreativeDocument(FORGE_MODE_ID, id, 'image')
  }, [kind, modeId, projectId, workMode, workspaceId])
}

const PhotoWorkspace = lazy(() => import('@/components/photo/PhotoWorkspace'))
/** Photo develop's workspace id: its view is a photo developer's, not the canvas and its artboard. */
const DEVELOP = 'develop'
const Studio3D = lazy(() => import('./studio3d/Studio3D'))
/** A publication made into a product, in 3D (28.18). */
const ForgeProduct = lazy(() => import('../product/Sides').then((m) => ({ default: m.ForgeProduct })))

function RasterWorkbench(props: CreativeWorkbenchProps) {
  const { projectId } = props
  const text = useForgeText()
  const [, changed] = useReducer((n: number) => n + 1, 0)
  const names = useRef(text.doc)
  names.current = text.doc
  const slotRef = useRef<DrawingSlot<ForgeEditor> | null>(null)
  const pendingImage = useRef<Partial<NewDocumentOptions> | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  // the image shown is the one whose tab is selected
  const imageId = useStore((s) => openIdOf(s, 'image'))

  useEffect(() => {
    const slot: DrawingSlot<ForgeEditor> = new DrawingSlot<ForgeEditor>({
      projectId,
      kept: keptEditor,
      latest: () => latestDocument(projectId, FORGE_DOCUMENT_KIND),
      make: () => {
        const editor = new ForgeEditor(projectId)
        // what the New image dialogue asked for, read by the editor's open
        editor.pendingImage = pendingImage.current
        pendingImage.current = null
        return editor
      },
      names: () => {
        const doc = names.current
        const s = useStore.getState()
        const taken = Object.values(s.drawings).filter((d) => d.projectId === projectId && d.kind === 'image').map((d) => d.title)
        return { title: freeTitle(doc.untitled, doc.untitledN, taken), layer: doc.background }
      },
      select: (documentId) => useStore.getState().openCreativeDocument(FORGE_MODE_ID, documentId),
      attach: () => {},
      detach: () => {},
      changed,
    })
    slotRef.current = slot
    const request = takeOpenRequest('forge', projectId)
    slot.enter(openIdOf(useStore.getState(), 'image'), request?.documentId)
    return () => {
      slot.leave()
      if (slotRef.current === slot) slotRef.current = null
    }
  }, [projectId])

  // another image's tab selected, or the last one closed, while Forge is shown
  useEffect(() => {
    slotRef.current?.show(imageId)
  }, [imageId])

  const create = (options: Partial<NewDocumentOptions>) => {
    pendingImage.current = options
    setDialog(null)
    slotRef.current?.create()
  }

  /** Sources into new images: one background job, and the last one shown if Forge still is. A file picked, a file dropped, a photo of the project's. */
  const openSources = (files: ImportSource[]) => {
    void forgeImports.start({
      mode: 'open',
      projectId,
      files,
      layerName: names.current.background,
      onOpened: (documentId) => {
        if (slotRef.current) useStore.getState().openCreativeDocument(FORGE_MODE_ID, documentId)
      },
    })
  }
  const openFiles = (files: File[]) => openSources(sourcesOf(files))

  const slot = slotRef.current
  const dialogs = dialog === 'newImage' ? <NewImageDialog onCreate={create} onClose={() => setDialog(null)} /> : null
  const writable = isMutable(props.workMode)
  if (slot?.empty && props.workspaceId === DEVELOP) {
    // a developer with nothing open shows the photographs to pick one from
    return (
      <DropArea className="flex min-h-0 flex-1 flex-col" label={text.import.dropOpen} disabled={!writable} onFiles={openFiles}>
        <DevelopLibrary projectId={projectId} readOnly={!writable} openSources={openSources} onOpenFile={() => pickImageFiles(openFiles)} />
        <ImportTray />
      </DropArea>
    )
  }
  if (slot?.empty) {
    return (
      <DropArea className="flex min-h-0 flex-1 flex-col" label={text.import.dropOpen} disabled={!writable} onFiles={openFiles}>
        <NoneOpen
          modeId={FORGE_MODE_ID}
          kind="image"
          projectId={projectId}
          bridge={props.bridge}
          readOnly={!writable}
          title={text.doc.noneOpen}
          body={text.doc.noneOpenBody}
          newLabel={text.doc.newImage}
          commands={{ 'forge.newImage': () => setDialog('newImage'), 'forge.open': () => pickImageFiles(openFiles) }}
          file={{ label: text.import.open, onClick: () => pickImageFiles(openFiles) }}
        />
        <ImportTray />
        {dialogs}
      </DropArea>
    )
  }
  const editor = slot?.editor
  if (!editor) return <div className="flex min-h-0 flex-1 bg-bg" aria-busy />
  return <Workbench {...props} editor={editor} dialog={dialog} setDialog={setDialog} onCreate={create} onOpenFiles={openFiles} onOpenSources={openSources} />
}

function historyWords(text: ForgeCatalog): HistoryWords {
  return text.history
}

function Workbench(
  props: CreativeWorkbenchProps & { editor: ForgeEditor; dialog: Dialog; setDialog: (d: Dialog) => void; onCreate: (options: Partial<NewDocumentOptions>) => void; onOpenFiles: (files: File[]) => void; onOpenSources: (files: ImportSource[]) => void },
) {
  const { editor, bridge, workMode, activeTool, setTool, dialog, setDialog, onCreate, onOpenFiles, onOpenSources } = props
  const text = useForgeText()
  editor.text = historyWords(text)
  const readOnly = !isMutable(workMode)
  // the renderer's facts for the status bar: kept in a ref, so a frame never re-renders the workbench
  const statsRef = useRef<RenderStats | null>(null)
  const [format, setFormat] = useState<string | null>(null)
  const onStats = useRef((s: RenderStats) => {
    statsRef.current = s
    setFormat((f) => (f === s.projectionFormat ? f : s.projectionFormat))
  }).current
  const [options, setOptionsState] = useState<ForgeToolOptions>(DEFAULT_TOOL_OPTIONS)
  const setOptions = (change: Partial<ForgeToolOptions>) => setOptionsState((o) => ({ ...o, ...change }))
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )

  // the AI panel's link to this image, or to the layers selected in it (44.7)
  useLinkPart(
    editor.phase.kind === 'ready' ? editor.documentId : null,
    () => ({ items: [...editor.selectedLayers] }),
    ({ items }) => editor.selectLayers(items),
  )

  // memory critical (25.7): the oldest undo steps go, and the tiles that can come back
  useEffect(
    () =>
      creativeMemory.onRelief((step) => {
        const critical = step.actions.includes('trim-undo-history')
        if (critical) editor.trimHistory(UNDO_UNDER_PRESSURE)
        editor.relieve(critical)
      }),
    [editor],
  )

  // what the shell hands in changes identity on every shell render: read through refs,
  // so publishing to the bridge (which renders the shell) cannot start a loop
  /** Files into the open image, as layers: one background job, one undo step. */
  const placeSources = (files: ImportSource[]) => {
    void forgeImports.start({ mode: 'place', projectId: editor.projectId, files, layerName: text.doc.background, editor, label: text.import.placeStep })
  }
  const placeInto = (files: File[]) => placeSources(sourcesOf(files))
  const live = useRef({ text, setDialog, setTool, onOpenFiles, onOpenSources, placeInto, placeSources, setOptions })
  live.current = { text, setDialog, setTool, onOpenFiles, onOpenSources, placeInto, placeSources, setOptions }

  // what the shell renders beside the canvas comes from here
  useEffect(() => {
    const publish = () => {
      const { text, setDialog } = live.current
      const p = editor.payload
      // a proof is said in the status bar wherever it is on: a preview, never mistaken for the file (28.10)
      const colorMode = p ? text.status.document(text.spaces[p.color.rgb], p.depth, p.canvas.width, p.canvas.height) + (p.color.linearBlend ? ` · ${text.status.linear}` : '') + (proofShowing(editor.proof) ? ` · ${text.profile.statusProof}` : '') : null
      // the image is open: before that, or when it could not be, there is nothing for the bar to act on
      const ready = editor.phase.kind !== 'opening' && editor.phase.kind !== 'refused'
      bridge.set({
        // the tool options, across the whole width above the rail and the docks, as the frames place them
        renderOptionsBar: ready
          ? () => (
              <ForgeContextBar
                editor={editor}
                readOnly={readOnly}
                activeTool={activeTool}
                options={options}
                setOptions={(change) => live.current.setOptions(change)}
                setDialog={(d) => live.current.setDialog(d)}
                setTool={(id) => live.current.setTool(id)}
                openFiles={() => pickImageFiles(live.current.onOpenFiles)}
                placeFiles={() => pickImageFiles(live.current.placeInto)}
              />
            )
          : undefined,
        renderPanel: (panelId) =>
          renderForgePanel(panelId, editor, readOnly, {
            openDialog: (kind) => setDialog(kind),
            setTool: (id) => live.current.setTool(id),
            // the Photos panel's: a photo of the project, opened or placed as a file picked from disk is
            openSources: (sources) => live.current.onOpenSources(sources),
            placeSources: (sources) => live.current.placeSources(sources),
          }),
        // the painting colours at the foot of the tool rail, as Trace keeps its fill and stroke (26.18)
        renderRailFooter: () => <ForgeColorWell editor={editor} />,
        status: {
          zoomPercent: Math.round(editor.viewport.scale * 100),
          colorMode,
          health: editor.health(),
          persistence: editor.persistence(),
          mode: {
            renderer: statsRef.current ? text.status.renderer(statsRef.current.projectionFormat) : null,
            // who else is here, and whether what is done here reaches them (45.1)
            collab: editor.collaboration ? [text.status.together[editor.collaboration.state], ...editor.peers.map((peer) => peer.name)].join(' · ') : null,
            collabSeverity: COLLAB_SEVERITY[editor.collaboration?.state ?? 'live'] ?? 'none',
          },
        },
        runCommand: (commandId) =>
          runForgeCommand(editor, commandId, readOnly, {
            setDialog: live.current.setDialog,
            setTool: live.current.setTool,
            text: live.current.text,
            openFiles: () => pickImageFiles(live.current.onOpenFiles),
            placeFiles: () => pickImageFiles(live.current.placeInto),
          }),
        exportSource: () => {
          const payload = editor.payload
          if (!payload) return null
          // the layers selected (or the active one) can each be exported on their own, beside the picture and the selection's box
          const selection = editor.selectedLayers.size ? [...editor.selectedLayers] : editor.activeLayerId ? [editor.activeLayerId] : []
          return { payload: { payload, store: editor.store }, documentName: editor.title, selection }
        },
      })
    }
    publish()
    return editor.subscribe(publish)
  }, [bridge, editor, readOnly, format, activeTool, options])

  if (editor.phase.kind === 'opening') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-bg" aria-busy>
        <p className="text-xs text-muted" role="status">
          {text.doc.opening}
        </p>
      </div>
    )
  }
  if (editor.phase.kind === 'refused') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6">
        <p className="max-w-md text-center text-xs leading-relaxed text-muted" role="alert">
          {editor.phase.reason === 'newer' ? text.doc.newerBuild : editor.phase.reason === 'corrupt' ? text.doc.damaged : text.doc.openFailed}
        </p>
      </div>
    )
  }

  return (
    <>
      <SmartEditBanner editor={editor} />
      {props.workspaceId === DEVELOP ? (
        <DropArea className="flex min-h-0 flex-1 flex-col" label={text.import.dropOpen} disabled={readOnly} onFiles={onOpenFiles}>
          <DevelopView
            editor={editor}
            readOnly={readOnly}
            openSources={onOpenSources}
            canvas={<ForgeCanvas editor={editor} workMode={workMode} activeTool={activeTool} options={options} onStats={onStats} surround="develop" />}
          />
          <ImportTray />
        </DropArea>
      ) : (
        <DropArea className="flex min-h-0 flex-1 flex-col" label={text.import.dropPlace} disabled={readOnly} onFiles={placeInto}>
          <ForgeCanvas editor={editor} workMode={workMode} activeTool={activeTool} options={options} onStats={onStats} />
          <ImportTray />
        </DropArea>
      )}
      {dialog === 'newImage' && <NewImageDialog onCreate={onCreate} onClose={() => setDialog(null)} />}
      {dialog === 'canvasSize' && <CanvasSizeDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'placeLinked' && <PlaceLinkedDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'publish' && <PublishDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'imageSize' && <ImageSizeDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'newText' && <NewTextDialog editor={editor} onClose={() => setDialog(null)} />}
      {(dialog === 'assignProfile' || dialog === 'convertProfile') && <ProfileDialog editor={editor} kind={dialog === 'assignProfile' ? 'assign' : 'convert'} onClose={() => setDialog(null)} />}
      {dialog === 'separations' && <SeparationsDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'contentAwareFill' && <ContentAwareFillDialog editor={editor} onClose={() => setDialog(null)} />}
      {dialog === 'frequency' && (
        <FrequencyDialog
          onClose={() => setDialog(null)}
          onApply={(radius) => {
            setDialog(null)
            void separateLayerFrequencies(editor, radius, text.retouch.history)
          }}
        />
      )}
      {dialog === 'colorRange' && (
        <ColorRangeDialog
          onClose={() => setDialog(null)}
          onApply={(fuzz) => {
            setDialog(null)
            const fg = convert(editor.colors.fg, 'srgb').components
            void selectColorRange(editor, fg, fuzz, options.sampleAll, options.selectMode, text.selection)
          }}
        />
      )}
      {(dialog === 'feather' || dialog === 'expand' || dialog === 'contract' || dialog === 'smooth' || dialog === 'border') && (
        <ModifySelectionDialog
          title={text.selection[dialog]}
          label={dialog === 'border' ? text.modify.width : text.modify.radius}
          initial={dialog === 'feather' ? 5 : 2}
          onClose={() => setDialog(null)}
          onApply={(v) => {
            setDialog(null)
            modifySelection(editor, dialog, v, text.selection)
          }}
        />
      )}
    </>
  )
}

/** A shell command, against the image. Returns true when it was Forge's. */
export function runForgeCommand(
  editor: ForgeEditor,
  commandId: string,
  readOnly: boolean,
  ui: { setDialog: (d: Dialog) => void; setTool: (id: string) => void; text?: ForgeCatalog; openFiles?: () => void; placeFiles?: () => void },
): boolean {
  const s = (ui.text ?? null)?.selection
  const write = (run: () => unknown) => {
    if (!readOnly) void run()
    return true
  }
  switch (commandId) {
    case 'shell.fit':
      editor.fitView()
      return true
    case 'shell.zoomIn':
      editor.zoomBy(1)
      return true
    case 'shell.zoomOut':
      editor.zoomBy(-1)
      return true
    // 28.5 — the brush of the painting tool chosen last: tool state, so a viewer may change it too
    case 'forge.brush.smaller':
    case 'forge.brush.larger': {
      const tool = editor.brushes.target
      editor.setBrush(tool, { size: stepSize(editor.brushes[tool].size, commandId === 'forge.brush.larger' ? 1 : -1) })
      return true
    }
    case 'forge.brush.softer':
    case 'forge.brush.harder': {
      const tool = editor.brushes.target
      const tip = editor.brushes[tool].tip
      // quarters, as the reference editors step hardness
      const hardness = commandId === 'forge.brush.harder' ? Math.min(1, Math.floor(tip.hardness * 4 + 1e-6) / 4 + 0.25) : Math.max(0, Math.ceil(tip.hardness * 4 - 1e-6) / 4 - 0.25)
      editor.setBrush(tool, { tip: { ...tip, hardness } })
      return true
    }
    // the painting colours: tool state, not the document, so a viewer may change them too
    case 'forge.colors.swap':
      editor.swapColors()
      return true
    case 'forge.colors.reset':
      editor.resetColors()
      return true
    case 'history.undo':
      return write(() => editor.undo())
    case 'history.redo':
      return write(() => editor.redo())
    case 'forge.newImage':
      return write(() => ui.setDialog('newImage'))
    case 'forge.open':
      return write(() => ui.openFiles?.())
    case 'forge.place':
      return write(() => ui.placeFiles?.())
    case 'forge.publish':
      return write(() => ui.setDialog('publish'))
    case 'forge.canvasSize':
      return write(() => ui.setDialog('canvasSize'))
    case 'forge.imageSize':
      return write(() => ui.setDialog('imageSize'))
    case 'forge.depth16':
      return write(() => editor.setDepth(16))
    case 'forge.depth8':
      return write(() => editor.setDepth(8))
    case 'forge.flatten':
      return write(() => editor.flatten())
    case 'forge.layer.new':
      return write(() => editor.addPixelLayer())
    case 'forge.layer.newGroup':
      return write(() => editor.addGroup())
    case 'forge.layer.group':
      return write(() => editor.groupSelected())
    case 'forge.layer.ungroup':
      return write(() => editor.ungroup())
    case 'forge.layer.duplicate':
      return write(() => (editor.payload?.selection && s ? layerViaCopy(editor, false, s) : editor.duplicateLayers()))
    case 'forge.layer.delete':
      return write(() => editor.deleteLayers())
    case 'forge.layer.mergeDown':
      return write(() => editor.mergeDown())
    case 'forge.layer.clip': {
      const active = editor.activeLayer
      return write(() => active && editor.setLayerDomain([active.id], { clip: !active.domain.clip }))
    }
    case 'forge.layer.addMask':
      return write(() => editor.addMask())
    // 28.4: which of a layer and its mask the tools edit, and quick mask, are view state: a viewer may change them too
    case 'forge.target.toggle':
      editor.toggleEditTarget()
      return true
    case 'forge.quickMask':
      toggleQuickMask(editor)
      return true
    case 'forge.layer.up':
      return write(() => editor.nudgeLayers('up'))
    case 'forge.layer.down':
      return write(() => editor.nudgeLayers('down'))
    case 'forge.view.actual':
      editor.actualPixels(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)
      return true
    case 'forge.view.rotateLeft':
      editor.rotateView((editor.viewport.rotation ?? 0) - Math.PI / 12)
      return true
    case 'forge.view.rotateRight':
      editor.rotateView((editor.viewport.rotation ?? 0) + Math.PI / 12)
      return true
    case 'forge.view.resetRotation':
      editor.rotateView(0)
      return true
    case 'forge.view.flip':
      editor.flipView()
      return true
    case 'forge.view.grid':
      editor.togglePixelGrid()
      return true
    // 28.2 — selections and what goes through them
    case 'forge.select.all':
      return write(() => s && selectAll(editor, s))
    case 'forge.select.none':
      return write(() => s && deselect(editor, s))
    case 'forge.select.reselect':
      return write(() => s && reselect(editor, s))
    case 'forge.select.inverse':
      return write(() => s && selectInverse(editor, s))
    case 'forge.select.feather':
    case 'forge.select.expand':
    case 'forge.select.contract':
    case 'forge.select.smooth':
    case 'forge.select.border':
      return write(() => editor.payload?.selection && ui.setDialog(commandId.slice('forge.select.'.length) as Modification))
    case 'forge.select.grow':
      return write(() => s && growSelection(editor, 32, true, s))
    case 'forge.select.similar':
      return write(() => s && growSelection(editor, 32, false, s))
    case 'forge.select.colorRange':
      return write(() => ui.setDialog('colorRange'))
    case 'forge.select.transparency':
      return write(() => s && editor.activeLayerId && loadTransparency(editor, editor.activeLayerId, 'new', s))
    case 'forge.select.save':
      return write(() => s && saveSelectionAsChannel(editor, s))
    case 'forge.select.transform':
      return write(() => beginTransform(editor, true).then((ok) => ok && ui.setTool('transform')))
    case 'forge.select.crop':
      return write(() => s && cropToSelection(editor, s))
    case 'forge.edit.copy':
      void (s && copySelected(editor, false, s))
      return true
    case 'forge.edit.cut':
      return write(() => s && copySelected(editor, true, s))
    case 'forge.edit.paste':
      return write(() => {
        if (!s) return null
        // what was copied last wins: pixels from a selection here, or paths and shapes from Trace or from Forge's own shape layers (25.5)
        const creative = creativeClipboard.read()
        const pixels = pixelClipboard()
        if (creative && ui.text && (!pixels || creative.copiedAt > pixels.at)) return pasteVectorShapes(editor, vectorWords(ui.text))
        return pasteAsLayer(editor, s)
      })
    case 'forge.edit.fill': {
      const fg = convert(editor.colors.fg, 'srgb').components
      return write(() => s && fillSelection(editor, [fg[0], fg[1], fg[2], 1], s))
    }
    case 'forge.edit.clear':
      return write(() => s && clearSelected(editor, s))
    case 'forge.edit.contentAwareFill':
      return write(() => editor.payload?.selection && ui.setDialog('contentAwareFill'))
    case 'forge.layer.frequency':
      return write(() => ui.setDialog('frequency'))
    case 'forge.edit.layerViaCut':
      return write(() => s && layerViaCopy(editor, true, s))
    case 'forge.layer.viaCopy':
      return write(() => s && layerViaCopy(editor, false, s))
    default:
      return false
  }
}

/**
 * The tool-options bar (the frame's "Tool options" row): the layer being
 * edited, the Image, Layer, Select, Edit and View menus, and what the active
 * tool offers — the selection modes and shape, the lasso's and the wand's
 * kinds, tolerance, feather; the crop's and the transform's Apply and Cancel.
 */
export function ForgeContextBar(props: {
  editor: ForgeEditor
  readOnly: boolean
  activeTool: string
  options: ForgeToolOptions
  setOptions: (change: Partial<ForgeToolOptions>) => void
  setDialog: (d: Dialog) => void
  setTool: (id: string) => void
  openFiles: () => void
  placeFiles: () => void
}) {
  const { editor, readOnly, activeTool, options, setOptions, setDialog, setTool, openFiles, placeFiles } = props
  const t = useI18n()
  const text = useForgeText()
  const m = text.menu
  const sm = text.selectMenu
  const em = text.editMenu
  const so = text.selectOptions
  const imageMenu = useMenu()
  const layerMenu = useMenu()
  const selectMenu = useMenu()
  const editMenu = useMenu()
  const filterMenuState = useMenu()
  const autoMenu = useMenu()
  const adjustMenuState = useMenu()
  const viewMenu = useMenu()
  const active = editor.activeLayer
  const hasSelection = !!editor.payload?.selection
  const run = (id: string) => () => runForgeCommand(editor, id, readOnly, { setDialog, setTool, text, openFiles, placeFiles })
  const imageEntries: MenuEntry[] = [
    { id: 'new', label: text.doc.newImage, shortcut: prettyCombo('mod+alt+n'), disabled: readOnly, onSelect: run('forge.newImage') },
    { id: 'open', label: text.import.open, shortcut: prettyCombo('mod+alt+o'), disabled: readOnly, onSelect: run('forge.open') },
    { id: 'publish', label: text.interop.publish.menu, disabled: readOnly || !editor.documentId, onSelect: run('forge.publish') },
    { id: 'sep1', separator: true },
    { id: 'canvas', label: text.document.canvasSize, shortcut: prettyCombo('mod+alt+c'), disabled: readOnly, onSelect: run('forge.canvasSize') },
    { id: 'image', label: text.document.imageSize, shortcut: prettyCombo('mod+alt+i'), disabled: readOnly, onSelect: run('forge.imageSize') },
    { id: 'crop', label: sm.crop, disabled: readOnly || !hasSelection, onSelect: run('forge.select.crop') },
    { id: 'sep2', separator: true },
    { id: 'd8', label: text.newImage.depth8, checked: editor.payload?.depth === 8, disabled: readOnly, onSelect: run('forge.depth8') },
    { id: 'd16', label: text.newImage.depth16, checked: editor.payload?.depth === 16, disabled: readOnly, onSelect: run('forge.depth16') },
    { id: 'sep3', separator: true },
    { id: 'flatten', label: text.document.flatten, disabled: readOnly, onSelect: run('forge.flatten') },
  ]
  const layerEntries: MenuEntry[] = [
    { id: 'new', label: text.layers.newLayer, shortcut: prettyCombo('mod+alt+shift+n'), disabled: readOnly, onSelect: run('forge.layer.new') },
    { id: 'place', label: text.import.place, shortcut: prettyCombo('mod+shift+p'), disabled: readOnly, onSelect: run('forge.place') },
    { id: 'group', label: text.layers.newGroup, disabled: readOnly, onSelect: run('forge.layer.newGroup') },
    { id: 'dup', label: hasSelection ? em.layerViaCopy : text.layers.duplicate, shortcut: prettyCombo('mod+j'), disabled: readOnly, onSelect: run('forge.layer.duplicate') },
    { id: 'del', label: text.layers.delete, danger: true, disabled: readOnly, onSelect: run('forge.layer.delete') },
    { id: 'sep1', separator: true },
    { id: 'grp', label: text.layers.group, shortcut: prettyCombo('mod+g'), disabled: readOnly, onSelect: run('forge.layer.group') },
    { id: 'ungrp', label: text.layers.ungroup, shortcut: prettyCombo('mod+shift+g'), disabled: readOnly, onSelect: run('forge.layer.ungroup') },
    { id: 'merge', label: text.layers.mergeDown, shortcut: prettyCombo('mod+e'), disabled: readOnly || !editor.canMergeDown(), onSelect: run('forge.layer.mergeDown') },
    { id: 'clip', label: active?.domain.clip ? text.layers.unclip : text.layers.clip, shortcut: prettyCombo('mod+alt+g'), disabled: readOnly, onSelect: run('forge.layer.clip') },
    { id: 'mask', label: text.layers.addMask, disabled: readOnly || !!active?.domain.mask, onSelect: run('forge.layer.addMask') },
    { id: 'target', label: text.masks.chip.target, shortcut: prettyCombo('mod+\\'), disabled: !active?.domain.mask, checked: editor.activeTarget() === 'mask', toggle: true, onSelect: run('forge.target.toggle') },
    { id: 'sep2', separator: true },
    { id: 'adjust', label: text.adjust.add, disabled: readOnly, submenu: adjustmentMenu(editor, text, readOnly) },
    ...layerKindMenu(editor, text, readOnly, undefined, () => setDialog('placeLinked')),
    { id: 'sepVector', separator: true as const },
    ...vectorMenu(editor, text, readOnly, () => setDialog('newText')),
    { id: 'lut', label: text.adjust.exportLut, disabled: active?.domain.type !== 'forge.adjustment', onSelect: () => active && exportAdjustmentLut(active) },
    { id: 'frequency', label: text.retouch.menuFrequency, disabled: readOnly || active?.domain.type !== 'forge.pixel', onSelect: run('forge.layer.frequency') },
  ]
  const channels = editor.payload?.channels ?? []
  const selectEntries: MenuEntry[] = [
    { id: 'all', label: sm.all, shortcut: prettyCombo('mod+a'), disabled: readOnly, onSelect: run('forge.select.all') },
    { id: 'none', label: sm.deselect, shortcut: prettyCombo('mod+d'), disabled: readOnly || !hasSelection, onSelect: run('forge.select.none') },
    { id: 'reselect', label: sm.reselect, shortcut: prettyCombo('mod+shift+d'), disabled: readOnly, onSelect: run('forge.select.reselect') },
    { id: 'inverse', label: sm.inverse, shortcut: prettyCombo('shift+f7'), disabled: readOnly, onSelect: run('forge.select.inverse') },
    { id: 'sep1', separator: true },
    {
      id: 'modify',
      label: sm.modify,
      disabled: readOnly || !hasSelection,
      submenu: [
        { id: 'feather', label: sm.feather, shortcut: prettyCombo('shift+f6'), onSelect: run('forge.select.feather') },
        { id: 'expand', label: sm.expand, onSelect: run('forge.select.expand') },
        { id: 'contract', label: sm.contract, onSelect: run('forge.select.contract') },
        { id: 'smooth', label: sm.smooth, onSelect: run('forge.select.smooth') },
        { id: 'border', label: sm.border, onSelect: run('forge.select.border') },
      ],
    },
    { id: 'grow', label: sm.grow, disabled: readOnly || !hasSelection, onSelect: run('forge.select.grow') },
    { id: 'similar', label: sm.similar, disabled: readOnly || !hasSelection, onSelect: run('forge.select.similar') },
    { id: 'range', label: sm.colorRange, disabled: readOnly, onSelect: run('forge.select.colorRange') },
    { id: 'sep2', separator: true },
    { id: 'transparency', label: sm.transparency, disabled: readOnly || active?.domain.type !== 'forge.pixel', onSelect: run('forge.select.transparency') },
    { id: 'save', label: sm.save, disabled: readOnly || !hasSelection, onSelect: run('forge.select.save') },
    { id: 'quick', label: editor.quickMask ? text.masks.quick.off : text.masks.quick.on, shortcut: 'Q', disabled: readOnly, checked: !!editor.quickMask, toggle: true, onSelect: run('forge.quickMask') },
    {
      id: 'load',
      label: sm.load,
      disabled: readOnly,
      submenu: channels.length
        ? channels.map((c) => ({ id: c.id, label: c.name, onSelect: () => void loadChannel(editor, c.id, options.selectMode, text.selection) }))
        : [{ id: 'none', label: sm.noChannels, disabled: true }],
    },
    { id: 'newSlice', label: sm.slices.add, disabled: readOnly || !hasSelection, onSelect: () => void sliceFromSelection(editor, sm.slices) },
    ...(editor.payload?.slices?.length ? [{ id: 'removeSlice', label: sm.slices.remove, disabled: readOnly, submenu: editor.payload.slices.map((s) => ({ id: s.id, label: s.name, onSelect: () => removeSlice(editor, s.id, sm.slices) })) }] : []),
    { id: 'sep3', separator: true },
    { id: 'transform', label: sm.transform, disabled: readOnly || !hasSelection, onSelect: run('forge.select.transform') },
  ]
  const editEntries: MenuEntry[] = [
    { id: 'cut', label: em.cut, shortcut: prettyCombo('mod+x'), disabled: readOnly || !hasSelection, onSelect: run('forge.edit.cut') },
    { id: 'copy', label: em.copy, shortcut: prettyCombo('mod+c'), disabled: !hasSelection, onSelect: run('forge.edit.copy') },
    { id: 'paste', label: em.paste, shortcut: prettyCombo('mod+v'), disabled: readOnly, onSelect: run('forge.edit.paste') },
    { id: 'sep1', separator: true },
    { id: 'fill', label: em.fill, shortcut: prettyCombo('alt+backspace'), disabled: readOnly, onSelect: run('forge.edit.fill') },
    { id: 'clear', label: em.clear, disabled: readOnly || !hasSelection, onSelect: run('forge.edit.clear') },
    { id: 'caf', label: text.retouch.menuFill, disabled: readOnly || !hasSelection, onSelect: run('forge.edit.contentAwareFill') },
    { id: 'sep2', separator: true },
    { id: 'transform', label: em.transform, shortcut: 'E', disabled: readOnly, onSelect: () => setTool('transform') },
    { id: 'viaCut', label: em.layerViaCut, shortcut: prettyCombo('mod+shift+j'), disabled: readOnly || !hasSelection, onSelect: run('forge.edit.layerViaCut') },
  ]
  const viewEntries: MenuEntry[] = [
    { id: 'fit', label: m.fit, shortcut: prettyCombo('mod+0'), onSelect: run('shell.fit') },
    { id: 'actual', label: m.actual, shortcut: prettyCombo('mod+1'), onSelect: run('forge.view.actual') },
    { id: 'sep1', separator: true },
    { id: 'left', label: m.rotateLeft, onSelect: run('forge.view.rotateLeft') },
    { id: 'right', label: m.rotateRight, onSelect: run('forge.view.rotateRight') },
    { id: 'reset', label: m.resetRotation, shortcut: prettyCombo('shift+h'), onSelect: run('forge.view.resetRotation') },
    { id: 'flip', label: m.flip, checked: !!editor.viewport.flip, toggle: true, onSelect: run('forge.view.flip') },
    { id: 'sep2', separator: true },
    { id: 'grid', label: m.grid, checked: editor.pixelGrid, toggle: true, onSelect: run('forge.view.grid') },
    { id: 'clip', label: text.adjust.clipWarnings, checked: editor.clipWarnings, toggle: true, onSelect: () => editor.setClipWarnings(!editor.clipWarnings) },
  ]
  const PILL = (on: boolean) => `flex h-6 cursor-pointer items-center rounded-md px-2 text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${on ? 'bg-panel text-ink' : 'text-muted hover:text-ink'}`
  const selecting = activeTool === 'forge.marquee' || activeTool === 'forge.lasso' || activeTool === 'forge.wand'
  const number = (label: string, value: number, min: number, max: number, set: (v: number) => void, unit?: string) => (
    <label className="flex items-center gap-1 px-1">
      {label}
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => set(Math.min(max, Math.max(min, Number(e.target.value) || 0)))}
        className="h-5 w-12 rounded bg-panel px-1 text-ink tabular-nums"
      />
      {unit}
    </label>
  )
  const check = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="flex cursor-pointer items-center gap-1 px-1 text-ink">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="accent-accent" />
      {label}
    </label>
  )
  const chipIcon = active
    ? active.domain.type === 'forge.group'
      ? 'forge.layers.group'
      : active.domain.type === 'forge.adjustment'
        ? 'forge.layers.adjustment'
        : active.domain.type === 'forge.fill'
          ? 'forge.layers.fill'
          : active.domain.type === 'forge.smart'
            ? 'forge.layers.smart'
            : active.domain.type === 'forge.shape'
              ? 'forge.layers.shape'
              : active.domain.type === 'forge.text'
                ? 'forge.layers.text'
                : 'forge.layers.pixel'
    : 'forge.layers.pixel'
  const chipKind = active
    ? active.domain.type === 'forge.group'
      ? text.properties.group
      : active.domain.type === 'forge.adjustment'
        ? text.adjust.adjustment
        : active.domain.type === 'forge.fill'
          ? text.layerKinds.kinds.fill
          : active.domain.type === 'forge.smart'
            ? text.layerKinds.kinds.smart
            : active.domain.type === 'forge.shape'
              ? text.vector.kinds.shape
              : active.domain.type === 'forge.text'
                ? text.vector.kinds.text
                : text.properties.pixelLayer
    : ''
  const ob = text.optionsBar
  const controlsOn = activeTool === 'transform'
  return (
    <div role="toolbar" aria-label={t.creative.shell.contextBar} data-tool={activeTool} className="flex h-[42px] flex-none items-center gap-2 border border-bord bg-panel px-1.5 text-[11px] whitespace-nowrap text-muted">
      <div className="scroll-edges flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
        {/* the layer being edited: kind and name, the one control that is only a statement */}
        {active && (
          <span className={`${BAR_CONTROL.replace('cursor-pointer', 'cursor-default')} ${BAR_CONTROL_CURRENT}`}>
            <CreativeIcon id={chipIcon} size={16} className={BAR_ICON_CURRENT} />
            {chipKind + ' · ' + active.name}
          </span>
        )}
        <span className="h-4 w-px flex-none bg-bord" aria-hidden />
        {(
          [
            [imageMenu, m.image],
            [layerMenu, m.layer],
            [selectMenu, sm.title],
            [editMenu, em.title],
            [viewMenu, m.view],
          ] as const
        ).map(([menu, label]) => (
          <button key={label} type="button" className={BAR_CONTROL} {...menuTriggerProps(menu)}>
            {label}
          </button>
        ))}
        <ContextMenu menu={imageMenu} label={m.image} entries={imageEntries} />
        <ContextMenu menu={layerMenu} label={m.layer} entries={layerEntries} />
        <ContextMenu menu={selectMenu} label={sm.title} entries={selectEntries} />
        <ContextMenu menu={editMenu} label={em.title} entries={editEntries} />
        <ContextMenu menu={viewMenu} label={m.view} entries={viewEntries} />
        <span className="h-4 w-px flex-none bg-bord" aria-hidden />
        {/* the Move tool's own controls and the three quick adds, as the frame's "Tool options" row draws them */}
        <button type="button" className={BAR_CONTROL} {...menuTriggerProps(autoMenu)}>
          <CreativeIcon id="forge.ui.select" size={16} className={BAR_ICON} />
          {ob.autoSelect}
          <IcChevronDown size={12} className={BAR_ICON} aria-hidden />
        </button>
        <ContextMenu
          menu={autoMenu}
          label={ob.autoSelect}
          entries={[{ id: 'auto', label: text.move.autoSelect, checked: options.autoSelect, toggle: true, onSelect: () => setOptions({ autoSelect: !options.autoSelect }) }]}
        />
        <button
          type="button"
          aria-pressed={controlsOn}
          title={ob.showControlsHint}
          disabled={readOnly}
          className={`${BAR_CONTROL} ${controlsOn ? BAR_CONTROL_CURRENT : ''}`}
          onClick={() => setTool(controlsOn ? 'select' : 'transform')}
        >
          <CreativeIcon id="forge.ui.controls" size={16} className={controlsOn ? BAR_ICON_CURRENT : BAR_ICON} />
          {ob.showControls}
        </button>
        <button type="button" className={BAR_CONTROL} disabled={readOnly || !!active?.domain.mask} onClick={run('forge.layer.addMask')}>
          <CreativeIcon id="forge.ui.mask" size={16} className={BAR_ICON} />
          {ob.newMask}
        </button>
        <button type="button" className={BAR_CONTROL} {...menuTriggerProps(adjustMenuState)}>
          <CreativeIcon id="forge.ui.adjust" size={16} className={BAR_ICON} />
          {ob.adjustment}
          <IcChevronDown size={12} className={BAR_ICON} aria-hidden />
        </button>
        <ContextMenu menu={adjustMenuState} label={ob.adjustment} entries={adjustmentMenu(editor, text, readOnly)} />
        <button type="button" className={BAR_CONTROL} {...menuTriggerProps(filterMenuState)}>
          <CreativeIcon id="forge.ui.filter" size={16} className={BAR_ICON} />
          {text.filters.menu}
          <IcChevronDown size={12} className={BAR_ICON} aria-hidden />
        </button>
        <ContextMenu menu={filterMenuState} label={text.filters.menu} entries={filterMenu(editor, text, readOnly)} />
        <span className="h-4 w-px flex-none bg-bord" aria-hidden />
      <button type="button" aria-pressed={!!editor.quickMask} title={`${editor.quickMask ? text.masks.quick.off : text.masks.quick.on} (Q)`} className={PILL(!!editor.quickMask)} onClick={run('forge.quickMask')}>
        {text.masks.quick.title}
      </button>
      {selecting && (
        <span role="radiogroup" aria-label={so.variant} className="flex items-center gap-0.5">
          {(['new', 'add', 'subtract', 'intersect'] as const).map((mode: SelectionMode) => (
            <button key={mode} type="button" role="radio" aria-checked={options.selectMode === mode} title={so.modes[mode]} className={PILL(options.selectMode === mode)} onClick={() => setOptions({ selectMode: mode })}>
              {so.modes[mode]}
            </button>
          ))}
        </span>
      )}
      {activeTool === 'forge.marquee' && (
        <>
          <select aria-label={so.shape} value={options.marqueeShape} onChange={(e) => setOptions({ marqueeShape: e.target.value === 'ellipse' ? 'ellipse' : 'rect' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
            <option value="rect">{so.rect}</option>
            <option value="ellipse">{so.ellipse}</option>
          </select>
          {number(so.feather, options.feather, 0, 250, (v) => setOptions({ feather: v }), 'px')}
          {check(so.antialias, options.antialias, (v) => setOptions({ antialias: v }))}
        </>
      )}
      {activeTool === 'forge.lasso' && (
        <>
          <select aria-label={so.variant} value={options.lassoKind} onChange={(e) => setOptions({ lassoKind: e.target.value === 'polygon' ? 'polygon' : e.target.value === 'magnetic' ? 'magnetic' : 'free' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
            <option value="free">{so.free}</option>
            <option value="polygon">{so.polygon}</option>
            <option value="magnetic">{so.magnetic}</option>
          </select>
          {number(so.feather, options.feather, 0, 250, (v) => setOptions({ feather: v }), 'px')}
          {check(so.antialias, options.antialias, (v) => setOptions({ antialias: v }))}
          {options.lassoKind === 'magnetic' && check(so.sampleAll, options.sampleAll, (v) => setOptions({ sampleAll: v }))}
        </>
      )}
      {activeTool === 'forge.wand' && (
        <>
          <select aria-label={so.variant} value={options.wandKind} onChange={(e) => setOptions({ wandKind: e.target.value === 'quick' ? 'quick' : 'wand' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
            <option value="wand">{so.wand}</option>
            <option value="quick">{so.quick}</option>
          </select>
          {options.wandKind === 'wand'
            ? number(so.tolerance, options.tolerance, 0, 255, (v) => setOptions({ tolerance: v }))
            : number(so.brushSize, options.quickRadius, 1, 500, (v) => setOptions({ quickRadius: v }), 'px')}
          {options.wandKind === 'wand' && check(so.contiguous, options.contiguous, (v) => setOptions({ contiguous: v }))}
          {check(so.sampleAll, options.sampleAll, (v) => setOptions({ sampleAll: v }))}
          {options.wandKind === 'wand' && check(so.antialias, options.antialias, (v) => setOptions({ antialias: v }))}
        </>
      )}
      {activeTool === 'forge.crop' && (
        <>
          <span className="px-1 tabular-nums">{editor.cropRect ? `${editor.cropRect.width} × ${editor.cropRect.height} px` : text.crop.hint}</span>
          <button
            type="button"
            className={PILL(false)}
            disabled={!editor.cropRect || readOnly}
            onClick={() => {
              const rect = editor.cropRect
              editor.cropRect = null
              if (rect) void cropTo(editor, rect, text.selection).catch(detached('forge crop'))
            }}
          >
            {text.crop.commit}
          </button>
          <button
            type="button"
            className={PILL(false)}
            disabled={!editor.cropRect}
            onClick={() => {
              editor.cropRect = null
              editor.touch(true)
            }}
          >
            {text.crop.cancel}
          </button>
        </>
      )}
      {activeTool === 'transform' && (
        <>
          <label className="flex items-center gap-1 px-1">
            {text.transformOptions.interpolation}
            <select value={options.interpolation} onChange={(e) => setOptions({ interpolation: e.target.value as Resampling })} className="cursor-pointer rounded bg-panel px-1 text-ink">
              {RESAMPLINGS.map((r) => (
                <option key={r} value={r}>
                  {text.imageSize.methods[r]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={PILL(false)} disabled={!editor.transform || readOnly} onClick={() => void commitTransform(editor, text.selection.transform, options.interpolation)}>
            {text.transformOptions.commit}
          </button>
          <button type="button" className={PILL(false)} disabled={!editor.transform} onClick={() => cancelTransform(editor)}>
            {text.transformOptions.cancel}
          </button>
          <span className="min-w-[12rem] truncate px-1" title={text.transformOptions.hint}>
            {text.transformOptions.hint}
          </span>
        </>
      )}
      {PAINT[activeTool] && <BrushOptions editor={editor} tool={PAINT[activeTool]} />}
      {activeTool === 'forge.bucket' && <FillOptions options={options} setOptions={setOptions} text={text} number={number} check={check} />}
      {activeTool === 'forge.gradient' && <GradientOptions options={options} setOptions={setOptions} text={text} number={number} check={check} />}
      {(activeTool === 'forge.clone' || activeTool === 'forge.heal') && <RetouchOptions editor={editor} setTool={setTool} />}
      {activeTool === 'eyedropper' && (
        <>
          <label className="flex items-center gap-1.5 px-1">
            {text.eyedropper.sample}
            <select value={options.sampleSize} onChange={(e) => setOptions({ sampleSize: Number(e.target.value) as 1 | 3 | 5 })} className="cursor-pointer rounded bg-panel px-1 text-ink">
              <option value={1}>{text.eyedropper.point}</option>
              <option value={3}>{text.eyedropper.three}</option>
              <option value={5}>{text.eyedropper.five}</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 px-1">
            {text.eyedropper.from}
            <select value={options.sampleFrom} onChange={(e) => setOptions({ sampleFrom: (['layer', 'below', 'merged', 'raw'] as const).find((v) => v === e.target.value) ?? 'merged' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
              <option value="merged">{text.eyedropper.merged}</option>
              <option value="layer">{text.eyedropper.layer}</option>
              <option value="below">{text.eyedropper.below}</option>
              <option value="raw">{text.eyedropper.raw}</option>
            </select>
          </label>
        </>
      )}
      {activeTool === 'forge.lasso' && options.lassoKind !== 'free' && <span className="flex-none px-1">{options.lassoKind === 'polygon' ? so.polygonHint : so.magneticHint}</span>}
      </div>
      {/* undo and redo stay at the end of the row whatever the tool offers */}
      <button type="button" aria-label={t.creative.history.undo} title={t.creative.history.undo} disabled={readOnly || !editor.canUndo} className={`${BAR_CONTROL} ${BAR_CONTROL_SQUARE}`} onClick={run('history.undo')}>
        <CreativeIcon id="forge.ui.undo" size={16} className={BAR_ICON} />
      </button>
      <button type="button" aria-label={t.creative.history.redo} title={t.creative.history.redo} disabled={readOnly || !editor.canRedo} className={`${BAR_CONTROL} ${BAR_CONTROL_SQUARE}`} onClick={run('history.redo')}>
        <CreativeIcon id="forge.ui.redo" size={16} className={BAR_ICON} />
      </button>
    </div>
  )
}
