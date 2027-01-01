import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { toHex, type CreativeColor } from '@/lib/creative/services/color'
import { BLEND_GROUPS, type GroupBlendMode, type RasterBlendMode } from '@/lib/creative/services/blendModes'
import { stackTopDown } from '@/lib/creative/modes/forge/model/document'
import { isAdjustmentLayer, isFillLayer, isGroupLayer, isPixelLayer, isShapeLayer, isSmartLayer, isTextLayer, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import { addFillLayer, convertToSmartObject } from '@/lib/creative/modes/forge/editor/layerKinds'
import { gradientFill, patternFill, solidFill } from '@/lib/creative/modes/forge/model/fill'
import { ContextMenu, menuTriggerProps, useMenu } from '@/components/ui/ContextMenu'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { forgePanelId } from '@/lib/creative/modes/forge/install'
import { effectiveFlags } from '@/lib/creative/object/tree'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { useTimeAgo } from '@/lib/i18n'
import { ColorEditor } from '../paint/ColorEditor'
import { SwatchesPanel } from '../paint/SwatchesPanel'
import { projectPalettes } from '@/lib/creative/services/projectPalette'
import { addSwatch, findByColor, type Swatch } from '@/lib/creative/services/swatches'
import { nid } from '@/lib/id'
import { LayerTree, type LayerTreeItem, type TreeDrop, type TreeNudge } from '../LayerTree'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, EmptyState, IconToggles, PanelBody, SectionTitle, SelectField, SliderField, SubjectRow, ToggleRow } from './forgeControls'
import { ArrangeSection } from './ForgeArrangeSection'
import { ColorField, LayerThumb } from './forgeVisuals'
import { MetadataSection } from './ForgeMetadata'
import { ForgeFiltersPanelLive } from './ForgeFilterPanels'
import { ChannelsSection, LayerMaskChips, MaskSection } from './ForgeMaskPanels'
import { FillSection, ForgeCompsPanelLive, ForgeStylesPanelLive, kindRowFacts, kindWords, SmartSection } from './ForgeLayerKindPanels'
import { ForgeTypePanel } from './ForgeTypePanel'
import { ShapeSection, TextSection } from './ForgeVectorPanels'
import { AdjustmentEditor, adjustmentMenu, ForgeCurvesPanelLive, ForgeDevelopPanelLive } from './ForgeAdjustPanels'
import { AdjustmentPopover } from './ForgeAdjustmentPopover'
import { BleedFields } from '../BleedFields'
import { NO_BLEED, pixelsPerMm } from '@/lib/creative/services/bleed'
import { ForgeBrushesPanel, ForgeBrushPanel, ForgeDynamicsPanel } from './ForgeBrushPanels'
import { ForgeRetouchPanel } from './ForgeRetouchPanels'
import { ForgePhotosPanel, type PhotoActions } from './ForgePhotoPanel'
import { DocumentColourSection, ForgeProofPanel } from './ForgeColorPanels'
import { LinksSection, UsedInSection } from './ForgeLinks'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import type { ForgePatch } from '@/lib/creative/modes/forge/model/patch'

/**
 * The panel bodies Forge fills, from the owner's frames.
 *
 * 28.1 makes the document's own panels live — Layers (the shared layer tree,
 * 26.7, with a raster content model), Properties, Document, History and the
 * shared Colour editor on the painting colours; 28.5 the painting panels
 * (`ForgeBrushPanels.tsx`), 28.7 retouching, 28.8 Curves, 28.9 Filters, and
 * 28.12 Develop: every panel of the frames is connected now.
 */

export interface PanelActions extends PhotoActions {
  openDialog(kind: 'canvasSize' | 'imageSize' | 'newImage' | 'assignProfile' | 'convertProfile' | 'separations'): void
  /** Choose a tool on the rail (the retouch panel's tool picker). */
  setTool?(id: string): void
}

export function renderForgePanel(panelId: string, editor: ForgeEditor, readOnly: boolean, actions: PanelActions): ReactNode | undefined {
  switch (panelId) {
    case 'core.layers':
      return <ForgeLayersPanel editor={editor} readOnly={readOnly} />
    case 'core.properties':
      return <ForgePropertiesPanel editor={editor} readOnly={readOnly} setTool={actions.setTool} />
    case 'core.colors':
      return <ForgeColorPanel editor={editor} readOnly={readOnly} setTool={actions.setTool} />
    case 'core.swatches':
      return <ForgeSwatchesPanel editor={editor} readOnly={readOnly} />
    case 'core.typography':
      return <ForgeTypePanel editor={editor} readOnly={readOnly} />
    case 'core.history':
      return <ForgeHistoryPanel editor={editor} readOnly={readOnly} />
    case forgePanelId('document'):
      return <ForgeDocumentPanel editor={editor} readOnly={readOnly} actions={actions} />
    case forgePanelId('curves'):
      return <ForgeCurvesPanelLive editor={editor} readOnly={readOnly} />
    case forgePanelId('develop'):
      return <ForgeDevelopPanelLive editor={editor} readOnly={readOnly} />
    case forgePanelId('brush'):
      return <ForgeBrushPanel editor={editor} />
    case forgePanelId('dynamics'):
      return <ForgeDynamicsPanel editor={editor} />
    case forgePanelId('brushes'):
      return <ForgeBrushesPanel editor={editor} />
    case forgePanelId('retouch'):
      return <ForgeRetouchPanel editor={editor} setTool={actions.setTool} />
    case forgePanelId('filters'):
      return <ForgeFiltersPanelLive editor={editor} readOnly={readOnly} />
    case forgePanelId('styles'):
      return <ForgeStylesPanelLive editor={editor} readOnly={readOnly} />
    case forgePanelId('comps'):
      return <ForgeCompsPanelLive editor={editor} readOnly={readOnly} />
    case forgePanelId('proof'):
      return <ForgeProofPanel editor={editor} openDialog={(kind) => actions.openDialog(kind)} />
    case forgePanelId('photos'):
      return <ForgePhotosPanel editor={editor} readOnly={readOnly} actions={actions} />
    default:
      return undefined
  }
}

/** Re-render with the document, the layer selection and the colours — not with every pan. */
export function useEditorVersion(editor: ForgeEditor): number {
  return useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )
}

/* ------------------------------------------------------------------ */
/* Blend modes                                                         */
/* ------------------------------------------------------------------ */

export function blendOptions(text: ForgeCatalog, group: boolean): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = []
  if (group) out.push({ value: 'pass-through', label: text.blends['pass-through'] })
  for (const set of BLEND_GROUPS) for (const mode of set) out.push({ value: mode, label: text.blends[mode] })
  return out
}

/* ------------------------------------------------------------------ */
/* Layers                                                              */
/* ------------------------------------------------------------------ */

function layerItems(editor: ForgeEditor, text: ForgeCatalog): LayerTreeItem[] {
  const p = editor.payload
  if (!p) return []
  return stackTopDown(p.tree).map(({ layer, depth }) => {
    const flags = effectiveFlags(p.tree, layer.id)
    const d = layer.domain
    const group = d.type === 'forge.group'
    const adjustment = d.type === 'forge.adjustment'
    const fill = d.type === 'forge.fill'
    const smart = d.type === 'forge.smart'
    const shape = d.type === 'forge.shape'
    const textLayer = d.type === 'forge.text'
    const badges: string[] = []
    if (d.clip) badges.push(text.layers.clipped)
    if (d.mask) badges.push(text.layers.masked)
    // filters are part of how the layer is drawn, and say so on its row (28.9)
    if ((d.type === 'forge.pixel' || d.type === 'forge.smart') && d.filters?.items.length) badges.push(text.filters.badge(d.filters.items.length))
    // what kind of layer it is beyond pixels, its effects and its label (28.3)
    const facts = kindRowFacts(layer, text)
    badges.push(...facts.badges)
    return {
      id: layer.id,
      parentId: layer.parentId,
      depth,
      name: layer.name,
      kind: group ? 'group' : adjustment ? 'adjustment' : fill ? 'fill' : smart ? 'smart' : shape ? 'shape' : textLayer ? 'text' : 'pixel',
      kindLabel: group ? text.layers.kinds.group : adjustment ? text.layers.kinds.adjustment : fill ? text.layerKinds.kinds.fill : smart ? text.layerKinds.kinds.smart : shape ? text.vector.kinds.shape : textLayer ? text.vector.kinds.text : text.layers.kinds.pixel,
      iconId: group ? 'forge.layers.group' : adjustment ? 'forge.layers.adjustment' : fill ? 'forge.layers.fill' : smart ? 'forge.layers.smart' : shape ? 'forge.layers.shape' : textLayer ? 'forge.layers.text' : 'forge.layers.pixel',
      ...(facts.color ? { color: facts.color, colorName: facts.colorName } : {}),
      container: group,
      defaultExpanded: !(group && d.collapsed),
      hidden: layer.flags.hidden,
      locked: layer.flags.locked,
      hiddenByParent: flags.hidden && !layer.flags.hidden,
      lockedByParent: flags.locked && !layer.flags.locked,
      badges,
    }
  })
}

/**
 * The panel a layer is edited in: what a double-click on its row opens.
 * Curves and Develop adjustments have a panel of their own (the histogram and
 * the curve, the sliders of a raw file); every other layer — a pixel layer, a
 * group, a fill, a smart object, a shape, a text, the other adjustments — is
 * edited in Properties, which draws the section for its kind.
 */
export function layerPanelId(layer: ForgeLayer): string {
  if (isAdjustmentLayer(layer)) {
    if (layer.domain.adjustment.kind === 'curves') return forgePanelId('curves')
    if (layer.domain.adjustment.kind === 'develop') return forgePanelId('develop')
  }
  return 'core.properties'
}

function ForgeLayersPanel({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  const f = text.fields
  const l = text.layers
  const version = useEditorVersion(editor)
  const items = useMemo(() => layerItems(editor, text), [editor, text, version])
  const active = editor.activeLayer
  const selected = useMemo(() => new Set(editor.selectedLayers), [editor, version])
  const blend = active ? (active.domain.blend as string) : 'normal'
  const percent = (v: number) => Math.round(v * 100)
  const targets = () => (editor.selectedLayers.size ? [...editor.selectedLayers] : active ? [active.id] : [])
  const kinds = [
    { id: 'pixel', label: l.kinds.pixel },
    { id: 'group', label: l.kinds.group },
    { id: 'adjustment', label: l.kinds.adjustment },
    { id: 'fill', label: text.layerKinds.kinds.fill },
    { id: 'smart', label: text.layerKinds.kinds.smart },
  ]
  const adjustMenu = useMenu()
  const fillMenu = useMenu()
  const words = kindWords(text)
  // an adjustment's controls, opened right over its row (owner, 2026-11-21)
  const [adjusting, setAdjusting] = useState<{ id: string; row: HTMLElement } | null>(null)
  return (
    <PanelBody label={l.title}>
      <SelectField
        label={f.blend}
        value={blend}
        options={blendOptions(text, !!active && isGroupLayer(active))}
        onChange={(v) => !readOnly && editor.setLayerDomain(targets(), { blend: v as RasterBlendMode | GroupBlendMode })}
      />
      <SliderField label={f.opacity} value={active ? percent(active.domain.opacity) : 100} disabled={readOnly || !active} onChange={(v) => !readOnly && editor.setLayerDomain(targets(), { opacity: clamp01(v / 100) })} />
      <SliderField label={f.fill} value={active ? percent(active.domain.fill) : 100} disabled={readOnly || !active} onChange={(v) => !readOnly && editor.setLayerDomain(targets(), { fill: clamp01(v / 100) })} />
      <div className="min-h-[160px]">
        <LayerTree
          items={items}
          selected={selected}
          label={l.title}
          readOnly={readOnly}
          kinds={kinds}
          onSelect={(ids) => editor.selectLayers(ids)}
          onToggleHidden={(ids, hidden) => editor.setHidden(ids, hidden)}
          onToggleLocked={(ids, locked) => editor.setLocked(ids, locked)}
          onRename={(id, name) => editor.renameLayer(id, name)}
          onActivate={(id, row) => {
            const layer = editor.payload?.tree.objects[id]
            if (!layer) return
            // an adjustment opens over its own row; every other layer in its panel
            if (isAdjustmentLayer(layer) && row) setAdjusting({ id, row })
            else requestPanel({ panelId: layerPanelId(layer) })
          }}
          canDrop={(ids, target, position) => canDrop(editor, ids, target, position)}
          onDrop={(ids, target, position) => editor.moveLayers(ids, target, position === 'before' ? 'above' : position === 'after' ? 'below' : 'inside')}
          onNudge={(ids, direction) => nudge(editor, ids, direction)}
          rowExtra={(item) => <LayerRowExtra editor={editor} id={item.id} />}
        />
      </div>
      {adjusting && <AdjustmentPopover key={adjusting.id} editor={editor} layerId={adjusting.id} anchor={adjusting.row} readOnly={readOnly} onClose={() => setAdjusting(null)} />}
      <Divider />
      <div className="flex items-center gap-1">
        <IconAction icon="ui.add" label={l.newLayer} disabled={readOnly} onClick={() => editor.addPixelLayer()} />
        <IconAction icon="forge.layers.mask" label={active?.domain.mask ? l.deleteMask : l.addMask} disabled={readOnly || !active} onClick={() => (active?.domain.mask ? editor.deleteMask() : editor.addMask())} />
        <IconAction icon="forge.layers.group" label={l.newGroup} disabled={readOnly} onClick={() => editor.addGroup()} />
        <button
          type="button"
          aria-label={text.adjust.add}
          title={text.adjust.add}
          disabled={readOnly}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          {...menuTriggerProps(adjustMenu)}
        >
          <CreativeIcon id="forge.layers.adjustment" size={14} />
        </button>
        <ContextMenu menu={adjustMenu} label={text.adjust.add} entries={adjustmentMenu(editor, text, readOnly)} />
        <button
          type="button"
          aria-label={text.layerKinds.menu.newFill}
          title={text.layerKinds.menu.newFill}
          disabled={readOnly}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          {...menuTriggerProps(fillMenu)}
        >
          <CreativeIcon id="forge.layers.fill" size={14} />
        </button>
        <ContextMenu
          menu={fillMenu}
          label={text.layerKinds.menu.newFill}
          entries={[
            { id: 'solid', label: text.layerKinds.menu.solid, onSelect: () => addFillLayer(editor, solidFill(fillColor(editor)), words) },
            { id: 'gradient', label: text.layerKinds.menu.gradient, onSelect: () => addFillLayer(editor, gradientFill(), words) },
            { id: 'pattern', label: text.layerKinds.menu.pattern, onSelect: () => addFillLayer(editor, patternFill(), words) },
          ]}
        />
        <IconAction icon="forge.layers.smart" label={text.layerKinds.menu.convert} disabled={readOnly || !active} onClick={() => void convertToSmartObject(editor, words)} />
        <IconAction icon="forge.layers.clip" label={active?.domain.clip ? l.unclip : l.clip} disabled={readOnly || !active} onClick={() => active && editor.setLayerDomain([active.id], { clip: !active.domain.clip })} />
        <span className="flex-1" />
        <IconAction icon="forge.ui.delete" label={l.delete} disabled={readOnly || items.length <= 1} onClick={() => editor.deleteLayers()} />
      </div>
    </PanelBody>
  )
}

/** The thumbnail column of a row: the layer's own picture, or the pair of chips when it has a mask too. */
function LayerRowExtra({ editor, id }: { editor: ForgeEditor; id: string }) {
  const text = useForgeText()
  const layer = editor.payload?.tree.objects[id]
  if (!layer) return null
  const opens = layer.domain.type === 'forge.smart' && layer.domain.smart.source.kind === 'embedded'
  const edit = opens ? (
    <button
      type="button"
      aria-label={text.layerKinds.smart.editOf(layer.name)}
      title={text.layerKinds.smart.edit}
      onClick={(e) => {
        e.stopPropagation()
        void editor.beginSmartEdit(id)
      }}
      className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      <CreativeIcon id="forge.layers.smart" size={12} />
    </button>
  ) : null
  return (
    <>
      {edit}
      {layer.domain.mask ? <LayerMaskChips editor={editor} layer={layer} /> : layer.domain.type !== 'forge.adjustment' && layer.domain.type !== 'forge.group' && <LayerThumb editor={editor} layer={layer} />}
    </>
  )
}

function canDrop(editor: ForgeEditor, ids: string[], target: string, position: TreeDrop): boolean {
  const p = editor.payload
  if (!p || ids.includes(target)) return false
  const t = p.tree.objects[target]
  if (!t) return false
  if (position === 'inside' && !isGroupLayer(t)) return false
  // nothing into its own subtree
  let cur: string | null = position === 'inside' ? t.id : t.parentId
  while (cur) {
    if (ids.includes(cur)) return false
    cur = p.tree.objects[cur]?.parentId ?? null
  }
  return true
}

function nudge(editor: ForgeEditor, ids: string[], direction: TreeNudge): boolean {
  if (ids.length !== 1) return false
  editor.selectLayers(ids)
  if (direction === 'up') return editor.nudgeLayers('up')
  if (direction === 'down') return editor.nudgeLayers('down')
  const p = editor.payload
  const layer = p?.tree.objects[ids[0]]
  if (!p || !layer) return false
  if (direction === 'out') {
    const parent = layer.parentId ? p.tree.objects[layer.parentId] : null
    return parent ? editor.moveLayers(ids, parent.id, 'above') : false
  }
  // in: into the group directly below, on top of it
  const siblings = stackTopDown(p.tree).filter((e) => e.layer.parentId === layer.parentId).map((e) => e.layer)
  const i = siblings.findIndex((s) => s.id === layer.id)
  const below = siblings[i + 1]
  return below && isGroupLayer(below) ? editor.moveLayers(ids, below.id, 'inside') : false
}

function IconAction({ icon, label, onClick, disabled }: { icon: string; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
    >
      <CreativeIcon id={icon} size={16} />
    </button>
  )
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1)

/* ------------------------------------------------------------------ */
/* Properties                                                          */
/* ------------------------------------------------------------------ */

function ForgePropertiesPanel({ editor, readOnly, setTool }: { editor: ForgeEditor; readOnly: boolean; setTool?: (id: string) => void }) {
  const text = useForgeText()
  const pr = text.properties
  const empty = text.visual.empty
  useEditorVersion(editor)
  const layer = editor.activeLayer
  const p = editor.payload
  if (!layer || !p)
    return (
      <EmptyState icon="tool.select" title={empty.title} body={empty.body}>
        <ActionButton icon={<CreativeIcon id="forge.panel.document" size={14} />} label={empty.document} onClick={() => requestPanel({ panelId: forgePanelId('document') })} />
      </EmptyState>
    )
  // an adjustment layer's properties are its adjustment (28.8), and the mask it is drawn through (28.4)
  if (isAdjustmentLayer(layer))
    return (
      <div className="flex flex-col gap-3">
        <AdjustmentEditor editor={editor} layer={layer} readOnly={readOnly} />
        <PanelBody label={text.masks.title}>
          <MaskSection editor={editor} layer={layer} readOnly={readOnly} />
        </PanelBody>
      </div>
    )
  const d = layer.domain
  const setLocks = (change: Partial<typeof d.locks>) => editor.setLayerDomain([layer.id], { locks: { ...d.locks, ...change } })
  const kindTitle = isGroupLayer(layer) ? pr.group : isFillLayer(layer) ? text.layerKinds.kinds.fill : isSmartLayer(layer) ? text.layerKinds.kinds.smart : isShapeLayer(layer) ? text.vector.kinds.shape : isTextLayer(layer) ? text.vector.kinds.text : pr.pixelLayer
  const kindIcon = isGroupLayer(layer) ? 'forge.layers.group' : isFillLayer(layer) ? 'forge.layers.fill' : isSmartLayer(layer) ? 'forge.layers.smart' : isShapeLayer(layer) ? 'forge.layers.shape' : isTextLayer(layer) ? 'forge.layers.text' : 'forge.layers.pixel'
  return (
    <PanelBody label={kindTitle}>
      <SubjectRow picture={isGroupLayer(layer) ? undefined : <LayerThumb editor={editor} layer={layer} side={36} />} icon={kindIcon} name={layer.name} kind={kindTitle} />
      <ArrangeSection key={layer.id} editor={editor} layer={layer} readOnly={readOnly} />
      <FillSection editor={editor} layer={layer} readOnly={readOnly} />
      <SmartSection editor={editor} layer={layer} readOnly={readOnly} />
      <ShapeSection editor={editor} layer={layer} readOnly={readOnly} />
      <TextSection editor={editor} layer={layer} readOnly={readOnly} />
      <Divider />
      <MaskSection editor={editor} layer={layer} readOnly={readOnly} />
      <Divider />
      <SectionTitle>{pr.protect}</SectionTitle>
      <IconToggles
        label={pr.protect}
        disabled={readOnly}
        items={[
          { id: 'pixels', icon: 'forge.layers.pixel', label: pr.pixels, on: d.locks.pixels, onChange: (on) => setLocks({ pixels: on }) },
          { id: 'position', icon: 'tool.transform', label: pr.position, on: d.locks.position, onChange: (on) => setLocks({ position: on }) },
          { id: 'alpha', icon: 'forge.ui.mask', label: pr.alpha, on: d.locks.alpha, onChange: (on) => setLocks({ alpha: on }) },
        ]}
      />
      <Divider />
      <SectionTitle>{pr.actions}</SectionTitle>
      {(isPixelLayer(layer) || isSmartLayer(layer)) && setTool && <ActionButton icon={<CreativeIcon id="forge.ui.controls" size={14} />} label={text.optionsBar.showControls} disabled={readOnly || layer.flags.locked} onClick={() => setTool('transform')} />}
      {!isSmartLayer(layer) && !isGroupLayer(layer) && <ActionButton icon={<CreativeIcon id="forge.layers.smart" size={14} />} label={text.visual.toSmart} disabled={readOnly || layer.flags.locked} onClick={() => void convertToSmartObject(editor, kindWords(text))} />}
      {isPixelLayer(layer) && <ActionButton icon={<CreativeIcon id="forge.layers.merge" size={14} />} label={text.layers.mergeDown} disabled={readOnly || !editor.canMergeDown()} onClick={() => void editor.mergeDown()} />}
      {isGroupLayer(layer) && <ActionButton icon={<CreativeIcon id="forge.layers.group" size={14} />} label={text.layers.ungroup} onClick={() => !readOnly && editor.ungroup()} />}
    </PanelBody>
  )
}

/** The colour a new solid fill takes: the foreground, as hex; mid-grey if it cannot be written as one. */
function fillColor(editor: ForgeEditor): string {
  try {
    return toHex(editor.colors.fg)
  } catch {
    return '#808080'
  }
}

/* ------------------------------------------------------------------ */
/* Document                                                            */
/* ------------------------------------------------------------------ */

/** A fact of the document in the shape of a field: it reads like the fields beside it, and is not one. */
function Fact({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${wide ? 'col-span-2' : ''}`}>
      <dt className="text-[10px] leading-[14px] font-medium text-muted">{label}</dt>
      <dd className="flex min-h-8 items-center rounded-md bg-panel2 px-2 py-1 text-[12px] text-ink tabular-nums">{value}</dd>
    </div>
  )
}

function ForgeDocumentPanel({ editor, readOnly, actions }: { editor: ForgeEditor; readOnly: boolean; actions: PanelActions }) {
  const text = useForgeText()
  const t = text.document
  useEditorVersion(editor)
  const [dither, setDither] = useState(true)
  // a bleed added grows the canvas round the picture, so the trim stays the picture's size
  const [extend, setExtend] = useState(true)
  const p = editor.payload
  if (!p) return null
  const mb = (bytes: number) => Math.round(bytes / (1024 * 1024))
  const bleed = p.canvas.bleed ?? NO_BLEED
  const trimW = p.canvas.width - bleed[1] - bleed[3]
  const trimH = p.canvas.height - bleed[0] - bleed[2]
  return (
    <PanelBody label={t.title}>
      <SubjectRow icon="forge.panel.document" name={text.document.title} kind="Forge" />
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Fact label={text.fields.width} value={`${p.canvas.width} px`} />
        <Fact label={text.fields.height} value={`${p.canvas.height} px`} />
        <Fact label={t.resolution} value={`${p.canvas.ppi} ppi`} />
        <Fact label={t.depth} value={p.depth === 16 ? text.newImage.depth16 : text.newImage.depth8} />
        <Fact wide label={t.space} value={text.spaces[p.color.rgb]} />
        <Fact wide label={t.memory} value={t.tiles(mb(editor.store.residentBytes), mb(editor.store.unsavedBytes))} />
      </dl>
      <ToggleRow label={t.linear} on={p.color.linearBlend} onChange={(on) => !readOnly && editor.setColorSettings({ linearBlend: on })} />
      <p className="-mt-2 text-[10px] leading-snug text-muted">{t.linearHint}</p>
      <DocumentColourSection editor={editor} readOnly={readOnly} openDialog={(kind) => actions.openDialog(kind)} />
      <Divider />
      {/* the bleed — pagina al vivo — the Core's control, as Trace and Folio have it */}
      <BleedFields value={bleed} unitsPerMm={pixelsPerMm(p.canvas.ppi)} disabled={readOnly} onChange={(next) => void editor.setBleed(next, extend)} />
      <ToggleRow label={t.bleedExtend} on={extend} onChange={setExtend} />
      <p className="-mt-2 text-[10px] leading-snug text-muted">{t.bleedHint(trimW, trimH)}</p>
      <Divider />
      <ActionButton label={t.canvasSize} onClick={() => !readOnly && actions.openDialog('canvasSize')} />
      <ActionButton label={t.imageSize} onClick={() => !readOnly && actions.openDialog('imageSize')} />
      {p.depth === 8 ? (
        <ActionButton label={t.to16} onClick={() => !readOnly && void editor.setDepth(16)} />
      ) : (
        <div className="flex flex-col">
          <ActionButton label={t.to8} onClick={() => !readOnly && void editor.setDepth(8, { dither })} />
          <p className="px-2 text-[10px] text-muted">{t.to8Hint}</p>
          <ToggleRow label={text.profile.dither} on={dither} onChange={setDither} />
          <p className="px-2 text-[10px] text-muted">{text.profile.ditherHint}</p>
        </div>
      )}
      <div className="flex flex-col">
        <ActionButton label={t.flatten} onClick={() => !readOnly && void editor.flatten()} />
        <p className="px-2 text-[10px] text-muted">{t.flattenHint}</p>
      </div>
      <ChannelsSection editor={editor} readOnly={readOnly} />
      <MetadataSection editor={editor} readOnly={readOnly} />
      <LinksSection editor={editor} readOnly={readOnly} />
      <UsedInSection editor={editor} />
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* Colour                                                              */
/* ------------------------------------------------------------------ */

/** The project's plain colours, first ones first: what fits in two rows of the Colour panel. */
function useProjectSwatches(editor: ForgeEditor): Swatch[] {
  const projectId = editor.projectId
  const [palette, setPalette] = useState(() => projectPalettes.get(projectId))
  useEffect(() => {
    setPalette(projectPalettes.get(projectId))
    return projectPalettes.subscribe(projectId, setPalette)
  }, [projectId])
  return palette.global.filter((s) => !s.gradient).slice(0, 15)
}

function saveSwatch(editor: ForgeEditor, color: CreativeColor): void {
  projectPalettes.update(editor.projectId, (p) => (findByColor(p, color) ? p : addSwatch(p, { id: nid('sw'), name: safeHex(color).toUpperCase(), scope: 'global', color })))
}

/** The painting colours: the field and the hue strip, the two chips, the project's swatches, and the shared editor's numbers (26.5). */
function ForgeColorPanel({ editor, readOnly, setTool }: { editor: ForgeEditor; readOnly: boolean; setTool?: (id: string) => void }) {
  const text = useForgeText()
  const c = text.visual.colour
  const swatches = useProjectSwatches(editor)
  useEditorVersion(editor)
  const [which, setWhich] = useState<'fg' | 'bg'>('fg')
  const color = editor.colors[which]
  const commit = (next: CreativeColor) => (which === 'fg' ? editor.setForeground(next) : editor.setBackground(next))
  const chip = (key: 'fg' | 'bg', of: CreativeColor, label: string) => (
    <button
      type="button"
      onClick={() => setWhich(key)}
      aria-pressed={which === key}
      aria-label={`${label} ${safeHex(of)}`}
      className={`h-8 w-8 cursor-pointer rounded-md border-2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${which === key ? 'border-accent' : 'border-bord'}`}
      style={{ background: safeHex(of) }}
    />
  )
  return (
    <PanelBody label={text.fields.colorTitle}>
      <ColorField color={color} words={c} onChange={commit} />
      <div className="flex items-center gap-2">
        {chip('fg', editor.colors.fg, text.fields.foreground)}
        {chip('bg', editor.colors.bg, text.newImage.background)}
        <IconAction icon="forge.ui.swap" label={text.fields.swapColors} onClick={() => editor.swapColors()} />
        <IconAction icon="forge.ui.reset" label={text.fields.resetColors} onClick={() => editor.resetColors()} />
        {setTool && <IconAction icon="forge.ui.sample" label={c.sample} onClick={() => setTool('eyedropper')} />}
      </div>
      <SectionTitle>{c.swatches}</SectionTitle>
      <div role="group" aria-label={c.swatches} className="flex flex-wrap items-center gap-1">
        {swatches.map((s) => (
          <button
            key={s.id}
            type="button"
            title={s.name}
            aria-label={s.name}
            onClick={() => commit(s.color)}
            className="h-6 w-6 cursor-pointer rounded border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            style={{ background: safeHex(s.color) }}
          />
        ))}
        {!swatches.length && <span className="flex-1 text-[11px] text-muted">{c.noSwatches}</span>}
        <button
          type="button"
          title={c.save}
          aria-label={c.save}
          disabled={readOnly}
          onClick={() => saveSwatch(editor, color)}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-dashed border-bord text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        >
          <CreativeIcon id="ui.add" size={12} />
        </button>
      </div>
      <SectionTitle>{c.values}</SectionTitle>
      <ColorEditor color={color} label={which === 'fg' ? text.fields.foreground : text.newImage.background} onCommit={commit} defaultSpace="srgb" size="large" />
    </PanelBody>
  )
}

/**
 * The project's swatches (28.6), on the shared panel Trace's Swatches is: the
 * same palette, the same project and document scope, the same `.ase` import. A
 * swatch sets the **foreground** colour; a gradient swatch sets both ends of
 * what Forge's gradient tool draws — its first stop the foreground, its last
 * the background — because that tool is foreground-to-background only (the
 * stops between them are not drawn; said in `limitations.md`).
 */
function ForgeSwatchesPanel({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const apply = (s: Swatch) => {
    const stops = s.gradient?.stops ?? []
    if (stops.length >= 2) {
      editor.setForeground(stops[0].color)
      editor.setBackground(stops[stops.length - 1].color)
    } else editor.setForeground(s.color)
  }
  return <SwatchesPanel palettes={projectPalettes} projectId={editor.projectId} documentId={editor.documentId} current={{ color: editor.colors.fg, gradient: null }} onApply={apply} readOnly={readOnly} />
}

function safeHex(c: CreativeColor): string {
  try {
    return toHex(c)
  } catch {
    return '#000000'
  }
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

/**
 * The steps, oldest first, with the image's opening at the top: choosing one
 * undoes (or redoes) to just after it, as the reference editors' history
 * does. Only this person's own steps are here — undo is per person (25.5).
 */
/** The picture of a step: what kind of change it was, told from the change itself. */
export function stepIcon(patch: ForgePatch): string {
  switch (patch.op) {
    case 'tiles':
      return patch.target.kind === 'layer' ? 'forge.tool.brush' : 'forge.layers.mask'
    case 'insert':
      return 'ui.add'
    case 'remove':
      return 'forge.ui.delete'
    case 'doc':
      return 'forge.panel.document'
    case 'replace':
      return 'forge.layers.merge'
    case 'batch':
      return patch.patches.length ? stepIcon(patch.patches[0]) : 'ui.properties'
    case 'update': {
      const [before] = patch.before
      const [after] = patch.after
      if (!before || !after) return 'ui.properties'
      if (before.flags.hidden !== after.flags.hidden) return after.flags.hidden ? 'ui.hidden' : 'ui.visible'
      if (before.flags.locked !== after.flags.locked) return after.flags.locked ? 'ui.locked' : 'ui.unlocked'
      if (after.domain.type === 'forge.adjustment' && before.domain.type === 'forge.adjustment' && before.domain.adjustment !== after.domain.adjustment) return 'forge.layers.adjustment'
      if (before.domain.mask !== after.domain.mask) return 'forge.layers.mask'
      const filters = (l: ForgeLayer) => (l.domain.type === 'forge.pixel' || l.domain.type === 'forge.smart' ? l.domain.filters : undefined)
      if (filters(before) !== filters(after)) return 'forge.ui.filter'
      if (after.domain.type === 'forge.smart') return 'forge.layers.smart'
      if (after.domain.type === 'forge.shape') return 'forge.layers.shape'
      if (after.domain.type === 'forge.text') return 'forge.layers.text'
      return 'ui.properties'
    }
  }
}

function ForgeHistoryPanel({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  useEditorVersion(editor)
  const past = editor.history.past
  const future = [...editor.history.future].reverse()
  const goTo = (steps: number) => {
    if (readOnly) return
    if (steps < 0) for (let i = 0; i < -steps; i++) editor.undo()
    else for (let i = 0; i < steps; i++) editor.redo()
  }
  const ago = useTimeAgo()
  const row = (key: string, label: string, current: boolean, undone: boolean, onClick: () => void, icon = 'forge.ui.opened', at?: number) => (
    <li key={key}>
      <button
        type="button"
        onClick={onClick}
        aria-current={current ? 'step' : undefined}
        className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-md border px-2 text-left text-[12px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${current ? 'border-accent bg-panel2 text-ink' : undone ? 'border-transparent text-muted italic opacity-70 hover:opacity-100' : 'border-transparent text-ink hover:bg-panel2'}`}
      >
        <CreativeIcon id={icon} size={14} className={`flex-none ${current ? 'text-accent' : 'text-muted'}`} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {!!at && <span aria-hidden className="flex-none text-[10px] text-muted not-italic">{ago(at)}</span>}
      </button>
    </li>
  )
  return (
    <section aria-label={text.history.title} className="flex flex-col gap-1">
      <ol className="flex flex-col gap-px">
        {row('open', text.history.open, past.length === 0, false, () => goTo(-past.length))}
        {past.map((entry, i) => row(entry.id, entry.label, i === past.length - 1, false, () => goTo(-(past.length - 1 - i)), stepIcon(entry.patch as ForgePatch), entry.at))}
        {future.map((entry, i) => row(entry.id, entry.label, false, true, () => goTo(i + 1), stepIcon(entry.patch as ForgePatch), entry.at))}
      </ol>
      {!past.length && !future.length && <p className="px-2 text-[11px] text-muted">{text.history.empty}</p>}
    </section>
  )
}

export type { ForgeLayer }
