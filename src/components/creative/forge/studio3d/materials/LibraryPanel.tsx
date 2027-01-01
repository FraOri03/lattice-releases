import { useMemo, useState, type RefObject } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { PORT_COLORS, PORT_KINDS, type NodeType } from '@/lib/studio3d/material'
import { PortGlyph } from './NodeCard'
import type { EditorWords } from './editorWords'
import type { MaterialWords } from '../materialWords'
import { COMMON, FAMILIES, FAMILY_COLORS, FAMILY_ICONS, familyOf, LIBRARY, LIBRARY_SIZE, MORE, typeName, type Family, type LibraryEntry } from './library'

/**
 * The left column ("Libreria nodi" in the frames): the search (Tab reaches
 * it), the eight families — each opens into its nodes — the common nodes, and
 * the legend of port kinds. A node row adds the node in the middle of the
 * view on click or Enter, or where it is dropped when dragged onto the canvas.
 */

export const NODE_DRAG_TYPE = 'application/x-lattice-material-node'

function matches(name: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const text = name.toLowerCase()
  return text.includes(q) || text.split(/[\s/]+/).some((word) => word.startsWith(q))
}

export function NodeRow({ entry, words, editor, readOnly, onAdd }: { entry: LibraryEntry; words: MaterialWords; editor: EditorWords; readOnly: boolean; onAdd(type: NodeType): void }) {
  const family = familyOf(entry)
  const name = typeName(entry, words, editor.groupNode)
  const soon = entry === 'group'
  const disabled = soon || readOnly
  return (
    <button
      type="button"
      draggable={!disabled}
      aria-disabled={disabled || undefined}
      title={soon ? `${editor.soon} — ${editor.groupSoon}` : editor.insert(name)}
      className={`group flex h-[30px] w-full items-center rounded-[6px] pr-[11px] pl-[9px] text-left ${disabled ? 'cursor-default opacity-50' : 'hover:bg-panel2'}`}
      onDragStart={(event) => {
        if (disabled) return
        event.dataTransfer.setData(NODE_DRAG_TYPE, entry)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={() => !disabled && onAdd(entry as NodeType)}
    >
      <span aria-hidden className="flex-none" style={{ color: FAMILY_COLORS[family] }}>
        <CreativeIcon id={FAMILY_ICONS[family]} size={18} />
      </span>
      <span className="ml-[11px] min-w-0 flex-1 truncate text-[12px] leading-[18px] font-medium text-ink">{name}</span>
      {soon ? (
        <span className="flex-none text-[10px] leading-[14px] text-muted">{editor.soon}</span>
      ) : (
        <span aria-hidden className="flex-none text-muted group-hover:text-ink">
          <CreativeIcon id="studio3d.mat.add" size={14} />
        </span>
      )}
    </button>
  )
}

export function Library({ words, editor, readOnly, onAdd, searchRef }: { words: MaterialWords; editor: EditorWords; readOnly: boolean; onAdd(type: NodeType): void; searchRef: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<ReadonlySet<Family>>(new Set())
  const groupName = editor.groupNode

  const results = useMemo(() => {
    if (!query.trim()) return null
    const listed = FAMILIES.flatMap((family) => LIBRARY[family]).filter((entry) => matches(typeName(entry, words, groupName), query))
    const more = MORE.filter((type) => matches(words.nodes[type], query))
    return { listed, more }
  }, [query, words, groupName])

  const toggle = (family: Family) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(family)) next.delete(family)
      else next.add(family)
      return next
    })

  return (
    <aside aria-label={editor.library} className="flex min-h-0 w-[252px] flex-none flex-col overflow-y-auto border-r border-bord bg-panel px-[15px] pb-4">
      <div className="flex h-[49px] flex-none items-center justify-between pt-[2px] pl-px">
        <h2 className="text-[16px] leading-[24px] font-semibold text-ink">{editor.library}</h2>
        <span className="pr-[1px] text-[13px] leading-[18px] font-medium text-muted tabular-nums">{LIBRARY_SIZE}</span>
      </div>
      <label className="relative flex h-[30px] flex-none items-center rounded-[6px] border border-bord bg-panel2 pl-[7px] focus-within:border-accent">
        <span aria-hidden className="text-muted">
          <CreativeIcon id="studio3d.mat.search" size={16} />
        </span>
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder={editor.search}
          aria-label={editor.search}
          className="ml-[7px] h-full min-w-0 flex-1 bg-transparent text-[12px] leading-[18px] text-ink outline-none placeholder:text-muted"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              setQuery('')
              event.currentTarget.blur()
            }
            if (event.key === 'Enter' && results) {
              const first = results.listed.find((entry) => entry !== 'group') ?? results.more[0]
              if (first) onAdd(first as NodeType)
            }
          }}
        />
        <kbd className="mr-[4px] flex h-[20px] w-[32px] flex-none items-center justify-center rounded-[4px] border border-bord bg-panel font-sans text-[10px] leading-[14px] font-medium text-muted">Tab</kbd>
      </label>

      {results ? (
        <div className="mt-[14px] space-y-[2px]">
          {results.listed.length === 0 && results.more.length === 0 && <p className="px-[2px] text-[12px] text-muted">{editor.noResults}</p>}
          {results.listed.map((entry) => (
            <NodeRow key={entry} entry={entry} words={words} editor={editor} readOnly={readOnly} onAdd={onAdd} />
          ))}
          {results.more.length > 0 && <p className="px-[2px] pt-[10px] pb-[4px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase">{editor.otherNodes}</p>}
          {results.more.map((entry) => (
            <NodeRow key={entry} entry={entry} words={words} editor={editor} readOnly={readOnly} onAdd={onAdd} />
          ))}
        </div>
      ) : (
        <>
          <p className="mt-[13px] mb-[9px] pl-[2px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase">{editor.categories}</p>
          <ul className="space-y-[3px]">
            {FAMILIES.map((family) => {
              const expanded = open.has(family)
              return (
                <li key={family}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    className={`flex h-[30px] w-full items-center rounded-[6px] pr-[9px] pl-[8px] text-left hover:bg-panel2 ${expanded ? 'bg-panel2' : ''}`}
                    onClick={() => toggle(family)}
                  >
                    <span aria-hidden style={{ color: FAMILY_COLORS[family] }}>
                      <CreativeIcon id={FAMILY_ICONS[family]} size={18} />
                    </span>
                    <span className="ml-[10px] min-w-0 flex-1 truncate text-[12px] leading-[18px] font-medium text-ink">{editor.families[family]}</span>
                    <span className="w-[18px] text-right text-[12px] leading-[18px] text-muted tabular-nums">{LIBRARY[family].length}</span>
                    <span aria-hidden className={`ml-[10px] text-muted transition-transform ${expanded ? 'rotate-90' : ''}`}>
                      <CreativeIcon id="studio3d.mat.chevronRight" size={12} />
                    </span>
                  </button>
                  {expanded && (
                    <div className="mt-[3px] mb-[6px] ml-[10px] space-y-[2px] border-l border-bord pl-[6px]">
                      {LIBRARY[family].map((entry) => (
                        <NodeRow key={entry} entry={entry} words={words} editor={editor} readOnly={readOnly} onAdd={onAdd} />
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          <div aria-hidden className="mt-[13px] h-px flex-none bg-bord" />
          <p className="mt-[12px] mb-[1px] pl-[2px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase">{editor.common}</p>
          <div className="space-y-[2px]">
            {COMMON.map((type) => (
              <NodeRow key={type} entry={type} words={words} editor={editor} readOnly={readOnly} onAdd={onAdd} />
            ))}
          </div>
          <div aria-hidden className="mt-[19px] h-px flex-none bg-bord" />
          <p className="mt-[15px] mb-[11px] pl-[2px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase">{editor.portTypes}</p>
          <ul className="grid grid-cols-2 gap-y-[9px] pl-[2px]">
            {PORT_KINDS.map((kind) => (
              <li key={kind} className="flex items-center gap-[4px] text-[12px] leading-[18px] text-muted" style={{ ['--kind' as string]: PORT_COLORS[kind] }}>
                <PortGlyph kind={kind} />
                {editor.kinds[kind]}
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}
