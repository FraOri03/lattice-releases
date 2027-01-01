import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useGraphFormCopy } from '@/lib/i18n/graphFormMessages'
import { GRAPH_FORMS } from '@/lib/graph/GraphSettingsService'
import { FORM_NODE_CAP } from '@/lib/graph/forms/types'
import { familyColor, familyOf, GRAPH_FAMILIES } from '@/lib/graph/forms/families'
import { timelineLayout } from '@/lib/graph/forms/timeline'
import type { GraphForm, GraphReach, LatticeGraphNode } from '@/lib/graph/graphTypes'
import { useStore } from '@/store/useStore'
import { useDismissLayer, type DismissNode } from '@/lib/ui/dismissLayer'
import { IcX } from '@/components/Icons'
import { IcFormGalaxy, IcFormMap, IcFormOrganism, IcFormTimeline } from '@/components/IconsGraph'

const FORM_ICONS = {
  map: IcFormMap,
  organism: IcFormOrganism,
  galaxy: IcFormGalaxy,
  timeline: IcFormTimeline,
} as const

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { id: T; label: string; hint?: string; icon?: ReactNode }[]
  onChange: (id: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-none rounded-lg border border-bord bg-panel2 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          title={o.hint}
          onClick={() => onChange(o.id)}
          className={`flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
            value === o.id ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Which drawing of the graph is on screen: the map or one of the 3D forms. */
export function GraphFormSwitch({ value, onChange }: { value: GraphForm; onChange: (form: GraphForm) => void }) {
  const t = useGraphFormCopy()
  return (
    <Segmented
      label={t.drawAs}
      value={value}
      onChange={onChange}
      options={GRAPH_FORMS.map((id) => {
        const Icon = FORM_ICONS[id]
        return {
          id,
          label: t.forms[id],
          hint: t.hints[id],
          icon: <Icon size={13} />,
        }
      })}
    />
  )
}

export function GraphReachSwitch({ value, onChange }: { value: GraphReach; onChange: (reach: GraphReach) => void }) {
  const t = useGraphFormCopy()
  return (
    <Segmented
      label={t.reach}
      value={value}
      onChange={onChange}
      options={(['project', 'workspace'] as const).map((id) => ({
        id,
        label: t.reaches[id],
      }))}
    />
  )
}

/** Play or pause the breathing, the light along the threads and the slow turn. */
export function GraphMotionButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useGraphFormCopy()
  const label = on ? t.pause : t.play
  return (
    <button type="button" className="btn" aria-label={label} title={label} onClick={onToggle}>
      <span aria-hidden className="flex h-3 w-3 items-center justify-center gap-[2px]">
        {on ? (
          <>
            <span className="h-2.5 w-[3px] rounded-[1px] bg-current" />
            <span className="h-2.5 w-[3px] rounded-[1px] bg-current" />
          </>
        ) : (
          <span className="h-0 w-0 border-y-[5px] border-l-[8px] border-y-transparent border-l-current" />
        )}
      </span>
    </button>
  )
}

/**
 * Which colour is which type, how many there are, and — pointed at — where they
 * are: the form shows only that row's items. Always on screen, because a form
 * says type by colour and nothing else would decode it. Across a workspace it
 * lists the projects too.
 */
export function GraphFormKey({
  nodes,
  projects,
  onEmphasis,
  onHeight,
}: {
  nodes: LatticeGraphNode[]
  /** The names of the projects shown, when there is more than one to tell apart. */
  projects: Readonly<Record<string, { name: string }>> | null
  onEmphasis: (ids: ReadonlySet<string> | null) => void
  /** How tall it stands, so the form writes no name under it. */
  onHeight: (px: number) => void
}) {
  const t = useGraphFormCopy()
  const mode = useStore((s) => s.theme) === 'light' ? 'light' : 'dark'
  const [kept, setKept] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const rows = useMemo(() => {
    const by = new Map<string, Set<string>>()
    const put = (key: string, id: string) => by.set(key, (by.get(key) ?? new Set()).add(id))
    for (const n of nodes) {
      put(familyOf(n.kind), n.id)
      if (projects && n.kind !== 'tag') put(`project:${n.projectId}`, n.id)
    }
    const families = ([...GRAPH_FAMILIES, 'neutral'] as const)
      .filter((f) => by.has(f))
      .map((f) => ({
        key: f as string,
        label: t.families[f],
        color: familyColor(f, mode) as string | null,
        ids: by.get(f)!,
      }))
    const owners = Object.entries(projects ?? {})
      .filter(([id]) => by.has(`project:${id}`))
      .map(([id, p]) => ({
        key: `project:${id}`,
        label: p.name,
        color: null,
        ids: by.get(`project:${id}`)!,
      }))
      .sort((a, b) => b.ids.size - a.ids.size)
      .slice(0, 8)
    return { families, owners }
  }, [nodes, projects, t, mode])

  const shown = over ?? kept
  const ids = useMemo(() => [...rows.families, ...rows.owners].find((r) => r.key === shown)?.ids ?? null, [rows, shown])
  useEffect(() => {
    onEmphasis(ids)
    return () => onEmphasis(null)
  }, [ids, onEmphasis])

  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const watch = new ResizeObserver(() => onHeight(box.current?.offsetHeight ?? 0))
    if (box.current) watch.observe(box.current)
    return () => {
      watch.disconnect()
      onHeight(0)
    }
  }, [onHeight])

  const row = (r: (typeof rows.families)[number]) => (
    <button
      key={r.key}
      type="button"
      aria-pressed={kept === r.key}
      title={t.keyHint}
      onPointerEnter={() => setOver(r.key)}
      onPointerLeave={() => setOver(null)}
      onFocus={() => setOver(r.key)}
      onBlur={() => setOver(null)}
      onClick={() => setKept(kept === r.key ? null : r.key)}
      className={`flex h-[22px] w-full cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-[11px] transition-opacity focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
        shown && shown !== r.key ? 'opacity-45' : ''
      } ${kept === r.key ? 'bg-panel2' : ''}`}
    >
      {r.color && <span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: r.color }} />}
      <span className="min-w-0 flex-1 truncate text-ink">{r.label}</span>
      <span className="flex-none text-muted tabular-nums">{r.ids.size}</span>
    </button>
  )
  return (
    <div
      ref={box}
      role="group"
      aria-label={t.key}
      className="absolute bottom-3 left-3 z-10 hidden max-h-[calc(100%-1.5rem)] w-40 overflow-y-auto rounded-xl border border-bord/60 bg-panel/70 p-1.5 backdrop-blur-md md:block"
    >
      {rows.owners.length > 1 && <div className="mb-1.5 border-b border-bord/60 pb-1.5">{rows.owners.map(row)}</div>}
      {rows.families.map(row)}
    </div>
  )
}

/** How to read the form on screen: what its shapes mean, and what was left out. */
export function GraphFormLegend({
  form,
  nodes,
  recent,
  within,
  onClose,
}: {
  form: Exclude<GraphForm, 'map'>
  nodes: LatticeGraphNode[]
  recent: number
  /** The graph it explains: working there does not close it, Escape does. */
  within: DismissNode
  onClose: () => void
}) {
  const t = useGraphFormCopy()
  const panel = useRef<HTMLElement>(null)
  useDismissLayer({ open: true, onDismiss: onClose, surface: panel, also: [within] })
  const time = useMemo(
    () =>
      form === 'timeline'
        ? timelineLayout({
            nodes,
            edges: [],
            seed: '',
            groupOf: (n) => familyOf(n.kind),
          })
        : null,
    [form, nodes],
  )
  const slot = time
    ? time.slotDays >= 1
      ? t.slotDays(Math.round(time.slotDays))
      : t.slotHours(Math.max(1, Math.round(time.slotDays * 24)))
    : ''
  const lines = form === 'timeline' ? t.readTimeline(slot) : t.read[form]
  const hidden = nodes.length - FORM_NODE_CAP
  return (
    <section
      ref={panel}
      aria-label={t.howToRead}
      className="absolute top-3 right-3 z-10 flex max-h-[calc(100%-5rem)] w-64 flex-col gap-2 overflow-y-auto rounded-xl border border-bord/60 bg-panel/80 p-3.5 text-[11.5px] leading-[17px] text-muted shadow-xl backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-[12px] font-semibold text-ink">{t.howToRead}</h2>
        <button type="button" className="icon-btn !h-6 !w-6" aria-label={t.close} onClick={onClose}>
          <IcX size={12} />
        </button>
      </div>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {form === 'organism' && <p className="text-ink">{t.recent(recent, nodes.length)}</p>}
      {hidden > 0 && <p className="text-ink">{t.hidden(hidden)}</p>}
      {time && time.undated > 0 && <p className="text-ink">{t.undated(time.undated)}</p>}
    </section>
  )
}
