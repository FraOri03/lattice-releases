import { useMemo, useState, type MouseEvent } from 'react'
import { useLocale } from '@/lib/i18n'
import { ContextMenu, type MenuController, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import * as A from '@/lib/studio3d/actions'
import { materialsOf, materialUsers, type MaterialData, type SceneDoc } from '@/lib/studio3d/model'
import { materialPresets, type MaterialGraph } from '@/lib/studio3d/material'
import { useStudio, useStudioShallow } from './context'
import { RenameDialog } from './Dialogs'
import { SelectField } from './fields'
import { dragMaterial, wear } from './materialDrag'
import { useThumbnail } from './materials/thumbnails'

/**
 * The scene's materials and the presets (28.16.14, #742), each a picture of
 * what it looks like. Drag one onto an object — in the viewport, the outliner
 * or a slot — or double-click (or Enter) to put it on the selection; the menu
 * has the rest. A material no object wears stays until it is removed on
 * purpose.
 */

export function MaterialThumb({ graph, color, doubleSided = false, className = '' }: { graph: MaterialGraph; color: string; doubleSided?: boolean; className?: string }) {
  const url = useThumbnail(graph, doubleSided)
  return url ? (
    <img src={url} alt="" draggable={false} className={`aspect-square rounded-md bg-panel2 object-cover ${className}`} />
  ) : (
    // until it is drawn, and where it cannot be: the colour
    <span aria-hidden className={`block aspect-square rounded-md ${className}`} style={{ background: `radial-gradient(circle at 38% 32%, color-mix(in srgb, ${color}, white 35%), ${color} 45%, color-mix(in srgb, ${color}, black 60%))` }} />
  )
}

function Card({ name, note, graph, color, doubleSided, hint, selected, onPick, onWear, onMenu, onDragStart, readOnly }: {
  name: string
  note?: string
  graph: MaterialGraph
  color: string
  doubleSided?: boolean
  hint: string
  selected?: boolean
  readOnly: boolean
  onPick?(): void
  onWear(): void
  onMenu?(event: MouseEvent): void
  onDragStart(event: React.DragEvent): void
}) {
  return (
    <button
      type="button"
      draggable={!readOnly}
      aria-pressed={selected}
      aria-label={note ? `${name}, ${note}` : name}
      title={`${name}\n${hint}`}
      className="group min-w-0 rounded-lg border border-transparent p-1 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none aria-pressed:border-accent aria-pressed:bg-accent/10"
      onDragStart={onDragStart}
      onClick={onPick}
      onDoubleClick={onWear}
      onContextMenu={onMenu}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        onWear()
      }}
    >
      <MaterialThumb graph={graph} color={color} doubleSided={doubleSided} className="w-full" />
      <span className="mt-1 block truncate text-[11px] leading-4 text-ink">{name}</span>
      {note && <span className="block truncate text-[10px] leading-3 text-muted">{note}</span>}
    </button>
  )
}

type Sort = 'name' | 'users' | 'recent'

function sorted(doc: SceneDoc, query: string, sort: Sort): { material: MaterialData; users: number }[] {
  const needle = query.trim().toLowerCase()
  const list = Object.values(doc.materials)
    .filter((m) => m.name.toLowerCase().includes(needle))
    .map((material) => ({ material, users: materialUsers(doc, material.id) }))
  // a material is added at the end of the document's list
  if (sort === 'recent') return list.reverse()
  return list.sort((a, b) => (sort === 'users' ? b.users - a.users : 0) || a.material.name.localeCompare(b.material.name, undefined, { numeric: true }))
}

export function MaterialLibrary() {
  const api = useStudio()
  const { store, words } = api
  const w = words.material
  const locale = useLocale()
  const { doc, ids, active, readOnly } = useStudioShallow((s) => ({ doc: s.doc, ids: s.selection.ids, active: s.selection.active, readOnly: s.readOnly }))
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('name')
  const [picked, setPicked] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const list = useMemo(() => sorted(doc, query, sort), [doc, query, sort])
  const unused = useMemo(() => Object.keys(doc.materials).filter((id) => materialUsers(doc, id) === 0).length, [doc])
  const presets = materialPresets().filter((p) => p.name[locale].toLowerCase().includes(query.trim().toLowerCase()))
  const wearers = ids.filter((id) => doc.objects[id]?.type === 'mesh' || doc.objects[id]?.type === 'model')
  const note = (users: number) => (users ? w.users(users) : w.unused)

  const entries = (id: string): MenuEntry[] => {
    const users = materialUsers(doc, id)
    const shared = active && doc.objects[active] && materialsOf(doc.objects[active]).includes(id) && users > 1 ? active : null
    return [
      { id: 'assign', label: w.assign, disabled: readOnly || !wearers.length, onSelect: () => wear(store, locale, { material: id }, wearers) },
      { id: 'edit', label: w.edit, onSelect: () => api.openMaterials(id) },
      { id: 'select', label: w.selectUsers, disabled: !users, onSelect: () => A.selectObjects(store, doc.order.filter((o) => materialsOf(doc.objects[o]).includes(id))) },
      { id: 's1', separator: true },
      { id: 'rename', label: w.rename, disabled: readOnly, onSelect: () => setRenaming(id) },
      { id: 'duplicate', label: w.duplicate, disabled: readOnly, onSelect: () => setPicked(A.newMaterial(store, doc.materials[id].name, [], doc.materials[id])) },
      { id: 'single', label: w.singleUser, disabled: readOnly || !shared, onSelect: () => shared && A.makeMaterialSingleUser(store, id, shared) },
      { id: 's2', separator: true },
      { id: 'delete', label: w.deleteUsed(users), danger: true, disabled: readOnly, onSelect: () => A.deleteMaterial(store, id) },
    ]
  }
  const controller: MenuController | null = menu && doc.materials[menu.id] ? { open: true, anchor: menu, triggerRef: { current: null }, onContextMenu: () => {}, toggle: () => {}, close: () => setMenu(null) } : null

  return (
    <div className="space-y-2 p-2">
      <input type="search" aria-label={w.search} placeholder={w.search} value={query} className="field h-7 w-full px-2 py-0 text-xs" onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.stopPropagation()} />
      <SelectField label={w.sort} value={sort} options={(['name', 'users', 'recent'] as const).map((value) => ({ value, label: w.sorts[value] }))} onChange={(value) => setSort(value as Sort)} />
      <div className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-muted uppercase">
          {w.inScene} · {Object.keys(doc.materials).length}
        </h3>
        <button type="button" className="icon-btn h-6 w-6" aria-label={w.new} title={w.new} disabled={readOnly} onClick={() => setPicked(A.newMaterial(store, words.names.material, []))}>
          <CreativeIcon id="studio3d.add" size={13} />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {list.map(({ material, users }) => (
          <Card
            key={material.id}
            name={material.name}
            note={note(users)}
            graph={material.graph}
            color={material.color}
            doubleSided={material.doubleSided}
            hint={w.dragHint}
            readOnly={readOnly}
            selected={picked === material.id}
            onPick={() => setPicked(material.id)}
            onWear={() => wear(store, locale, { material: material.id }, wearers)}
            onMenu={(event) => {
              event.preventDefault()
              setPicked(material.id)
              setMenu({ x: event.clientX, y: event.clientY, id: material.id })
            }}
            onDragStart={(event) => dragMaterial(event, { material: material.id })}
          />
        ))}
      </div>
      {!list.length && <p className="text-xs text-muted">{w.noMatch}</p>}
      {picked && doc.materials[picked] && (
        <div className="flex items-center gap-1">
          <button type="button" className="btn min-w-0 flex-1 justify-center" onClick={() => api.openMaterials(picked)}>
            <CreativeIcon id="studio3d.mat.materials" size={13} />
            <span className="truncate">{w.edit}</span>
          </button>
          <button
            type="button"
            className="icon-btn h-7 w-7"
            aria-haspopup="menu"
            aria-label={doc.materials[picked].name}
            title={doc.materials[picked].name}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect()
              setMenu({ x: box.left, y: box.bottom, id: picked })
            }}
          >
            <CreativeIcon id="studio3d.mat.dots" size={14} />
          </button>
        </div>
      )}
      {unused > 0 && (
        <button type="button" className="btn w-full justify-center" disabled={readOnly} onClick={() => A.purgeMaterials(store)}>
          {w.purge(unused)}
        </button>
      )}
      <h3 className="pt-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
        {w.presets} · {presets.length}
      </h3>
      <div className="grid grid-cols-3 gap-1">
        {presets.map((preset) => (
          <Card
            key={preset.id}
            name={preset.name[locale]}
            graph={preset.graph}
            color={presetColor(preset.graph)}
            hint={w.dragHint}
            readOnly={readOnly}
            onWear={() => wear(store, locale, { preset: preset.id }, wearers)}
            onDragStart={(event) => dragMaterial(event, { preset: preset.id })}
          />
        ))}
      </div>
      {controller && menu && <ContextMenu menu={controller} label={doc.materials[menu.id].name} entries={entries(menu.id)} />}
      {renaming && doc.materials[renaming] && <RenameDialog name={doc.materials[renaming].name} onRename={(name) => A.updateMaterial(store, renaming, { name: name.trim() || doc.materials[renaming].name })} onClose={() => setRenaming(null)} />}
    </div>
  )
}

function presetColor(graph: MaterialGraph): string {
  const color = graph.nodes.pbr?.values.baseColor
  return typeof color === 'string' ? color : '#999999'
}
