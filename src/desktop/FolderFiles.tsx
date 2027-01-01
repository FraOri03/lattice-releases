import { useCallback, useEffect, useState } from 'react'
import { IcChevronDown, IcChevronRight, IcFile, IcFolder } from '@/components/Icons'
import { useOnScreen, type RowKind } from '@/components/sidebar/SidebarRow'
import { useCan } from '@/lib/collab/useCollab'
import { useStore } from '@/store/useStore'
import { useDesktopCopy } from './desktopMessages'
import { openedAs, openFromDisk, useDiskFiles, watchFolder } from './diskFiles'
import FolderPicker from './FolderPicker'
import { listFolder, useFolders, useFolderKey, type Entry } from './folders'

/** How many of a folder are drawn before the rest is asked for: `node_modules` has a thousand. */
const AT_ONCE = 200

/** What is open in each folder, kept while the program runs: the sidebar comes and goes with the tools. */
const unfolded = new Set<string>()
const shutRoots = new Set<string>()

/** The files of the workspace's folder (47.8), read one folder at a time as it is opened. */
export default function FolderFiles() {
  const t = useDesktopCopy()
  const workspace = useFolderKey(true)
  const folder = useFolders((s) => s.links[workspace])
  const mayCreate = useCan('content.create')
  const [, redraw] = useState(0)
  // opening a file brings it into the project
  if (!mayCreate) return null
  const shut = !!folder && shutRoots.has(folder.path)

  return (
    <section aria-label={t.folder}>
      <div className="sb-h gap-1">
        {folder && (
          <button
            className="icon-btn -ml-1.5 h-6 w-6 flex-none"
            aria-expanded={!shut}
            aria-label={shut ? t.folderUnhide : t.folderHide}
            title={shut ? t.folderUnhide : t.folderHide}
            onClick={() => {
              if (!shutRoots.delete(folder.path)) shutRoots.add(folder.path)
              redraw((n) => n + 1)
            }}
          >
            {shut ? <IcChevronRight size={11} /> : <IcChevronDown size={11} />}
          </button>
        )}
        <FolderPicker inProject />
      </div>
      {folder && !shut && <Inside key={folder.path} root={folder.path} path="" />}
    </section>
  )
}

function Inside({ root, path }: { root: string; path: string }) {
  const t = useDesktopCopy()
  const [entries, setEntries] = useState<Entry[] | 'unread' | null>(null)
  const [most, setMost] = useState(AT_ONCE)

  const read = useCallback(() => {
    let over = false
    listFolder(root, path).then(
      (found) => !over && setEntries(found),
      () => !over && setEntries('unread'),
    )
    return () => void (over = true)
  }, [root, path])

  useEffect(() => {
    let cancel = read()
    const unwatch = watchFolder(root, path, () => {
      cancel()
      cancel = read()
    })
    return () => {
      cancel()
      unwatch()
    }
  }, [root, path, read])

  if (!entries) return null
  if (entries === 'unread') return <p className="sb-hint">{t.folderUnread}</p>
  if (!entries.length) return <p className="sb-hint">{t.folderEmpty}</p>
  return (
    <ul>
      {entries.slice(0, most).map((entry) => (
        <li key={entry.name}>
          <Row root={root} path={path ? `${path}/${entry.name}` : entry.name} entry={entry} />
        </li>
      ))}
      {entries.length > most && (
        <li>
          <button className="sb-row w-full cursor-pointer text-left text-muted" onClick={() => setMost(most + AT_ONCE)}>
            {t.more(entries.length - most)}
          </button>
        </li>
      )}
    </ul>
  )
}

function Row({ root, path, entry }: { root: string; path: string; entry: Entry }) {
  const id = `${root}|${path}`
  const [open, setOpen] = useState(unfolded.has(id))
  const projectId = useStore((s) => s.activeProjectId)
  const key = useDiskFiles((s) => (entry.folder ? undefined : openedAs(s.links, root, path, projectId)))
  const onScreen = useOnScreen()
  const at = key?.indexOf(':') ?? -1
  const on = !!key && onScreen(key.slice(0, at) as RowKind, key.slice(at + 1))

  if (!entry.folder)
    return (
      <button
        className="sb-row w-full cursor-pointer text-left"
        data-on={on || undefined}
        aria-current={on || undefined}
        title={path}
        onClick={() => void openFromDisk(root, path)}
      >
        <IcFile size={13} className="ml-5 flex-none" aria-hidden />
        <span className="sb-name">{entry.name}</span>
      </button>
    )
  return (
    <>
      <button
        className="sb-row w-full cursor-pointer text-left"
        aria-expanded={open}
        title={path}
        onClick={() => {
          if (open) unfolded.delete(id)
          else unfolded.add(id)
          setOpen(!open)
        }}
      >
        {open ? <IcChevronDown size={11} className="flex-none" /> : <IcChevronRight size={11} className="flex-none" />}
        <IcFolder size={13} className="flex-none" aria-hidden />
        <span className="sb-name">{entry.name}</span>
      </button>
      {open && (
        <div className="ml-3">
          <Inside root={root} path={path} />
        </div>
      )}
    </>
  )
}
