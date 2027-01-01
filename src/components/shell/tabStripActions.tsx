import { nid } from '@/lib/id'
import type { Catalog } from '@/lib/i18n/messages'
import { tabKey, TAB_GROUP_COLORS, type EntityTab, type TabGroup, type TabGroupColor, type TabSession } from '@/lib/tabs/tabSession'
import {
  addToGroup,
  closeGroup,
  createGroup,
  groupOf,
  moveGroupBy,
  moveTabBy,
  recolorGroup,
  removeFromGroup,
  toggleGroup,
  ungroup,
} from '@/lib/tabs/tabGroups'
import type { MenuEntry, MenuItem } from '@/components/ui/ContextMenu'

export { moveGroup, moveTab, renameGroup, toggleGroup } from '@/lib/tabs/tabGroups'

/**
 * What the tab strip does to tabs and groups (37.25): the tab's menu, the
 * chip's menu, and the edits behind them and behind a drop or a click on a
 * chip.
 *
 * A module of its own, loaded the first time one of them is used — or as soon
 * as the strip draws a group, or a drag starts, so the first one is not
 * waited for. The strip draws groups from the session alone; nothing here is
 * needed to show them.
 */

export interface StripActions {
  t: Catalog['tabs']
  editTabs: (edit: (session: TabSession) => TabSession) => void
  closeEntityTab: (tab: EntityTab) => void
  /** Put a group's name field in its chip's place. */
  rename: (groupId: string) => void
}

/** A group's colour in a menu row, as the chip is filled with it. */
const SWATCH = Object.fromEntries(
  TAB_GROUP_COLORS.map((color) => [
    color,
    ({ size = 12 }: { size?: number }) => (
      <span aria-hidden className="tab-group-swatch" data-group-color={color} style={{ width: size, height: size }} />
    ),
  ]),
) as Record<TabGroupColor, NonNullable<MenuItem['icon']>>

const groupName = (t: Catalog['tabs'], g: TabGroup) => g.title || t.group.unnamedIn(t.group.colors[g.color])

/** A tab's menu: into a new group or another, out of its own, a place left or right, closed. */
export function tabMenu(session: TabSession, key: string, { t, editTabs, closeEntityTab, rename }: StripActions): MenuEntry[] {
  const tab = session.tabs.find((x) => tabKey(x) === key)
  if (!tab) return []
  const others = (session.groups ?? []).filter((g) => g.id !== tab.group)
  const left = moveTabBy(session, key, -1) !== session
  const right = moveTabBy(session, key, 1) !== session
  return [
    {
      id: 'new-group',
      label: t.newGroup,
      onSelect: () => {
        const id = nid('tg')
        editTabs((s) => createGroup(s, [key], id))
        rename(id)
      },
    },
    ...(others.length
      ? [
          {
            id: 'to-group',
            label: t.toGroup,
            submenu: others.map((g) => ({
              id: `to-${g.id}`,
              label: groupName(t, g),
              icon: SWATCH[g.color],
              onSelect: () => editTabs((s) => addToGroup(s, key, g.id)),
            })),
          },
        ]
      : []),
    ...(tab.group ? [{ id: 'leave', label: t.leaveGroup, onSelect: () => editTabs((s) => removeFromGroup(s, key)) }] : []),
    { id: 'sep-move', separator: true },
    { id: 'left', label: t.moveLeft, disabled: !left, ...(left ? {} : { disabledReason: t.atStart }), onSelect: () => editTabs((s) => moveTabBy(s, key, -1)) },
    { id: 'right', label: t.moveRight, disabled: !right, ...(right ? {} : { disabledReason: t.atEnd }), onSelect: () => editTabs((s) => moveTabBy(s, key, 1)) },
    { id: 'sep-close', separator: true },
    { id: 'close', label: t.closeTab, onSelect: () => closeEntityTab(tab) },
  ]
}

/** A group's menu: its name, its colour, collapsed or open, a place left or right, dissolved, closed. */
export function groupMenu(session: TabSession, id: string, { t, editTabs, rename }: StripActions): MenuEntry[] {
  const g = groupOf(session, id)
  if (!g) return []
  const left = moveGroupBy(session, id, -1) !== session
  const right = moveGroupBy(session, id, 1) !== session
  return [
    { id: 'rename', label: t.group.rename, onSelect: () => rename(id) },
    {
      id: 'color',
      label: t.group.color,
      submenu: TAB_GROUP_COLORS.map((color) => ({
        id: `color-${color}`,
        label: t.group.colors[color],
        icon: SWATCH[color],
        checked: g.color === color,
        onSelect: () => editTabs((s) => recolorGroup(s, id, color)),
      })),
    },
    { id: 'toggle', label: g.collapsed ? t.group.expand : t.group.collapse, onSelect: () => editTabs((s) => toggleGroup(s, id)) },
    { id: 'sep-move', separator: true },
    { id: 'left', label: t.group.moveLeft, disabled: !left, ...(left ? {} : { disabledReason: t.group.atStart }), onSelect: () => editTabs((s) => moveGroupBy(s, id, -1)) },
    { id: 'right', label: t.group.moveRight, disabled: !right, ...(right ? {} : { disabledReason: t.group.atEnd }), onSelect: () => editTabs((s) => moveGroupBy(s, id, 1)) },
    { id: 'sep-end', separator: true },
    { id: 'ungroup', label: t.group.ungroup, onSelect: () => editTabs((s) => ungroup(s, id)) },
    { id: 'close', label: t.group.close, onSelect: () => editTabs((s) => closeGroup(s, id)) },
  ]
}
