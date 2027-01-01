import { lazy, memo, Suspense, type ReactNode } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { HistoryPanel } from '../CreativePanels'
import { TraceTransformPanel } from './TraceTransform'
import { TraceShapePanel } from './TraceShapePanel'
import { TraceAppearancePanel, TraceColorsPanel, TraceSwatchesPanel } from './TracePaint'
import { RasterResolution } from './TraceEffects'
import { usePanelVersion } from './usePanelVersion'
import { TraceLayers, TraceMaskOptions } from './TraceLayers'
import { TraceTypePanel } from './TraceType'
import { TraceSymbolsPanel } from './TraceSymbols'
import { TraceInstanceCard } from './TraceInstance'
import { TraceArtboardsPanel } from './TraceArtboards'
import { TraceGuidesPanel } from './TraceGuides'
import { TraceAlignPanel, TraceAlignSection } from './TraceAlign'
import { TraceColorPanel } from './TraceColor'
import { TraceCommentsPanel } from './TraceComments'
import { TraceVersions } from './TraceVersions'
import { TraceAssetsPanel, TraceLinksPanel } from './TraceLinks'
import { ProjectNavigator } from '../ProjectNavigator'
import { placeProjectAsset } from './placeProjectAsset'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'

/** With the geometrizer (26.21), fetched when either panel is first opened. */
const TraceConstructionPanel = lazy(() => import('./TraceConstruction').then((m) => ({ default: m.TraceConstructionPanel })))
const TraceGeometrizePanel = lazy(() => import('./TraceConstruction').then((m) => ({ default: m.TraceGeometrizePanel })))

/**
 * The panel bodies Trace fills (26.1).
 *
 * The shell owns the dock and the panel chrome; Trace owns what is inside the
 * panels for a Trace document. 26.1 filled the three the engine could answer —
 * the object tree, the transform of what is selected, the undo history — and
 * each later subphase filled its own; with 26.13's comments, links and assets,
 * every panel the Core declares has Trace's content.
 *
 * ## Panels re-render on content, never on the camera
 *
 * The shell re-renders on every status change, and the zoom is a status. A
 * panel that re-rendered with it would walk a 50,000-object tree sixty times a
 * second during a pan. So each body is memoised on the editor and subscribes to
 * the editor's *panel* version — content and selection — itself.
 *
 * ## The object list is virtualised
 *
 * At the 25.7 target a flat list is fifty thousand rows. Only the rows in view
 * are rendered, each a fixed height — the shared layer tree does it (26.7,
 * `LayerTree`), and still tells a screen reader each row's level and place.
 */

export function renderTracePanel(panelId: string, editor: TraceEditor, readOnly = false): ReactNode | undefined {
  switch (panelId) {
    case 'core.typography':
      // 26.8: the shared type panels, on the text being set
      return <TraceTypePanel editor={editor} readOnly={readOnly} />
    case 'core.layers':
      // 26.7: the shared layer tree, with Trace's layers, groups, clips and masks
      return <TraceLayers editor={editor} readOnly={readOnly} />
    case 'core.properties':
      // 26.2: the transform section; 26.4: shape, fill rule, Pathfinder;
      // 26.5: the appearance stack, legible item by item (26.6 adds effects)
      return (
        // 37.3: the sections 8 px apart, as the v3 frame lays them out
        <div className="flex flex-col gap-2">
          {/* 37.11: an instance's component and what it changes, above the rest, as Figma shows them */}
          <TraceInstanceCard editor={editor} readOnly={readOnly} />
          <TraceTransformPanel editor={editor} readOnly={readOnly} />
          {/* 26.10: the suite's Align, to the selection, a key object or the artboard */}
          <TraceAlignSection editor={editor} readOnly={readOnly} />
          <TraceAppearancePanel editor={editor} readOnly={readOnly} />
          {/* 26.7: a clipping or masked group says what it is; a mask has its options */}
          <TraceMaskOptions editor={editor} readOnly={readOnly} />
          <TraceShapePanel editor={editor} readOnly={readOnly} />
          {/* 26.6: the drawing's own settings — the raster effects resolution export uses */}
          <RasterResolution editor={editor} readOnly={readOnly} />
        </div>
      )
    case 'core.colors':
      // the Core's colour and gradient editors, on the focused fill or stroke
      return <TraceColorsPanel editor={editor} readOnly={readOnly} />
    case 'core.swatches':
      return <TraceSwatchesPanel editor={editor} readOnly={readOnly} />
    case 'core.history':
      return <TraceHistory editor={editor} />
    case 'core.comments':
      // 26.13: the drawing's threads, on the project's comment service
      return <TraceCommentsPanel editor={editor} />
    case 'core.links':
      // 26.13: linked files and project symbols, in the shared presentation of 25.6
      return <TraceLinksPanel editor={editor} readOnly={readOnly} />
    case 'core.assets':
      // 26.13: the project's library of linked files
      return <TraceAssetsPanel editor={editor} readOnly={readOnly} />
    case 'trace.symbols':
      // 26.9: the libraries, and the selected instance's overrides
      return <TraceSymbolsPanel editor={editor} readOnly={readOnly} />
    case 'trace.artboards':
      // 26.10: the artboards, by number and keyboard
      return <TraceArtboardsPanel editor={editor} readOnly={readOnly} />
    case 'trace.guides':
      // 26.10: guides, the grid, the rulers and snapping
      return <TraceGuidesPanel editor={editor} readOnly={readOnly} />
    case 'trace.color':
      // 26.11: the document's colour, proofing, the output preview
      return <TraceColorPanel editor={editor} readOnly={readOnly} />
    case 'trace.align':
      // 36.21: Align as Illustrator's panel — icon buttons, one click each
      return <TraceAlignPanel editor={editor} readOnly={readOnly} />
    case 'core.navigator':
      // 36.26: the project's tree, with this drawing's artboards and a way to place its files
      return <TraceNavigatorPanel editor={editor} readOnly={readOnly} />
    case 'trace.construction':
      // 26.17: the artwork's geometry, drawn over it
      return (
        <Suspense fallback={null}>
          <TraceConstructionPanel editor={editor} readOnly={readOnly} />
        </Suspense>
      )
    case 'trace.geometrize':
      // 26.21: a copy of it on exact lines and arcs
      return (
        <Suspense fallback={null}>
          <TraceGeometrizePanel editor={editor} readOnly={readOnly} />
        </Suspense>
      )
    default:
      return undefined
  }
}

const TraceNavigatorPanel = memo(function TraceNavigatorPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  usePanelVersion(editor)
  const payload = editor.payload
  const boards = payload ? sortedArtboards(payload.artboards) : []
  return (
    <ProjectNavigator
      projectId={editor.projectId}
      environment={{
        title: editor.title,
        children: boards.map((a) => ({ id: a.id, name: a.name, active: a.id === editor.activeArtboardId })),
        onOpenChild: (id) => editor.showArtboard(id),
      }}
      onPlace={readOnly ? undefined : (assetId) => void placeProjectAsset(editor, assetId)}
    />
  )
})

const TraceHistory = memo(function TraceHistory({ editor }: { editor: TraceEditor }) {
  usePanelVersion(editor)
  return (
    <>
      <HistoryPanel entries={editor.history.past} origin={editor.author} />
      {/* 26.13: the drawing's versions, with what each looked like */}
      <TraceVersions editor={editor} />
    </>
  )
})
