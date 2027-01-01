import { useState, type ReactNode } from 'react'
import { BINDINGS, coversAll, FINISHES, FINISHINGS, MATERIAL_IDS, MATERIALS, productType, surfaceRequired, surfacesOf, type BindingId, type FinishId, type FinishingId, type MaterialId, type SurfaceRole } from '@/lib/product3d/catalogue'
import { finishingFor, finishingsOn, healthOf, linkState, maskWanted, openPair, pairsIn, REST, VIEW_IDS, type Build, type CutShape, type Fit, type LinkState, type ProductDoc, type SourceAnswer, type SurfaceLink, type ViewId } from '@/lib/product3d/model'
import { paperOf } from '@/lib/product3d/paper'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { CommitField, Divider, Row, Segmented, SectionTitle, SelectField, SliderField, ToggleRow } from '../forge/forgeControls'
import { FOCUS, Held, ReadField, RowAction } from './kit'
import { PaperFields } from './PaperPicker'
import type { ProductPort } from './port'
import { productName, roleName, useProductWords, type ProductWords } from './words'

/** The panels of a product (28.18): what each one says and changes. Which are on screen is the desk's to say. */

const round = (v: number, by = 100) => Math.round(v * by) / by
const setBuild = (port: ProductPort, patch: Partial<Build>) => port.edit((d) => ({ ...d, build: { ...d.build, ...patch } }))
const previewBuild = (port: ProductPort, patch: Partial<Build>) => port.preview((d) => ({ ...d, build: { ...d.build, ...patch } }))

/** What goes on a surface, in words. */
export function linkWords(w: ProductWords, link: SurfaceLink | null | undefined): string {
  if (!link) return ''
  return link.view === link.page ? w.page(link.label) : w.element(link.label)
}

export const sourceTitle = (doc: ProductDoc, answers: ReadonlyMap<string, SourceAnswer>): string => {
  const answer = doc.source && answers.get(doc.source.documentId)
  return answer?.state === 'here' ? answer.source.title : (doc.source?.title ?? '')
}

/** Pages of the document the product is made of: the cover, the inside and the back. */
export function pageCount(doc: ProductDoc): number {
  return (doc.inside?.pages.length ?? 0) + new Set([doc.surfaces.front, doc.surfaces.back].flatMap((l) => (l ? [l.view] : []))).size
}

/* ------------------------------ fields several panels have ------------------------------ */

export function SizeField({ port, label }: { port: ProductPort; label?: string }) {
  const w = useProductWords()
  const { doc } = port
  const { sizes } = productType(doc.type)
  const here = `${round(doc.width)}x${round(doc.height)}`
  const known = sizes.some((s) => s.join('x') === here)
  const [custom, setCustom] = useState(false)
  return (
    <>
      <SelectField
        label={label ?? w.fields.size}
        value={custom || !known ? 'custom' : here}
        options={[...sizes.map((s) => ({ value: s.join('x'), label: w.size(String(s[0]), String(s[1])) })), { value: 'custom', label: known ? w.customSize : w.size(String(round(doc.width)), String(round(doc.height))) }]}
        onChange={(v) => {
          setCustom(v === 'custom')
          if (v === 'custom') return
          const [width, height] = v.split('x').map(Number)
          port.edit((d) => ({ ...d, width, height }))
        }}
      />
      {(custom || !known) && (
        <Row>
          <CommitField label={w.fields.width} unit="mm" min={5} max={10000} value={round(doc.width)} onCommit={(width) => port.edit((d) => ({ ...d, width }))} />
          <CommitField label={w.fields.height} unit="mm" min={5} max={10000} value={round(doc.height)} onCommit={(height) => port.edit((d) => ({ ...d, height }))} />
        </Row>
      )}
    </>
  )
}

/** What holds a book together, or what anything else is printed on. */
export function SupportField({ port, label }: { port: ProductPort; label?: string }) {
  const w = useProductWords()
  const { bindings } = productType(port.doc.type)
  if (!bindings.length) return <MaterialField port={port} label={label ?? w.fields.support} />
  return (
    <SelectField
      label={label ?? w.fields.binding}
      value={port.doc.binding ?? bindings[0]}
      options={BINDINGS.filter((b) => bindings.includes(b)).map((b) => ({ value: b, label: w.bindings[b] }))}
      onChange={(binding) => port.edit((d) => ({ ...d, binding: binding as BindingId }))}
    />
  )
}

export function MaterialField({ port, label }: { port: ProductPort; label: string }) {
  const w = useProductWords()
  return (
    <SelectField
      label={label}
      value={port.doc.material}
      options={MATERIAL_IDS.map((m) => ({ value: m, label: w.materials[m] }))}
      onChange={(m) => port.edit((d) => ({ ...d, material: m as MaterialId, roughness: MATERIALS[m as MaterialId].roughness, materialColor: null, paper: null }))}
    />
  )
}

export function FinishField({ port, label }: { port: ProductPort; label: string }) {
  const w = useProductWords()
  return <SelectField label={label} value={port.doc.finish} options={FINISHES.map((f) => ({ value: f, label: w.finishes[f] }))} onChange={(finish) => port.edit((d) => ({ ...d, finish: finish as FinishId }))} />
}

/* ------------------------------ how the sources stand ------------------------------ */

const TONE: Record<LinkState, string> = { linked: 'text-ink', changed: 'text-[#f0a23a]', missing: 'text-danger', forbidden: 'text-danger', empty: 'text-muted' }
const STATE_ICON: Record<LinkState, string> = { linked: 'product.ok', changed: 'product.refresh', missing: 'product.link', forbidden: 'product.lock', empty: 'product.surface' }

export function SourceStatus({ port }: { port: ProductPort }) {
  const w = useProductWords()
  const health = healthOf(port.doc, port.answers)
  const [title, note] = health.state === 'changed' ? w.status.changed(health.changed.length) : w.status[health.state]
  return (
    <div role="status" className="flex gap-2.5 rounded-md bg-panel2 px-2.5 py-2.5">
      <CreativeIcon id={STATE_ICON[health.state]} size={14} className={`mt-0.5 flex-none ${TONE[health.state]} ${port.taking ? 'animate-pulse' : ''}`} />
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-ink">{title}</p>
        <p className="text-[10px] text-muted">{health.state === 'linked' && !port.doc.live ? w.setup.direction : note}</p>
      </div>
    </div>
  )
}

/* ------------------------------ pages → surfaces ------------------------------ */

export function SurfaceRow({ title, what, note, state, chosen, onClick }: { title: string; what: string; note: string; state: LinkState | 'required' | 'locked'; chosen?: boolean; onClick?: () => void }) {
  const attention = state === 'changed' || state === 'required'
  const body = (
    <>
      <CreativeIcon id={state === 'locked' ? 'product.lock' : 'product.surface'} size={18} className={`mt-0.5 flex-none ${chosen ? 'text-accent' : 'text-muted'}`} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[12px] font-medium text-ink">{title}</span>
        {what && <span className="truncate text-[11px] text-muted">{what}</span>}
        <span className={`truncate text-[10px] ${attention ? 'text-[#f0a23a]' : state === 'missing' || state === 'forbidden' ? 'text-danger' : 'text-muted'}`}>{note}</span>
      </span>
    </>
  )
  const look = `flex w-full gap-2.5 rounded-md border bg-panel2 px-2.5 py-2.5 text-left ${chosen ? 'border-accent' : attention ? 'border-[#f0a23a]/70' : 'border-bord'}`
  return onClick ? (
    <button type="button" aria-pressed={chosen} onClick={onClick} className={`${look} cursor-pointer hover:border-muted ${FOCUS}`}>
      {body}
    </button>
  ) : (
    <div className={look}>{body}</div>
  )
}

export function SurfacesPanel({ port, chosen, onAssign }: { port: ProductPort; chosen?: SurfaceRole | null; onAssign: (role: SurfaceRole) => void }) {
  const w = useProductWords()
  const { doc, answers } = port
  const type = productType(doc.type)
  const locked = type.form === 'sticker' || type.form === 'stickerSheet' ? w.locked.backing : type.form === 'rollup' ? w.locked.base : null
  const roles = [...surfacesOf(type), ...(coversAll(doc.finish) ? [] : (['mask'] as const))]
  const empty = roles.find((r) => (r === 'inside' ? !doc.inside : !doc.surfaces[r]))
  return (
    <>
      <ReadField label={w.fields.sourceDocument} value={sourceTitle(doc, answers)} />
      <div className="flex flex-col gap-2">
        {roles.map((role) => {
          const { inside } = doc
          const links = role === 'inside' ? doc.insideShown.filter((l) => l !== null) : [doc.surfaces[role]]
          const states = links.map((l) => linkState(l, l ? answers.get(l.documentId) : undefined))
          const state = (['forbidden', 'missing', 'changed', 'linked'] as const).find((s) => states.includes(s)) ?? (role === 'inside' && inside ? 'linked' : 'empty')
          const required = role === 'mask' || surfaceRequired(type, role)
          const what = role === 'inside' ? (inside ? w.pageRange(inside.pages[0].label, inside.pages[inside.pages.length - 1].label) : '') : linkWords(w, doc.surfaces[role])
          const note = state === 'empty' ? (required ? w.rowState.required : w.rowState.optional) : state === 'linked' ? w.rowState.linked(w.fitted[doc.fit]) : w.rowState[state]
          return <SurfaceRow key={role} title={roleName(w, type.family, role)} what={what} note={note} state={state === 'empty' && required ? 'required' : state} chosen={chosen === role} onClick={port.readOnly ? undefined : () => onAssign(role)} />
        })}
        {locked && <SurfaceRow title={locked[0]} what={locked[1]} note={w.locked.note} state="locked" />}
      </div>
      {!port.readOnly && <RowAction icon="product.assign" label={w.fields.assign} onClick={() => onAssign(empty ?? chosen ?? 'front')} />}
      <Held on={port.readOnly}>
      <SelectField label={w.fields.fit} value={doc.fit} options={(['fill', 'fit', 'stretch'] as const).map((f) => ({ value: f, label: w.fits[f] }))} onChange={(fit) => port.edit((d) => ({ ...d, fit: fit as Fit }))} />
      <ToggleRow label={w.fields.live} on={doc.live} onChange={(live) => port.edit((d) => ({ ...d, live }))} />
      </Held>
    </>
  )
}

/* ------------------------------ construction ------------------------------ */

export function BuildPanel({ port }: { port: ProductPort }) {
  const w = useProductWords()
  const { doc } = port
  const { build } = doc
  const type = productType(doc.type)
  const { form } = type
  const n = (label: string, key: 'insideCaliper' | 'coverCaliper' | 'thickness' | 'corner' | 'margin', unit: string, min: number, max: number) => (
    <CommitField label={label} unit={unit} min={min} max={max} value={round(build[key])} onCommit={(v) => setBuild(port, { [key]: v })} />
  )
  const slide = (label: string, key: 'opening' | 'curl', max: number, unit: (v: number) => string) => (
    <SliderField label={label} min={0} max={max} step={key === 'curl' ? 0.01 : 1} value={build[key]} format={unit} onChange={(v) => previewBuild(port, { [key]: v })} onSettle={port.settle} />
  )
  const [deg, pct] = [(v: number) => `${Math.round(v)}°`, (v: number) => `${Math.round(v * 100)}%`]
  const { inside } = doc
  const source = inside && port.answers.get(inside.documentId)
  return (
    <>
      <ReadField label={w.fields.model} value={productName(w, doc.type)} />
      <SupportField port={port} label={w.fields.support} />
      <SizeField port={port} label={w.fields.dimensions} />
      {form === 'book' && (
        <>
          <Row>
            {n(w.fields.insideCaliper, 'insideCaliper', 'µm', 30, 600)}
            {n(w.fields.coverCaliper, 'coverCaliper', 'µm', 80, 5000)}
          </Row>
          <SelectField label={w.fields.reading} value={doc.rtl ? 'rtl' : 'ltr'} options={[{ value: 'ltr', label: w.fields.ltr }, { value: 'rtl', label: w.fields.rtl }]} onChange={(v) => port.edit((d) => (d.rtl === (v === 'rtl') ? d : { ...d, rtl: v === 'rtl', insideShown: [d.insideShown[1], d.insideShown[0]] }))} />
          {slide(w.build.opening, 'opening', 180, deg)}
          {inside && inside.pages.length > 1 && (
            <SelectField
              label={w.fields.pair}
              value={String(inside.openAt)}
              options={Array.from({ length: pairsIn(inside.pages.length) }, (_, i) => {
                const pair = [inside.pages[i * 2], inside.pages[i * 2 + 1]].flatMap((p) => (p ? [p.label] : []))
                return { value: String(i), label: pair.length ? w.pageRange(pair[0], pair[pair.length - 1]) : w.fields.maskNone }
              })}
              onChange={(v) => port.edit((d) => openPair(d, source?.state === 'here' ? source.source : null, Number(v)))}
            />
          )}
        </>
      )}
      {(form === 'sticker' || form === 'stickerSheet') && (
        <>
          {form === 'sticker' && (
            <>
              <SelectField label={w.build.cut} value={doc.surfaces.cut ? 'artwork' : build.cut} options={(['artwork', 'ellipse', 'rounded', 'rectangle'] as const).map((c) => ({ value: c, label: c === 'artwork' && doc.surfaces.cut ? w.cutFromFolio : w.cuts[c] }))} onChange={(v) => port.edit((d) => ({ ...d, surfaces: v === 'artwork' ? d.surfaces : { ...d.surfaces, cut: undefined }, build: { ...d.build, cut: v as CutShape } }))} />
              {n(w.build.margin, 'margin', 'mm', 0, 50)}
            </>
          )}
          {slide(w.build.peel, 'curl', 1, pct)}
        </>
      )}
      {(form === 'card' || form === 'foldCard' || form === 'strip') && (
        <Row>
          {n(w.fields.thickness, 'thickness', 'mm', 0.05, 10)}
          {n(w.fields.corner, 'corner', 'mm', 0, 50)}
        </Row>
      )}
      {form === 'foldCard' && slide(w.build.fold, 'opening', 170, deg)}
      {form === 'rollup' && n(w.build.foot, 'margin', 'mm', 0, 500)}
      {form === 'sheet' && (
        <>
          {n(w.fields.thickness, 'thickness', 'mm', 0.05, 5)}
          {!build.onWall && slide(w.build.curl, 'curl', 1, pct)}
          <SelectField label={w.build.pose} value={build.onWall ? 'wall' : 'free'} options={[{ value: 'free', label: w.build.free }, { value: 'wall', label: w.build.wall }]} onChange={(v) => setBuild(port, { onWall: v === 'wall' })} />
        </>
      )}
      {(form === 'counter' || form === 'floor') && (
        <>
          {n(w.fields.thickness, 'thickness', 'mm', 0.3, 40)}
          {slide(w.build.stand, 'opening', 60, deg)}
        </>
      )}
      {form === 'totem' && slide(w.build.depth, 'opening', 90, deg)}
      {w.build.show[form] && <ToggleRow label={w.build.show[form]} on={build.showParts} onChange={(showParts) => setBuild(port, { showParts })} />}
    </>
  )
}

/* ------------------------------ materials and finishes ------------------------------ */

export function MaterialsPanel({ port, onAssign, onEditMask }: { port: ProductPort; onAssign: (role: SurfaceRole) => void; onEditMask?: () => void }) {
  const w = useProductWords()
  const { doc } = port
  const where = !coversAll(doc.finish)
  const { mask } = doc.surfaces
  const drawn = finishingsOn(doc)
  return (
    <>
      <Held on={port.readOnly}>
      <MaterialField port={port} label={w.fields.support} />
      <ColourField label={w.fields.paper} value={paperOf(doc)} onChange={(materialColor) => port.edit((d) => ({ ...d, materialColor }))} />
      <PaperFields port={port} />
      {!doc.paper && <SliderField label={w.fields.roughness} min={0} max={1} step={0.01} value={doc.roughness} format={(v) => v.toFixed(2)} onChange={(roughness) => port.preview((d) => ({ ...d, roughness }))} onSettle={port.settle} />}
      <Divider />
      <SectionTitle>{w.finishing.title}</SectionTitle>
      {drawn.map((name) => (
        <SelectField key={name} label={w.finishing.from(name)} value={finishingFor(doc, name)} options={FINISHINGS.map((f) => ({ value: f, label: w.finishing.as[f] }))} onChange={(f) => port.edit((d) => ({ ...d, finishings: { ...d.finishings, [name]: f as FinishingId } }))} />
      ))}
      {!drawn.length && <p className="text-[11px] leading-snug text-muted">{w.finishing.none}</p>}
      <FinishField port={port} label={w.fields.enhancement} />
      {where && (
        <>
          <button type="button" onClick={() => onAssign('mask')} className={`flex flex-col gap-1 text-left ${FOCUS}`}>
            <span className="text-[10px] leading-[14px] font-medium text-muted">{w.fields.mask}</span>
            <span className={`flex h-8 w-full cursor-pointer items-center truncate rounded-md border bg-panel2 px-2 text-[13px] text-ink hover:border-muted ${mask ? 'border-bord' : 'border-[#f0a23a]/70'}`}>{mask ? linkWords(w, mask) : w.fields.maskChoose}</span>
          </button>
          {maskWanted(doc) && <p className="text-[11px] leading-snug text-[#f0a23a]">{w.fields.maskWanted}</p>}
        </>
      )}
      {(where || drawn.length > 0) && <SliderField label={w.fields.relief} min={0} max={1} step={0.01} value={doc.relief} format={(v) => `${Math.round(v * 100)}%`} onChange={(relief) => port.preview((d) => ({ ...d, relief }))} onSettle={port.settle} />}
      </Held>
      {where && mask && onEditMask && <RowAction icon="mode.folio" label={w.fields.editMask} onClick={onEditMask} />}
    </>
  )
}

export function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12px] text-ink">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <span className="text-[11px] text-muted uppercase tabular-nums">{value}</span>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className={`h-6 w-9 cursor-pointer rounded border border-bord bg-transparent p-0.5 ${FOCUS}`} />
      </span>
    </label>
  )
}

/* ------------------------------ place, light, cameras ------------------------------ */

export function TransformPanel({ port }: { port: ProductPort }) {
  const w = useProductWords()
  const { pose } = port.doc
  const set = (patch: Partial<typeof pose>) => port.edit((d) => ({ ...d, pose: { ...d.pose, ...patch } }))
  const mm = (key: 'x' | 'y' | 'z', label: string) => <CommitField label={label} unit="mm" min={-10000} max={10000} value={round(pose[key], 10)} onCommit={(v) => set({ [key]: v })} />
  return (
    <>
      <Row>
        {mm('x', 'X')}
        {mm('y', 'Y')}
        {mm('z', 'Z')}
      </Row>
      <SliderField label={w.fields.rotation} min={-180} max={180} value={Math.round(pose.yaw)} format={(v) => `${v}°`} onChange={(yaw) => port.preview((d) => ({ ...d, pose: { ...d.pose, yaw } }))} onSettle={port.settle} />
      <SliderField label={w.fields.scale} min={0.25} max={3} step={0.01} value={pose.scale} format={(v) => `${Math.round(v * 100)}%`} onChange={(scale) => port.preview((d) => ({ ...d, pose: { ...d.pose, scale } }))} onSettle={port.settle} />
      <RowAction icon="product.structure" label={w.fields.onGround} onClick={() => set({ y: 0, pitch: 0, roll: 0 })} />
      <RowAction icon="product.refresh" label={w.fields.resetPose} onClick={() => port.edit((d) => ({ ...d, pose: REST }))} />
    </>
  )
}

export function StudioPanel({ port }: { port: ProductPort }) {
  const w = useProductWords()
  const { studio } = port.doc
  type Studio = typeof studio
  const set = (patch: Partial<Studio>) => port.edit((d) => ({ ...d, studio: { ...d.studio, ...patch } }))
  const hold = (patch: Partial<Studio>) => port.preview((d) => ({ ...d, studio: { ...d.studio, ...patch } }))
  return (
    <>
      <SelectField label={w.fields.keyLight} value={studio.light} options={(['soft', 'side', 'top'] as const).map((l) => ({ value: l, label: w.lights[l] }))} onChange={(light) => set({ light: light as Studio['light'] })} />
      <SliderField label={w.fields.intensity} min={0} max={2} step={0.01} value={studio.intensity} format={(v) => `${Math.round(v * 100)}%`} onChange={(intensity) => hold({ intensity })} onSettle={port.settle} />
      <SliderField label={w.fields.rotation} min={-180} max={180} value={studio.rotation} format={(v) => `${v}°`} onChange={(rotation) => hold({ rotation })} onSettle={port.settle} />
      <SliderField label={w.fields.exposure} min={-3} max={3} step={0.1} value={studio.exposure} format={(v) => `${v > 0 ? '+' : ''}${round(v, 10)} EV`} onChange={(exposure) => hold({ exposure })} onSettle={port.settle} />
      <ToggleRow label={w.fields.contact} on={studio.contactShadow} onChange={(contactShadow) => set({ contactShadow })} />
      <ToggleRow label={w.fields.ground} on={studio.ground} onChange={(ground) => set({ ground })} />
      <Segmented label={w.fields.background} value={studio.background ? 'colour' : 'clear'} options={[{ value: 'clear', label: w.fields.clear }, { value: 'colour', label: w.fields.colour }]} onChange={(v) => set({ background: v === 'clear' ? null : '#e9e6e1' })} />
      {studio.background && <ColourField label={w.fields.background} value={studio.background} onChange={(background) => set({ background })} />}
    </>
  )
}

export function ViewsPanel({ port, view, onView, onSave, onReset }: { port: ProductPort; view: ViewId; onView: (view: ViewId) => void; onSave: () => void; onReset: () => void }) {
  const w = useProductWords()
  const { doc } = port
  return (
    <>
      <div className="flex flex-col gap-1" role="radiogroup" aria-label={w.fields.viewCount}>
        {VIEW_IDS.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={view === id} onClick={() => onView(id)} className={`flex h-8 cursor-pointer items-center gap-2.5 rounded-md border px-2 text-[12px] font-medium text-ink hover:bg-panel2 ${view === id ? 'border-accent bg-panel2' : 'border-transparent'} ${FOCUS}`}>
            <CreativeIcon id={`product.view.${id}`} size={14} className={view === id ? 'text-accent' : 'text-muted'} />
            {w.viewNames[id]}
          </button>
        ))}
      </div>
      <Held on={port.readOnly}>
      <SelectField label={w.fields.projection} value={doc.projection} options={[{ value: 'perspective', label: w.fields.perspective }, { value: 'orthographic', label: w.fields.orthographic }]} onChange={(p) => port.edit((d) => ({ ...d, projection: p as ProductDoc['projection'] }))} />
      {doc.projection === 'perspective' && <SliderField label={w.fields.focal} min={18} max={135} value={doc.focal} format={(v) => `${v} mm`} onChange={(focal) => port.preview((d) => ({ ...d, focal }))} onSettle={port.settle} />}
      </Held>
      {!port.readOnly && <RowAction icon="product.camera" label={w.fields.saveView} onClick={onSave} />}
      <RowAction icon="product.refresh" label={w.fields.resetView} onClick={onReset} />
    </>
  )
}

/* ------------------------------ export ------------------------------ */

export interface ExportChoice {
  to: 'project' | 'computer'
  background: boolean
  longest: number
  views: readonly ViewId[]
}

export function ExportPanel({ onSheet, onViews, onSnapshot, busy, readOnly }: { onSheet: (c: ExportChoice) => void; onViews: (c: ExportChoice) => void; onSnapshot?: () => void; busy: boolean; readOnly: boolean }) {
  const w = useProductWords()
  const [choice, setChoice] = useState<ExportChoice>({ to: readOnly ? 'computer' : 'project', background: false, longest: 2400, views: VIEW_IDS })
  const set = (patch: Partial<ExportChoice>) => setChoice({ ...choice, ...patch })
  const none = busy || !choice.views.length
  return (
    <>
      <SelectField label={w.fields.destination} value={choice.to} options={[...(readOnly ? [] : [{ value: 'project', label: w.fields.toProject }]), { value: 'computer', label: w.fields.toComputer }]} onChange={(to) => set({ to: to as ExportChoice['to'] })} />
      <SelectField label={w.fields.format} value={choice.background ? 'background' : 'clear'} options={[{ value: 'clear', label: w.fields.transparent }, { value: 'background', label: w.fields.withBackground }]} onChange={(v) => set({ background: v === 'background' })} />
      <CommitField label={w.fields.longest} unit="px" min={256} max={4096} value={choice.longest} onCommit={(longest) => set({ longest: Math.round(longest) })} />
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[10px] font-medium text-muted">{w.fields.viewCount}</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {VIEW_IDS.map((id) => (
            <label key={id} className="flex cursor-pointer items-center gap-2 text-[12px] text-ink">
              <input type="checkbox" className="accent-[var(--accent)]" checked={choice.views.includes(id)} onChange={(e) => set({ views: VIEW_IDS.filter((v) => (v === id ? e.target.checked : choice.views.includes(v))) })} />
              {w.viewNames[id]}
            </label>
          ))}
        </div>
      </fieldset>
      <RowAction icon="product.multi" label={w.fields.exportSheet} disabled={none} onClick={() => onSheet(choice)} />
      <RowAction icon="product.export" label={w.fields.exportSelected} disabled={none} onClick={() => onViews(choice)} />
      {onSnapshot && (
        <>
          <Divider />
          <RowAction icon="mode.folio" label={w.fields.insert} disabled={busy} onClick={onSnapshot} />
          <p className="text-[10px] leading-snug text-muted">{w.fields.insertNote}</p>
        </>
      )}
    </>
  )
}

/* ------------------------------ product, source, changes ------------------------------ */

export function ProductPanel({ port, title, actions }: { port: ProductPort; title: string; actions: ReactNode }) {
  const w = useProductWords()
  const { doc } = port
  const { bindings } = productType(doc.type)
  return (
    <>
      <h4 className="text-[15px] font-semibold text-ink">{productName(w, doc.type)}</h4>
      <SizeField port={port} />
      <SupportField port={port} label={bindings.length ? w.fields.binding : w.fields.support} />
      <FinishField port={port} label={w.fields.finish} />
      <ReadField label={bindings.length ? w.fields.productPages : w.fields.faces} value={bindings.length ? w.pages(pageCount(doc)) : String(Object.keys(doc.surfaces).length)} />
      <Divider />
      <SectionTitle>{w.fields.linkedScene}</SectionTitle>
      <p className="flex items-center gap-2 text-[12px] text-ink">
        <CreativeIcon id="mode.forge" size={14} className="flex-none text-muted" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-muted">{w.setup.forge}</span>
      </p>
      <SourceStatus port={port} />
      {actions}
    </>
  )
}

export function SourcePanel({ port, onEdit, onUpdate, onManage }: { port: ProductPort; onEdit: () => void; onUpdate: () => void; onManage: () => void }) {
  const w = useProductWords()
  const { doc, answers } = port
  const { state } = healthOf(doc, answers)
  const away = state === 'missing' || state === 'forbidden'
  return (
    <>
      <ReadField label={w.fields.document} value={sourceTitle(doc, answers)} />
      <ReadField label={w.fields.usedRevision} value={w.revision(doc.revision)} />
      <SourceStatus port={port} />
      <div className="flex flex-col gap-1">
        <RowAction icon="mode.folio" label={w.fields.editPages} disabled={away} onClick={onEdit} />
        <RowAction icon="product.refresh" label={w.fields.update} disabled={away || port.readOnly || port.taking} onClick={onUpdate} />
        <RowAction icon="product.surface" label={w.fields.manage} onClick={onManage} />
      </div>
      <Held on={port.readOnly}>
        <ToggleRow label={w.fields.auto} on={doc.live} onChange={(live) => port.edit((d) => ({ ...d, live }))} />
      </Held>
    </>
  )
}

export function ChangesPanel({ port, onUpdate, onEdit }: { port: ProductPort; onUpdate: () => void; onEdit: () => void }) {
  const w = useProductWords()
  const { family } = productType(port.doc.type)
  const { changed } = healthOf(port.doc, port.answers)
  return (
    <>
      <div className="flex flex-col gap-2">
        {changed.map((p) => (
          <SurfaceRow key={`${p.role}${p.at ?? ''}`} title={roleName(w, family, p.role)} what={linkWords(w, p.link)} note={w.rowState.changed} state="changed" />
        ))}
      </div>
      <p className="text-[11px] leading-snug text-muted">{w.fields.keepSetup}</p>
      <div className="flex flex-col gap-1">
        <RowAction icon="product.refresh" label={w.fields.updateChanged} disabled={port.readOnly || port.taking || !changed.length} onClick={onUpdate} />
        <RowAction icon="mode.folio" label={w.fields.openSource} onClick={onEdit} />
      </div>
    </>
  )
}
