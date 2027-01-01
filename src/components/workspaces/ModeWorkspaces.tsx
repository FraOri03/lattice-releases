import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { notTrashed } from '@/lib/entities/entityLabel'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import { useOpenId } from '@/lib/tabs/openEntity'
import { useUiStore } from '@/store/useUiStore'
import { CodeInspector } from '@/components/code/CodeInspector'
import { FileKindIcon, type FileKind } from '@/lib/registry/fileKinds'
import { formatBytes } from '@/lib/media'
import { IcGithub, IcPlus, IcPresentation } from '@/components/Icons'
import { capabilityAt } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import { DesktopOnly } from '@/components/shell/DesktopOnly'
import { storage } from '@/lib/storage/StorageProvider'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { reconciledCode } from '@/lib/crdt/CodeCRDT'
import { labelForLang } from '@/lib/code/languages'
import { shellCopy } from '@/lib/i18n/shellMessages'

const CodeWorkspacePane = lazy(() => import('@/components/code/CodeWorkspacePane'))
const SpreadsheetWorkspace = lazy(() => import('@/components/sheet/SpreadsheetWorkspace'))
// Lattice Pitch (43.6) replaces the slide editor; a slide deck migrates when it opens
const PresentationWorkspace = lazy(() => import('@/components/pitch/PitchWorkspace'))
const PhotoWorkspace = lazy(() => import('@/components/photo/PhotoWorkspace'))
const ComfyWorkspace = lazy(() => import('@/components/comfy/ComfyWorkspace'))
const StorageWorkspace = lazy(() => import('@/components/storage/StorageSurface').then((m) => ({ default: m.StorageWorkspace })))

/**
 * Full-page workspaces behind the Phase 6 top navigation: Sheet,
 * Presentation and Code get dedicated modes with proper empty states.
 * (Board/Split/Document reuse the existing panes in App.tsx.)
 */

function Loading({ what }: { what: string }) {
  const t = useI18n()
  return (
    <section className="flex h-full min-w-0 flex-1 items-center justify-center border-r border-bord bg-panel text-xs text-muted">
      {t.emptyState.loading(what)}
    </section>
  )
}

/**
 * A section with nothing open in it (23.6).
 *
 * Delegates the copy and the case label to `EmptyRegion`, so a section that has
 * nothing open reads the same way as an empty board, an empty dashboard shelf
 * and a filtered search — one vocabulary, three cases, and the case
 * identifiable from the copy alone. What stays here is the surface chrome: the
 * panel background and the flex box that fills the pane.
 */
function EmptyMode({
  kind,
  title,
  body,
  action,
  secondary,
  children,
}: {
  kind: FileKind
  title: string
  body: string
  action?: { label: string; onClick: () => void; icon?: ReactNode }
  secondary?: { label: string; onClick: () => void; icon?: ReactNode }
  children?: ReactNode
}) {
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col justify-center bg-panel">
      <EmptyRegion
        kind="none"
        icon={<FileKindIcon kind={kind} size={26} />}
        title={title}
        body={body}
        action={action}
        secondary={secondary}
      >
        {children}
      </EmptyRegion>
    </div>
  )
}

/**
 * The first lines of a code file, read-only (12.5).
 *
 * Cheap in the literal sense: this is the same text `CodeInspector`'s download
 * already reads — the reconciled CRDT state when a room holds one, storage
 * otherwise — so showing it costs a read, not a Monaco. The grid and the slide
 * stage have no equivalent, which is why only Code gets a preview and the
 * other two say what they hold instead of pretending to show it.
 */
function CodePreview({ id, projectId }: { id: string; projectId?: string }) {
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const pid = projectId ?? useStore.getState().activeProjectId
    const merged = reconciledCode(yjsManager.room(pid), id)
    if (merged != null) {
      setText(merged)
      return
    }
    void storage.getDocument(id).then((content) => {
      if (alive) setText(typeof content === 'string' ? content : '')
    })
    return () => {
      alive = false
    }
  }, [id, projectId])

  if (!text) return null
  const lines = text.split('\n')
  const head = lines.slice(0, 40)
  return (
    <div className="w-full max-w-md text-left">
      <div className="mb-1 text-[10px] font-semibold tracking-widest text-muted uppercase">
        First {head.length} line{head.length === 1 ? '' : 's'}
      </div>
      <pre className="max-h-72 overflow-auto rounded-lg border border-bord bg-panel2 p-3 text-[11px] leading-relaxed">
        <code>{head.join('\n')}</code>
      </pre>
      {lines.length > head.length && (
        <p className="mt-1 text-[10.5px] text-muted">
          …and {lines.length - head.length} more lines.
        </p>
      )}
    </div>
  )
}

/** Recently updated entities of one type, for empty-state jump lists. */
function JumpList<T extends { id: string }>({
  items,
  kind,
  label,
  onOpen,
  detail,
}: {
  items: T[]
  kind: FileKind
  label: (item: T) => string
  onOpen: (id: string) => void
  detail?: (item: T) => string
}) {
  const inProjectLabel = useI18n().emptyState.inProject
  if (!items.length) return null
  return (
    <div className="mt-2 w-full max-w-sm">
      <div className="mb-1 text-[10px] font-semibold tracking-widest text-muted uppercase">
        {inProjectLabel}
      </div>
      <div className="overflow-hidden rounded-lg border border-bord text-left">
        {items.slice(0, 6).map((item) => (
          <button
            key={item.id}
            className="flex w-full cursor-pointer items-center gap-2 border-b border-bord px-3 py-2 text-[12px] last:border-b-0 hover:bg-panel2"
            onClick={() => onOpen(item.id)}
          >
            <FileKindIcon kind={kind} size={13} />
            <span className="min-w-0 flex-1 truncate">{label(item)}</span>
            {detail && <span className="text-[10px] text-muted">{detail(item)}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Does this section step aside at this tier? The rule lives in the tier model
 * (`capabilityAt`), so the four sections that step aside — and the two that do
 * not — are decided in one place rather than by four copies of a breakpoint.
 */
function desktopOnly(mode: Parameters<typeof capabilityAt>[0], tier: ReturnType<typeof useViewportTier>) {
  return capabilityAt(mode, tier) === 'desktop-only'
}

export function SheetModeWorkspace() {
  const t = useI18n()
  const tier = useViewportTier()
  const activeSheetId = useOpenId('sheet')
  const sheetDocs = useStore((s) => s.sheetDocs)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const openSheet = useStore((s) => s.openSheet)
  const createSheetDoc = useStore((s) => s.createSheetDoc)

  const meta = activeSheetId ? sheetDocs[activeSheetId] : undefined
  if (meta) {
    if (desktopOnly('sheet', tier)) {
      return (
        <DesktopOnly
          kind="sheet"
          title={meta.title}
          stats={t.units.cells(meta.cellCount)}
          reason="A spreadsheet is a grid you scroll in two directions at once, with a formula bar, a selection and a cell inspector. None of that survives a 390px column, so it is not offered here rather than offered broken."
        />
      )
    }
    return (
      <Suspense fallback={<Loading what={t.modes.sheet} />}>
        <SpreadsheetWorkspace meta={meta} />
      </Suspense>
    )
  }
  const list = Object.values(sheetDocs)
    .filter((sh) => sh.projectId === activeProjectId && notTrashed(sh))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return (
    <EmptyMode
      kind="sheet"
      title={t.emptyState.sheet.title}
      body={t.emptyState.sheet.body}
      action={{
        label: t.emptyState.sheet.action,
        icon: <IcPlus size={13} aria-hidden />,
        onClick: () => openSheet(createSheetDoc()),
      }}
    >
      <JumpList
        items={list}
        kind="sheet"
        label={(sh) => sh.title}
        detail={(sh) => t.units.cells(sh.cellCount)}
        onOpen={openSheet}
      />
    </EmptyMode>
  )
}

export function CodeModeWorkspace() {
  const tx = shellCopy[useLocale()]
  const t = useI18n()
  const tier = useViewportTier()
  const activeCodeId = useOpenId('code')
  const codeDocs = useStore((s) => s.codeDocs)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const openCode = useStore((s) => s.openCode)
  const createCode = useStore((s) => s.createCode)
  const setGithubDialogOpen = useUiStore((s) => s.setGithubDialogOpen)

  const meta = activeCodeId ? codeDocs[activeCodeId] : undefined
  if (meta) {
    if (desktopOnly('code', tier)) {
      return (
        <DesktopOnly
          kind="code"
          title={`${meta.title}.${meta.extension}`}
          stats={`${tx.lines(meta.lineCount)} · ${labelForLang(meta.language)}`}
          reason="Monaco brings its own scrolling, minimap, multi-cursor and keybindings, and a phone keyboard has none of the keys they are built around. The file is here to read; editing it wants a desktop."
          preview={<CodePreview id={meta.id} projectId={meta.projectId} />}
        />
      )
    }
    return (
      <>
        <Suspense fallback={<Loading what={t.modes.code} />}>
          <CodeWorkspacePane />
        </Suspense>
        <CodeInspector />
      </>
    )
  }
  const list = Object.values(codeDocs)
    .filter((c) => c.projectId === activeProjectId && notTrashed(c))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return (
    <EmptyMode
      kind="code"
      title={t.emptyState.code.title}
      body={t.emptyState.code.body}
      action={{
        label: t.emptyState.code.action,
        icon: <IcPlus size={13} aria-hidden />,
        onClick: () => openCode(createCode()),
      }}
      secondary={{
        label: t.emptyState.code.github,
        icon: <IcGithub size={13} className="mr-1.5 inline" aria-hidden />,
        onClick: () => setGithubDialogOpen(true),
      }}
    >
      <JumpList
        items={list}
        kind="code"
        label={(c) => `${c.title}.${c.extension}`}
        detail={(c) => t.units.lines(c.lineCount)}
        onOpen={openCode}
      />
    </EmptyMode>
  )
}

/**
 * Photo mode: the project's studio/set scene always exists (it is seeded
 * on first open), so unlike the other modes there is no empty state.
 */
export function PhotoModeWorkspace() {
  const tx = shellCopy[useLocale()]
  const t = useI18n()
  const tier = useViewportTier()
  if (desktopOnly('photo', tier)) {
    return (
      <DesktopOnly
        kind="image"
        title={tx.photoStudio}
        reason="The studio planner is three docked panels around a stage — library, timeline and inspector. It is a planning surface, and planning a shot on a 390px column is not a smaller version of the job."
      />
    )
  }
  return (
    <Suspense fallback={<Loading what={t.modes.photo} />}>
      <PhotoWorkspace />
    </Suspense>
  )
}

/**
 * ComfyUI mode: the workflow editor for the graphs the local engine runs.
 *
 * No empty state of its own — the surface *is* its own empty state, because
 * with no graph open it shows the library of graphs to open. And no health
 * gate: the editor loads whether or not a ComfyUI is answering, and says
 * which inside. See `ComfyWorkspace` for why that is the right way round.
 *
 * Lazy like every other engine, and for the reason 25.7 made a rule of: this
 * pulls in a React Flow canvas and the ComfyUI transport, and a tab most
 * sessions never open must not be in the main bundle.
 */
export function ComfyModeWorkspace() {
  const tx = shellCopy[useLocale()]
  const t = useI18n()
  const tier = useViewportTier()
  if (desktopOnly('comfy', tier)) {
    return (
      <DesktopOnly
        kind="image"
        title={tx.comfyuiWorkflows}
        reason="A node graph with an inspector docked beside it, wired by dragging between handles a few pixels across. On a 390px column that is not a smaller editor, it is a picture of one."
      />
    )
  }
  return (
    <Suspense fallback={<Loading what={t.modes.comfy} />}>
      <ComfyWorkspace />
    </Suspense>
  )
}

/**
 * Remote storage (39.2). Its sidebar takes the project sidebar's place in the
 * shell (`App`), from the same lazy chunk; on a phone neither comes, and this
 * says why — the same rule as the grid.
 */
export function StorageModeWorkspace() {
  const t = useI18n()
  const tier = useViewportTier()
  if (desktopOnly('storage', tier)) {
    return <DesktopOnly kind="file" title={t.modes.storage} reason={t.topbar.storageNarrow} />
  }
  return (
    <Suspense fallback={<Loading what={t.modes.storage} />}>
      <StorageWorkspace />
    </Suspense>
  )
}

export function PresentationModeWorkspace() {
  const tx = shellCopy[useLocale()]
  const t = useI18n()
  const tier = useViewportTier()
  const activePresentId = useOpenId('present')
  const presentDocs = useStore((s) => s.presentDocs)
  const assets = useStore((s) => s.assets)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const openPresent = useStore((s) => s.openPresent)
  const openAsset = useStore((s) => s.openAsset)
  const createPresentDoc = useStore((s) => s.createPresentDoc)

  const meta = activePresentId ? presentDocs[activePresentId] : undefined
  if (meta) {
    if (desktopOnly('presentation', tier)) {
      return (
        <DesktopOnly
          kind="presentation"
          title={meta.title}
          stats={tx.slides(meta.slideCount)}
          reason="Slides are laid out on a fixed 960×540 stage with a navigator beside it. Shown at a third of its size the stage is not an editor, and scaled to fit the column it is a picture of one."
        />
      )
    }
    return (
      <Suspense fallback={<Loading what={t.modes.presentation} />}>
        <PresentationWorkspace meta={meta} />
      </Suspense>
    )
  }

  const decks = Object.values(presentDocs)
    .filter((p) => p.projectId === activeProjectId && notTrashed(p))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const rawDecks = Object.values(assets)
    .filter((a) => a.kind === 'presentation' && a.projectId === activeProjectId && notTrashed(a))
    .sort((a, b) => b.importedAt - a.importedAt)

  return (
    <EmptyMode
      kind="presentation"
      title={t.emptyState.present.title}
      body={t.emptyState.present.body}
      action={{
        label: t.emptyState.present.action,
        icon: <IcPlus size={13} aria-hidden />,
        onClick: () => openPresent(createPresentDoc()),
      }}
    >
      <JumpList
        items={decks}
        kind="presentation"
        label={(p) => p.title}
        detail={(p) => tx.slides(p.slideCount)}
        onOpen={openPresent}
      />
      {rawDecks.length > 0 && (
        <>
          <p className="mt-2 flex items-center gap-2 text-[11px] text-muted">
            <IcPresentation size={13} /> {tx.preservedOriginalsPreviewAs}
          </p>
          <JumpList
            items={rawDecks}
            kind="presentation"
            label={(a) => a.name}
            detail={(a) => formatBytes(a.size)}
            onOpen={openAsset}
          />
        </>
      )}
    </EmptyMode>
  )
}
