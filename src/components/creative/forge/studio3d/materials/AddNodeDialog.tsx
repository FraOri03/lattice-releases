import { useRef, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { NodeType } from '@/lib/studio3d/material'
import { Dialog } from '../Dialogs'
import type { MaterialWords } from '../materialWords'
import type { EditorWords } from './editorWords'
import { NodeRow } from './LibraryPanel'
import { FAMILIES, FAMILY_COLORS, FAMILY_ICONS, LIBRARY, LIBRARY_SIZE, type Family } from './library'

/**
 * "Libreria · Aggiungi nodo" (28.16.13): the eight families as tiles, each
 * opening into its nodes, and the guided example that teaches a first link.
 * Opened by the toolbar's Add node and by Shift+A.
 */
export function AddNodeDialog({
  words,
  editor,
  readOnly,
  onAdd,
  onGuided,
  onClose,
}: {
  words: MaterialWords
  editor: EditorWords
  readOnly: boolean
  onAdd(type: NodeType): void
  onGuided(): void
  onClose(): void
}) {
  const [family, setFamily] = useState<Family | null>(null)
  const first = useRef<HTMLButtonElement>(null)
  return (
    <Dialog label={editor.add.title} onClose={onClose} width="w-[476px]" initial={first}>
      <div className="relative px-[16px] pt-[14px] pb-[16px]">
        <h2 className="pr-10 text-[22px] leading-[28px] font-semibold text-ink">{family ? editor.families[family] : editor.add.title}</h2>
        <button type="button" aria-label={editor.close} title={editor.close} className="absolute top-[14px] right-[16px] grid size-[32px] place-items-center rounded-[6px] bg-panel2 text-muted hover:text-ink" onClick={onClose}>
          <CreativeIcon id="studio3d.mat.close" size={16} />
        </button>
        <p className="mt-[10px] pl-px text-[12px] leading-[18px] text-muted">{family ? editor.familyHints[family] : editor.add.available(LIBRARY_SIZE)}</p>

        {family ? (
          <div className="mt-[16px] min-h-[220px] space-y-[2px]">
            <button ref={first} type="button" className="mb-[6px] flex items-center gap-1 text-[12px] leading-[18px] font-medium text-muted hover:text-ink" onClick={() => setFamily(null)}>
              <CreativeIcon id="studio3d.mat.back" size={16} />
              {editor.add.back}
            </button>
            {LIBRARY[family].map((entry) => (
              <NodeRow
                key={entry}
                entry={entry}
                words={words}
                editor={editor}
                readOnly={readOnly}
                onAdd={(type) => {
                  onAdd(type)
                  onClose()
                }}
              />
            ))}
          </div>
        ) : (
          <div className="mt-[19px] grid grid-cols-2 gap-x-[9px] gap-y-[10px]">
            {FAMILIES.map((f, index) => (
              <button
                key={f}
                ref={index === 0 ? first : undefined}
                type="button"
                className="flex h-[47px] items-center rounded-[6px] border border-bord bg-panel2 pr-[16px] pl-[8px] text-left hover:border-muted focus-visible:border-accent"
                onClick={() => setFamily(f)}
              >
                <span aria-hidden style={{ color: FAMILY_COLORS[f] }}>
                  <CreativeIcon id={FAMILY_ICONS[f]} size={18} />
                </span>
                <span className="ml-[10px] min-w-0 flex-1 truncate text-[12px] leading-[18px] font-semibold text-ink">{editor.families[f]}</span>
                <span className="text-[12px] leading-[18px] text-muted tabular-nums">{LIBRARY[f].length}</span>
              </button>
            ))}
          </div>
        )}

        <div aria-hidden className="mt-[18px] h-px bg-bord" />
        <div className="mt-[16px] flex items-center justify-between">
          <span className="pl-[2px] text-[12px] leading-[18px] text-muted">{editor.add.guided}</span>
          <button
            type="button"
            className="h-[28px] w-[239px] rounded-[6px] bg-[var(--tool-active)] text-[12px] leading-[18px] font-semibold text-[var(--on-tool-active)] hover:brightness-110"
            onClick={() => {
              onClose()
              onGuided()
            }}
          >
            {editor.add.tryImage}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
