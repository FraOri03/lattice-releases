import { useEffect, useRef, useState } from 'react'
import { IcChevronDown } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { useUiStore } from '@/store/useUiStore'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { CreativeIcon, registerCreativeIcon, type CreativeIconComponent } from '@/lib/creative/tools/icons'
import { IcLatticeAi } from '@/components/IconsWorkbench'
import { IcAiWorkflowPresets } from '@/components/lattice-glyphs/ai'
import { IcCommonFileExport } from '@/components/lattice-glyphs/common'
import { IcPanelsPanelProperties } from '@/components/lattice-glyphs/panels'
import { creativeText } from '@/lib/creative/tools/terminology'
import { presetsFor, type WorkspaceBarSpec, type WorkspaceState } from '@/lib/creative/shell/workspaces'
import { availableWorkModes, WORK_MODE_HINT_KEYS, WORK_MODE_LABEL_KEYS, type WorkMode } from '@/lib/creative/shell/workMode'
import { announce } from '@/lib/a11y/announcer'
import { BAR_CONTROL, BAR_CONTROL_CURRENT, BAR_CONTROL_SELECTED, BAR_ICON, BAR_ICON_CURRENT, NARROW_HIDES } from './barControls'
import { PanelCatalogue } from './CreativePanels'
import { ShortcutReference } from './ShortcutReference'
import { WorkModeCluster } from './WorkModeCluster'
import { WorkspaceSwitcher } from './WorkspaceDialogs'

/**
 * The bar's four glyphs, registered where the bar is: the registry in `icons.tsx` is in the first load, which
 * none of these is needed by, and the bar that draws them is in the shell's chunk.
 */
for (const [id, component] of Object.entries({ 'ui.workspace': IcAiWorkflowPresets, 'ui.panels': IcPanelsPanelProperties, 'ui.ai': IcLatticeAi, 'ui.export': IcCommonFileExport })) {
  registerCreativeIcon(id, component as CreativeIconComponent)
}

/**
 * The workspace bar (the frames' "Workspace switcher"): the environment's mark
 * and name, one tab for each of its workspaces, the menu that saves and manages
 * workspaces of your own, and — at the far end — the panels, the AI and the
 * export.
 *
 * It is what an environment gets by registering a `WorkspaceBarSpec` with its
 * workspaces (`registerModePresets`), and it replaces the Core's own bar for
 * that environment: the tabs are how a person moves between what the
 * environment is for — developing a photograph, painting, compositing — so
 * they are in front, not behind a menu.
 *
 * ## What is not in the frames, and is here
 *
 * The work-mode cluster (Edit · Review · Present). A viewer is in Review
 * whatever they pick and gets back to Edit from here, so removing it would
 * remove the only way to leave Review; it sits beside Panels, out of the way.
 */
export function WorkspaceBar({
  modeId,
  spec,
  workspace,
  dirty,
  workMode,
  canWrite,
  ownsControls,
  onlyWorkspaces = false,
  shortcutsOpen,
  openPanelIds,
  onShortcuts,
  onWorkMode,
  onWorkspace,
  onOpenPanel,
  onExport,
  onSaveWorkspace,
  onManageWorkspaces,
  onResetWorkspace,
}: {
  modeId: string
  spec: WorkspaceBarSpec
  workspace: WorkspaceState
  dirty: boolean
  workMode: WorkMode
  canWrite: boolean
  ownsControls: boolean
  /** Nothing is open: the tabs, which lead to workspaces that start differently, and nothing that needs a document. */
  onlyWorkspaces?: boolean
  shortcutsOpen: boolean
  openPanelIds: readonly string[]
  onShortcuts: () => void
  onWorkMode: (mode: WorkMode) => void
  onWorkspace: (id: string) => void
  onOpenPanel: (panelId: string) => void
  onExport: () => void
  onSaveWorkspace: () => void
  onManageWorkspaces: (on?: { id: string; action: 'rename' | 'delete' }) => void
  onResetWorkspace: () => void
}) {
  const t = useI18n()
  const [catalogueOpen, setCatalogueOpen] = useState(false)
  const tabsRef = useRef<HTMLDivElement>(null)
  // where the tabs scroll, the one now in force is kept in view — also when it was chosen from a menu or by a request
  useEffect(() => {
    tabsRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [workspace.activeId])
  const setAiPanelOpen = useUiStore((s) => s.setAiPanelOpen)
  const definition = creativeModes.get(modeId)
  const name = definition ? creativeText(t, definition.labelKey) : modeId
  // an environment whose workspaces are a menu (Trace's) has the work modes for tabs, and no cluster at the far end
  const controls = !ownsControls && !onlyWorkspaces
  const modeTabs = spec.tabs === 'work-modes'
  // where the words do not fit, the other tabs are their icons: every workspace stays in sight, none cut in half
  const narrowTabs = presetsFor(modeId).length > 5 ? '@max-[1160px]:sr-only' : '@max-[1000px]:sr-only'

  return (
    <div className="@container relative flex h-11 flex-none items-center gap-1.5 bg-panel p-1.5">
      {/* the mark is drawn in the environment's colour through `currentColor` */}
      {definition && (
        <span className="flex size-6 flex-none items-center justify-center" style={{ color: spec.brandMark }}>
          <CreativeIcon id={definition.iconId} size={24} />
        </span>
      )}
      <span className="text-[12px] leading-[18px] font-semibold" style={{ color: spec.brandInk }}>
        {name}
      </span>
      <span aria-hidden className="h-px w-3 flex-none" />

      {modeTabs ? (
        <>
          <WorkspaceSwitcher
            variant="tab"
            modeId={modeId}
            state={workspace}
            dirty={dirty}
            onSelect={onWorkspace}
            onSave={onSaveWorkspace}
            allowSave={!ownsControls}
            onManage={onManageWorkspaces}
            onReset={onResetWorkspace}
          />
          <div role="group" aria-label={t.creative.workMode.label} className="scroll-edges flex min-w-0 items-center gap-1.5 overflow-x-auto">
            {availableWorkModes({ canWrite }).map((candidate) => {
              const label = creativeText(t, WORK_MODE_LABEL_KEYS[candidate])
              const current = candidate === workMode
              const icon = spec.modeIcons?.[candidate]
              return (
                <button
                  key={candidate}
                  type="button"
                  aria-pressed={current}
                  title={creativeText(t, WORK_MODE_HINT_KEYS[candidate])}
                  onClick={() => {
                    if (current) return
                    onWorkMode(candidate)
                    announce(t.creative.workMode.changed(label))
                  }}
                  className={`${BAR_CONTROL} ${current ? BAR_CONTROL_SELECTED : ''}`}
                >
                  {icon && <CreativeIcon id={icon} size={16} className={current ? BAR_ICON_CURRENT : BAR_ICON} />}
                  {label}
                </button>
              )
            })}
          </div>
        </>
      ) : (
        <div ref={tabsRef} role="group" aria-label={t.creative.bar.workspaces} className="scroll-edges flex min-w-0 items-center gap-1.5 overflow-x-auto @max-[1240px]:gap-0.5">
          {presetsFor(modeId).map((preset) => {
            const current = workspace.activeId === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={current}
                title={creativeText(t, preset.labelKey)}
                onClick={() => onWorkspace(preset.id)}
                className={`${BAR_CONTROL} ${current ? BAR_CONTROL_CURRENT : ''}`}
              >
                {preset.iconId && <CreativeIcon id={preset.iconId} size={16} className={current ? BAR_ICON_CURRENT : BAR_ICON} />}
                <span className={preset.iconId && !current ? narrowTabs : ''}>{creativeText(t, preset.labelKey)}</span>
              </button>
            )
          })}
        </div>
      )}

      {!onlyWorkspaces && (
        <WorkspaceSwitcher
          variant="entry"
          modeId={modeId}
          state={workspace}
          dirty={dirty}
          onSelect={onWorkspace}
          onSave={onSaveWorkspace}
          allowSave={!ownsControls}
          onManage={onManageWorkspaces}
          onReset={onResetWorkspace}
        />
      )}

      <span className="min-w-1 flex-1" aria-hidden />

      {!modeTabs && !onlyWorkspaces && <WorkModeCluster mode={workMode} ctx={{ canWrite }} onChange={onWorkMode} />}

      {controls && (
        <button
          type="button"
          aria-expanded={catalogueOpen}
          aria-haspopup="true"
          title={t.creative.panel.addPanel}
          onClick={() => setCatalogueOpen((open) => !open)}
          className={BAR_CONTROL}
        >
          <CreativeIcon id="ui.panels" size={16} className={BAR_ICON} />
          <span className={NARROW_HIDES}>{t.creative.bar.panels}</span>
          <IcChevronDown size={12} className={BAR_ICON} aria-hidden />
        </button>
      )}
      {!onlyWorkspaces && (
        <button type="button" title={t.creative.bar.ai} onClick={() => setAiPanelOpen(true)} className={BAR_CONTROL}>
          <CreativeIcon id="ui.ai" size={16} className={BAR_ICON} />
          <span className={NARROW_HIDES}>{t.creative.bar.ai}</span>
        </button>
      )}
      {controls && (
        <button type="button" title={t.creative.bar.export} onClick={onExport} className={BAR_CONTROL}>
          <CreativeIcon id="ui.export" size={16} className={BAR_ICON} />
          <span className={NARROW_HIDES}>{t.creative.bar.export}</span>
        </button>
      )}

      {/* the layout has drifted from the workspace it was loaded from: a dot at the end, as the frames keep one */}
      {dirty && !onlyWorkspaces && <span role="img" aria-label={t.creative.bar.unsaved} title={t.creative.bar.unsaved} className="mx-1 h-1.5 w-1.5 flex-none rounded-full bg-accent" />}

      {controls && shortcutsOpen && <ShortcutReference modeId={modeId} onClose={onShortcuts} />}
      {controls && catalogueOpen && (
        <div className="absolute top-full right-2 z-30 mt-1 w-56 rounded-lg border border-bord bg-panel p-1 shadow-xl">
          <PanelCatalogue
            modeId={modeId}
            openIds={openPanelIds}
            onOpen={(panelId) => {
              onOpenPanel(panelId)
              setCatalogueOpen(false)
            }}
          />
        </div>
      )}
    </div>
  )
}
