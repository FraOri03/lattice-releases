import type { GraphEntityKind, GraphRelationshipKind, GraphViewSettings } from '@/lib/graph/graphTypes'
import { useRef, useState } from 'react'
import { GraphNodeIcon, edgeStyle, graphNodeColor } from './graphVisuals'
import { kindMeta } from '@/lib/graph/graphKindMeta'
import { FILTERABLE_ENTITY_KINDS, FILTERABLE_RELATIONSHIP_KINDS } from './graphLabels'
import { useI18n } from '@/lib/i18n'
import { useDismissLayer, type DismissNode } from '@/lib/ui/dismissLayer'
import { IcCheck, IcChevronRight, IcX } from '@/components/Icons'

interface GraphFiltersProps {
  settings: GraphViewSettings
  update: (patch: Partial<GraphViewSettings>) => void
  /** The graph they filter: working there does not close them, Escape does. */
  within: DismissNode
  onClose: () => void
}

function toggleInArray<T>(arr: T[], value: T): T[] {
  return arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value]
}

function Row({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <label className="flex items-center justify-between gap-2 py-1 text-[12px]">
      <span className="text-muted">{label}</span>
      {children}
    </label>
  )
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: () => void
  children: React.ReactNode
}) {
  return (
    <button
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11.5px] hover:bg-panel2"
    >
      <span
        className={`flex h-3.5 w-3.5 flex-none items-center justify-center rounded border ${
          checked ? 'border-accent bg-[var(--active-fill)] text-[var(--on-active-fill)]' : 'border-bord'
        }`}
      >
        {checked && <IcCheck size={10} />}
      </span>
      {children}
    </button>
  )
}

/** Collapsible left panel: scope, layout, node & relationship visibility. */
export function GraphFilters({ settings, update, within, onClose }: GraphFiltersProps) {
  const panel = useRef<HTMLElement>(null)
  useDismissLayer({ open: true, onDismiss: onClose, surface: panel, also: [within] })
  const t = useI18n().inspector.graph
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const pinnedCount = Object.keys(settings.pinnedPositions).length
  return (
    <aside
      ref={panel}
      className="side-panel-drawer absolute top-2 left-2 z-20 flex max-h-[calc(100%-1rem)] w-[19.125rem] flex-col rounded-xl border border-bord bg-panel shadow-xl"
      aria-label={t.filters}
      role="dialog"
    >
      <div className="flex items-center gap-2 border-b border-bord px-3 py-2">
        <span className="flex-1 text-[12px] font-semibold">{t.adjust}</span>
        <button className="icon-btn" aria-label={t.closeFilters} onClick={onClose}>
          <IcX size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {/* 19B frame D: Quick holds the four controls people actually reach
            for; everything else is a level down, not a level away. */}
        <div className="insp-h !mt-3">{t.quick}</div>
        <div className="flex rounded-lg border border-bord bg-panel2 p-0.5" role="tablist" aria-label={t.quick}>
          {(['project', 'local'] as const).map((scope) => (
            <button
              key={scope}
              role="tab"
              aria-selected={settings.scope === scope}
              className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                settings.scope === scope ? 'bg-panel text-ink shadow-sm' : 'text-muted'
              }`}
              onClick={() => update({ scope })}
            >
              {scope === 'project' ? t.scopeProject : t.scopeLocal}
            </button>
          ))}
        </div>
        {settings.scope === 'local' && (
          <Row label={t.depth(settings.depth)}>
            <input
              type="range"
              min={1}
              max={5}
              value={settings.depth}
              onChange={(e) => update({ depth: Number(e.target.value) })}
              className="w-28 accent-[var(--accent)]"
              aria-label={t.localDepth}
            />
          </Row>
        )}

        <div className="insp-h">{t.layout}</div>
        <select
          className="field"
          value={settings.layout}
          onChange={(e) => update({ layout: e.target.value as GraphViewSettings['layout'] })}
          aria-label={t.layoutLabel}
        >
          <option value="force">{t.layoutForce}</option>
          <option value="grid-by-type">{t.layoutGrid}</option>
          <option value="radial">{t.layoutRadial}</option>
        </select>
        <Row label={t.linkDistanceValue(settings.linkDistance)}>
          <input
            type="range"
            min={30}
            max={400}
            step={10}
            value={settings.linkDistance}
            onChange={(e) => update({ linkDistance: Number(e.target.value) })}
            className="w-28 accent-[var(--accent)]"
            aria-label={t.linkDistance}
          />
        </Row>

        <div className="insp-h">{t.labelsAndNodes}</div>
        <select
          className="field mb-1.5"
          value={settings.showLabels}
          onChange={(e) => update({ showLabels: e.target.value as GraphViewSettings['showLabels'] })}
          aria-label={t.labelDisplay}
        >
          <option value="smart">{t.labelsSmart}</option>
          <option value="all">{t.labelsAll}</option>
          <option value="selected">{t.labelsSelected}</option>
          <option value="none">{t.labelsNone}</option>
        </select>
        <Check
          checked={settings.nodeSizeMode === 'fixed'}
          onChange={() =>
            update({ nodeSizeMode: settings.nodeSizeMode === 'fixed' ? 'degree' : 'fixed' })
          }
        >
          {t.fixedNodeSize}
        </Check>
        <Check checked={settings.showOrphans} onChange={() => update({ showOrphans: !settings.showOrphans })}>
          {t.showOrphans}
        </Check>
        <Check checked={settings.showTags} onChange={() => update({ showTags: !settings.showTags })}>
          {t.showTags}
        </Check>
        <Check checked={settings.showProject} onChange={() => update({ showProject: !settings.showProject })}>
          {t.showProjectHub}
        </Check>
        <Check
          checked={settings.showCardInstances}
          onChange={() => update({ showCardInstances: !settings.showCardInstances })}
        >
          {t.showCardInstances}
        </Check>

        <details className="mt-3 border-t border-bord pt-2" open={advancedOpen}>
          <summary
            className="cursor-pointer list-none text-[11px] font-semibold text-muted hover:text-ink"
            onClick={(e) => {
              e.preventDefault()
              setAdvancedOpen((v) => !v)
            }}
          >
            <IcChevronRight size={10} className={`mr-1 inline transition-transform ${advancedOpen ? 'rotate-90' : ''}`} aria-hidden />
            {t.advanced}
          </summary>

        <div className="insp-h">{t.entityTypes}</div>
        {FILTERABLE_ENTITY_KINDS.map(({ group, kinds }) => (
          <div key={group} className="mb-1.5">
            <div className="px-1.5 py-0.5 text-[9.5px] tracking-wider text-muted uppercase">
              {t.filterGroups[group as keyof typeof t.filterGroups] ?? group}
            </div>
            {kinds.map((kind: GraphEntityKind) => (
              <Check
                key={kind}
                checked={settings.visibleNodeKinds.includes(kind)}
                onChange={() =>
                  update({ visibleNodeKinds: toggleInArray(settings.visibleNodeKinds, kind) })
                }
              >
                <span
                  className="h-2.5 w-2.5 flex-none rounded-full"
                  style={{ background: graphNodeColor(kindMeta(kind).color) }}
                  aria-hidden
                />
                <GraphNodeIcon icon={kindMeta(kind).icon} size={11} />
                {t.entityKinds[kind]}
              </Check>
            ))}
          </div>
        ))}

        <div className="insp-h">{t.relationships}</div>
        {FILTERABLE_RELATIONSHIP_KINDS.map((kind: GraphRelationshipKind) => (
          <Check
            key={kind}
            checked={settings.visibleRelationshipKinds.includes(kind)}
            onChange={() =>
              update({
                visibleRelationshipKinds: toggleInArray(settings.visibleRelationshipKinds, kind),
              })
            }
          >
            {/* 19B: the row draws the dash the canvas actually uses, so the
                filter and the picture cannot describe different things */}
            <svg width="18" height="8" aria-hidden className="flex-none">
              <line
                x1="0"
                y1="4"
                x2="18"
                y2="4"
                stroke="var(--muted)"
                strokeWidth="1.6"
                strokeDasharray={edgeStyle(kind).dash.join(' ')}
              />
            </svg>
            {t.relationshipKinds[kind]}
          </Check>
        ))}
        </details>

        <button
          className="btn mt-3 w-full"
          onClick={() => update({ pinnedPositions: {} })}
          disabled={pinnedCount === 0}
          title={t.releaseAll}
        >
          {t.clearPinned(pinnedCount)}
        </button>
      </div>
    </aside>
  )
}
