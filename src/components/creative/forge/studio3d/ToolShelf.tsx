import { CreativeIcon } from '@/lib/creative/tools/icons'
import { update, type Tool } from '@/lib/studio3d/editor'
import { useStudio, useStudioShallow } from './context'

/**
 * The tools, down the viewport's left edge: what a left drag does. Select
 * and box select, the 3D cursor, the three transform gizmos, and in Edit mode
 * extrude, inset and loop cut. G, R and S work whatever the tool is.
 */

const OBJECT_TOOLS: Tool[] = ['select', 'box', 'cursor', 'move', 'rotate', 'scale']
const EDIT_TOOLS: Tool[] = ['extrude', 'inset', 'loopcut']
const WRITES: Tool[] = ['move', 'rotate', 'scale', 'extrude', 'inset', 'loopcut']

export function ToolShelf() {
  const { store, words } = useStudio()
  const { tool, mode, readOnly } = useStudioShallow((s) => ({ tool: s.tool, mode: s.mode, readOnly: s.readOnly }))
  const tools = mode === 'edit' ? [...OBJECT_TOOLS, ...EDIT_TOOLS] : OBJECT_TOOLS
  return (
    <nav aria-label={words.toolbar} className="flex w-10 flex-none flex-col items-center gap-0.5 border-r border-bord bg-panel2 py-1.5">
      {tools.map((id, index) => {
        const disabled = readOnly && WRITES.includes(id)
        return (
          <div key={id} className="contents">
            {(index === 3 || index === 6) && <div className="my-1 h-px w-6 bg-bord" />}
            <button
              type="button"
              aria-pressed={tool === id}
              aria-label={words.tools[id]}
              title={disabled ? `${words.tools[id]} — ${words.reasons.readOnly}` : `${words.tools[id]}: ${words.toolHints[id]}`}
              disabled={disabled}
              onClick={() => update(store, { tool: id })}
              className={`relative grid size-8 place-items-center rounded-md focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-35 ${tool === id ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {/* as the creative tool rail marks it: a shape, not a tint alone */}
              {tool === id && <span aria-hidden className="absolute top-1.5 bottom-1.5 -left-1 w-0.5 rounded-full bg-accent" />}
              <CreativeIcon id={`studio3d.${id}`} size={16} />
            </button>
          </div>
        )
      })}
    </nav>
  )
}
