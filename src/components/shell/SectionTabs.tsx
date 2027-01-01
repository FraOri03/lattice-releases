import { useEffect } from 'react'
import { useStore } from '@/store/useStore'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { splitAvailable } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import type { ViewMode } from '@/types/model'
import {
  SWITCHER_CLUSTERS,
  sectionToViewMode,
  type PlannedMeta,
  type SwitcherItem,
  type WorkspaceSection,
} from '@/types/workspace'
import { useI18n } from '@/lib/i18n'
import { SwitcherTab, type SectionKind } from './SwitcherTab'
import { AiTab } from '@/components/ai/AiTab'
import { AiQueueTab } from '@/components/ai/AiQueueTab'
import {
  IcBoard,
  IcCamera,
  IcCloud,
  IcCode,
  IcComfyUI,
  IcDoc,
  IcGraph,
  IcPresentation,
  IcSplit,
  IcTable,
} from '@/components/Icons'
// imported for its registrations: the environment icons have to resolve
// before the first paint of the bar, and this module is where they live
import '@/lib/creative/modes/modeIcons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import type { CreativeRuntimeRequirement } from '@/lib/creative/core/capabilities'
import { creativeEnvironment } from '@/lib/creative/modes/environments'

const SECTION_ICONS: Record<WorkspaceSection, React.ReactNode> = {
  board: <IcBoard size={13} />,
  document: <IcDoc size={13} />,
  spreadsheet: <IcTable size={13} />,
  presentation: <IcPresentation size={13} />,
  code: <IcCode size={13} />,
  photo: <IcCamera size={13} />,
  comfy: <IcComfyUI size={13} />,
}

/**
 * Sections that say their name only while they are the one shown.
 *
 * `topBarFit`'s budget was measured with the AI cluster contributing two
 * icons and no words, and this section inherited the space its placeholder
 * held. A ninth label in the switcher takes the bar past the box it was
 * measured into — and "ComfyUI" is a proper noun its icon already carries.
 * (The queue's clock is the one tab in the cluster with no placeholder to
 * inherit from, so it was added to that measurement rather than borrowed.)
 */
const NAMED_WHEN_ON: ReadonlySet<WorkspaceSection> = new Set<WorkspaceSection>(['comfy'])

/**
 * The top navigation: five segmented clusters —
 * [Split] · [Board · Remote storage · Graph] ·
 * [Document · Sheet · Presentation · Code] · [Trace · Forge · Folio · Flux] ·
 * [AI · ComfyUI · Queue].
 *
 * Split leads on its own because it is the odd one out: a LAYOUT that applies
 * on top of whatever else is selected, rather than a thing you select.
 *
 * Underneath, the three concepts stay separated (see src/types/workspace.ts):
 * the sections drive `viewMode`, Graph is a content VIEW, and Split is a
 * LAYOUT owned by `workspaceLayoutStore` — which is why Split and a section can
 * be active at the same time, and why Graph can occupy the second pane while an
 * editor holds the first.
 *
 * The last two clusters are the Creative and AI suites, in that order: the AI
 * one closes the bar because it is what you point at everything to its left
 * rather than another thing to open (see `SWITCHER_CLUSTERS`). Their
 * placeholders are disabled: the space they will take is spent now rather than
 * six times over as each ships, and they are the first thing to leave a narrow
 * bar — a tab you cannot click is the cheapest thing to drop — which is why a
 * cluster with nothing live in it hides on a container query.
 *
 * The AI cluster stopped being one of those in 21.3, and has now stopped
 * entirely: every tab in it is live. The AI panel points at a ComfyUI on the
 * user's own machine and runs catalogue actions on it; the ComfyUI section
 * beside it opens the graphs behind those actions, edits them and runs them
 * as they stand. Engine and editor, in that order, which is also the order
 * they shipped in.
 *
 * Those two moved into space the bar had already been measured with, which is
 * the placeholder model working as designed — neither spends a word on a
 * label. The clock that closes the cluster is the exception, and says so: the
 * generation queue is a third icon with no placeholder to inherit, so its
 * 33px was added to `topBarFit` rather than borrowed from something that had
 * gone. What it is for is that the jobs the two tabs beside it start outlive
 * the panels that started them — so what is running, with its progress, its
 * two clocks and the folder it lands in, gets a handle that does not require
 * reopening the surface it was launched from.
 */
export function SectionTabs() {
  const viewMode = useStore((s) => s.viewMode)
  const setViewMode = useStore((s) => s.setViewMode)
  const split = useWorkspaceLayoutStore((s) => s.split)
  const secondaryContent = useWorkspaceLayoutStore((s) => s.secondaryContent)
  const openSplit = useWorkspaceLayoutStore((s) => s.openSplit)
  const closeSplit = useWorkspaceLayoutStore((s) => s.closeSplit)
  const setSecondaryContent = useWorkspaceLayoutStore((s) => s.setSecondaryContent)
  const graphReturnMode = useWorkspaceLayoutStore((s) => s.graphReturnMode)
  const setGraphReturnMode = useWorkspaceLayoutStore((s) => s.setGraphReturnMode)
  const tier = useViewportTier()
  const t = useI18n()

  // remember the section the graph is layered over, so leaving Graph goes back
  useEffect(() => {
    if (viewMode !== 'graph') setGraphReturnMode(viewMode)
  }, [viewMode, setGraphReturnMode])

  // Presentation, Photo and ComfyUI are full-page sections without a split
  // layout — and below the Full tier nothing splits, because two panes at
  // 1100px leave roughly 290px each once the chrome is paid for, which is
  // under the width at which any editor is usable (12.0 §F3, settled in the
  // tier model). A node graph plus its inspector is the same argument again.
  const fitsSplit = splitAvailable(tier)
  const canSplit = fitsSplit && !FULL_PAGE.has(viewMode)
  const graphActive = split ? secondaryContent === 'graph' : viewMode === 'graph'

  const onToggleSplit = () => {
    if (split) {
      closeSplit()
    } else if (viewMode === 'graph') {
      // move the graph into the right pane, restore an editor/board on the left
      setViewMode(graphReturnMode)
      openSplit({ secondary: 'graph' })
    } else {
      // the Board pairs with a Graph; editor sections pair with the Board
      openSplit({ secondary: viewMode === 'board' ? 'graph' : 'board' })
    }
  }

  const onToggleGraph = () => {
    if (split) {
      setSecondaryContent(secondaryContent === 'graph' ? 'board' : 'graph')
    } else {
      // already there: like every other section, pressing it again changes
      // nothing. It used to go back to the board, which nobody had asked for
      setViewMode('graph')
    }
  }

  return (
    <div
      className="flex items-center gap-2"
      role="group"
      aria-label={t.topbar.viewModeGroup}
    >
      <Cluster>
        <SwitcherTab
          icon={<IcSplit size={13} />}
          label={t.modes.split}
          labelled={false}
          active={split}
          disabled={!canSplit}
          onClick={onToggleSplit}
          ariaLabel={t.topbar.viewSuffix(t.modes.split)}
          title={
            !fitsSplit
              ? t.topbar.splitTooNarrow
              : !canSplit
                ? t.topbar.splitUnavailable
                : split
                  ? t.topbar.splitClose
                  : t.topbar.splitOpen
          }
        />
      </Cluster>

      <Cluster>
        <SectionTab section="board" active={viewMode === 'board'} onSelect={setViewMode} />
        <StorageTab />
        <SwitcherTab
          icon={<IcGraph size={13} />}
          label={t.modes.graph}
          active={graphActive}
          onClick={onToggleGraph}
          ariaLabel={t.topbar.viewSuffix(t.modes.graph)}
          title={
            graphActive && split
              ? t.topbar.graphCloseInPane
              : split
                ? t.topbar.graphOpenInPane
                : t.topbar.graphOpen
          }
        />
      </Cluster>

      {SWITCHER_CLUSTERS.map((items, i) => (
        // a cluster with nothing clickable in it goes away whole at the same
        // width its members would have gone one by one
        <Cluster key={i} planned={items.every(isPlanned)}>
          {items.map((item) => {
            if (item.kind === 'ai') return <AiTab key="ai" />
            if (item.kind === 'ai-queue') return <AiQueueTab key="ai-queue" />
            if (item.kind === 'planned') {
              return <CreativeTab key={item.planned.id} meta={item.planned} />
            }
            return (
              <SectionTab
                key={item.section}
                section={item.section}
                active={viewMode === sectionToViewMode(item.section)}
                onSelect={setViewMode}
              />
            )
          })}
        </Cluster>
      ))}
    </div>
  )
}

const isPlanned = (item: SwitcherItem) => item.kind === 'planned'

/** Sections that own the whole area, so Split has nothing to offer them. */
const FULL_PAGE: ReadonlySet<ViewMode> = new Set<ViewMode>([
  'presentation',
  'photo',
  'comfy',
  'creative',
  'storage',
])

/** `planned`: the creative tools', there from a 1280 window up. Below, the bar has no room for three more. */
function Cluster({ children, planned }: { children: React.ReactNode; planned?: boolean }) {
  return (
    <div
      className={`rounded-full bg-panel2 p-[3px] ${
        planned ? 'hidden @min-[62.5rem]:flex' : 'flex'
      }`}
    >
      {children}
    </div>
  )
}

/** The sections that are one kind of document, and its colour (37.14). */
const SECTION_KIND: Partial<Record<WorkspaceSection, SectionKind>> = {
  document: 'doc',
  spreadsheet: 'sheet',
  presentation: 'present',
  code: 'code',
}

function SectionTab({
  section,
  active,
  onSelect,
}: {
  section: WorkspaceSection
  active: boolean
  onSelect: (mode: ViewMode) => void
}) {
  const t = useI18n()
  const mode = sectionToViewMode(section)
  const label = t.modes[mode]
  return (
    <SwitcherTab
      icon={SECTION_ICONS[section]}
      label={label}
      labelled={NAMED_WHEN_ON.has(section) ? 'active' : true}
      active={active}
      kind={SECTION_KIND[section]}
      onClick={() => onSelect(mode)}
      ariaLabel={t.topbar.sectionAria(label)}
      // a tool's name, and what it is for: "Calc" alone is a word to learn.
      // ComfyUI has a sentence of its own: the tab was disabled for a phase,
      // and a returning user needs to be told it is not that any more.
      title={section === 'comfy' ? t.topbar.comfySection : t.topbar.sectionTitle(label, t.topbar.domain[mode])}
    />
  )
}

/**
 * Remote storage: the project's files, models and transfers on the
 * deployment's bucket — phase 27's object storage, with the workspace 39.2
 * built for it.
 *
 * Between Board and Graph because, like them, it shows the project as a whole
 * rather than one document in it. It arrived in 39.1 as a placeholder in the
 * space it keeps, so the bar was measured once, for the swap with Photo. Icon
 * only, as the frame draws it — the switcher's labels are a budget it would
 * have to borrow from — and filled with the tool-active blue while it is the
 * view shown, as the storage frames' header has it.
 */
function StorageTab() {
  const t = useI18n()
  const viewMode = useStore((s) => s.viewMode)
  const setViewMode = useStore((s) => s.setViewMode)
  const label = t.modes.storage
  return (
    <SwitcherTab
      icon={<IcCloud size={13} />}
      label={label}
      labelled={false}
      active={viewMode === 'storage'}
      kind="storage"
      onClick={() => setViewMode('storage')}
      ariaLabel={t.topbar.sectionAria(label)}
      title={t.topbar.storageTitle}
    />
  )
}

/**
 * A tab for a creative environment.
 *
 * Since phase 25 it renders entirely from the mode registry: the icon comes
 * from the creative icon registry by id, the phase from the environment list,
 * and whether it can be entered from the environment's own `available()`. It
 * used to be three files that had to agree — a `PlannedSurface` union here, an
 * icon map above, and a phase number written beside it — with nothing making
 * them.
 *
 * Forge, Folio and Flux answer `planned`: their tabs are disabled and name the
 * phase that builds them rather than saying "coming soon", which would be true
 * of anything. Trace answers `ok` since its release (36.16), and this tab
 * started working with no edit here — except for what it says when the answer
 * is a refusal of another kind: a released environment this browser cannot run,
 * or this window is too narrow for, says that, never a phase.
 *
 * It says its name as every section does: a new user looks for "Trace", not for
 * the glyph that stands for it.
 */
function CreativeTab({ meta }: { meta: PlannedMeta }) {
  const t = useI18n()
  const enterCreativeMode = useStore((s) => s.enterCreativeMode)
  const viewMode = useStore((s) => s.viewMode)
  const activeCreativeModeId = useStore((s) => s.activeCreativeModeId)
  const label = t.modes[meta.id]
  const definition = creativeModes.get(meta.id)
  const env = creativeEnvironment(meta.id)
  const availability = definition?.available() ?? { ok: false as const }
  const iconId = env?.iconId ?? 'tool.select'
  const active = viewMode === 'creative' && activeCreativeModeId === meta.id
  // what keeps a built environment shut here; null when the answer is a phase
  const refusal =
    availability.ok || !('reason' in availability) || availability.reason === 'planned'
      ? null
      : availability.reason === 'viewport'
        ? t.topbar.needsWidth(label, availability.minWidth)
        : t.topbar.needsCapability(label, availability.missing.map((r) => REQUIREMENT_NAMES[r]).join(', '))
  return (
    <SwitcherTab
      icon={<CreativeIcon id={iconId} size={13} />}
      label={label}
      labelled={availability.ok ? true : 'active'}
      hideWhenTight={!availability.ok}
      active={active}
      disabled={!availability.ok}
      onClick={() => active || enterCreativeMode(meta.id)}
      // an environment that can be entered is named as any section is (26.14): it
      // used to be announced as "planned, not available yet" whatever it answered
      ariaLabel={availability.ok ? t.topbar.sectionAria(label) : (refusal ?? t.topbar.plannedAria(label))}
      title={
        availability.ok
          ? t.topbar.sectionTitle(label, t.topbar.domain[meta.id])
          : (refusal ?? t.topbar.plannedTitle(label, t.topbar.domain[meta.id], meta.phase))
      }
    />
  )
}

/** The web platform's own names for what an environment requires: not prose, the same in every locale. */
const REQUIREMENT_NAMES: Record<CreativeRuntimeRequirement, string> = {
  webgl2: 'WebGL2',
  webgpu: 'WebGPU',
  'offscreen-canvas': 'OffscreenCanvas',
  wasm: 'WebAssembly',
}
