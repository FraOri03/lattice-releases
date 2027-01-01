import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IcChevronDown, IcX } from '@/components/Icons'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { useI18n, type Catalog } from '@/lib/i18n'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { BAR_CONTROL, BAR_CONTROL_CURRENT, BAR_ICON, BAR_ICON_CURRENT, NARROW_HIDES } from './barControls'
import { creativeText } from '@/lib/creative/tools/terminology'
import {
  nextWorkspaceName,
  presetById,
  presetsFor,
  savedNamed,
  workspaceNameProblem,
  type WorkspaceNameProblem,
  type WorkspaceState,
} from '@/lib/creative/shell/workspaces'

/**
 * Saved workspaces, as Illustrator keeps them (36.19): *Save workspace…* asks
 * for a name, *Manage workspaces…* renames and deletes, and the switcher lists
 * the saved ones under the presets, each with its own Rename and Delete. The
 * presets are the environment's and stay as they are; Reset brings one back.
 */

const BUTTON =
  'cursor-pointer rounded-md border border-bord bg-panel px-2 py-1 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const PRIMARY = `${BUTTON} border-accent/60 bg-accent/15 font-semibold`
const FIELD =
  'h-7 w-full min-w-0 rounded border border-bord bg-panel px-2 text-[12px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

/** The presets' names as the reader sees them: a saved workspace may not take one. */
export function presetNames(t: Catalog, modeId: string): string[] {
  return presetsFor(modeId).map((p) => creativeText(t, p.labelKey))
}

/** A workspace's name as shown: a preset's in the reader's language, a saved one's own. */
export function workspaceName(t: Catalog, state: WorkspaceState, id: string, modeId: string): string {
  const saved = state.custom.find((w) => w.id === id)
  if (saved) return saved.name ?? saved.id
  const preset = presetById(id, modeId)
  return preset ? creativeText(t, preset.labelKey) : id
}

function problemText(t: Catalog, problem: WorkspaceNameProblem): string {
  const w = t.creative.workspace
  return problem === 'empty' ? w.nameEmpty : problem === 'preset' ? w.namePreset : w.nameTaken
}

/** A small modal over the page: focus kept inside, Escape and a press outside close it. */
function ShellDialog({ title, onClose, children, initial }: { title: string; onClose: () => void; children: ReactNode; initial?: React.RefObject<HTMLElement | null> }) {
  const t = useI18n()
  const titleId = useId()
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface, initial })
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-[22rem] max-w-full flex-col gap-3 rounded-lg border border-bord bg-panel p-3 shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <header className="flex items-center gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">
            {title}
          </h2>
          <button type="button" className="cursor-pointer rounded p-1 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" aria-label={t.creative.workspace.close} onClick={onClose}>
            <IcX size={13} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** *Save workspace…*: the name, the next free one offered and selected. */
export function SaveWorkspaceDialog({ modeId, state, onSave, onClose }: { modeId: string; state: WorkspaceState; onSave: (name: string) => void; onClose: () => void }) {
  const t = useI18n()
  const w = t.creative.workspace
  const fieldId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(() => nextWorkspaceName(state, w.nextName))
  const problem = workspaceNameProblem(state, name, presetNames(t, modeId))
  // a taken name is not refused: saving replaces that workspace, and the button says so
  const replacing = problem === 'taken' ? savedNamed(state, name) : undefined
  const blocked = problem === 'empty' || problem === 'preset'
  const save = () => {
    if (blocked) return
    onSave(name.trim())
  }
  return (
    <ShellDialog title={w.saveTitle} onClose={onClose} initial={field}>
      <p className="text-[11px] leading-snug text-muted">{w.saveHint}</p>
      <div className="flex flex-col gap-1">
        <label htmlFor={fieldId} className="text-[11px] text-muted">
          {w.nameLabel}
        </label>
        <input
          ref={field}
          id={fieldId}
          type="text"
          className={FIELD}
          value={name}
          aria-invalid={blocked || undefined}
          aria-describedby={`${fieldId}-said`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              save()
            }
          }}
        />
        <p id={`${fieldId}-said`} role="status" className={`min-h-[1rem] text-[11px] ${blocked ? 'text-danger' : 'text-muted'}`}>
          {blocked ? problemText(t, problem!) : replacing ? w.replaces(replacing.name ?? replacing.id) : ''}
        </p>
      </div>
      <footer className="flex justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onClose}>
          {w.cancel}
        </button>
        <button type="button" className={PRIMARY} disabled={blocked} onClick={save}>
          {replacing ? w.replace : w.saveButton}
        </button>
      </footer>
    </ShellDialog>
  )
}

/** *Manage workspaces…*: each saved one renamed in place, or deleted after a second press. */
export function ManageWorkspacesDialog({
  modeId,
  state,
  focusId,
  confirmId,
  onRename,
  onDelete,
  onClose,
}: {
  modeId: string
  state: WorkspaceState
  /** The saved workspace whose name field starts focused (Rename from its menu). */
  focusId?: string | null
  /** The saved workspace whose deletion starts asked (Delete from its menu). */
  confirmId?: string | null
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  const t = useI18n()
  const w = t.creative.workspace
  const [asking, setAsking] = useState<string | null>(confirmId ?? null)
  const first = useRef<HTMLInputElement>(null)
  return (
    <ShellDialog title={w.manageTitle} onClose={onClose} initial={first}>
      <section aria-label={w.savedList} className="flex flex-col gap-1.5">
        <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{w.savedList}</h3>
        {state.custom.length ? (
          <ul className="flex flex-col gap-1.5">
            {state.custom.map((saved) => (
              <ManagedRow
                key={saved.id}
                modeId={modeId}
                state={state}
                id={saved.id}
                name={saved.name ?? saved.id}
                fieldRef={saved.id === (focusId ?? confirmId ?? state.custom[0].id) ? first : undefined}
                asking={asking === saved.id}
                onAsk={() => setAsking(saved.id)}
                onCancel={() => setAsking(null)}
                onRename={(name) => onRename(saved.id, name)}
                onDelete={() => {
                  setAsking(null)
                  onDelete(saved.id)
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="text-[11px] text-muted">{w.noneSaved}</p>
        )}
      </section>
      <section aria-label={w.presets} className="flex flex-col gap-1">
        <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{w.presets}</h3>
        <p className="text-[11px] text-ink">{presetNames(t, modeId).join(' · ')}</p>
        <p className="text-[10px] leading-snug text-muted">{w.presetsFixed}</p>
      </section>
      <footer className="flex justify-end">
        <button type="button" className={BUTTON} onClick={onClose}>
          {w.close}
        </button>
      </footer>
    </ShellDialog>
  )
}

function ManagedRow({
  modeId,
  state,
  id,
  name,
  fieldRef,
  asking,
  onAsk,
  onCancel,
  onRename,
  onDelete,
}: {
  modeId: string
  state: WorkspaceState
  id: string
  name: string
  fieldRef?: React.RefObject<HTMLInputElement | null>
  asking: boolean
  onAsk: () => void
  onCancel: () => void
  onRename: (name: string) => void
  onDelete: () => void
}) {
  const t = useI18n()
  const w = t.creative.workspace
  const [draft, setDraft] = useState<string | null>(null)
  const [problem, setProblem] = useState<WorkspaceNameProblem | null>(null)
  const commit = () => {
    if (draft === null) return
    const trouble = workspaceNameProblem(state, draft, presetNames(t, modeId), id)
    if (trouble) {
      // refused, and said; the field keeps what was typed so it can be mended
      setProblem(trouble)
      return
    }
    setProblem(null)
    setDraft(null)
    if (draft.trim() !== name) onRename(draft.trim())
  }
  if (asking) {
    return (
      <li className="flex flex-col gap-1.5 rounded-md border border-[#f24822]/40 p-2">
        <p className="text-[11px] font-semibold text-ink">{w.confirmRemove(name)}</p>
        <p className="text-[10px] text-muted">{w.confirmRemoveBody}</p>
        <div className="flex justify-end gap-2">
          <button type="button" className={BUTTON} onClick={onCancel}>
            {w.cancel}
          </button>
          <button type="button" className={`${BUTTON} border-[#f24822]/60 text-danger`} onClick={onDelete}>
            {w.remove}
          </button>
        </div>
      </li>
    )
  }
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        <input
          ref={fieldRef}
          type="text"
          className={FIELD}
          aria-label={w.renameField(name)}
          aria-invalid={!!problem || undefined}
          value={draft ?? name}
          onChange={(e) => {
            setDraft(e.currentTarget.value)
            setProblem(null)
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
            if (e.key === 'Escape' && draft !== null) {
              e.stopPropagation()
              setDraft(null)
              setProblem(null)
            }
          }}
        />
        <button type="button" className={`${BUTTON} flex-none`} aria-label={w.removeOne(name)} title={w.removeOne(name)} onClick={onAsk}>
          <IcX size={12} />
        </button>
      </div>
      {problem ? (
        <p role="status" className="text-[10px] text-danger">
          {problemText(t, problem)}
        </p>
      ) : null}
    </li>
  )
}

/**
 * The switcher (36.19): a menu rather than a native list, because a saved
 * workspace has a menu of its own — Rename, Delete — and an `<option>` cannot
 * carry one. The presets first, then the saved ones, then what to do.
 *
 * In an environment that draws its workspaces as a bar of tabs the presets are
 * the tabs, so the `entry` variant is the frames' "Workspace" control: the
 * saved workspaces and what to do with them — save, restore, manage. It reads
 * "Workspace" until one of your own is the one in force, and then its name.
 */
export function WorkspaceSwitcher({
  modeId,
  state,
  dirty,
  onSelect,
  onSave,
  allowSave = true,
  onManage,
  onReset,
  variant = 'compact',
}: {
  variant?: 'compact' | 'entry' | 'tab'
  modeId: string
  state: WorkspaceState
  dirty: boolean
  onSelect: (id: string) => void
  onSave: () => void
  allowSave?: boolean
  /** Manage, opened on one saved workspace for a rename or a delete when one is given. */
  onManage: (target?: { id: string; action: 'rename' | 'delete' }) => void
  onReset: () => void
}) {
  const t = useI18n()
  const w = t.creative.workspace
  const menu = useMenu()
  const current = workspaceName(t, state, state.activeId, modeId)
  const entry = variant === 'entry'
  const savedActive = state.custom.some((w) => w.id === state.activeId)
  const entries: MenuEntry[] = [
    ...(entry
      ? []
      : presetsFor(modeId).map((preset) => ({
          id: preset.id,
          label: creativeText(t, preset.labelKey),
          checked: state.activeId === preset.id,
          onSelect: () => onSelect(preset.id),
        }))),
    ...(state.custom.length && !entry ? [{ id: 'sep-saved', separator: true as const }] : []),
    ...state.custom.map((saved) => ({
      id: saved.id,
      label: saved.name ?? saved.id,
      checked: state.activeId === saved.id,
      onSelect: () => onSelect(saved.id),
      contextMenu: [
        { id: `${saved.id}-rename`, label: w.rename, onSelect: () => onManage({ id: saved.id, action: 'rename' }) },
        { id: `${saved.id}-delete`, label: w.remove, danger: true, onSelect: () => onManage({ id: saved.id, action: 'delete' }) },
      ],
    })),
    { id: 'sep-actions', separator: true },
    { id: 'reset', label: w.reset, onSelect: onReset },
    ...(allowSave ? [{ id: 'save', label: w.save, onSelect: onSave }] : []),
    { id: 'manage', label: w.manage, onSelect: () => onManage() },
  ]
  if (variant === 'tab') {
    // the workspace in force, as the first tab of a bar whose other tabs are work modes: its menu is the choice of workspace
    const tabEntries: MenuEntry[] = [
      ...presetsFor(modeId).map((preset) => ({
        id: preset.id,
        label: creativeText(t, preset.labelKey),
        checked: state.activeId === preset.id,
        onSelect: () => onSelect(preset.id),
      })),
      ...(state.custom.length ? [{ id: 'sep-saved', separator: true as const }] : []),
      ...state.custom.map((saved) => ({
        id: saved.id,
        label: saved.name ?? saved.id,
        checked: state.activeId === saved.id,
        onSelect: () => onSelect(saved.id),
      })),
    ]
    const icon = presetById(state.activeId, modeId)?.iconId ?? 'ui.workspace'
    return (
      <>
        <button
          type="button"
          {...menuTriggerProps(menu)}
          aria-label={current}
          title={w.switcher(current)}
          className={`${BAR_CONTROL} ${BAR_CONTROL_CURRENT}`}
        >
          <CreativeIcon id={icon} size={16} className={BAR_ICON_CURRENT} />
          <span className="max-w-40 truncate">{current}</span>
        </button>
        <ContextMenu menu={menu} label={w.label} entries={tabEntries} />
      </>
    )
  }
  if (entry) {
    return (
      <>
        <button
          type="button"
          {...menuTriggerProps(menu)}
          aria-label={t.creative.bar.entry(current)}
          title={t.creative.bar.entry(current)}
          className={`${BAR_CONTROL} w-[136px] @max-[1440px]:w-auto ${savedActive ? BAR_CONTROL_CURRENT : ''}`}
        >
          <CreativeIcon id="ui.workspace" size={16} className={BAR_ICON} />
          <span className={`min-w-0 flex-1 truncate text-left ${NARROW_HIDES}`}>{savedActive ? current : t.creative.bar.workspace}</span>
          <IcChevronDown size={12} className={BAR_ICON} aria-hidden />
        </button>
        <ContextMenu menu={menu} label={w.label} entries={entries} />
      </>
    )
  }
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted">
      <button
        type="button"
        {...menuTriggerProps(menu)}
        aria-label={w.switcher(current)}
        title={w.switcher(current)}
        className="flex h-6 max-w-[12rem] cursor-pointer items-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <span className="truncate">{current}</span>
        <IcChevronDown size={11} className="flex-none text-muted" />
      </button>
      {dirty && <span className="text-[10px]">{w.dirty}</span>}
      <ContextMenu menu={menu} label={w.label} entries={entries} />
    </span>
  )
}
