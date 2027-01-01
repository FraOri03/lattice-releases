import { useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { NodeResizer } from '@xyflow/react'
import { CARD_COLORS, type BoardNode } from '@/types/model'
import { useStore, SECTION_COLLAPSED_H } from '@/store/useStore'
import { IcChevronDown, IcChevronRight } from '@/components/Icons'
import { ColorSwatches } from '@/components/ui/ColorSwatches'
import { TitleInput } from '@/components/ui/TitleInput'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useI18n, useLocale } from '@/lib/i18n'

/**
 * BoardSectionNode — a Figma-like frame. Sections sit at the start of the
 * nodes array (rendered behind cards); cards inside reference the section
 * via parentId, so dragging the header moves the whole group natively.
 * Attach/detach happens in BoardCanvas.onNodeDragStop.
 */
export function SectionNode({ id, data, selected }: NodeProps<BoardNode>) {
  const tx = boardCardCopy[useLocale()]
  const t = useI18n()
  const u = t.units
  const section = data.section
  const updateSection = useStore((s) => s.updateSection)
  const toggleCollapsed = useStore((s) => s.toggleSectionCollapsed)
  const [editing, setEditing] = useState(false)

  if (!section) return null
  const color = CARD_COLORS[section.color] ?? CARD_COLORS.gray

  return (
    <>
      <NodeResizer
        isVisible={!!selected && !section.collapsed}
        minWidth={240}
        minHeight={SECTION_COLLAPSED_H + 60}
        lineStyle={{ borderColor: color }}
        handleStyle={{
          width: 8,
          height: 8,
          borderRadius: 2,
          background: 'var(--panel)',
          border: `1.5px solid ${color}`,
        }}
      />
      <div
        className="flex h-full w-full flex-col overflow-hidden rounded-xl"
        style={{
          border: `1.5px ${selected ? 'solid' : 'dashed'} ${color}`,
          background: section.collapsed ? 'var(--panel)' : `${color}14`,
        }}
      >
        {/* header = drag handle */}
        <div
          className="section-drag flex flex-none cursor-grab items-center gap-1.5 px-2.5 active:cursor-grabbing"
          style={{ height: SECTION_COLLAPSED_H - 6, color: `color-mix(in srgb, ${color} 35%, var(--ink))` }}
        >
          <button
            className="nodrag flex h-5 w-5 cursor-pointer items-center justify-center rounded hover:bg-black/10"
            title={section.collapsed ? tx.expandSection : tx.collapseSection}
            onClick={() => toggleCollapsed(id)}
          >
            {section.collapsed ? <IcChevronRight size={13} /> : <IcChevronDown size={13} />}
          </button>
          {editing ? (
            <TitleInput
              autoFocus
              className="nodrag min-w-0 flex-1 rounded border border-current/30 bg-transparent px-1 text-[12px] font-bold outline-none"
              value={section.title}
              fallback={t.untitled.section}
              aria-label={tx.sectionName}
              onSave={(title) => updateSection(id, { title })}
              onDone={() => setEditing(false)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          ) : (
            <span
              className="min-w-0 flex-1 truncate text-[12px] font-bold tracking-wide uppercase select-none"
              onDoubleClick={() => setEditing(true)}
              title={tx.doubleClickToRename}
            >
              {section.title}
            </span>
          )}
          <span className="text-[10px]">
            {section.childCardIds.length > 0 && u.cards(section.childCardIds.length)}
          </span>
          {/* color picker (visible when selected) */}
          {selected && (
            <ColorSwatches className="nodrag flex-none" dot={12} value={section.color} onChange={(color) => updateSection(id, { color })} />
          )}
        </div>
        {!section.collapsed && <div className="min-h-0 flex-1" />}
      </div>
    </>
  )
}
