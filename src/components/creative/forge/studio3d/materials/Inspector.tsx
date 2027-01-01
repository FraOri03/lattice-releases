import { useMemo, useState, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { evaluateInput, linkInto, linearToHex, nodeDef, type GraphNode, type MaterialGraph, type NodeValue, type Vec3 } from '@/lib/studio3d/material'
import type { MaterialData } from '@/lib/studio3d/model'
import { useMaterialEditor } from './editorContext'
import { ColorChip, NumberChip, SelectChip, StaticChip, TextChip } from './fields'
import { MaterialPreview } from './MaterialPreview'
import { fieldLabel } from './NodeCard'
import { CurveField, RampField } from './RampField'
import { cardLayout, FAMILY_COLORS, FAMILY_ICONS, familyOf, formatHex, formatNumber, nodeTitle, socketLabel, type FieldSpec } from './library'

/**
 * The right column ("Inspector / Materiale e nodo selezionato" in the frames):
 * the material's preview, its name and who wears it, then the selected node —
 * picked from a list of the graph's nodes — with every input and setting it
 * has, the frames' rows first and the rest under Advanced. A linked input
 * names the node that feeds it; clicking the name selects that node.
 */

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[27px] items-center justify-between gap-3">
      <span className="min-w-0 truncate pl-px text-[12px] leading-[18px] text-muted">{label}</span>
      <div className="flex w-[149px] flex-none justify-end">{children}</div>
    </div>
  )
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="pt-[6px] pb-[2px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase">{children}</p>
}

/** One input or setting of the selected node, as a 27-pixel parameter. */
function Parameter({ node, graph, id }: { node: GraphNode; graph: MaterialGraph; id: FieldSpec }) {
  const api = useMaterialEditor()
  const { words, editor, locale, readOnly } = api
  const def = nodeDef(node.type)
  const input = def?.inputs.find((i) => i.id === id)
  const prop = def?.props.find((p) => p.id === id)
  const label = editor.inspectorLabels[id] ?? (input ? socketLabel(node.type, id, 'in', words, editor) : fieldLabel(node.type, id, api))
  const live = (key: string) => ({
    onPreviewStart: api.preview.start,
    onPreview: (value: NodeValue) => api.preview.set(node.id, key, value),
    onPreviewEnd: api.preview.end,
  })
  const set = (key: string) => (value: NodeValue) => api.setValue(node.id, key, value)

  if (input) {
    const link = linkInto(graph, { node: node.id, socket: id })
    if (link) {
      const source = graph.nodes[link.from.node]
      // the colour that arrives, when it is the same everywhere; else the feeding node's family colour
      const value = input.type === 'color' ? evaluateInput(graph, node.id, id) : undefined
      const swatch = Array.isArray(value) ? linearToHex(value as Vec3) : input.type === 'color' && source ? FAMILY_COLORS[familyOf(source.type)] : null
      return (
        <Row label={label}>
          <button
            type="button"
            className="flex h-[27px] w-full min-w-0 items-center gap-2 rounded-[4px] border border-bord bg-panel2 px-[7px] text-left text-[13px] leading-[18px] font-medium text-ink hover:border-muted"
            onClick={() => source && api.select(source.id)}
          >
            {swatch && <span aria-hidden className="size-[14px] flex-none rounded-[3px]" style={{ background: swatch }} />}
            <span className="truncate">{source ? nodeTitle(source, words) : ''}</span>
          </button>
        </Row>
      )
    }
    const value = node.values[id]
    if (input.type === 'float' && typeof value === 'number')
      return (
        <Row label={label}>
          <NumberChip size="param" label={label} value={value} display={formatNumber(value, locale)} min={input.min} max={input.max} step={input.subtype === 'factor' ? 0.01 : 0.1} disabled={readOnly} onCommit={set(id)} {...live(id)} className="w-full" />
        </Row>
      )
    if (input.type === 'color' && typeof value === 'string')
      return (
        <Row label={label}>
          <ColorChip size="param" label={label} value={value} display={formatHex(value)} disabled={readOnly} onCommit={set(id)} {...live(id)} className="w-full" />
        </Row>
      )
    if (input.type === 'vector' && Array.isArray(value)) {
      const vector = value as Vec3
      const angle = id === 'rotation'
      return (
        <Row label={label}>
          <div className="grid w-full grid-cols-3 gap-1">
            {vector.map((component, axis) => (
              <NumberChip
                key={axis}
                size="param"
                label={`${label} ${'XYZ'[axis]}`}
                value={angle ? (component * 180) / Math.PI : component}
                display={formatNumber(angle ? (component * 180) / Math.PI : component, locale)}
                step={angle ? 1 : 0.1}
                disabled={readOnly}
                onCommit={(v) => api.setValue(node.id, id, vector.map((c, i) => (i === axis ? (angle ? (v * Math.PI) / 180 : v) : c)) as Vec3)}
                className="w-full px-1"
              />
            ))}
          </div>
        </Row>
      )
    }
    // an unlinked coordinate or normal: the surface's own
    return (
      <Row label={label}>
        <StaticChip size="param" className="w-full text-muted">
          {editor.inherited}
        </StaticChip>
      </Row>
    )
  }

  if (id === 'ramp') return <RampField key={node.id} node={node} />
  if (id === 'curves:points') return <CurveField key={node.id} node={node} />
  if (id === 'curves:channel') return null
  if (id.startsWith('static:')) {
    const text = id === 'static:model' ? editor.openPbr : editor.inherited
    return (
      <Row label={label}>
        <StaticChip size="param" className="w-full">
          {text}
        </StaticChip>
      </Row>
    )
  }
  if (!prop) return null
  const value = node.values[id]
  switch (prop.kind) {
    case 'enum':
      return (
        <Row label={label}>
          <SelectChip size="param" label={label} value={typeof value === 'string' ? value : prop.default} options={prop.options.map((o) => ({ value: o, label: words.options[o] ?? o }))} disabled={readOnly} onChange={set(id)} className="w-full" />
        </Row>
      )
    case 'number':
      return (
        <Row label={label}>
          <NumberChip size="param" label={label} value={typeof value === 'number' ? value : prop.default} display={formatNumber(typeof value === 'number' ? value : prop.default, locale)} min={prop.min} max={prop.max} step={0.01} disabled={readOnly} onCommit={set(id)} {...live(id)} className="w-full" />
        </Row>
      )
    case 'color':
      return (
        <Row label={label}>
          <ColorChip size="param" label={label} value={typeof value === 'string' ? value : prop.default} display={formatHex(typeof value === 'string' ? value : prop.default)} disabled={readOnly} onCommit={set(id)} {...live(id)} className="w-full" />
        </Row>
      )
    case 'string':
      return (
        <Row label={label}>
          <TextChip size="param" label={label} value={typeof value === 'string' ? value : ''} placeholder={id === 'attributeName' ? editor.attributeDefault : editor.uvMapDefault} disabled={readOnly} onCommit={set(id)} className="w-full" />
        </Row>
      )
    case 'asset':
      return (
        <Row label={label}>
          <SelectChip size="param" label={label} value={typeof value === 'string' ? value : ''} options={[{ value: '', label: editor.noImage }, ...api.images.map((image) => ({ value: image.id, label: image.name }))]} disabled={readOnly} onChange={(v) => api.setValue(node.id, id, v || null)} className="w-full" />
        </Row>
      )
    case 'bool':
      return (
        <Row label={label}>
          <input type="checkbox" aria-label={label} className="accent-[var(--accent)]" checked={value === true} disabled={readOnly} onChange={(event) => api.setValue(node.id, id, event.target.checked)} />
        </Row>
      )
    default:
      return null
  }
}

export function Inspector({
  material,
  graph,
  selected,
  users,
  geometry,
  onGeometry,
  onMaterialMenu,
}: {
  material: MaterialData
  graph: MaterialGraph
  selected: string | null
  users: string[]
  geometry: 'sphere' | 'cube'
  onGeometry(geometry: 'sphere' | 'cube'): void
  onMaterialMenu(anchor: HTMLElement): void
}) {
  const api = useMaterialEditor()
  const { words, editor } = api
  const [advanced, setAdvanced] = useState(false)
  const node = selected ? graph.nodes[selected] : undefined
  const def = node ? nodeDef(node.type) : undefined
  const family = node ? familyOf(node.type) : null
  // the list of nodes changes with their names, not with their values
  const names = JSON.stringify(Object.values(graph.nodes).filter((n) => n.type !== 'frame').map((n) => [n.id, nodeTitle(n, words)]))
  const options = useMemo(
    () =>
      (JSON.parse(names) as [string, string][]).map(([id, title]) => (
        <option key={id} value={id}>
          {title}
        </option>
      )),
    [names],
  )

  let main: FieldSpec[] = []
  let rest: FieldSpec[] = []
  let settings: FieldSpec[] = []
  if (node && def) {
    const layout = cardLayout(node.type)
    const inputs = def.inputs.map((i) => i.id)
    main = [...layout.inputs, ...layout.fields.filter((f) => inputs.includes(f))]
    rest = inputs.filter((id) => !main.includes(id))
    settings = [...layout.fields.filter((f) => !inputs.includes(f)), ...def.props.map((p) => (p.kind === 'ramp' ? 'ramp' : p.kind === 'curves' ? 'curves:points' : p.id)).filter((id) => !layout.fields.includes(id))]
    settings = [...new Set(settings)]
    if (main.length === 0 && rest.length) {
      main = rest
      rest = []
    }
  }
  const linkedCount = node ? graph.links.filter((link) => link.to.node === node.id).length : 0

  return (
    <aside aria-label={editor.nodeProps} className="flex min-h-0 w-[324px] flex-none flex-col overflow-y-auto border-l border-bord bg-panel px-[15px] pb-4">
      <div className="flex h-[47px] flex-none items-center justify-between pt-[3px]">
        <h2 className="text-[16px] leading-[24px] font-semibold text-ink">{editor.previewTitle}</h2>
        <button type="button" aria-label={editor.nodeMenu} title={editor.nodeMenu} className="grid size-[24px] place-items-center rounded text-muted hover:bg-panel2 hover:text-ink" onClick={(event) => onMaterialMenu(event.currentTarget)}>
          <CreativeIcon id="studio3d.mat.dots" size={16} />
        </button>
      </div>
      <MaterialPreview material={material} geometry={geometry} onGeometry={onGeometry} words={editor} />
      <p className="mt-[15px] truncate text-[12px] leading-[18px] font-semibold text-ink">{material.name}</p>
      <p className="mt-[2px] truncate text-[12px] leading-[18px] text-muted">{users.length ? users.join(' · ') : editor.unassigned}</p>
      <div aria-hidden className="mt-[13px] h-px flex-none bg-bord" />
      <h2 className="mt-[14px] text-[16px] leading-[24px] font-semibold text-ink">{editor.nodeProps}</h2>

      <div className="relative mt-[8px] flex h-[36px] flex-none items-center gap-[10px] rounded-[6px] border border-bord bg-panel2 pr-[10px] pl-[7px] focus-within:border-accent">
        {family ? (
          <span aria-hidden style={{ color: FAMILY_COLORS[family] }}>
            <CreativeIcon id={FAMILY_ICONS[family]} size={18} />
          </span>
        ) : (
          <span className="size-[18px]" />
        )}
        <span className="min-w-0 flex-1 truncate text-[13px] leading-[18px] font-medium text-ink">{node ? nodeTitle(node, words) : editor.noSelection}</span>
        {node && family && <span className="flex-none truncate text-[12px] leading-[18px] text-muted">{node.type === 'pbr' ? editor.openPbr : editor.families[family]}</span>}
        <span className="flex-none text-muted">
          <CreativeIcon id="studio3d.mat.chevronDown" size={12} />
        </span>
        <select aria-label={editor.nodeProps} className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0" value={node?.id ?? ''} onChange={(event) => event.target.value && api.select(event.target.value)}>
          {!node && <option value="">{editor.noSelection}</option>}
          {options}
        </select>
      </div>

      {node ? (
        <div className="mt-[14px] space-y-[8px]">
          {main.length > 0 && <SectionTitle>{family === 'shader' ? editor.surface : editor.inputs}</SectionTitle>}
          {main.map((id) => (
            <Parameter key={id} node={node} graph={graph} id={id} />
          ))}
          {settings.length > 0 && <SectionTitle>{editor.settings}</SectionTitle>}
          {settings.map((id) => (
            <Parameter key={id} node={node} graph={graph} id={id} />
          ))}
          {rest.length > 0 && (
            <>
              <button type="button" aria-expanded={advanced} className="flex w-full items-center gap-1 pt-[6px] text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase hover:text-ink" onClick={() => setAdvanced(!advanced)}>
                <span className={`inline-block transition-transform ${advanced ? 'rotate-90' : ''}`}>
                  <CreativeIcon id="studio3d.mat.chevronRight" size={10} />
                </span>
                {editor.advanced}
              </button>
              {advanced && rest.map((id) => <Parameter key={id} node={node} graph={graph} id={id} />)}
            </>
          )}
          <div aria-hidden className="!mt-[18px] h-px bg-bord" />
          <p className="flex items-center gap-2 pt-[10px] text-[12px] leading-[18px] text-muted">
            <CreativeIcon id="studio3d.mat.link" size={16} />
            {editor.linkedInputs(linkedCount)}
          </p>
        </div>
      ) : (
        <p className="mt-[14px] text-[12px] leading-[18px] text-muted">{editor.noSelection}</p>
      )}
    </aside>
  )
}
