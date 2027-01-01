import type { NavEntityKind } from '@/lib/nav/navUrl'

/**
 * Project tab sessions — the model, with no store in sight.
 *
 * The store used to hold six independent slots (`activeNoteId`, `activeDocId`,
 * `activeCodeId`, `activeSheetId`, `activePresentId`, `activeAssetId`) that
 * nothing reconciled, while the URL carried exactly one open entity. They
 * agreed only because every `open*` helper cleared the other five by hand —
 * six chances to forget, one of which had already been taken.
 *
 * A session replaces that agreement-by-convention with a single fact: the
 * open entities, and which one is active. Since 11.3.5 the slots are not
 * stored at all; what is open is read from here through
 * [`openEntity`](./openEntity.ts). See docs/architecture/app-shell.md.
 *
 * Everything here is pure: no React, no store import, no side effects.
 */

/** The colours a tab group can be (37.25): Chrome's nine, in Chrome's order. */
export const TAB_GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const
export type TabGroupColor = (typeof TAB_GROUP_COLORS)[number]

/**
 * A group of a project's tabs (37.25), as Chrome has them: a name — which may
 * be empty — a colour, and whether it is collapsed to its chip. Its tabs are
 * the ones that name it, and they are always side by side in the strip.
 */
export interface TabGroup {
  id: string
  title: string
  color: TabGroupColor
  collapsed: boolean
}

export interface EntityTab {
  kind: NavEntityKind
  id: string
  /** The group the tab is in (37.25); absent for a tab in none. Not part of its identity. */
  group?: string
}

export interface TabSession {
  tabs: EntityTab[]
  /** `kind:id` of the active tab, or null when the session is empty. */
  activeKey: string | null
  /** The session's groups (37.25), in strip order; absent when it has none. */
  groups?: TabGroup[]
}

/** Stable identity of a tab. Entity ids are unique per kind, not across kinds. */
export function tabKey(tab: EntityTab): string {
  return `${tab.kind}:${tab.id}`
}

export const EMPTY_SESSION: TabSession = { tabs: [], activeKey: null }

export function activeTab(session: TabSession): EntityTab | null {
  if (!session.activeKey) return null
  return session.tabs.find((t) => tabKey(t) === session.activeKey) ?? null
}

export function groupOf(session: TabSession, groupId: string): TabGroup | undefined {
  return session.groups?.find((g) => g.id === groupId)
}

/**
 * Where a group starts and ends in `session.tabs`, the end exclusive. Here
 * rather than with the edits (`tabGroups.ts`) because the strip reads it to
 * draw a group and to place a drop, and those load with the app; the edits
 * load when one is first made.
 */
export function groupSpan(session: TabSession, groupId: string): { start: number; end: number } | null {
  const start = session.tabs.findIndex((t) => t.group === groupId)
  if (start < 0) return null
  let end = start
  while (end < session.tabs.length && session.tabs[end].group === groupId) end++
  return { start, end }
}

/** A tab out of any group. */
export function ungrouped(tab: EntityTab): EntityTab {
  if (!tab.group) return tab
  const { group: _group, ...rest } = tab
  void _group
  return rest
}

/**
 * The groups' invariants, restored after any change to a session (37.25):
 *
 * - a tab names only a group that exists, and a group with no tab left is gone;
 * - a group's tabs are side by side, gathered where its first one is;
 * - the groups are listed in strip order;
 * - the active tab is never hidden — the group holding it is open, as Chrome
 *   opens a collapsed group whose tab is selected from elsewhere.
 *
 * The same session comes back when nothing needed settling, so a store
 * subscriber sees no change where there was none.
 */
export function settleGroups(session: TabSession): TabSession {
  const groups = session.groups ?? []
  if (!groups.length && !session.tabs.some((t) => t.group)) {
    if (!session.groups) return session
    const { groups: _none, ...bare } = session
    void _none
    return bare
  }
  const byId = new Map(groups.map((g) => [g.id, g]))
  const tabs = session.tabs.map((t) => (t.group && !byId.has(t.group) ? ungrouped(t) : t))
  const out: EntityTab[] = []
  const order: string[] = []
  for (const t of tabs) {
    if (!t.group) out.push(t)
    else if (!order.includes(t.group)) {
      order.push(t.group)
      for (const member of tabs) if (member.group === t.group) out.push(member)
    }
  }
  const active = session.activeKey ? out.find((t) => tabKey(t) === session.activeKey) : undefined
  const settled = order.map((id) => {
    const g = byId.get(id)!
    return g.collapsed && active?.group === id ? { ...g, collapsed: false } : g
  })
  const sameTabs = out.length === session.tabs.length && out.every((t, i) => t === session.tabs[i])
  const sameGroups = settled.length === groups.length && settled.every((g, i) => g === groups[i])
  if (sameTabs && sameGroups) return session
  const { groups: _groups, ...rest } = session
  void _groups
  return settled.length ? { ...rest, tabs: out, groups: settled } : { ...rest, tabs: out }
}

/** Open (or re-focus) a tab. Opening what is already open never duplicates it. */
export function openTab(session: TabSession, tab: EntityTab): TabSession {
  const key = tabKey(tab)
  const known = session.tabs.some((t) => tabKey(t) === key)
  return settleGroups({
    ...session,
    tabs: known ? session.tabs : [...session.tabs, tab],
    activeKey: key,
  })
}

/** Focus an already-open tab. Focusing an unknown tab is a no-op, not an open. */
export function activateTab(session: TabSession, tab: EntityTab): TabSession {
  const key = tabKey(tab)
  if (!session.tabs.some((t) => tabKey(t) === key)) return session
  return settleGroups({ ...session, activeKey: key })
}

/**
 * Close a tab. When the closed tab was active, focus moves to the one that
 * takes its place — the tab now at that index, or the last one if it was the
 * end of the strip. This is the rule the code tab strip already used; the
 * alternative (focus nothing) leaves the section empty for no reason.
 */
export function closeTab(session: TabSession, tab: EntityTab): TabSession {
  const key = tabKey(tab)
  const index = session.tabs.findIndex((t) => tabKey(t) === key)
  if (index === -1) return session
  const tabs = session.tabs.filter((t) => tabKey(t) !== key)
  if (session.activeKey !== key) return settleGroups({ ...session, tabs })
  const next = tabs[Math.min(index, tabs.length - 1)]
  return settleGroups({ ...session, tabs, activeKey: next ? tabKey(next) : null })
}

/**
 * The tabs the strip shows: every one but those of a collapsed group (37.25)
 * — and never not the active one, which `settleGroups` keeps in an open group.
 */
export function shownTabs(session: TabSession): EntityTab[] {
  const collapsed = new Set((session.groups ?? []).filter((g) => g.collapsed).map((g) => g.id))
  if (!collapsed.size) return session.tabs
  return session.tabs.filter((t) => !t.group || !collapsed.has(t.group) || tabKey(t) === session.activeKey)
}

/**
 * The tab `delta` places from the active one, wrapping at both ends. Used by
 * the next/previous shortcuts: wrapping is what makes "next" answer from the
 * last tab instead of doing nothing, which reads as a broken key. A collapsed
 * group's tabs are passed over, as Chrome passes over them (37.25).
 */
export function cycleTab(session: TabSession, delta: number): EntityTab | null {
  const tabs = shownTabs(session)
  if (!tabs.length) return null
  const current = tabs.findIndex((t) => tabKey(t) === session.activeKey)
  if (current === -1) return tabs[delta > 0 ? 0 : tabs.length - 1]
  const size = tabs.length
  return tabs[(((current + delta) % size) + size) % size]
}

/**
 * Drop tabs whose entity is gone — deleted here, or never present in this
 * browser. Called after a deletion, and when a session is restored from
 * storage against a vault that has moved on.
 */
export function pruneTabs(
  session: TabSession,
  exists: (tab: EntityTab) => boolean,
): TabSession {
  const tabs = session.tabs.filter(exists)
  if (tabs.length === session.tabs.length) return session
  const stillThere = session.activeKey && tabs.some((t) => tabKey(t) === session.activeKey)
  return settleGroups({
    ...session,
    tabs,
    activeKey: stillThere ? session.activeKey : (tabs.length ? tabKey(tabs[tabs.length - 1]) : null),
  })
}

/**
 * The six entity slots as storage still holds them in payloads written
 * before 11.3. Nothing in the running app has this shape any more — only
 * `migrate` reads it, to fold what was open into a session.
 */
export interface EntitySlots {
  activeNoteId: string | null
  activeDocId: string | null
  activeCodeId: string | null
  activeSheetId: string | null
  activePresentId: string | null
  activeAssetId: string | null
}

/** The kinds that had a slot: a drawing (37.23) never did. */
const SLOT_OF: Partial<Record<NavEntityKind, keyof EntitySlots>> = {
  note: 'activeNoteId',
  doc: 'activeDocId',
  code: 'activeCodeId',
  sheet: 'activeSheetId',
  present: 'activePresentId',
  asset: 'activeAssetId',
}

/** Reads the pre-11.3 shape: which entity that state had open, if any. */
export function tabFromSlots(slots: EntitySlots): EntityTab | null {
  for (const [kind, slot] of Object.entries(SLOT_OF) as [NavEntityKind, keyof EntitySlots][]) {
    const id = slots[slot]
    if (id) return { kind, id }
  }
  return null
}
