import { useStore } from '@/store/useStore'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useStorageView } from '@/lib/storage/remote/storageView'
import { FilesPage } from './FilesPage'
import { LibraryPage } from './LibraryPage'
import { ModelsPage } from './ModelsPage'
import { TransfersPage } from './TransfersPage'
import { UsagePage } from './UsagePage'
import { ConnectionsPage } from './ConnectionsPage'
import { OperatorPage } from './OperatorPage'

/**
 * The Remote storage workspace's content column (39.2): the page the
 * sidebar chose, and the frames' workspace footer — the workspace and the
 * project whose storage this is, and the one fact that is always true here,
 * that the local vault is available.
 */
export function StorageWorkspace() {
  const c = useStorageCopy()
  const page = useStorageView((s) => s.page)
  const workspace = useStore((s) => s.workspaces[s.activeWorkspaceId])
  const project = useStore((s) => s.projects[s.activeProjectId])

  return (
    <div
      data-look="page"
      role="region"
      aria-label={c.title}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-bg px-[clamp(16px,3vw,48px)] pt-8 pb-4"
    >
      <div className="flex min-w-0 flex-col gap-4">
        {page === 'files' ? (
          <FilesPage />
        ) : page === 'library' ? (
          <LibraryPage />
        ) : page === 'models' ? (
          <ModelsPage />
        ) : page === 'transfers' ? (
          <TransfersPage />
        ) : page === 'usage' ? (
          <UsagePage />
        ) : page === 'connections' ? (
          <ConnectionsPage />
        ) : (
          <OperatorPage />
        )}
      </div>
      <div className="min-h-6 flex-1" />
      <footer className="flex flex-wrap items-center gap-2 text-[11px] leading-4 text-muted">
        <span>{c.workspaceFooter(workspace?.name ?? '', project?.name ?? '')}</span>
        <span className="flex-1" />
        <span className="whitespace-pre">{`●  ${c.vaultAvailable}`}</span>
      </footer>
    </div>
  )
}
