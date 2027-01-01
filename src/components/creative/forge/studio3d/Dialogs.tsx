import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@/store/useStore'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { displayCombo, shortcutOf } from '@/lib/studio3d/keymap'
import { availability, operators } from './operators'
import { useStudio } from './context'
import { MODEL_EXTENSIONS } from './viewport/modelLoader'

/**
 * The studio's dialogs: the command search (F3), renaming, and picking a 3D
 * model of the project. Each keeps focus inside itself while open and gives
 * it back when it closes; Escape closes.
 */

export function Dialog({ label, onClose, children, width = 'w-[28rem]', initial }: { label: string; onClose(): void; children: ReactNode; width?: string; initial?: RefObject<HTMLElement | null> }) {
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface, initial })
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/30 pt-[12vh]"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`${width} max-w-[calc(100vw-2rem)] rounded-xl border border-bord bg-panel text-ink shadow-2xl`}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

/* ---------------- F3: every command, by name ---------------- */

function score(label: string, query: string): number {
  const text = label.toLowerCase()
  const q = query.trim().toLowerCase()
  if (!q) return 1
  if (text.startsWith(q)) return 4
  if (text.split(/[\s(/:–—-]+/).some((word) => word.startsWith(q))) return 3
  if (text.includes(q)) return 2
  // every typed letter, in order
  let at = 0
  for (const ch of text) if (ch === q[at]) at++
  return at === q.length ? 1 : 0
}

export function OperatorSearch({ onClose }: { onClose(): void }) {
  const api = useStudio()
  const { words, store } = api
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const state = store.getState()
  const results = useMemo(() => {
    return [...operators.values()]
      .map((operator) => ({ operator, label: words.ops[operator.id] ?? operator.id }))
      .filter(({ label }) => label !== '')
      .map((entry) => ({ ...entry, score: score(entry.label, query), available: availability(entry.operator, state).ok }))
      .filter((entry) => entry.score > 0 && (query.trim() ? true : entry.available))
      .sort((a, b) => Number(b.available) - Number(a.available) || b.score - a.score || a.label.localeCompare(b.label))
      .slice(0, 60)
  }, [query, words, state])
  const run = (index: number) => {
    const entry = results[index]
    if (!entry || !entry.available) return
    onClose()
    // after the dialog has gone, so a menu or a modal it opens is not closed with it
    requestAnimationFrame(() => api.run(entry.operator.id))
  }
  return (
    <Dialog label={words.search.title} onClose={onClose} initial={input}>
      <div className="flex items-center gap-2 border-b border-bord px-3 py-2">
        <CreativeIcon id="studio3d.search" size={14} className="text-muted" />
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="studio3d-search-list"
          aria-activedescendant={results[active] ? `studio3d-search-${results[active].operator.id}` : undefined}
          aria-label={words.search.title}
          placeholder={words.search.placeholder}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActive((i) => Math.min(results.length - 1, i + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((i) => Math.max(0, i - 1))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              run(active)
            }
          }}
        />
      </div>
      <ul id="studio3d-search-list" role="listbox" aria-label={words.search.title} className="max-h-[50vh] overflow-auto py-1">
        {!results.length && <li className="px-3 py-2 text-xs text-muted">{words.search.none}</li>}
        {results.map((entry, index) => {
          const combo = shortcutOf(entry.operator.id, state.mode)
          return (
            <li
              key={entry.operator.id}
              id={`studio3d-search-${entry.operator.id}`}
              role="option"
              aria-selected={index === active}
              aria-disabled={!entry.available || undefined}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs ${index === active ? 'bg-accent/15' : ''} ${entry.available ? '' : 'opacity-50'}`}
              onPointerMove={() => setActive(index)}
              onClick={() => run(index)}
            >
              <span className="grid size-4 flex-none place-items-center text-muted">{entry.operator.icon && <CreativeIcon id={entry.operator.icon} size={13} />}</span>
              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              {!entry.available && <span className="text-[10px] text-muted">{words.search.unavailable}</span>}
              {combo && <kbd className="rounded border border-bord bg-panel2 px-1 font-sans text-[10px] text-muted">{displayCombo(combo)}</kbd>}
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}

/* ---------------- F2 ---------------- */

export function RenameDialog({ name, title, onRename, onClose }: { name: string; title?: string; onRename(name: string): void; onClose(): void }) {
  const { words } = useStudio()
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(name)
  return (
    <Dialog label={title ?? words.rename.title} onClose={onClose} width="w-80" initial={input}>
      <form
        className="space-y-3 p-4"
        onSubmit={(event) => {
          event.preventDefault()
          onRename(value)
          onClose()
        }}
      >
        <label className="block space-y-1 text-xs">
          <span className="text-muted">{words.rename.label}</span>
          <input ref={input} className="field" value={value} onChange={(event) => setValue(event.target.value)} onFocus={(event) => event.currentTarget.select()} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            {words.rename.cancel}
          </button>
          <button type="submit" className="btn border-accent">
            {words.rename.save}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/* ---------------- models of the project ---------------- */

export function ModelPicker({ onPick, onImport, onClose }: { onPick(assetId: string, name: string): void; onImport(): void; onClose(): void }) {
  const api = useStudio()
  const { words } = api
  const assets = useStore((s) => s.assets)
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const models = Object.values(assets)
    .filter((asset) => asset.projectId === api.projectId && asset.kind === 'model3d' && !asset.deletedAt && (MODEL_EXTENSIONS as readonly string[]).includes((asset.ext || '').toLowerCase()))
    .filter((asset) => asset.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
  const all = Object.values(assets).some((asset) => asset.projectId === api.projectId && asset.kind === 'model3d' && !asset.deletedAt)
  return (
    <Dialog label={words.assets.title} onClose={onClose} initial={input}>
      <div className="flex items-center justify-between gap-2 border-b border-bord px-3 py-2">
        <h2 className="text-sm font-medium">{words.assets.title}</h2>
        <button type="button" className="icon-btn" aria-label={words.assets.close} onClick={onClose}>
          <CreativeIcon id="studio3d.close" size={13} />
        </button>
      </div>
      <div className="space-y-2 p-3">
        <input ref={input} type="search" className="field" aria-label={words.assets.search} placeholder={words.assets.search} value={query} onChange={(event) => setQuery(event.target.value)} />
        <ul className="max-h-72 overflow-auto rounded-md border border-bord" aria-label={words.assets.title}>
          {!models.length && <li className="px-3 py-3 text-xs text-muted">{all ? words.assets.noMatch : words.assets.none}</li>}
          {models.map((asset) => (
            <li key={asset.id}>
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-panel2"
                onClick={() => {
                  onPick(asset.id, asset.name)
                  onClose()
                }}
              >
                <CreativeIcon id="studio3d.model" size={14} className="text-muted" />
                <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                <span className="text-[10px] text-muted uppercase">{asset.ext}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn w-full"
          onClick={() => {
            onClose()
            onImport()
          }}
        >
          <CreativeIcon id="studio3d.import" size={13} />
          {words.assets.import}
        </button>
      </div>
    </Dialog>
  )
}
