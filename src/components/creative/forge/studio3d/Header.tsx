import type { SnapBase, SnapTarget } from '@/lib/studio3d/editor'
import { useRef, useState, type ReactNode } from 'react'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { update, type Overlays, type Pivot, type Shading } from '@/lib/studio3d/editor'
import { displayCombo, shortcutOf } from '@/lib/studio3d/keymap'
import type { SelectMode } from '@/lib/studio3d/mesh/selection'
import { useStudio, useStudioShallow } from './context'
import { addMenu, editMenu, fileMenu, meshMenu, objectMenu, selectMenu, viewMenu } from './menus'
import type { StudioApi } from './context'
import type { SaveStatus } from './useScene'
import { useEditorWords } from './materials/editorWords'

/**
 * The viewport's header: the mode, the menus (File, Edit, View, Select, Add,
 * Object or Mesh), and on the right how the viewport looks — pivot,
 * orientation, snapping, proportional editing, overlays, X-ray and shading —
 * then history and search. Every control says its key in its tooltip.
 */

const BUTTON = 'flex h-7 flex-none items-center gap-1.5 rounded-md px-2 text-xs text-ink hover:bg-panel2 aria-expanded:bg-panel2 disabled:opacity-40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const ICON_BUTTON = 'grid h-7 w-7 flex-none place-items-center rounded-md text-muted hover:bg-panel2 hover:text-ink aria-pressed:bg-accent/15 aria-pressed:text-accent aria-expanded:bg-panel2 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function tip(api: StudioApi, operator: string, text?: string): string {
  const combo = shortcutOf(operator, api.store.getState().mode)
  const label = text ?? api.words.ops[operator] ?? operator
  return combo ? `${label} (${displayCombo(combo)})` : label
}

function HeaderMenu({ label, build }: { label: string; build(api: StudioApi): MenuEntry[] }) {
  const api = useStudio()
  const menu = useMenu()
  return (
    <>
      <button type="button" className={BUTTON} {...menuTriggerProps(menu)}>
        {label}
      </button>
      {menu.open && <ContextMenu menu={menu} label={label} entries={build(api)} />}
    </>
  )
}

/** An icon button that opens a list to choose from (pivot, orientation). */
function ChoiceMenu({ icon, label, entries }: { icon: string; label: string; entries: MenuEntry[] }) {
  const menu = useMenu()
  return (
    <>
      <button type="button" className={ICON_BUTTON} aria-label={label} title={label} {...menuTriggerProps(menu)}>
        <CreativeIcon id={icon} size={15} />
      </button>
      {menu.open && <ContextMenu menu={menu} label={label} entries={entries} />}
    </>
  )
}

function Popover({ icon, label, children, pressed }: { icon: string; label: string; children: ReactNode; pressed?: boolean }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={ICON_BUTTON}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-pressed={pressed}
        onClick={() => setOpen(!open)}
      >
        <CreativeIcon id={icon} size={15} />
      </button>
      <AnchoredPopover anchorRef={anchor} open={open} onClose={() => setOpen(false)} label={label} role="dialog" className="w-64 rounded-lg border border-bord bg-panel p-2 text-xs shadow-xl">
        <div className="mb-1 px-1 text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</div>
        {children}
      </AnchoredPopover>
    </>
  )
}

function Check({ label, checked, onChange, disabled, hint }: { label: string; checked: boolean; onChange(next: boolean): void; disabled?: boolean; hint?: string }) {
  return (
    <label className={`flex items-center gap-2 rounded px-1 py-1 ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-panel2'}`} title={hint}>
      <input type="checkbox" className="accent-[var(--accent)]" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

export function Header({ status }: { status: SaveStatus }) {
  const api = useStudio()
  const { words, store } = api
  const materialWords = useEditorWords()
  const s = useStudioShallow((state) => ({
    mode: state.mode,
    selectMode: state.edit?.selectMode ?? null,
    pivot: state.pivot,
    orientation: state.orientation,
    snap: state.snap,
    snapIncrement: state.snapIncrement,
    snapTo: state.snapTo,
    snapBase: state.snapBase,
    snapAlign: state.snapAlign,
    proportional: state.proportional,
    proportionalSize: state.proportionalSize,
    overlays: state.overlays,
    xray: state.xray,
    shading: state.shading,
    sceneLights: state.sceneLights,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    readOnly: state.readOnly,
    activeIsMesh: !!state.selection.active && state.doc.objects[state.selection.active]?.type === 'mesh',
  }))
  const modeMenu = useMenu()
  const setOverlay = (key: keyof Overlays, value: boolean) => update(store, { overlays: { ...store.getState().overlays, [key]: value } })
  const radio = <T extends string>(values: T[], current: T, labelOf: (value: T) => string, set: (value: T) => void): MenuEntry[] =>
    values.map((value) => ({ id: value, label: labelOf(value), checked: value === current, onSelect: () => set(value) }))

  const shadings: { id: Shading | 'rendered'; icon: string }[] = [
    { id: 'wireframe', icon: 'studio3d.wireframe' },
    { id: 'solid', icon: 'studio3d.solid' },
    { id: 'material', icon: 'studio3d.material' },
    { id: 'rendered', icon: 'studio3d.rendered' },
  ]

  return (
    <header aria-label={words.header} className="flex h-10 flex-none items-center gap-0.5 overflow-x-auto overflow-y-hidden border-b border-bord bg-panel px-2">
      <button type="button" className={`${BUTTON} border border-bord`} {...menuTriggerProps(modeMenu)} aria-label={`${words.menus.mode}: ${s.mode === 'edit' ? words.modes.edit : words.modes.object}`}>
        <CreativeIcon id={s.mode === 'edit' ? 'studio3d.editMode' : 'studio3d.objectMode'} size={14} />
        <span>{s.mode === 'edit' ? words.modes.edit : words.modes.object}</span>
        <CreativeIcon id="studio3d.collapse" size={11} />
      </button>
      {modeMenu.open && (
        <ContextMenu
          menu={modeMenu}
          label={words.menus.mode}
          entries={[
            { id: 'object', label: words.modes.object, checked: s.mode === 'object', shortcut: displayCombo('Tab'), onSelect: () => api.run('mode.object') },
            { id: 'edit', label: words.modes.edit, checked: s.mode === 'edit', shortcut: displayCombo('Tab'), disabled: s.readOnly || (!s.activeIsMesh && s.mode !== 'edit'), disabledReason: s.readOnly ? words.reasons.readOnly : words.notices.needMesh, onSelect: () => api.run('mode.edit') },
          ]}
        />
      )}
      <div className="mx-1 h-5 w-px flex-none bg-bord" />
      <HeaderMenu label={words.menus.file} build={fileMenu} />
      <HeaderMenu label={words.menus.edit} build={editMenu} />
      <HeaderMenu label={words.menus.view} build={viewMenu} />
      <HeaderMenu label={words.menus.select} build={selectMenu} />
      <HeaderMenu label={words.menus.add} build={addMenu} />
      {s.mode === 'edit' ? <HeaderMenu label={words.menus.mesh} build={meshMenu} /> : <HeaderMenu label={words.menus.object} build={objectMenu} />}
      <div className="mx-1 h-5 w-px flex-none bg-bord" />
      <button type="button" className={BUTTON} title={materialWords.openEditor} onClick={() => api.openMaterials()}>
        <CreativeIcon id="studio3d.mat.materials" size={14} />
        <span>{materialWords.title}</span>
      </button>

      {s.mode === 'edit' && s.selectMode && (
        <div role="group" aria-label={words.ops['mode.vert']} className="ml-2 flex flex-none items-center rounded-md border border-bord">
          {(['vert', 'edge', 'face'] as SelectMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={s.selectMode === mode}
              aria-label={words.selectModes[mode]}
              title={tip(api, `mode.${mode}`, words.selectModes[mode])}
              className={ICON_BUTTON}
              onClick={() => api.run(`mode.${mode}`)}
            >
              <CreativeIcon id={`studio3d.${mode}`} size={15} />
            </button>
          ))}
        </div>
      )}

      <div className="min-w-4 flex-1" />

      <ChoiceMenu
        icon="studio3d.pivot"
        label={`${words.pivot.title}: ${words.pivot[s.pivot]}`}
        entries={radio<Pivot>(['median', 'active', 'individual', 'cursor'], s.pivot, (v) => words.pivot[v], (v) => update(store, { pivot: v }))}
      />
      <ChoiceMenu
        icon="studio3d.orientation"
        label={`${words.orientation.title}: ${words.orientation[s.orientation]}`}
        entries={radio(['global', 'local'] as const, s.orientation, (v) => words.orientation[v], (v) => update(store, { orientation: v }))}
      />
      <button type="button" className={ICON_BUTTON} aria-pressed={s.snap} aria-label={words.snap.title} title={words.snap.title} onClick={() => update(store, { snap: !s.snap })}>
        <CreativeIcon id="studio3d.snap" size={15} />
      </button>
      <ChoiceMenu
        icon="studio3d.vert"
        label={`${words.snap.to}: ${words.snap.targets[s.snapTo]}`}
        entries={[
          ...radio(['increment', 'vertex', 'edge', 'edgeMid', 'face'] as SnapTarget[], s.snapTo, (v) => words.snap.targets[v], (v) => update(store, { snapTo: v })),
          { id: 'sep-base', separator: true },
          ...radio(['closest', 'center', 'active'] as SnapBase[], s.snapBase, (v) => words.snap.bases[v], (v) => update(store, { snapBase: v })),
          { id: 'sep-align', separator: true },
          { id: 'align', label: words.snap.align, checked: s.snapAlign, onSelect: () => update(store, { snapAlign: !s.snapAlign }) },
        ]}
      />
      <ChoiceMenu
        icon="studio3d.grid"
        label={`${words.snap.increment}: ${s.snapIncrement}`}
        entries={radio(['0.01', '0.05', '0.1', '0.25', '0.5', '1'], String(s.snapIncrement), (v) => v, (v) => update(store, { snapIncrement: Number(v) }))}
      />
      {s.mode === 'edit' && (
        <button type="button" className={ICON_BUTTON} aria-pressed={s.proportional} aria-label={words.proportional.title} title={tip(api, 'view.proportional', words.proportional.title)} onClick={() => api.run('view.proportional')}>
          <CreativeIcon id="studio3d.proportional" size={15} />
        </button>
      )}
      {s.mode === 'edit' && s.proportional && (
        <ChoiceMenu
          icon="studio3d.pivot"
          label={`${words.proportional.size}: ${s.proportionalSize}`}
          entries={radio(['0.25', '0.5', '1', '2', '4', '8'], String(s.proportionalSize), (v) => v, (v) => update(store, { proportionalSize: Number(v) }))}
        />
      )}

      <div className="mx-1 h-5 w-px flex-none bg-bord" />

      <Popover icon="studio3d.overlays" label={words.overlays.title}>
        {(Object.keys(words.overlays) as (keyof typeof words.overlays)[])
          .filter((key): key is keyof Overlays => key !== 'title')
          .map((key) => (
            <Check key={key} label={words.overlays[key]} checked={s.overlays[key]} onChange={(value) => setOverlay(key, value)} />
          ))}
      </Popover>
      <button type="button" className={ICON_BUTTON} aria-pressed={s.xray} aria-label={words.shading.xray} title={tip(api, 'view.xray', words.shading.xray)} onClick={() => api.run('view.xray')}>
        <CreativeIcon id="studio3d.xray" size={15} />
      </button>
      <div role="radiogroup" aria-label={words.shading.title} className="ml-1 flex flex-none items-center rounded-md border border-bord">
        {shadings.map(({ id, icon }) => {
          const rendered = id === 'rendered'
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={!rendered && s.shading === id}
              aria-label={words.shading[id]}
              title={rendered ? `${words.shading.rendered} — ${words.renderSoon}` : `${words.shading[id]} (${displayCombo('Z')})`}
              disabled={rendered}
              className={`${ICON_BUTTON} aria-checked:bg-accent/15 aria-checked:text-accent`}
              onClick={() => !rendered && update(store, { shading: id as Shading })}
            >
              <CreativeIcon id={icon} size={15} />
            </button>
          )
        })}
      </div>
      <Popover icon="studio3d.collapse" label={words.shading.title}>
        <Check label={words.shading.sceneLights} checked={s.sceneLights} onChange={(value) => update(store, { sceneLights: value })} disabled={s.shading !== 'material'} hint={words.material.previewHint} />
        <Check label={words.shading.xray} checked={s.xray} onChange={(value) => update(store, { xray: value })} />
      </Popover>

      <div className="mx-1 h-5 w-px flex-none bg-bord" />

      <button type="button" className={ICON_BUTTON} disabled={!s.canUndo || s.readOnly} aria-label={words.ops['edit.undo']} title={tip(api, 'edit.undo')} onClick={() => api.run('edit.undo')}>
        <CreativeIcon id="studio3d.undo" size={14} />
      </button>
      <button type="button" className={ICON_BUTTON} disabled={!s.canRedo || s.readOnly} aria-label={words.ops['edit.redo']} title={tip(api, 'edit.redo')} onClick={() => api.run('edit.redo')}>
        <CreativeIcon id="studio3d.redo" size={14} />
      </button>
      <button type="button" className={ICON_BUTTON} aria-label={words.ops['edit.search']} title={tip(api, 'edit.search')} onClick={() => api.run('edit.search')}>
        <CreativeIcon id="studio3d.search" size={14} />
      </button>
      <span role="status" className={`ml-1 flex-none text-[11px] whitespace-nowrap ${status === 'failed' ? 'text-danger' : 'text-muted'}`}>
        {s.readOnly ? words.readOnly : status === 'saving' ? words.saving : status === 'failed' ? words.saveFailed : words.saved}
      </span>
    </header>
  )
}
