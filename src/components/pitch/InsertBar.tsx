import type { ReactNode } from 'react'
import { ToolbarAction, ToolbarFamily, ToolbarGroup, ToolbarRoot, ToolbarSeparator, type ToolbarMenuItem } from '@/components/ui/toolbar'
import { CATALOG, type CatalogCategory, type CatalogEntry, type CatalogEntryId } from '@/lib/pitch/catalog'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import type { EditCopy } from '@/lib/i18n/pitchEditMessages'
import { IcChart, IcCopy, IcCursor, IcGlobe, IcImage, IcMusic, IcPlus, IcTrash, IcVideo } from '@/components/Icons'
import {
  IcPitchBack,
  IcPitchEllipse,
  IcPitchHeading,
  IcPitchLine,
  IcPitchParagraph,
  IcPitchQuote,
  IcPitchRectangle,
  IcPitchTable,
  IcPitchCallout,
  IcPitchConnector,
  IcPitchFront,
  IcPitchMarkers,
  IcPitchMetric,
  IcPitchTerrain,
  IcPitchTriangle,
} from './PitchIcons'

/**
 * Pitch's Insert bar, as the board's bar is built: each family of components
 * is one 32 px button that inserts the one last used, and holding it (or a
 * right click, or ↓) opens the family as a menu — Text, Shapes, Media, Data,
 * 3D & maps. Everything else in the catalogue is behind "More components",
 * the Insert dialog. The bar is narrow enough for the column between the
 * scene rail and the inspector, so the families carry the corner mark instead
 * of a chevron each.
 */

const ICON: Partial<Record<CatalogEntryId, ReactNode>> = {
  heading: <IcPitchHeading size={16} />,
  'rich-text': <IcPitchParagraph size={16} />,
  quote: <IcPitchQuote size={16} />,
  callout: <IcPitchCallout size={16} />,
  rect: <IcPitchRectangle size={16} />,
  ellipse: <IcPitchEllipse size={16} />,
  triangle: <IcPitchTriangle size={16} />,
  line: <IcPitchLine size={16} />,
  connector: <IcPitchConnector size={16} />,
  image: <IcImage size={16} />,
  video: <IcVideo size={16} />,
  audio: <IcMusic size={16} />,
  metric: <IcPitchMetric size={16} />,
  chart: <IcChart size={16} />,
  donut: <IcChart size={16} />,
  area: <IcChart size={16} />,
  radar: <IcChart size={16} />,
  waffle: <IcChart size={16} />,
  'bar-race': <IcChart size={16} />,
  counter: <IcPitchMetric size={16} />,
  'progress-ring': <IcPitchMetric size={16} />,
  gauge: <IcPitchMetric size={16} />,
  table: <IcPitchTable size={16} />,
  globe: <IcGlobe size={16} />,
  terrain: <IcPitchTerrain size={16} />,
  markers: <IcPitchMarkers size={16} />,
}

/** The families on the bar, in order. */
export const BAR_FAMILIES: (keyof EditCopy['family'])[] = ['text', 'shapes', 'media', 'data', 'maps']

const categoryOf: Record<keyof EditCopy['family'], CatalogCategory> = {
  text: 'text',
  shapes: 'shapes',
  media: 'media',
  data: 'data',
  maps: 'maps',
}

export function InsertBar({
  tx,
  etx,
  hasSelection,
  onInsert,
  onMore,
  onSelectTool,
  onDuplicate,
  onFront,
  onBack,
  onDelete,
}: {
  tx: PitchCopy
  etx: EditCopy
  hasSelection: boolean
  onInsert: (entry: CatalogEntry) => void
  onMore: () => void
  onSelectTool: () => void
  onDuplicate: () => void
  onFront: () => void
  onBack: () => void
  onDelete: () => void
}) {
  const nameOf = (e: CatalogEntry) => tx.entry[e.id]?.[0] ?? e.id
  const itemsOf = (family: keyof EditCopy['family']): ToolbarMenuItem[] =>
    CATALOG.filter((e) => e.category === categoryOf[family] && e.status === 'native').map((e) => ({
      id: e.id,
      label: nameOf(e),
      description: etx.holdHint(nameOf(e), etx.family[family]),
      icon: ICON[e.id],
      run: () => onInsert(e),
    }))

  return (
    // the active tool takes the presentation colour, as the board's Document mode does
    <div data-bar-mode="document">
    <ToolbarRoot label={etx.bar} className="h-12 gap-1 rounded-xl border border-bord bg-panel px-2 shadow">
      <ToolbarGroup label={tx.select} className="gap-1">
        <ToolbarFamily id="pitch.select" items={[{ id: 'select', label: tx.select, icon: <IcCursor size={16} />, shortcut: 'Esc', run: onSelectTool }]} menuLabel={tx.select} pressed />
      </ToolbarGroup>
      <ToolbarSeparator />
      <ToolbarGroup label={etx.bar} className="gap-1">
        {BAR_FAMILIES.map((family) => (
          <ToolbarFamily key={family} id={`pitch.insert.${family}`} items={itemsOf(family)} menuLabel={etx.familyMenu(etx.family[family])} chevron={false} />
        ))}
        <ToolbarAction icon={<IcPlus size={16} />} label={etx.more} haspopup="dialog" onRun={onMore} />
      </ToolbarGroup>
      <ToolbarSeparator />
      <ToolbarGroup label={etx.arrange} className="gap-1">
        <ToolbarAction icon={<IcCopy size={16} />} label={tx.duplicate} shortcut="Ctrl+D" disabled={!hasSelection} onRun={onDuplicate} />
        <ToolbarAction icon={<IcPitchFront size={16} />} label={tx.bringFront} disabled={!hasSelection} onRun={onFront} />
        <ToolbarAction icon={<IcPitchBack size={16} />} label={tx.sendBack} disabled={!hasSelection} onRun={onBack} />
        <ToolbarAction icon={<IcTrash size={16} />} label={tx.delete} shortcut="Del" disabled={!hasSelection} onRun={onDelete} />
      </ToolbarGroup>
    </ToolbarRoot>
    </div>
  )
}
