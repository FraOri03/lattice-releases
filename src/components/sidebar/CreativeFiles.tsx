import { useMemo } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useCreativeFileCopy } from '@/lib/i18n/creativeFileMessages'
import { useOpenEntity } from '@/lib/tabs/openEntity'
import { summaryTabKind } from '@/lib/tabs/drawingKind'
import { ENTITY_ENVIRONMENT } from '@/lib/nav/navUrl'
import { SidebarCategory } from './SidebarCategory'
import { SidebarRow } from './SidebarRow'

/**
 * What the project has from Trace, Forge, Folio and Flux: drawings, images, 3D
 * scenes, publications and films, in one list. They were reachable only from
 * their own tab or tool, so a closed one looked lost and none could be deleted.
 *
 * One section and not five: most projects have a few of each, and the tile says
 * which tool a file opens in. A project with none has no section — a file is
 * made in its tool, so there is nothing here to press. Its own chunk, because
 * the list it shows is itself read after the first load.
 */
export default function CreativeFiles({ query }: { query: string }) {
  const { sidebar: sb, tabs: names, trash } = useI18n()
  const copy = useCreativeFileCopy()
  const projectId = useStore((s) => s.activeProjectId)
  const drawings = useStore((s) => s.drawings)
  const openCreativeDocument = useStore((s) => s.openCreativeDocument)
  const moveToTrash = useStore((s) => s.moveToTrash)
  const open = useOpenEntity()
  // the tool on screen: one with nothing open leaves another tool's tab selected
  const tool = useStore((s) => (s.viewMode === 'creative' ? s.activeCreativeModeId : null))

  const files = useMemo(
    () =>
      Object.entries(drawings)
        .filter(([, d]) => d.projectId === projectId)
        .map(([id, d]) => ({ id, title: d.title, modifiedAt: d.modifiedAt, kind: summaryTabKind(d)! }))
        .sort((a, b) => b.modifiedAt - a.modifiedAt),
    [drawings, projectId],
  )
  if (!files.length) return null
  const wanted = query.toLowerCase()

  return (
    <SidebarCategory
      category="creative"
      label={copy.title}
      items={files.filter((f) => f.title.toLowerCase().includes(wanted))}
      searching={!!query}
      flat
      renderItem={(f) => (
        <SidebarRow
          key={f.id}
          kind={f.kind}
          id={f.id}
          name={f.title}
          hint={copy.open}
          count={names[f.kind]}
          on={open?.kind === f.kind && open.id === f.id && ENTITY_ENVIRONMENT[f.kind] === tool}
          onOpen={() => openCreativeDocument(ENTITY_ENVIRONMENT[f.kind]!, f.id, f.kind)}
          remove={{ action: sb.confirmDeleteCode, title: sb.deleteTitle(f.title), body: () => copy.deleteBody, confirm: sb.confirmDeleteCode, cancel: trash.cancel, run: () => moveToTrash(f.kind, f.id) }}
        />
      )}
    />
  )
}
