import { useMemo, type ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'
import { creativeText } from '@/lib/creative/tools/terminology'
import { creativePanels } from '@/lib/creative/shell/panelRegistry'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import {
  mergeSchemas,
  MIXED,
  type InspectorSchema,
  type MergedSection,
} from '@/lib/creative/shell/inspectorSchema'
import { LINK_STATUS_LABEL_KEYS, type LinkRow } from '@/lib/creative/services/links'
import type { HistoryEntry } from '@/lib/creative/services/history'
import { LayerTree, type LayerTreeItem } from './LayerTree'

/**
 * Panel bodies (25.2).
 *
 * Two of them are real, and the rest are deliberately empty.
 *
 * That is not an omission: 25.2's out-of-scope list is explicit that panel
 * *content* belongs to phases 26 and 28–30, and this subphase ships the container.
 * The two that are built here are the two whose *shape* is a Core decision —
 * the data-driven inspector and the layer tree — because those are the ones
 * that would otherwise be invented four times.
 *
 * The empty ones say what they are waiting for rather than showing a spinner
 * or a placeholder graphic. A panel that looks like it is loading something is
 * a panel somebody waits for.
 */

export function LayersPanel({
  rows,
  selection,
  onSelect,
}: {
  rows: readonly { id: string; name: string; depth: number; hidden: boolean; locked: boolean }[]
  selection: readonly string[]
  onSelect: (id: string, additive: boolean) => void
}) {
  const t = useI18n()
  // the Core's rows carry depth only: parents and containers follow from the order
  const items = useMemo<LayerTreeItem[]>(() => {
    const stack: string[] = []
    return rows.map((row, i) => {
      stack.length = row.depth
      const parentId = row.depth ? (stack[row.depth - 1] ?? null) : null
      stack[row.depth] = row.id
      const container = (rows[i + 1]?.depth ?? -1) > row.depth
      return {
        id: row.id,
        parentId,
        depth: row.depth,
        name: row.name,
        kind: container ? 'group' : 'object',
        kindLabel: '',
        iconId: container ? 'ui.layers' : 'ui.frame',
        container,
        defaultExpanded: true,
        hidden: row.hidden,
        locked: row.locked,
        hiddenByParent: false,
        lockedByParent: false,
      }
    })
  }, [rows])
  const selected = useMemo(() => new Set(selection), [selection])
  if (!rows.length) return <Empty labelKey="creative.panel.empty" />
  return (
    <LayerTree
      items={items}
      selected={selected}
      label={t.creative.panel.layers}
      onSelect={(ids) => {
        // the shell's own selection takes one id at a time
        const added = ids.filter((id) => !selected.has(id))
        if (ids.length === 1) onSelect(ids[0], false)
        else for (const id of added.length ? added : [...selected].filter((id) => !ids.includes(id))) onSelect(id, true)
      }}
    />
  )
}

/**
 * The inspector: sections and fields declared by the environment, rendered
 * here. A mixed selection shows a mixed marker rather than the first object's
 * value, which is what stops one object's font size being applied to nine.
 */
export function PropertiesPanel({ schemas }: { schemas: readonly InspectorSchema[] }) {
  const t = useI18n()
  if (!schemas.length) return <Empty labelKey="creative.panel.empty" />
  const sections: MergedSection[] = mergeSchemas(schemas)
  if (!sections.length) return <Empty labelKey="creative.panel.empty" />
  return (
    <div className="flex flex-col gap-3">
      {sections.map((section) => (
        <section key={section.id}>
          <h3 className="mb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">
            {creativeText(t, section.labelKey)}
          </h3>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
            {section.fields.map((field) => (
              <div key={field.id} className="contents">
                <dt className="text-[11px] text-muted">{field.id}</dt>
                <dd className="truncate text-[11px] text-ink">
                  {field.value === MIXED ? '—' : String(field.value ?? '')}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

export function HistoryPanel({
  entries,
  origin,
}: {
  entries: readonly HistoryEntry[]
  origin: string
}) {
  const t = useI18n()
  const h = t.creative.history
  return (
    // 37.7: the v3 frame's Undo card — what undo would take back, or that there is nothing to
    <section aria-label={h.undo} className="flex flex-col gap-1.5 rounded-[10px] border border-bord bg-panel2 p-3">
      <h3 className="text-[12px] leading-4 font-semibold text-ink">{h.undo}</h3>
      {entries.length ? (
        <>
          <p className="text-[11px] leading-[15px] text-muted">{h.ownActionsOnly}</p>
          <ol className="flex flex-col gap-px">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className={`truncate rounded px-1 py-0.5 text-[11px] ${
                  entry.origin === origin ? 'text-ink' : 'text-muted'
                }`}
              >
                {entry.label}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-[11px] leading-[15px] text-muted">{h.nothingToUndo}</p>
      )}
    </section>
  )
}

/**
 * The links of a document, one presentation for every environment (25.6):
 * the target's name and its status as a word. An environment adds what can be
 * done about a row — update, relink — and a line under its name (26.13); the
 * status itself is never re-presented by an environment.
 */
export function LinksPanel({
  rows,
  detail,
  actions,
  empty,
  chosen,
  onChoose,
}: {
  rows: readonly LinkRow[]
  detail?: (row: LinkRow) => ReactNode
  actions?: (row: LinkRow) => ReactNode
  /** What an environment says when nothing is linked. */
  empty?: string
  /** The row being looked at, where an environment shows more of one at a time (29.8). */
  chosen?: string | null
  onChoose?: (row: LinkRow) => void
}) {
  const t = useI18n()
  if (!rows.length) return empty ? <p className="text-[11px] text-muted">{empty}</p> : <Empty labelKey="creative.link.title" />
  return (
    <ul className="flex flex-col gap-px">
      {rows.map((row) => (
        <li key={row.reference.id} className={`flex flex-col gap-0.5 rounded px-1 py-0.5 text-[11px] ${chosen === row.reference.id ? 'bg-panel2' : ''}`}>
          <div className="flex items-center gap-1.5">
            <CreativeIcon id="ui.links" size={11} />
            {onChoose ? (
              <button type="button" aria-pressed={chosen === row.reference.id} onClick={() => onChoose(row)} className="min-w-0 flex-1 cursor-pointer truncate rounded text-left text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
                {row.name ?? t.creative.link.forbidden}
              </button>
            ) : (
              <span className="min-w-0 flex-1 truncate text-ink">{row.name ?? t.creative.link.forbidden}</span>
            )}
            {/* the status is a word, never a colour */}
            <span className={row.status === 'current' || row.status === 'flattened' ? 'text-muted' : 'font-medium text-ink'}>
              {creativeText(t, LINK_STATUS_LABEL_KEYS[row.status])}
            </span>
          </div>
          {detail && <div className="pl-4 text-[10px] text-muted">{detail(row)}</div>}
          {actions && <div className="flex flex-wrap gap-1 pl-4">{actions(row)}</div>}
        </li>
      ))}
    </ul>
  )
}

/**
 * The panel catalogue: every panel the active environment publishes, with the
 * closed ones reopenable. This is the recovery path #138 requires — nothing
 * can be lost by closing a panel.
 */
export function PanelCatalogue({
  modeId,
  openIds,
  onOpen,
}: {
  modeId: string
  openIds: readonly string[]
  onOpen: (panelId: string) => void
}) {
  const t = useI18n()
  const panels = creativePanels.catalogueFor(modeId)
  return (
    <div className="flex flex-col gap-0.5" role="group" aria-label={t.creative.panel.catalogue}>
      {panels.map((panel) => {
        const open = openIds.includes(panel.id)
        return (
          <button
            key={panel.id}
            type="button"
            aria-pressed={open}
            disabled={open}
            onClick={() => onOpen(panel.id)}
            title={panel.scope === 'core' ? t.creative.panel.core : t.creative.panel.modeSpecific}
            className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
          >
            <CreativeIcon id={panel.iconId} size={11} />
            <span className="min-w-0 flex-1 truncate">{creativeText(t, panel.labelKey)}</span>
            <span className="text-[9px] tracking-wide uppercase">
              {panel.scope === 'core' ? 'core' : modeId}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * A panel that is registered and has no content yet. It names the phase that
 * fills it rather than showing a spinner, because the honest statement is
 * "nothing is behind this", not "loading".
 */
export function DeclaredPanel({ labelKey }: { labelKey: string }) {
  const t = useI18n()
  return (
    <p className="text-[11px] leading-snug text-muted">
      {t.creative.shell.noEngine(creativeText(t, labelKey))}
    </p>
  )
}

function Empty({ labelKey }: { labelKey: string }) {
  const t = useI18n()
  return <p className="text-[11px] text-muted">{creativeText(t, labelKey)}</p>
}
