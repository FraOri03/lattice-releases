import { useMemo, useState, type ReactNode } from 'react'
import { ContextMenu, menuTriggerProps, useMenu } from '@/components/ui/ContextMenu'
import { useLocale } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { beginPreview, cancelPreview, commitPreview, setPreview, type StudioStore } from '@/lib/studio3d/editor'
import * as A from '@/lib/studio3d/actions'
import {
  isAncestor,
  materialUsers,
  meshUsers,
  patchMaterial,
  type CameraData,
  type LightData,
  type MaterialData,
  type Modifier,
  type ModifierType,
  type SceneDoc,
  type SceneObject,
  type Vec3,
} from '@/lib/studio3d/model'
import { bounds, stats } from '@/lib/studio3d/mesh/topology'
import { evaluate } from '@/lib/studio3d/mesh/modifiers'
import { MAP_KINDS, readMaps, type MapKind, type TextureMap } from '@/lib/studio3d/material/maps'
import { useStudio, useStudioShallow } from './context'
import { ColorField, NumberField, Section, SelectField, Toggle, Vec3Field } from './fields'
import type { StudioWords } from './words'
import { useEditorWords } from './materials/editorWords'
import { MaterialLibrary, MaterialThumb } from './MaterialLibrary'
import { acceptMaterial, droppedMaterial, wear } from './materialDrag'

/**
 * The properties of what is selected (the active object), in tabs: the object
 * itself, its modifiers, its material, its own data (a light's colour, a
 * camera's lens…), and the scene. A dragged field shows its value live and
 * lands in the history once.
 */

type Tab = 'object' | 'modifiers' | 'material' | 'data' | 'library' | 'scene'

const TAB_ICON: Record<Tab, string> = {
  object: 'studio3d.object',
  modifiers: 'studio3d.modifier',
  material: 'studio3d.materialTab',
  data: 'studio3d.meshData',
  library: 'studio3d.mat.materials',
  scene: 'studio3d.scene',
}

/* ---------------- live edits ---------------- */

function patchObjectDoc(doc: SceneDoc, id: string, patch: Partial<SceneObject>): SceneDoc {
  const object = doc.objects[id]
  return object ? { ...doc, objects: { ...doc.objects, [id]: { ...object, ...patch } as SceneObject } } : doc
}

/** A field's drag as a preview: shown live, one history step when it ends. */
function scrub(store: StudioStore, label: string, apply: (doc: SceneDoc, value: never) => SceneDoc) {
  return {
    onDragStart: () => beginPreview(store),
    onPreview: (value: unknown) => {
      const base = store.getState().previewBase
      if (base) setPreview(store, { doc: apply(base.doc, value as never) })
    },
    onDragEnd: (commit: boolean) => (commit ? commitPreview(store, label) : cancelPreview(store)),
  }
}

/* ---------------- the panel ---------------- */

export function Properties() {
  const api = useStudio()
  const { words } = api
  const { doc, active, count, readOnly } = useStudioShallow((s) => {
    const id = s.edit?.objectId ?? s.selection.active
    return { doc: s.doc, active: id && s.doc.objects[id] ? s.doc.objects[id] : null, count: s.selection.ids.length, readOnly: s.readOnly }
  })
  const [tab, setTab] = useState<Tab>('object')
  const tabs: Tab[] = active
    ? ['object', ...(active.type === 'mesh' ? (['modifiers'] as Tab[]) : []), ...(active.type === 'mesh' || active.type === 'model' ? (['material'] as Tab[]) : []), 'data', 'library', 'scene']
    : ['library', 'scene']
  const current = tabs.includes(tab) ? tab : active ? tabs[0] : 'scene'
  const label: Record<Tab, string> = { object: words.properties.object, modifiers: words.properties.modifiers, material: words.properties.material, data: words.properties.data, library: words.material.library, scene: words.properties.scene }

  return (
    <div className="flex min-h-0 flex-1">
      <div role="tablist" aria-orientation="vertical" aria-label={words.properties.tabs} className="flex w-9 flex-none flex-col items-center gap-0.5 border-r border-bord py-1.5">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`studio3d-tab-${id}`}
            aria-selected={current === id}
            aria-controls="studio3d-tabpanel"
            aria-label={label[id]}
            title={label[id]}
            onClick={() => setTab(id)}
            onKeyDown={(event) => {
              const at = tabs.indexOf(id)
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                event.stopPropagation()
                const next = tabs[(at + (event.key === 'ArrowDown' ? 1 : tabs.length - 1)) % tabs.length]
                setTab(next)
                document.getElementById(`studio3d-tab-${next}`)?.focus()
              }
            }}
            tabIndex={current === id ? 0 : -1}
            className="grid size-7 place-items-center rounded-md text-muted hover:bg-panel2 hover:text-ink aria-selected:bg-accent/15 aria-selected:text-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <CreativeIcon id={TAB_ICON[id]} size={15} />
          </button>
        ))}
      </div>
      <div id="studio3d-tabpanel" role="tabpanel" aria-labelledby={`studio3d-tab-${current}`} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-10 border-b border-bord bg-panel px-3 py-2">
          <div className="text-[11px] font-semibold tracking-wide text-muted uppercase">{label[current]}</div>
          {active && current !== 'scene' && current !== 'library' && (
            <div className="truncate text-xs text-ink">
              {active.name}
              {count > 1 && <span className="ml-1 text-muted">{words.properties.multiple(count)}</span>}
            </div>
          )}
        </div>
        <fieldset disabled={readOnly} className="min-w-0">
          {current === 'object' && active && <ObjectTab object={active} doc={doc} />}
          {current === 'modifiers' && active?.type === 'mesh' && <ModifiersTab object={active} />}
          {current === 'material' && active && (active.type === 'mesh' || active.type === 'model') && <MaterialTab object={active} doc={doc} />}
          {current === 'data' && active && <DataTab object={active} doc={doc} />}
          {current === 'library' && <MaterialLibrary />}
          {current === 'scene' && <SceneTab doc={doc} />}
          {!active && current !== 'scene' && current !== 'library' && <p className="p-3 text-xs text-muted">{words.properties.nothing}</p>}
        </fieldset>
      </div>
    </div>
  )
}

function NameField({ value, label, onCommit }: { value: string; label: string; onCommit(value: string): void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-20 flex-none truncate text-muted">{label}</span>
      <input
        key={value}
        className="field h-7 min-w-0 flex-1 py-0 text-xs"
        defaultValue={value}
        onBlur={(event) => event.currentTarget.value !== value && onCommit(event.currentTarget.value)}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            event.currentTarget.value = value
            event.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-2 text-xs">
      <span className="truncate text-muted">{label}</span>
      {children}
    </div>
  )
}

/* ---------------- object ---------------- */

function ObjectTab({ object, doc }: { object: SceneObject; doc: SceneDoc }) {
  const { store, words } = useStudio()
  const w = words.properties
  const id = object.id
  const transform = (key: 'position' | 'rotation' | 'scale') => ({
    ...scrub(store, words.labels.transform, (d, value: Vec3) => patchObjectDoc(d, id, { [key]: value })),
    onCommit: (value: Vec3) => A.setTransform(store, id, { [key]: value }),
  })
  const size = useMemo(() => {
    if (object.type !== 'mesh') return null
    const mesh = doc.meshes[object.meshId]
    const box = mesh ? bounds(object.modifiers.some((m) => m.enabled) ? evaluate(mesh, object.modifiers) : mesh) : null
    return box ? ([0, 1, 2].map((k) => box.max[k] - box.min[k]) as Vec3) : null
  }, [doc.meshes, object])
  const parents = doc.order.filter((other) => other !== id && !isAncestor(doc, id, other))
  return (
    <>
      <Section title={w.name}>
        <NameField label={w.name} value={object.name} onCommit={(name) => A.renameObject(store, id, name)} />
      </Section>
      <Section title={words.labels.transform}>
        <Vec3Field label={w.location} value={object.position} step={0.1} unit="" {...transform('position')} />
        <Vec3Field label={w.rotation} value={object.rotation} step={1} unit="°" precision={2} {...transform('rotation')} />
        <Vec3Field label={w.scale} value={object.scale} step={0.05} {...transform('scale')} />
        {size && (
          <Vec3Field
            label={w.dimensions}
            value={size.map((v, k) => Math.abs(v * object.scale[k])) as Vec3}
            step={0.1}
            min={0}
            onCommit={(next) => {
              const scale = object.scale.map((s, k) => (size[k] > 1e-9 ? (next[k] / size[k]) * Math.sign(s || 1) : s)) as Vec3
              A.setTransform(store, id, { scale })
            }}
          />
        )}
      </Section>
      <Section title={w.parent}>
        <SelectField
          label={w.parent}
          value={object.parentId ?? ''}
          options={[{ value: '', label: w.noParent }, ...parents.map((other) => ({ value: other, label: doc.objects[other].name }))]}
          onChange={(value) => A.setParent(store, [id], value || null)}
        />
      </Section>
      <Section title={w.visibility}>
        <Toggle label={w.hidden} checked={object.hidden} onChange={(value) => A.setHidden(store, [id], value)} />
        <Toggle label={w.selectable} checked={!object.locked} onChange={(value) => A.setLocked(store, [id], !value)} />
      </Section>
      {(object.type === 'mesh' || object.type === 'model') && (
        <Section title={w.shading}>
          {object.type === 'mesh' && <Toggle label={w.smooth} checked={object.smooth} onChange={(value) => A.updateObject(store, id, { smooth: value }, value ? 'shade smooth' : 'shade flat')} />}
          <Toggle label={w.castShadow} checked={object.castShadow} onChange={(value) => A.updateObject(store, id, { castShadow: value })} hint={words.renderSoon} />
          <Toggle label={w.receiveShadow} checked={object.receiveShadow} onChange={(value) => A.updateObject(store, id, { receiveShadow: value })} hint={words.renderSoon} />
        </Section>
      )}
    </>
  )
}

/* ---------------- modifiers ---------------- */

const MODIFIER_ICON: Record<ModifierType, string> = {
  subdivision: 'studio3d.subdivision',
  mirror: 'studio3d.mirror',
  array: 'studio3d.array',
  solidify: 'studio3d.solidify',
  bevel: 'studio3d.bevel',
}

function ModifiersTab({ object }: { object: Extract<SceneObject, { type: 'mesh' }> }) {
  const { store, words } = useStudio()
  const menu = useMenu()
  const w = words.modifiers
  const types: ModifierType[] = ['subdivision', 'mirror', 'array', 'solidify', 'bevel']
  return (
    <div className="space-y-2 p-3">
      <button type="button" className="btn w-full" {...menuTriggerProps(menu)}>
        <CreativeIcon id="studio3d.add" size={13} />
        {w.add}
      </button>
      {menu.open && (
        <ContextMenu
          menu={menu}
          label={w.add}
          entries={types.map((type) => ({ id: type, label: w[type], onSelect: () => A.addModifier(store, type, [object.id]) }))}
        />
      )}
      {!object.modifiers.length && <p className="text-xs text-muted">{w.none}</p>}
      {object.modifiers.map((modifier, index) => (
        <ModifierCard key={modifier.id} objectId={object.id} modifier={modifier} first={index === 0} last={index === object.modifiers.length - 1} words={words} />
      ))}
    </div>
  )
}

function ModifierCard({ objectId, modifier, first, last, words }: { objectId: string; modifier: Modifier; first: boolean; last: boolean; words: StudioWords }) {
  const { store } = useStudio()
  const w = words.modifiers
  const set = (patch: Partial<Modifier>) => A.updateModifier(store, objectId, modifier.id, patch)
  const live = (key: string) => ({
    ...scrub(store, words.labels.modifier, (doc, value: number) => {
      const object = doc.objects[objectId]
      if (!object || object.type !== 'mesh') return doc
      return patchObjectDoc(doc, objectId, { modifiers: object.modifiers.map((m) => (m.id === modifier.id ? ({ ...m, [key]: value } as Modifier) : m)) })
    }),
    onCommit: (value: number) => set({ [key]: value } as Partial<Modifier>),
  })
  return (
    <section className="rounded-lg border border-bord bg-panel2/40">
      <div className="flex items-center gap-1 border-b border-bord px-2 py-1">
        <CreativeIcon id={MODIFIER_ICON[modifier.type]} size={13} className="text-muted" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{w[modifier.type]}</span>
        <button type="button" className="icon-btn h-6 w-6" aria-pressed={modifier.enabled} aria-label={w.enabled} title={w.enabled} onClick={() => set({ enabled: !modifier.enabled })}>
          <CreativeIcon id={modifier.enabled ? 'studio3d.visible' : 'studio3d.hidden'} size={13} />
        </button>
        <button type="button" className="icon-btn h-6 w-6" disabled={first} aria-label={w.up} title={w.up} onClick={() => A.moveModifier(store, objectId, modifier.id, -1)}>
          <CreativeIcon id="studio3d.collapse" size={12} className="rotate-180" />
        </button>
        <button type="button" className="icon-btn h-6 w-6" disabled={last} aria-label={w.down} title={w.down} onClick={() => A.moveModifier(store, objectId, modifier.id, 1)}>
          <CreativeIcon id="studio3d.collapse" size={12} />
        </button>
        <button type="button" className="icon-btn icon-btn-danger h-6 w-6" aria-label={w.remove} title={w.remove} onClick={() => A.removeModifier(store, objectId, modifier.id)}>
          <CreativeIcon id="studio3d.close" size={12} />
        </button>
      </div>
      <div className="space-y-1.5 p-2">
        {modifier.type === 'subdivision' && (
          <Row label={w.levels}>
            <NumberField label={w.levels} showLabel={false} value={modifier.levels} step={1} integer min={0} max={5} precision={0} {...live('levels')} />
          </Row>
        )}
        {modifier.type === 'mirror' && (
          <>
            <Row label={w.axes}>
              <div className="flex gap-1">
                {(['X', 'Y', 'Z'] as const).map((axis, k) => (
                  <button
                    key={axis}
                    type="button"
                    aria-pressed={modifier.axes[k]}
                    className="h-7 flex-1 rounded-md border border-bord text-xs aria-pressed:border-accent aria-pressed:bg-accent/15 aria-pressed:text-accent"
                    onClick={() => set({ axes: modifier.axes.map((v, i) => (i === k ? !v : v)) as [boolean, boolean, boolean] })}
                  >
                    {axis}
                  </button>
                ))}
              </div>
            </Row>
            <Toggle label={w.merge} checked={modifier.merge} onChange={(value) => set({ merge: value })} />
          </>
        )}
        {modifier.type === 'array' && (
          <>
            <Row label={w.count}>
              <NumberField label={w.count} showLabel={false} value={modifier.count} step={1} integer min={1} max={1000} precision={0} {...live('count')} />
            </Row>
            <Toggle label={w.relative} checked={modifier.relative} onChange={(value) => set({ relative: value })} />
            <Vec3Field label={w.offset} value={modifier.offset} step={0.05} onCommit={(offset) => set({ offset })} />
          </>
        )}
        {modifier.type === 'solidify' && (
          <Row label={w.thickness}>
            <NumberField label={w.thickness} showLabel={false} value={modifier.thickness} step={0.01} precision={3} {...live('thickness')} />
          </Row>
        )}
        {modifier.type === 'bevel' && (
          <>
            <Row label={w.width}>
              <NumberField label={w.width} showLabel={false} value={modifier.width} step={0.005} min={0} precision={3} {...live('width')} />
            </Row>
            <Row label={w.segments}>
              <NumberField label={w.segments} showLabel={false} value={modifier.segments} step={1} integer min={1} max={64} precision={0} {...live('segments')} />
            </Row>
            <Row label={w.profile}>
              <NumberField label={w.profile} showLabel={false} value={modifier.profile} step={0.05} min={0} max={1} precision={2} {...live('profile')} />
            </Row>
            <Row label={w.angle}>
              <NumberField label={w.angle} showLabel={false} value={modifier.angle} step={1} min={0} max={180} precision={0} unit="°" {...live('angle')} />
            </Row>
          </>
        )}
        <button type="button" className="btn w-full" onClick={() => A.applyModifierToMesh(store, objectId, modifier.id)}>
          {w.apply}
        </button>
      </div>
    </section>
  )
}

/* ---------------- material ---------------- */

function MaterialTab({ object, doc }: { object: Extract<SceneObject, { type: 'mesh' | 'model' }>; doc: SceneDoc }) {
  const api = useStudio()
  const { store, words } = api
  const editorWords = useEditorWords()
  const locale = useLocale()
  const [over, setOver] = useState<number | null>(null)
  const others = useStudioShallow((s) => ({ count: s.selection.active === object.id ? s.selection.ids.length - 1 : 0 })).count
  const w = words.material
  const materials = Object.values(doc.materials)
  // a mesh has slots (28.16.5), a model one override: the slot in view is the one these fields edit
  const slots = object.type === 'mesh' ? object.slots : [object.materialId]
  const [slotIndex, setSlotIndex] = useState(0)
  const slot = Math.min(slotIndex, slots.length - 1)
  const materialId = slots[slot] ?? null
  // Edit Mode on this object: its selected faces can take the slot (28.16.7)
  const { editing, hasFaces } = useStudioShallow((s) => ({ editing: s.mode === 'edit' && s.edit?.objectId === object.id, hasFaces: !!s.edit && s.edit.selection.faces.size > 0 }))
  const material = materialId ? doc.materials[materialId] : undefined
  const images = useStore((s) => s.assets)
  const [picking, setPicking] = useState(false)
  const projectImages = Object.values(images).filter((asset) => asset.projectId === api.projectId && asset.kind === 'image' && !asset.deletedAt)
  const set = (patch: Partial<MaterialData>) => material && A.updateMaterial(store, material.id, patch)
  const live = (key: keyof MaterialData) => ({
    ...scrub(store, words.labels.material, (d, value: never) => {
      const current = material ? d.materials[material.id] : undefined
      // through the graph, so a drag that ends in a preview commit leaves graph and flat fields agreeing
      return current ? { ...d, materials: { ...d.materials, [current.id]: patchMaterial(current, { [key]: value }) } } : d
    }),
    onCommit: (value: number | string) => set({ [key]: value } as Partial<MaterialData>),
  })
  return (
    <>
      <Section title={w.slot}>
        {object.type === 'mesh' && (
          <div className="space-y-1">
            <div role="listbox" aria-label={w.slots} className="max-h-32 overflow-auto rounded-md border border-bord">
              {slots.map((id, index) => (
                <button
                  key={index}
                  type="button"
                  role="option"
                  aria-selected={index === slot}
                  title={w.dropSlot}
                  className={`flex w-full items-center gap-2 px-2 py-1 text-left text-xs hover:bg-panel2 aria-selected:bg-accent/15 ${over === index ? 'outline outline-1 -outline-offset-1 outline-accent' : ''}`}
                  onClick={() => setSlotIndex(index)}
                  onDragOver={(event) => acceptMaterial(event) && setOver(index)}
                  onDragLeave={() => setOver(null)}
                  onDrop={(event) => {
                    event.preventDefault()
                    setOver(null)
                    const payload = droppedMaterial(event)
                    if (payload && wear(store, locale, payload, [object.id], index)) setSlotIndex(index)
                  }}
                >
                  <span className="w-4 flex-none text-right text-muted tabular-nums">{index + 1}</span>
                  {id && doc.materials[id] && <MaterialThumb graph={doc.materials[id].graph} color={doc.materials[id].color} doubleSided={doc.materials[id].doubleSided} className="w-5 flex-none rounded" />}
                  <span className="min-w-0 flex-1 truncate">{id && doc.materials[id] ? doc.materials[id].name : w.none}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-1">
              <button type="button" className="btn" onClick={() => A.addSlot(store, object.id) && setSlotIndex(slots.length)}>
                <CreativeIcon id="studio3d.add" size={12} />
                {w.addSlot}
              </button>
              <button type="button" className="btn" disabled={slots.length <= 1} onClick={() => A.removeSlot(store, object.id, slot) || api.context.ui.notify(w.slotInUse)}>
                {w.removeSlot}
              </button>
            </div>
          </div>
        )}
        <SelectField
          label={w.slot}
          value={materialId ?? ''}
          options={[{ value: '', label: w.none }, ...materials.map((m) => ({ value: m.id, label: m.name }))]}
          onChange={(value) => A.assignMaterial(store, value || null, [object.id], slot)}
        />
        {object.type === 'mesh' && editing && (
          <div className="flex flex-wrap gap-1">
            <button type="button" className="btn" disabled={!hasFaces} onClick={() => A.assignSlotToFaces(store, slot)}>
              {words.uv.assignFaces}
            </button>
            <button type="button" className="btn" onClick={() => A.selectSlotFaces(store, slot)}>
              {words.uv.selectFaces}
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn" onClick={() => A.newMaterial(store, words.names.material, [object.id], undefined, slot)}>
            <CreativeIcon id="studio3d.add" size={12} />
            {w.new}
          </button>
          {material && (
            <>
              <button type="button" className="btn" onClick={() => A.newMaterial(store, material.name, [object.id], material, slot)}>
                {w.duplicate}
              </button>
              <button type="button" className="btn" onClick={() => A.assignMaterial(store, null, [object.id], slot)}>
                {w.unlink}
              </button>
              <button type="button" className="btn" onClick={() => A.deleteMaterial(store, material.id)}>
                {w.deleteUsed(materialUsers(doc, material.id))}
              </button>
            </>
          )}
        </div>
        {others > 0 && (
          <button type="button" className="btn w-full justify-center" onClick={() => A.linkMaterials(store)}>
            {w.linkSelected}
          </button>
        )}
        {material && (
          <div className="flex items-center gap-2">
            <MaterialThumb graph={material.graph} color={material.color} doubleSided={material.doubleSided} className="w-16 flex-none" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-xs font-medium text-ink">{material.name}</p>
              <p className="text-[11px] text-muted">{w.users(materialUsers(doc, material.id))}</p>
              {materialUsers(doc, material.id) > 1 && (
                <button type="button" className="btn" onClick={() => A.makeMaterialSingleUser(store, material.id, object.id)}>
                  {w.singleUser}
                </button>
              )}
            </div>
          </div>
        )}
        {material && (
          <button type="button" className="btn w-full justify-center" onClick={() => api.openMaterials(material.id)}>
            <CreativeIcon id="studio3d.mat.materials" size={13} />
            {editorWords.openEditor}
          </button>
        )}
      </Section>
      {material && (
        <>
          <Section title={w.surface}>
            <NameField label={w.name} value={material.name} onCommit={(name) => set({ name: name.trim() || material.name })} />
            <ColorField label={w.color} value={material.color} {...live('color')} onCommit={(color) => set({ color })} />
            <Row label={w.metalness}>
              <NumberField label={w.metalness} showLabel={false} value={material.metalness} step={0.01} min={0} max={1} precision={2} {...live('metalness')} />
            </Row>
            <Row label={w.roughness}>
              <NumberField label={w.roughness} showLabel={false} value={material.roughness} step={0.01} min={0} max={1} precision={2} {...live('roughness')} />
            </Row>
            <Row label={w.opacity}>
              <NumberField label={w.opacity} showLabel={false} value={material.opacity} step={0.01} min={0} max={1} precision={2} {...live('opacity')} />
            </Row>
            <Row label={w.transmission}>
              <NumberField label={w.transmission} showLabel={false} value={material.transmission} step={0.01} min={0} max={1} precision={2} {...live('transmission')} />
            </Row>
            <Row label={w.ior}>
              <NumberField label={w.ior} showLabel={false} value={material.ior} step={0.01} min={1} max={3} precision={3} {...live('ior')} />
            </Row>
            <Row label={w.clearcoat}>
              <NumberField label={w.clearcoat} showLabel={false} value={material.clearcoat} step={0.01} min={0} max={1} precision={2} {...live('clearcoat')} />
            </Row>
            <Toggle label={w.doubleSided} checked={material.doubleSided} onChange={(value) => set({ doubleSided: value })} />
          </Section>
          <Section title={w.emission} defaultOpen={material.emissiveStrength > 0}>
            <ColorField label={w.emission} value={material.emissive} {...live('emissive')} onCommit={(emissive) => set({ emissive })} />
            <Row label={w.emissionStrength}>
              <NumberField label={w.emissionStrength} showLabel={false} value={material.emissiveStrength} step={0.05} min={0} max={1000} precision={2} {...live('emissiveStrength')} />
            </Row>
          </Section>
          <Section title={w.texture} defaultOpen={!!material.textureAssetId}>
            <div className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{material.textureAssetId ? images[material.textureAssetId]?.name ?? w.noTexture : w.noTexture}</span>
              <button type="button" className="btn" onClick={() => setPicking(true)}>
                <CreativeIcon id="studio3d.image" size={12} />
                {words.assets.image}
              </button>
              {material.textureAssetId && (
                <button type="button" className="icon-btn h-7 w-7" aria-label={w.noTexture} title={w.noTexture} onClick={() => set({ textureAssetId: null })}>
                  <CreativeIcon id="studio3d.close" size={12} />
                </button>
              )}
            </div>
            {material.textureAssetId && (
              <Row label={w.textureScale}>
                <NumberField label={w.textureScale} showLabel={false} value={material.textureScale} step={0.05} min={0.001} precision={3} {...live('textureScale')} />
              </Row>
            )}
            {picking && (
              <div role="listbox" aria-label={words.assets.image} className="max-h-48 overflow-auto rounded-md border border-bord">
                {!projectImages.length && <p className="p-2 text-xs text-muted">{words.assets.noImages}</p>}
                {projectImages.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    role="option"
                    aria-selected={material.textureAssetId === asset.id}
                    className="block w-full truncate px-2 py-1 text-left text-xs hover:bg-panel2 aria-selected:bg-accent/15"
                    onClick={() => {
                      set({ textureAssetId: asset.id })
                      setPicking(false)
                    }}
                  >
                    {asset.name}
                  </button>
                ))}
              </div>
            )}
          </Section>
          <MapsSection material={material} images={projectImages} />
          <p className="px-3 py-2 text-[11px] text-muted">{w.previewHint}</p>
        </>
      )}
    </>
  )
}

/* ---------------- data ---------------- */

function DataTab({ object, doc }: { object: SceneObject; doc: SceneDoc }) {
  const { store, words } = useStudio()
  const assets = useStore((s) => s.assets)
  if (object.type === 'light') return <LightPanel object={object} />
  if (object.type === 'camera') return <CameraDataPanel object={object} active={doc.activeCameraId === object.id} />
  if (object.type === 'empty') {
    const w = words.empty
    return (
      <Section title={words.kinds.empty}>
        <SelectField
          label={w.display}
          value={object.display}
          options={(['axes', 'cube', 'sphere'] as const).map((value) => ({ value, label: w[value] }))}
          onChange={(display) => A.updateObject(store, object.id, { display })}
        />
        <Row label={w.size}>
          <NumberField label={w.size} showLabel={false} value={object.size} step={0.05} min={0.001} onCommit={(size) => A.updateObject(store, object.id, { size })} />
        </Row>
      </Section>
    )
  }
  if (object.type === 'model') {
    const asset = assets[object.assetId]
    return (
      <Section title={words.properties.asset}>
        <p className="text-xs">{asset?.name ?? words.properties.missingAsset}</p>
        {asset && <p className="text-[11px] text-muted uppercase">{asset.ext}</p>}
      </Section>
    )
  }
  const mesh = doc.meshes[object.meshId]
  const counts = mesh ? stats(mesh) : null
  const evaluated = mesh && object.modifiers.some((m) => m.enabled) ? stats(evaluate(mesh, object.modifiers)) : null
  return (
    <Section title={words.properties.statistics}>
      {counts && (
        <ul className="space-y-0.5 text-xs tabular-nums">
          <li>{words.status.verts(counts.verts, evaluated?.verts ?? counts.verts)}</li>
          <li>{words.status.edges(counts.edges, evaluated?.edges ?? counts.edges)}</li>
          <li>{words.status.faces(counts.faces, evaluated?.faces ?? counts.faces)}</li>
          <li>{words.status.tris(evaluated?.tris ?? counts.tris)}</li>
        </ul>
      )}
      <p className="text-[11px] text-muted">{words.material.users(meshUsers(doc, object.meshId))}</p>
    </Section>
  )
}

function LightPanel({ object }: { object: Extract<SceneObject, { type: 'light' }> }) {
  const { store, words } = useStudio()
  const w = words.light
  const light = object.light
  const set = (patch: Partial<LightData>) => A.updateObject(store, object.id, { light: { ...light, ...patch } }, 'light')
  const live = (key: keyof LightData) => ({
    ...scrub(store, words.labels.light, (doc, value: never) => {
      const current = doc.objects[object.id]
      return current?.type === 'light' ? patchObjectDoc(doc, object.id, { light: { ...current.light, [key]: value } }) : doc
    }),
    onCommit: (value: number | string) => set({ [key]: value } as Partial<LightData>),
  })
  return (
    <Section title={words.kinds.light}>
      <SelectField label={w.type} value={light.kind} options={(['point', 'spot', 'sun', 'area'] as const).map((value) => ({ value, label: w[value] }))} onChange={(kind) => set({ kind })} />
      <ColorField label={w.color} value={light.color} {...live('color')} onCommit={(color) => set({ color })} />
      <Row label={w.intensity}>
        <NumberField label={w.intensity} showLabel={false} value={light.intensity} step={light.kind === 'sun' ? 0.1 : 1} min={0} precision={2} {...live('intensity')} />
      </Row>
      {(light.kind === 'point' || light.kind === 'spot') && (
        <Row label={w.range}>
          <NumberField label={w.range} showLabel={false} value={light.range} step={0.1} min={0} precision={2} {...live('range')} />
        </Row>
      )}
      {light.kind === 'spot' && (
        <>
          <Row label={w.angle}>
            <NumberField label={w.angle} showLabel={false} value={light.angle} step={1} min={1} max={179} unit="°" precision={1} {...live('angle')} />
          </Row>
          <Row label={w.blend}>
            <NumberField label={w.blend} showLabel={false} value={light.blend} step={0.01} min={0} max={1} precision={2} {...live('blend')} />
          </Row>
        </>
      )}
      {light.kind === 'area' && (
        <>
          <Row label={w.width}>
            <NumberField label={w.width} showLabel={false} value={light.width} step={0.05} min={0.001} precision={3} {...live('width')} />
          </Row>
          <Row label={w.height}>
            <NumberField label={w.height} showLabel={false} value={light.height} step={0.05} min={0.001} precision={3} {...live('height')} />
          </Row>
        </>
      )}
      <Toggle label={w.castShadow} checked={light.castShadow} onChange={(castShadow) => set({ castShadow })} hint={words.renderSoon} />
    </Section>
  )
}

function CameraDataPanel({ object, active }: { object: Extract<SceneObject, { type: 'camera' }>; active: boolean }) {
  const api = useStudio()
  const { store, words } = api
  const w = words.camera
  const camera = object.camera
  const set = (patch: Partial<CameraData>) => A.updateObject(store, object.id, { camera: { ...camera, ...patch } }, 'camera')
  const live = (key: keyof CameraData) => ({
    ...scrub(store, words.labels.camera, (doc, value: never) => {
      const current = doc.objects[object.id]
      return current?.type === 'camera' ? patchObjectDoc(doc, object.id, { camera: { ...current.camera, [key]: value } }) : doc
    }),
    onCommit: (value: number) => set({ [key]: value } as Partial<CameraData>),
  })
  return (
    <Section title={words.kinds.camera}>
      <SelectField label={w.projection} value={camera.projection} options={(['perspective', 'orthographic'] as const).map((value) => ({ value, label: w[value] }))} onChange={(projection) => set({ projection })} />
      {camera.projection === 'perspective' ? (
        <Row label={w.lens}>
          <NumberField label={w.lens} showLabel={false} value={camera.lens} step={1} min={1} max={5000} unit=" mm" precision={1} {...live('lens')} />
        </Row>
      ) : (
        <Row label={w.orthoScale}>
          <NumberField label={w.orthoScale} showLabel={false} value={camera.orthoScale} step={0.1} min={0.001} precision={2} {...live('orthoScale')} />
        </Row>
      )}
      <Row label={w.clipStart}>
        <NumberField label={w.clipStart} showLabel={false} value={camera.clipStart} step={0.01} min={0.0001} precision={3} {...live('clipStart')} />
      </Row>
      <Row label={w.clipEnd}>
        <NumberField label={w.clipEnd} showLabel={false} value={camera.clipEnd} step={1} min={0.01} precision={1} {...live('clipEnd')} />
      </Row>
      {active ? (
        <p className="text-xs text-accent">{w.active}</p>
      ) : (
        <button type="button" className="btn w-full" onClick={() => A.setActiveCamera(store, object.id)}>
          {w.makeActive}
        </button>
      )}
    </Section>
  )
}

/* ---------------- scene ---------------- */

const OUTPUT_PRESETS: [number, number][] = [[1920, 1080], [1080, 1080], [1080, 1350], [1080, 1920], [3840, 2160], [2480, 3508]]

function SceneTab({ doc }: { doc: SceneDoc }) {
  const api = useStudio()
  const { store, words } = api
  const w = words.scene
  const world = doc.world
  const cursor = useStudioShallow((s) => s.doc.cursor)
  return (
    <>
      <Section title={w.world}>
        <ColorField
          label={w.background}
          value={world.background}
          {...scrub(store, words.labels.world, (d, background: string) => ({ ...d, world: { ...d.world, background } }))}
          onCommit={(background) => A.updateWorld(store, { background })}
        />
        <Toggle label={w.environment} checked={world.environment} onChange={(environment) => A.updateWorld(store, { environment })} />
        <Row label={w.strength}>
          <NumberField
            label={w.strength}
            showLabel={false}
            value={world.environmentStrength}
            step={0.05}
            min={0}
            max={10}
            precision={2}
            disabled={!world.environment}
            {...scrub(store, words.labels.world, (d, value: number) => ({ ...d, world: { ...d.world, environmentStrength: value } }))}
            onCommit={(environmentStrength) => A.updateWorld(store, { environmentStrength })}
          />
        </Row>
      </Section>
      <Section title={w.output}>
        <Row label={w.width}>
          <NumberField label={w.width} showLabel={false} value={doc.output.width} step={10} integer min={16} max={16384} precision={0} unit=" px" onCommit={(width) => A.updateOutput(store, { width })} />
        </Row>
        <Row label={w.height}>
          <NumberField label={w.height} showLabel={false} value={doc.output.height} step={10} integer min={16} max={16384} precision={0} unit=" px" onCommit={(height) => A.updateOutput(store, { height })} />
        </Row>
        <SelectField
          label={w.presets}
          value={`${doc.output.width}x${doc.output.height}`}
          options={[
            ...(OUTPUT_PRESETS.some(([pw, ph]) => pw === doc.output.width && ph === doc.output.height) ? [] : [{ value: `${doc.output.width}x${doc.output.height}`, label: `${doc.output.width} × ${doc.output.height}` }]),
            ...OUTPUT_PRESETS.map(([pw, ph]) => ({ value: `${pw}x${ph}`, label: `${pw} × ${ph}` })),
          ]}
          onChange={(value) => {
            const [width, height] = value.split('x').map(Number)
            A.updateOutput(store, { width, height })
          }}
        />
      </Section>
      <Section title={w.cursor}>
        <Vec3Field label={w.cursor} value={cursor} step={0.1} onCommit={(position) => A.setCursor(store, position)} />
      </Section>
      <Section title={w.navigation}>
        <SelectField
          label={w.navigation}
          value={api.navigation}
          options={[
            { value: 'lattice', label: words.navigation.lattice },
            { value: 'standard', label: words.navigation.standard },
          ]}
          onChange={(value) => api.setNavigation(value)}
        />
      </Section>
    </>
  )
}

/** A material's texture maps (28.16.7): an image per surface property, each with its own offset, rotation and repeat. */
function MapsSection({ material, images }: { material: MaterialData; images: { id: string; name: string }[] }) {
  const { store, words } = useStudio()
  const w = words.uv
  const maps = readMaps(material.graph)
  const set = (kind: MapKind, map: TextureMap | null) => A.setMaterialMap(store, material.id, kind, map)
  return (
    <Section title={w.maps} defaultOpen={Object.keys(maps).length > 0}>
      {MAP_KINDS.map((kind) => {
        const map = maps[kind]
        const change = (patch: Partial<TextureMap>) => map && set(kind, { ...map, ...patch })
        return (
          <div key={kind} className="space-y-1 border-b border-bord/60 pb-2 last:border-b-0">
            <SelectField
              label={w.mapKinds[kind]}
              value={map?.assetId ?? ''}
              options={[{ value: '', label: w.noImage }, ...images.map((image) => ({ value: image.id, label: image.name }))]}
              onChange={(assetId) => set(kind, assetId ? { assetId, offset: map?.offset ?? [0, 0], rotation: map?.rotation ?? 0, scale: map?.scale ?? [1, 1], ...(kind === 'normal' ? { strength: map?.strength ?? 1 } : {}) } : null)}
            />
            {map && (
              <div className="grid grid-cols-2 gap-1">
                <NumberField label={w.offsetU} value={map.offset[0]} step={0.01} precision={3} onCommit={(value) => change({ offset: [value, map.offset[1]] })} />
                <NumberField label={w.offsetV} value={map.offset[1]} step={0.01} precision={3} onCommit={(value) => change({ offset: [map.offset[0], value] })} />
                <NumberField label={w.scaleU} value={map.scale[0]} step={0.05} min={0.001} precision={3} onCommit={(value) => change({ scale: [value, map.scale[1]] })} />
                <NumberField label={w.scaleV} value={map.scale[1]} step={0.05} min={0.001} precision={3} onCommit={(value) => change({ scale: [map.scale[0], value] })} />
                <NumberField label={w.rotation} value={map.rotation} step={1} precision={1} unit="°" onCommit={(value) => change({ rotation: value })} />
                {kind === 'normal' && <NumberField label={w.strength} value={map.strength ?? 1} step={0.05} min={0} max={10} precision={2} onCommit={(value) => change({ strength: value })} />}
              </div>
            )}
          </div>
        )
      })}
    </Section>
  )
}
