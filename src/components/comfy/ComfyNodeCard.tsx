import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { NodeWidget } from '@/lib/ai/comfy/workflowDoc'

/**
 * One node on the canvas.
 *
 * Deliberately not a copy of what ComfyUI draws. Its own editor renders every
 * widget inline, which is right when the canvas is the whole application and
 * wrong here — at the width this section has, twelve inline fields per node
 * turns a graph into a wall of inputs and hides the shape everybody came to
 * see. So the card shows what the node *is* and a two-line summary of what it
 * is set to, and the fields live in the inspector beside it.
 *
 * ## Handles are per input, not per node
 *
 * A link lands on a named input, and losing that name is what makes a graph
 * editor produce graphs that will not run. So there is one target handle per
 * connectable input, `id`-ed with the input name, and React Flow hands that
 * name back on connect — no positional guessing anywhere.
 */

export interface ComfyNodeData extends Record<string, unknown> {
  readonly classType: string
  readonly title: string
  readonly widgets: readonly NodeWidget[]
  /** Inputs that take a link — one handle each, in declaration order. */
  readonly inputs: readonly string[]
  /** How many outputs the engine says it has; 1 when it has not said. */
  readonly outputs: number
  /** The engine is executing this node right now. */
  readonly active: boolean
  /** The engine blamed this node for the last failure. */
  readonly failed: boolean
  /** This ComfyUI does not have the class — or has not been asked yet. */
  readonly unknown: boolean
}

/* ---------------- geometry ---------------- */

/**
 * The card's size, computed rather than measured — and the reason it is.
 *
 * React Flow keeps a node `visibility: hidden` until it knows its dimensions,
 * and with no `width`/`height` on the node the only way it learns them is a
 * `ResizeObserver` callback. That is a rendering-step callback: it is late by
 * a frame at best, and in a document that is not compositing it does not
 * arrive at all — at which point every node stays invisible and, because an
 * edge needs both endpoints' geometry to route through, not one link is drawn
 * either. A graph editor that sometimes renders nothing is not a graph editor.
 *
 * So the size is declared. The Board does the same thing for the same reason
 * (its cards carry explicit sizes), and the two constants below are shared by
 * the card that renders and the derivation that sizes it, so they cannot
 * disagree about where a handle sits.
 */
export const NODE_WIDTH = 220
const HANDLE_SPACING = 18
const HEADER_HEIGHT = 34
const CLASS_LINE = 16
const WIDGET_LINE = 14
const BODY_PADDING = 18

/** How many widget rows the card actually draws — three, plus the "+n more". */
function widgetRows(count: number): number {
  return Math.min(count, 3) + (count > 3 ? 1 : 0)
}

/** The card's height for a node, in the layout the card below renders. */
export function nodeHeight(node: {
  readonly inputs: readonly string[]
  readonly widgets: readonly unknown[]
}): number {
  return (
    HEADER_HEIGHT +
    BODY_PADDING +
    CLASS_LINE +
    node.inputs.length * HANDLE_SPACING +
    widgetRows(node.widgets.length) * WIDGET_LINE
  )
}

export function ComfyNodeCard({ data, selected }: NodeProps) {
  const node = data as ComfyNodeData
  const ring = node.failed
    ? 'ring-2 ring-[var(--danger,#e5484d)]'
    : node.active
      ? 'ring-2 ring-accent'
      : selected
        ? 'ring-1 ring-accent'
        : ''

  return (
    <div
      className={`rounded-lg border border-bord bg-panel text-[11px] shadow-sm ${ring}`}
      style={{ width: NODE_WIDTH, height: nodeHeight(node) }}
    >
      {node.inputs.map((input, index) => (
        <Handle
          key={input}
          id={input}
          type="target"
          position={Position.Left}
          style={{ top: HEADER_HEIGHT + index * HANDLE_SPACING }}
          className="!h-2 !w-2 !border-bord !bg-panel2"
        />
      ))}
      {Array.from({ length: Math.max(1, node.outputs) }, (_, slot) => (
        <Handle
          key={slot}
          id={String(slot)}
          type="source"
          position={Position.Right}
          style={{ top: HEADER_HEIGHT + slot * HANDLE_SPACING }}
          className="!h-2 !w-2 !border-bord !bg-panel2"
        />
      ))}

      <div className="flex items-center gap-1.5 rounded-t-lg border-b border-bord bg-panel2 px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate font-medium">{node.title}</span>
        {node.unknown && (
          <span
            className="h-1.5 w-1.5 flex-none rounded-full bg-[var(--warn,#f5a623)]"
            aria-hidden
          />
        )}
      </div>

      <div className="space-y-1 px-2.5 py-2">
        {/*
         * The class name under the title, always — the title is often renamed
         * to something friendly, and the class is what a ComfyUI tutorial,
         * its own node list and every error message call the thing.
         */}
        <p className="truncate font-mono text-[9.5px] text-muted">{node.classType}</p>
        {node.inputs.length > 0 && (
          <ul className="space-y-0.5 text-[9.5px] text-muted">
            {node.inputs.map((input) => (
              <li key={input} className="truncate" style={{ lineHeight: `${HANDLE_SPACING}px` }}>
                {input}
              </li>
            ))}
          </ul>
        )}
        {node.widgets.length > 0 && (
          <dl className="space-y-0.5">
            {node.widgets.slice(0, 3).map((widget) => (
              <div key={widget.name} className="flex gap-1.5">
                <dt className="flex-none truncate text-[9.5px] text-muted">{widget.name}</dt>
                <dd className="min-w-0 flex-1 truncate text-right text-[9.5px]">
                  {summarise(widget.value)}
                </dd>
              </div>
            ))}
            {node.widgets.length > 3 && (
              <div className="text-[9.5px] text-muted">+{node.widgets.length - 3} more</div>
            )}
          </dl>
        )}
      </div>
    </div>
  )
}

/**
 * A widget value in one line.
 *
 * Prompts are the reason this truncates rather than wraps: a positive prompt
 * is a paragraph, and a node card that grows to fit one stops being a node.
 */
function summarise(value: unknown): string {
  if (typeof value === 'string') {
    const clean = value.replace(/\s+/g, ' ').trim()
    if (!clean) return '—'
    return clean.length > 28 ? `${clean.slice(0, 27)}…` : clean
  }
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (value === null || value === undefined) return '—'
  return JSON.stringify(value).slice(0, 28)
}
