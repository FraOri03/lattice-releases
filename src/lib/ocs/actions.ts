import { toast } from '@/components/ui/Toaster'
import { downloadBlob } from '@/lib/download'
import { ocsCopy } from '@/lib/i18n/ocsMessages'
import { handOver } from '@/lib/storage/handOver'
import { openFrom } from '@/lib/storage/fileBytes'
import { stayOpen } from '@/lib/storage/stayOpen'
import { useStore } from '@/store/useStore'
import { OCS_MIME, OcsError, ocsFileName } from './format'
import { fromFile, openOcs, type Opened } from './open'
import { allProjects, shelves, type Shelves, writeOcs } from './write'
import type { Bytes, Source } from './zip'

/** Opening and making `.ocs` files where a page has no files of its own: a browser opens a copy, and downloads one. */

/** Say what arrived, and go there when it is one project. */
export function arrived(opened: Opened): void {
  const t = ocsCopy()
  const s = useStore.getState()
  const [only] = opened.projects
  const title = opened.projects.length === 1 ? t.opened(s.projects[only]?.name ?? '') : t.openedMany(opened.projects.length)
  const counts = t.counts(opened.documents, opened.files)
  if (opened.projects.length === 1) s.setActiveProject(only)
  else s.openDashboard()
  if (opened.missing.length) toast.warning(title, `${counts} ${t.missing(opened.missing.length)}`)
  else toast.success(title, counts)
}

export function notOpened(error: unknown): void {
  const t = ocsCopy()
  console.error('[ocs] not opened', error)
  toast.error(t.failed, error instanceof OcsError ? t.problem[error.problem] : error instanceof Error ? error.message : undefined)
}

/** Open what `source` reads. `null` when it did not, which has been said. */
export async function bringIn(source: Source, name: string): Promise<Opened | null> {
  const over = stayOpen()
  toast.info(ocsCopy().opening(name))
  try {
    return await openOcs(source)
  } catch (error) {
    notOpened(error)
    return null
  } finally {
    over()
  }
}

/** Files that were dropped or chosen: each becomes a project, or several. */
export async function openFiles(files: readonly File[]): Promise<void> {
  for (const file of files) {
    const opened = await bringIn(fromFile(file), file.name)
    if (opened) arrived(opened)
  }
}

/**
 * For a browser that cannot read its own storage, which is when a copy is wanted
 * most (40.9): what does not answer counts as not there, and what is in memory goes
 * in the file. Only for a download: a file that has more is never written over so.
 */
function whatAnswers(): { from: Shelves; drawings: () => number } {
  const { storage, drawings, ...from } = shelves()
  let unread = false
  const or = <A extends unknown[], T, E>(read: (...of: A) => Promise<T>, otherwise: E) => (...of: A) =>
    Promise.resolve().then(() => read(...of)).catch((error: unknown): E => {
      console.error('[ocs] not read', ...of, error)
      return otherwise
    })
  return {
    from: {
      ...from,
      storage: { keys: or(storage.keys.bind(storage), []), getDocument: or(storage.getDocument.bind(storage), undefined), getBlob: or((id: string) => openFrom(storage, id), undefined) } as unknown as Shelves['storage'],
      drawings: {
        listAll: () => drawings.listAll().catch(() => ((unread = true), [])),
        payload: or(drawings.payload.bind(drawings), undefined),
      } as unknown as Shelves['drawings'],
    },
    // none of them is in memory but for its name
    drawings: () => (unread ? Object.keys(from.state.drawings).length : 0),
  }
}

/** The projects as one file, downloaded. */
export async function downloadProjects(projectIds: readonly string[] = allProjects()): Promise<void> {
  const over = stayOpen()
  try {
    await handOver()
    let parts: Blob[] = []
    // a Blob at a time, which a browser can put on the disk
    const sink = async (bytes: Bytes) => void parts.push(new Blob([bytes]))
    let unread = 0
    const { manifest } = await writeOcs(projectIds, sink).catch(async (error: unknown) => {
      console.error('[ocs] some of it cannot be read', error)
      parts = []
      const { from, drawings } = whatAnswers()
      const written = await writeOcs(projectIds, sink, from)
      unread = drawings()
      return written
    })
    const [first] = manifest.projects
    downloadBlob(ocsFileName(manifest.projects.length === 1 ? first.name : 'Lattice'), new Blob(parts, { type: OCS_MIME }))
    const t = ocsCopy()
    const missing = manifest.projects.flatMap((p) => p.missing).length + unread
    if (missing) toast.warning(t.notHere(missing), t.inClear)
    else toast.info(t.inClear)
  } finally {
    over()
  }
}

/** From a menu: nobody is waiting for what it throws. */
export const downloadProject = (projectId: string): Promise<void> =>
  downloadProjects([projectId]).catch((error: unknown) => {
    console.error('[ocs] not made', error)
    toast.error(ocsCopy().downloadFailed, error instanceof Error ? error.message : undefined)
  })
