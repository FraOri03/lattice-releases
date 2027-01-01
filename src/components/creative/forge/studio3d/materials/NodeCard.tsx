import { memo, type ReactNode } from 'react'
import { Handle, NodeResizer, Position, useConnection, type NodeProps } from '@xyflow/react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import {
  checkEditorLink,
  inputDef,
  nodeDef,
  portKind,
  PORT_COLORS,
  propDef,
  socketKind,
  type GraphNode,
  type MaterialGraph,
  type NodeValue,
  type PortKind,
  type RampStop,
  type Vec3,
} from '@/lib/studio3d/material'
import { useStore as useVanilla } from 'zustand'
import { materialIssues, type CompileIssue } from '@/lib/studio3d/materialIssues'
import { useStudioState } from '../context'
import { useMaterialEditor, type MaterialEditorApi } from './editorContext'
import { ColorChip, NumberChip, SelectChip, StaticChip, TextChip } from './fields'
import {
  cardLayout,
  curvePoints,
  FAMILY_COLORS,
  FAMILY_ICONS,
  familyOf,
  formatHex,
  formatNumber,
  formatVec3,
  nodeTitle,
  rampStops,
  socketLabel,
  type FieldSpec,
} from './library'

/**
 * A node as the Figma cards draw it (28.16.13, "Lattice/Materiali/Nodo/…"):
 * a header with the family's bar and icon, the outputs right-aligned with
 * their ports on the right edge, then the inputs with theirs on the left and
 * the value an unlinked input holds, then the node's settings. Ports are
 * coloured by kind; while a link is being drawn, the inputs that take it wear
 * a halo of its colour.
 *
 * `CardBody` draws the card for any host — the canvas, where its ports are
 * React Flow handles, and the guided "Prova collegamento" dialog, where they
 * are buttons. `CardNode` and `FrameNode` are the canvas's node types.
 */

export interface PortRender {
  (side: 'in' | 'out', socket: string, kind: PortKind | null): ReactNode
}

/** A port's face: the kind's ring, and the halo the frames draw on a port that takes the dragged link. */
export function PortGlyph({ kind, halo }: { kind: PortKind | null; halo?: 'accept' | 'try' | null }) {
  const color = kind ? PORT_COLORS[kind] : '#97979f'
  return (
    <span className="pointer-events-none relative grid size-[14px] place-items-center" style={{ color }}>
      {halo && <span aria-hidden className="absolute size-[22.8px] rounded-full" style={{ background: halo === 'accept' ? color : '#b8bdc8', opacity: halo === 'try' ? 0.7 : 1 }} />}
      <span className="relative grid place-items-center">
        <CreativeIcon id="studio3d.mat.port" size={14} />
      </span>
    </span>
  )
}

const linkedKeys = new WeakMap<MaterialGraph['links'], Map<string, string>>()

/** "in.baseColor out.bsdf": the sockets of a node that have a link, as one comparable string. */
export function linkedKey(graph: MaterialGraph | undefined, nodeId: string): string {
  if (!graph) return ''
  let keys = linkedKeys.get(graph.links)
  if (!keys) {
    // once per set of links, not once per card
    const lists = new Map<string, string[]>()
    const note = (node: string, socket: string) => lists.set(node, [...(lists.get(node) ?? []), socket])
    for (const link of graph.links) {
      note(link.to.node, `in.${link.to.socket}`)
      note(link.from.node, `out.${link.from.socket}`)
    }
    keys = new Map([...lists].map(([node, list]) => [node, list.sort().join(' ')]))
    linkedKeys.set(graph.links, keys)
  }
  return keys.get(nodeId) ?? ''
}

function fieldValue(node: GraphNode, key: string): NodeValue | undefined {
  return node.values[key]
}

/** The chip for a setting or an input drawn as a field. */
function FieldChip({ node, spec, api, label }: { node: GraphNode; spec: FieldSpec; api: MaterialEditorApi; label: string }) {
  const { editor, words, locale, readOnly } = api
  const set = (key: string) => (value: NodeValue) => api.setValue(node.id, key, value)
  const live = (key: string) => ({
    onPreviewStart: api.preview.start,
    onPreview: (value: NodeValue) => api.preview.set(node.id, key, value),
    onPreviewEnd: api.preview.end,
  })
  if (spec === 'static:model') return <StaticChip className="min-w-[58px] max-w-[120px]">{editor.openPbr}</StaticChip>
  if (spec === 'curves:channel') return <StaticChip className="min-w-[58px]">{editor.channelAll}</StaticChip>
  if (spec === 'curves:points') return <StaticChip className="min-w-[58px] max-w-[120px]">{curvePoints(node.values.curves, locale)}</StaticChip>
  if (spec === 'static:portType') return <StaticChip className="min-w-[58px]">{editor.inherited}</StaticChip>
  if (spec === 'ramp') return null
  const input = inputDef(node.type, spec)
  if (input) {
    const value = fieldValue(node, spec)
    if (input.type === 'vector' && Array.isArray(value)) return <StaticChip className="min-w-[58px] max-w-[120px]">{formatVec3(value as Vec3, locale, spec === 'rotation')}</StaticChip>
    if (input.type === 'float' && typeof value === 'number')
      return <NumberChip label={label} value={value} display={formatNumber(value, locale)} min={input.min} max={input.max} step={input.subtype === 'factor' ? 0.01 : 0.1} disabled={readOnly} onCommit={set(spec)} {...live(spec)} className="w-[58px]" />
    if (input.type === 'color' && typeof value === 'string') return <ColorChip label={label} value={value} display={formatHex(value)} disabled={readOnly} onCommit={set(spec)} {...live(spec)} className="w-[69px]" />
    return null
  }
  const prop = propDef(node.type, spec)
  if (!prop) return null
  const value = fieldValue(node, spec)
  switch (prop.kind) {
    case 'enum':
      return (
        <SelectChip
          label={label}
          value={typeof value === 'string' ? value : prop.default}
          options={prop.options.map((option) => ({ value: option, label: words.options[option] ?? option }))}
          disabled={readOnly}
          onChange={set(spec)}
          className="min-w-[58px] max-w-[120px]"
        />
      )
    case 'number':
      return (
        <NumberChip
          label={label}
          value={typeof value === 'number' ? value : prop.default}
          display={formatNumber(typeof value === 'number' ? value : prop.default, locale)}
          min={prop.min}
          max={prop.max}
          step={0.01}
          disabled={readOnly}
          onCommit={set(spec)}
          {...live(spec)}
          className="w-[58px]"
        />
      )
    case 'color':
      return <ColorChip label={label} value={typeof value === 'string' ? value : prop.default} display={formatHex(typeof value === 'string' ? value : prop.default)} disabled={readOnly} onCommit={set(spec)} {...live(spec)} className="w-[77px]" />
    case 'string':
      return (
        <TextChip
          label={label}
          value={typeof value === 'string' ? value : ''}
          placeholder={spec === 'attributeName' ? editor.attributeDefault : editor.uvMapDefault}
          disabled={readOnly}
          onCommit={set(spec)}
          className="w-[93px]"
        />
      )
    case 'asset':
      return (
        <SelectChip
          label={label}
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: editor.chooseImage }, ...api.images.map((image) => ({ value: image.id, label: image.name }))]}
          disabled={readOnly}
          onChange={(id) => api.setValue(node.id, spec, id || null)}
          className="min-w-[58px] max-w-[121px]"
        />
      )
    case 'bool':
      return (
        <input
          type="checkbox"
          aria-label={label}
          checked={value === true}
          disabled={readOnly}
          className="nodrag accent-[var(--accent)]"
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(event) => api.setValue(node.id, spec, event.target.checked)}
        />
      )
    default:
      return null
  }
}

/** The ramp's stops as rows: "Stop 1  ■ #22222B". */
function RampRows({ node, api }: { node: GraphNode; api: MaterialEditorApi }) {
  const stops = rampStops(node.values.ramp)
  const setStop = (index: number, color: string) => api.setValue(node.id, 'ramp', stops.map((s, i): RampStop => (i === index ? { ...s, color } : s)))
  const preview = (index: number, color: string) => api.preview.set(node.id, 'ramp', stops.map((s, i): RampStop => (i === index ? { ...s, color } : s)))
  return (
    <>
      {stops.slice(0, 4).map((stop, index) => (
        <FieldRow key={index} label={api.editor.stop(index + 1)}>
          <ColorChip
            label={api.editor.stop(index + 1)}
            value={stop.color}
            display={formatHex(stop.color)}
            disabled={api.readOnly}
            onCommit={(color) => setStop(index, color)}
            onPreviewStart={api.preview.start}
            onPreview={(color) => preview(index, color)}
            onPreviewEnd={api.preview.end}
            className="w-[77px]"
          />
        </FieldRow>
      ))}
    </>
  )
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-[18px] items-center justify-between gap-2 pr-[9px] pl-[11px]">
      <span className="truncate text-[12px] leading-[18px] text-muted">{label}</span>
      {children}
    </div>
  )
}

function Separator({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`mx-[11px] h-px flex-none bg-bord ${className}`} />
}

export interface CardBodyProps {
  node: GraphNode
  graph: MaterialGraph
  api: MaterialEditorApi
  linked: ReadonlySet<string>
  port: PortRender
  all?: boolean
  selected?: boolean
  /** What the viewport could not compile of this node. */
  issue?: CompileIssue
  onMenu?(anchor: HTMLElement): void
}

/** The card, for any host. */
export function CardBody({ node, graph, api, linked, port, all = false, selected = false, issue, onMenu }: CardBodyProps) {
  const { words, editor, locale, readOnly } = api
  const layout = cardLayout(node.type, all)
  const family = familyOf(node.type)
  const color = FAMILY_COLORS[family]
  const def = nodeDef(node.type)
  // a linked socket is always a port row, whatever the frames show
  const outputs = [...layout.outputs, ...(def?.outputs.map((o) => o.id).filter((id) => linked.has(`out.${id}`) && !layout.outputs.includes(id)) ?? [])]
  const fieldInputs = new Set(layout.fields.filter((f) => !!inputDef(node.type, f) && !linked.has(`in.${f}`)))
  const inputs = [...layout.inputs, ...(def?.inputs.map((i) => i.id).filter((id) => linked.has(`in.${id}`) && !layout.inputs.includes(id)) ?? [])]
  const fields = layout.fields.filter((f) => !(inputDef(node.type, f) && !fieldInputs.has(f)))
  const title = nodeTitle(node, words)
  const collapsed = !!node.collapsed
  const live = (key: string) => ({
    onPreviewStart: api.preview.start,
    onPreview: (value: NodeValue) => api.preview.set(node.id, key, value),
    onPreviewEnd: api.preview.end,
  })

  return (
    <div
      className={`relative flex flex-col rounded-[6px] border bg-panel text-ink shadow-[0_4px_7px_rgba(0,0,0,0.24)] ${node.muted ? 'opacity-50' : ''} ${selected ? 'border-accent' : 'border-bord'}`}
      style={{ width: layout.width }}
      data-node-type={node.type}
    >
      <header className={`relative -mx-px -mt-px flex h-[38px] flex-none items-center gap-[7px] bg-panel2 pr-[10px] pl-[9px] ${collapsed ? '-mb-px rounded-[6px]' : 'rounded-t-[6px] border-b border-bord'}`}>
        <span aria-hidden className="absolute top-[7px] -left-px h-[22px] w-[2px] rounded-[1px]" style={{ background: color }} />
        <span aria-hidden className="flex-none" style={{ color }}>
          <CreativeIcon id={FAMILY_ICONS[family]} size={18} />
        </span>
        <span className={`min-w-0 flex-1 truncate text-[12px] leading-[18px] font-semibold ${node.muted ? 'line-through' : ''}`} title={node.muted ? editor.muted : undefined}>
          {title}
        </span>
        {issue && (
          <span role="img" aria-label={editor.issues[issue.code]} title={[editor.issues[issue.code], issue.detail].filter(Boolean).join(' — ')} className="flex-none text-danger">
            <CreativeIcon id="studio3d.mat.info" size={15} />
          </span>
        )}
        {onMenu && (
          <button
            type="button"
            aria-label={`${editor.nodeMenu}: ${title}`}
            title={editor.nodeMenu}
            className="nodrag grid size-[16px] flex-none place-items-center rounded text-muted hover:bg-bord hover:text-ink"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(event) => onMenu(event.currentTarget)}
          >
            <CreativeIcon id="studio3d.mat.dots" size={14} />
          </button>
        )}
      </header>

      {collapsed && (
        // every linked port, and the first of each side, where the title is
        <>
          {[...new Set([...inputs.slice(0, 1), ...inputs.filter((id) => linked.has(`in.${id}`))])].map((id) => (
            <div key={id} className="absolute top-[10px] left-0 h-[18px] w-0">
              {port('in', id, portKind(graph, { node: node.id, socket: id }, 'input') ?? socketKind(node.type, id, 'input'))}
            </div>
          ))}
          {[...new Set([...outputs.slice(0, 1), ...outputs.filter((id) => linked.has(`out.${id}`))])].map((id) => (
            <div key={id} className="absolute top-[10px] right-0 h-[18px] w-0">
              {port('out', id, portKind(graph, { node: node.id, socket: id }, 'output') ?? socketKind(node.type, id, 'output'))}
            </div>
          ))}
        </>
      )}

      {!collapsed && outputs.length > 0 && (
        <div className="flex flex-col gap-[7px] pt-[5px]">
          {outputs.map((id) => (
            <div key={id} className="relative flex h-[18px] items-center justify-end pr-[14px]">
              <span className="truncate text-[12px] leading-[18px]">{socketLabel(node.type, id, 'out', words, editor)}</span>
              {port('out', id, portKind(graph, { node: node.id, socket: id }, 'output') ?? socketKind(node.type, id, 'output'))}
            </div>
          ))}
        </div>
      )}

      {!collapsed && inputs.length > 0 && (
        <>
          {outputs.length > 0 && <Separator className="mt-[9px]" />}
          <div className="flex flex-col gap-[8px] pt-[5px]">
            {inputs.map((id) => {
              const def = inputDef(node.type, id)
              const value = node.values[id]
              const isLinked = linked.has(`in.${id}`)
              const label = socketLabel(node.type, id, 'in', words, editor)
              let chip: ReactNode = null
              if (!isLinked && def?.type === 'float' && typeof value === 'number')
                chip = <NumberChip label={label} value={value} display={formatNumber(value, locale)} min={def.min} max={def.max} step={def.subtype === 'factor' ? 0.01 : 0.1} disabled={readOnly} onCommit={(v) => api.setValue(node.id, id, v)} {...live(id)} className="w-[50px]" />
              else if (!isLinked && def?.type === 'color' && typeof value === 'string')
                chip = <ColorChip label={label} value={value} display={formatHex(value)} disabled={readOnly} onCommit={(v) => api.setValue(node.id, id, v)} {...live(id)} className="w-[69px]" />
              return (
                <div key={id} className="relative flex h-[18px] items-center justify-between gap-2 pr-[11px] pl-[14px]">
                  {port('in', id, portKind(graph, { node: node.id, socket: id }, 'input') ?? socketKind(node.type, id, 'input'))}
                  <span className="truncate text-[12px] leading-[18px]">{label}</span>
                  {chip}
                </div>
              )
            })}
          </div>
        </>
      )}

      {!collapsed && fields.length > 0 && (
        <>
          <Separator className={inputs.length ? 'mt-[4px]' : outputs.length ? 'mt-[4px]' : 'mt-[9px]'} />
          <div className="flex flex-col gap-[6px] pt-[9px]">
            {fields.map((spec) =>
              spec === 'ramp' ? (
                <RampRows key={spec} node={node} api={api} />
              ) : (
                <FieldRow key={spec} label={fieldLabel(node.type, spec, api)}>
                  <FieldChip node={node} spec={spec} api={api} label={fieldLabel(node.type, spec, api)} />
                </FieldRow>
              ),
            )}
          </div>
        </>
      )}
      {!collapsed && <div aria-hidden className={fields.length ? 'h-[14px]' : 'h-[8px]'} />}
    </div>
  )
}

export function fieldLabel(type: string, spec: FieldSpec, api: Pick<MaterialEditorApi, 'words' | 'editor'>): string {
  if (spec === 'static:model') return api.editor.model
  if (spec === 'static:portType') return api.editor.portType
  if (spec === 'curves:channel') return api.editor.channel
  if (spec === 'curves:points') return api.editor.points
  return socketLabel(type, spec, 'field', api.words, api.editor)
}

/* ---------------- on the canvas ---------------- */

export type CardData = { materialId: string }

const HANDLE_STYLE = { width: 14, height: 14, minWidth: 0, minHeight: 0, background: 'transparent', border: 0, borderRadius: '50%', top: 9 } as const

/** A card on the canvas: its ports are handles, and the inputs that take a link being drawn wear a halo. */
export const CardNode = memo(function CardNode({ id, selected }: NodeProps) {
  const api = useMaterialEditor()
  const node = useStudioState((s) => s.doc.materials[api.materialId]?.graph.nodes[id])
  // only a reroute's ports depend on the rest of the graph (they take the kind of what flows in)
  const rerouteGraph = useStudioState((s) => (node?.type === 'reroute' ? s.doc.materials[api.materialId]?.graph : null))
  const linked = useStudioState((s) => linkedKey(s.doc.materials[api.materialId]?.graph, id))
  const issue = useVanilla(materialIssues, (s) => s.byMaterial[api.materialId]?.find((i) => i.node === id))
  const drawing = useConnection((c) => (c.inProgress && c.fromHandle ? `${c.fromHandle.nodeId}|${c.fromHandle.id ?? ''}|${c.fromHandle.type}` : ''))
  if (!node) return null
  const graph = rerouteGraph ?? api.currentGraph()
  const linkedSet = new Set(linked ? linked.split(' ') : [])

  let accepting: Set<string> | null = null
  if (drawing) {
    const [fromNode, fromHandle, type] = drawing.split('|')
    if (type === 'source' && fromNode !== id) {
      const from = { node: fromNode, socket: fromHandle.slice(4) }
      accepting = new Set((nodeDef(node.type)?.inputs ?? []).filter((input) => !checkEditorLink(graph, from, { node: id, socket: input.id }).error).map((input) => input.id))
    }
  }

  const port: PortRender = (side, socket, kind) => (
    <Handle
      type={side === 'out' ? 'source' : 'target'}
      position={side === 'out' ? Position.Right : Position.Left}
      id={`${side}:${socket}`}
      isConnectable={!api.readOnly}
      style={side === 'out' ? { ...HANDLE_STYLE, right: -1 } : { ...HANDLE_STYLE, left: -1 }}
      className="material-port"
      aria-label={kind ? `${socketLabel(node.type, socket, side, api.words, api.editor)} · ${api.editor.kinds[kind]}` : undefined}
    >
      <PortGlyph kind={kind} halo={side === 'in' && accepting?.has(socket) ? 'accept' : null} />
    </Handle>
  )

  return (
    <CardBody
      node={node}
      graph={graph}
      api={api}
      linked={linkedSet}
      port={port}
      all={api.expanded.has(id)}
      selected={selected}
      issue={issue}
      onMenu={(anchor) => api.openNodeMenu(id, anchor)}
    />
  )
})

/** A frame: a labelled, tinted area that holds the nodes in it ("Tinta del gruppo" in the frames). */
export const FrameNode = memo(function FrameNode({ id, selected }: NodeProps) {
  const api = useMaterialEditor()
  const node = useStudioState((s) => s.doc.materials[api.materialId]?.graph.nodes[id])
  if (!node) return null
  const color = typeof node.values.color === 'string' ? node.values.color : '#948cc0'
  const width = typeof node.values.width === 'number' ? node.values.width : 400
  const height = typeof node.values.height === 'number' ? node.values.height : 300
  return (
    <div
      className="relative rounded-[12px] border border-dashed"
      style={{ width, height, borderColor: `${color}3b`, background: `${color}0a`, boxShadow: selected ? `0 0 0 1px ${color}` : undefined }}
      onDoubleClick={() => !api.readOnly && api.rename(id)}
    >
      {!api.readOnly && (
        <NodeResizer
          isVisible={selected}
          minWidth={80}
          minHeight={60}
          color={color}
          onResizeEnd={(_, params) =>
            api.edit((graph) => {
              const current = graph.nodes[id]
              if (!current) return graph
              const parent = current.parent ? graph.nodes[current.parent] : undefined
              const x = (parent?.position[0] ?? 0) + params.x
              const y = (parent?.position[1] ?? 0) + params.y
              const nodes = { ...graph.nodes, [id]: { ...current, position: [x, y] as [number, number], values: { ...current.values, width: Math.round(params.width), height: Math.round(params.height) } } }
              return { ...graph, nodes }
            })
          }
        />
      )}
      <span className="pointer-events-none absolute top-[10px] left-[12px] text-[10px] leading-[14px] font-medium" style={{ color }}>
        {node.label || api.words.nodes.frame}
      </span>
    </div>
  )
})
