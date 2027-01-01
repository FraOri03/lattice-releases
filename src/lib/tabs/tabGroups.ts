import {
  groupOf,
  groupSpan,
  settleGroups,
  shownTabs,
  tabKey,
  TAB_GROUP_COLORS,
  ungrouped,
  type EntityTab,
  type TabGroup,
  type TabGroupColor,
  type TabSession,
} from './tabSession'

export { groupOf, groupSpan }

/**
 * Tab groups (37.25) — what can be done to them, as Chrome does it, on a
 * session and nothing else: no React, no store. Every function returns a
 * settled session (`settleGroups`), so a group's tabs stay side by side, an
 * empty group disappears and the active tab is never hidden, whatever the
 * caller did.
 *
 * Positions are indices into `session.tabs` *as it is*, the moved tab or
 * group still in it: `before` is the index of the tab the moved one goes in
 * front of, and `session.tabs.length` the end of the strip.
 */

/** A group's tabs, in strip order. */
export function groupTabs(session: TabSession, groupId: string): EntityTab[] {
  return session.tabs.filter((t) => t.group === groupId)
}

/** The colour a new group takes: the first none of the session's groups has, as Chrome picks it. */
export function nextGroupColor(session: TabSession): TabGroupColor {
  const used = new Set((session.groups ?? []).map((g) => g.color))
  return TAB_GROUP_COLORS.find((c) => !used.has(c)) ?? TAB_GROUP_COLORS[(session.groups?.length ?? 0) % TAB_GROUP_COLORS.length]
}

function indexOfKey(session: TabSession, key: string): number {
  return session.tabs.findIndex((t) => tabKey(t) === key)
}

function withTabs(session: TabSession, tabs: EntityTab[], groups = session.groups): TabSession {
  return settleGroups({ ...session, tabs, ...(groups ? { groups } : {}) })
}

/** A new group of these tabs, gathered where the first of them is; its id is the caller's. */
export function createGroup(session: TabSession, keys: readonly string[], id: string, title = ''): TabSession {
  const members = new Set(keys)
  if (!session.tabs.some((t) => members.has(tabKey(t)))) return session
  const group: TabGroup = { id, title, color: nextGroupColor(session), collapsed: false }
  const first = session.tabs.findIndex((t) => members.has(tabKey(t)))
  const moving = session.tabs.filter((t) => members.has(tabKey(t))).map((t) => ({ ...t, group: id }))
  const rest = session.tabs.filter((t) => !members.has(tabKey(t)))
  // gathered at the first: what stood before it stays before it
  const before = session.tabs.slice(0, first).filter((t) => !members.has(tabKey(t))).length
  const tabs = [...rest.slice(0, before), ...moving, ...rest.slice(before)]
  return withTabs(session, tabs, [...(session.groups ?? []), group])
}

/** A tab into a group, at its end. */
export function addToGroup(session: TabSession, key: string, groupId: string): TabSession {
  const span = groupSpan(session, groupId)
  const i = indexOfKey(session, key)
  if (!span || i < 0 || session.tabs[i].group === groupId) return session
  return moveTab(session, key, span.end, groupId)
}

/** A tab out of its group, just after it — where Chrome puts it. */
export function removeFromGroup(session: TabSession, key: string): TabSession {
  const i = indexOfKey(session, key)
  const g = i < 0 ? undefined : session.tabs[i].group
  const span = g ? groupSpan(session, g) : null
  if (!span) return session
  return moveTab(session, key, span.end, null)
}

/** A tab moved in front of `before`, into `group` — or into none. */
export function moveTab(session: TabSession, key: string, before: number, group: string | null): TabSession {
  const from = indexOfKey(session, key)
  if (from < 0) return session
  const tab = session.tabs[from]
  const moved = group ? { ...tab, group } : ungrouped(tab)
  const rest = session.tabs.filter((_, i) => i !== from)
  const at = Math.max(0, Math.min(rest.length, before > from ? before - 1 : before))
  return withTabs(session, [...rest.slice(0, at), moved, ...rest.slice(at)])
}

/**
 * The keyboard's move, one place (`dir` −1 left, +1 right), by Chrome's rules:
 * a tab at its group's edge first leaves the group where it is; a tab beside
 * an open group joins it at that edge; beside a collapsed one it goes past
 * the whole group; anything else changes places with its neighbour.
 */
export function moveTabBy(session: TabSession, key: string, dir: -1 | 1): TabSession {
  const i = indexOfKey(session, key)
  if (i < 0) return session
  const tab = session.tabs[i]
  const next = session.tabs[i + dir]
  if (tab.group && next?.group !== tab.group) return withTabs(session, session.tabs.map((t, k) => (k === i ? ungrouped(t) : t)))
  if (!next) return session
  if (next.group && next.group !== tab.group) {
    const group = groupOf(session, next.group)
    const span = groupSpan(session, next.group)!
    if (group?.collapsed) return moveTab(session, key, dir < 0 ? span.start : span.end, null)
    return withTabs(session, session.tabs.map((t, k) => (k === i ? { ...t, group: next.group } : t)))
  }
  const tabs = [...session.tabs]
  tabs[i] = next
  tabs[i + dir] = tab
  return withTabs(session, tabs)
}

/** The places a group can be moved to: between blocks — a tab in no group, or a whole group. */
function blocks(session: TabSession): { start: number; end: number; group?: string }[] {
  const out: { start: number; end: number; group?: string }[] = []
  for (let i = 0; i < session.tabs.length; ) {
    const g = session.tabs[i].group
    let end = i + 1
    if (g) while (end < session.tabs.length && session.tabs[end].group === g) end++
    out.push({ start: i, end, ...(g ? { group: g } : {}) })
    i = end
  }
  return out
}

/**
 * A whole group moved in front of `before`. A place inside another group is
 * taken as that group's nearer edge: one group never lands inside another.
 */
export function moveGroup(session: TabSession, groupId: string, before: number): TabSession {
  const span = groupSpan(session, groupId)
  if (!span) return session
  let at = before
  for (const b of blocks(session)) {
    if (b.group && b.group !== groupId && at > b.start && at < b.end) at = at - b.start <= b.end - at ? b.start : b.end
  }
  if (at >= span.start && at <= span.end) return session
  const moving = session.tabs.slice(span.start, span.end)
  const rest = [...session.tabs.slice(0, span.start), ...session.tabs.slice(span.end)]
  const into = at > span.start ? at - moving.length : at
  return withTabs(session, [...rest.slice(0, into), ...moving, ...rest.slice(into)])
}

/** The keyboard's move of a group: past the tab or the group beside it. */
export function moveGroupBy(session: TabSession, groupId: string, dir: -1 | 1): TabSession {
  const all = blocks(session)
  const k = all.findIndex((b) => b.group === groupId)
  const other = all[k + dir]
  if (k < 0 || !other) return session
  return moveGroup(session, groupId, dir < 0 ? other.start : other.end)
}

function editGroup(session: TabSession, groupId: string, edit: (g: TabGroup) => TabGroup): TabSession {
  if (!groupOf(session, groupId)) return session
  return settleGroups({ ...session, groups: (session.groups ?? []).map((g) => (g.id === groupId ? edit(g) : g)) })
}

export function renameGroup(session: TabSession, groupId: string, title: string): TabSession {
  return editGroup(session, groupId, (g) => ({ ...g, title: title.trim() }))
}

export function recolorGroup(session: TabSession, groupId: string, color: TabGroupColor): TabSession {
  return editGroup(session, groupId, (g) => ({ ...g, color }))
}

/**
 * Collapse a group to its chip, or open it again. Collapsing the group that
 * holds the active tab selects the nearest tab shown outside it — after it
 * first, then before — as Chrome does; with none, nothing is active, as a
 * section with nothing open.
 */
export function toggleGroup(session: TabSession, groupId: string): TabSession {
  const group = groupOf(session, groupId)
  const span = groupSpan(session, groupId)
  if (!group || !span) return session
  if (group.collapsed) return editGroup(session, groupId, (g) => ({ ...g, collapsed: false }))
  const collapsed = { ...session, groups: (session.groups ?? []).map((g) => (g.id === groupId ? { ...g, collapsed: true } : g)) }
  const active = session.activeKey ? session.tabs.find((t) => tabKey(t) === session.activeKey) : undefined
  if (active?.group !== groupId) return settleGroups(collapsed)
  const shown = shownTabs({ ...collapsed, activeKey: null })
  const after = shown.find((t) => session.tabs.indexOf(t) >= span.end)
  const before = [...shown].reverse().find((t) => session.tabs.indexOf(t) < span.start)
  const next = after ?? before
  return settleGroups({ ...collapsed, activeKey: next ? tabKey(next) : null })
}

/** The group dissolved: its tabs stay where they are, in no group. */
export function ungroup(session: TabSession, groupId: string): TabSession {
  if (!groupOf(session, groupId)) return session
  return withTabs(
    session,
    session.tabs.map((t) => (t.group === groupId ? ungrouped(t) : t)),
    (session.groups ?? []).filter((g) => g.id !== groupId),
  )
}

/**
 * The group closed with its tabs. The active tab, if it was one of them, is
 * the tab that takes the group's place — the next, else the last — as closing
 * a single tab moves focus.
 */
export function closeGroup(session: TabSession, groupId: string): TabSession {
  const span = groupSpan(session, groupId)
  if (!span) return session
  const tabs = [...session.tabs.slice(0, span.start), ...session.tabs.slice(span.end)]
  const wasActive = session.tabs.slice(span.start, span.end).some((t) => tabKey(t) === session.activeKey)
  if (!wasActive) return withTabs(session, tabs)
  const next = tabs[Math.min(span.start, tabs.length - 1)]
  return settleGroups({ ...session, tabs, activeKey: next ? tabKey(next) : null })
}
