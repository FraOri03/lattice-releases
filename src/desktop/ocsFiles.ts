import { create } from 'zustand'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toaster'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { ocsCopy } from '@/lib/i18n/ocsMessages'
import { arrived, bringIn } from '@/lib/ocs/actions'
import { fingerprintOf } from '@/lib/ocs/fingerprint'
import { ocsFileName } from '@/lib/ocs/format'
import { writeOcs } from '@/lib/ocs/write'
import { type Bytes, type Source } from '@/lib/ocs/zip'
import { handOver } from '@/lib/storage/handOver'
import { storage } from '@/lib/storage/StorageProvider'
import { stayOpen } from '@/lib/storage/stayOpen'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { usePhotoStore } from '@/store/photoStore'
import { useStore } from '@/store/useStore'
import { desktopCopy } from './desktopMessages'
import { callProgram, ProgramRefusal } from './program'

/**
 * A project and its `.ocs` file on this PC (47.4, `desktop/src/ocs.rs`).
 *
 * The project itself stays in Lattice, saved as it is written like any other. The
 * file is what the user saves it into and opens it from, and it is written only
 * when they say. `saved` is what the project was when the two were the same
 * (`fingerprintOf`), and `stamp` which content of the file that was: together they
 * tell which side has been written since.
 */

export interface OcsFile {
  path: string
  name: string
  /** Which content it has; nothing when it is not there. */
  stamp: string | null
  size: number | null
}

interface Link {
  path: string
  name: string
  stamp: string
  saved: string
}

type Links = Record<string, Link>

/** Each account's own, as its projects are. */
const KEY = vaultKey('lattice-ocs-files')
/** What goes to the program at a time. */
const AT_ONCE = 4 * 1024 * 1024
const LOOK_MS = 1200

interface Kept {
  at: number
  links: Links
}
const NONE: Kept = { at: 0, links: {} }

const kept = (): Kept => {
  try {
    return (JSON.parse(vaultLocal.getItem(KEY) ?? 'null') as Kept | null) ?? NONE
  } catch {
    return NONE
  }
}
const readLinks = (): Links => kept().links

/**
 * What is read at once is in localStorage, which reaches the disk up to a minute
 * later: after a power cut a project would not know its file. So there is a copy
 * beside the documents, which are on the disk when they say so.
 */
const COPY = 'program:ocs-files'
async function recover(): Promise<void> {
  const copy = (await storage.getDocument(COPY)) as Kept | undefined
  if (!copy || copy.at <= kept().at) return
  vaultLocal.setItem(KEY, JSON.stringify(copy))
  useOcsFiles.setState({ links: copy.links })
}

export const useOcsFiles = create<{
  /** The file of each project that has one. */
  links: Links
  recent: OcsFile[]
  /** What is being written, and how much of it is there. */
  saving: Record<string, number>
  /** Changed since they were saved. */
  ahead: ReadonlySet<string>
  /** Whose file was changed, moved or deleted by something else. */
  elsewhere: Readonly<Record<string, 'changed' | 'gone'>>
}>()(() => ({ links: readLinks(), recent: [], saving: {}, ahead: new Set(), elsewhere: {} }))

/** Through what is stored, and not what is in memory: another window has the same projects. */
function patch(change: (links: Links) => void): void {
  const links = readLinks()
  change(links)
  const { projects } = useStore.getState()
  for (const id of Object.keys(links)) if (!projects[id]) delete links[id]
  const now: Kept = { at: Date.now(), links }
  vaultLocal.setItem(KEY, JSON.stringify(now))
  useOcsFiles.setState({ links })
  storage.putDocument(COPY, now).catch((error: unknown) => console.error('[ocs] the copy of the links was not kept', error))
}

function link(projectId: string, file: { path: string; name: string }, stamp: string, saved: string): void {
  patch((links) => {
    // a file is of one project: the one that was saved over does not write to it any more
    for (const [id, other] of Object.entries(links)) if (other.path === file.path) delete links[id]
    links[projectId] = { path: file.path, name: file.name, stamp, saved }
  })
  const { [projectId]: _, ...elsewhere } = useOcsFiles.getState().elsewhere
  useOcsFiles.setState({ elsewhere })
}

const facts = async (path: string) => (await (await callProgram('ocs/file', 'GET', { path })).json()) as OcsFile

export const readRecent = async () => useOcsFiles.setState({ recent: (await (await callProgram('ocs', 'GET')).json()) as OcsFile[] })

export async function forgetFile(path: string): Promise<void> {
  await callProgram('ocs/forget', 'POST', { path })
  await readRecent()
}

export const showFile = (path: string) => callProgram('ocs/show', 'POST', { path })

/** For "forget this device": the program's list goes with the vault, the files stay. */
export async function forgetFiles(): Promise<void> {
  const known = (await (await callProgram('ocs', 'GET')).json()) as OcsFile[]
  for (const { path } of [...known, ...Object.values(readLinks())]) await callProgram('ocs/forget', 'POST', { path })
}

const refused = (error: unknown, ...status: number[]) => error instanceof ProgramRefusal && status.includes(error.status)
const why = (error: unknown) => (error instanceof ProgramRefusal ? error.why : error instanceof Error ? error.message : String(error)) || undefined

/* ---------------- saving ---------------- */

/** Write it beside `path`, and put it in its place. Returns which content the file then has, and what was missing. */
async function write(projectId: string, path: string, stamp: string | null): Promise<{ stamp: string; missing: number }> {
  const { id } = (await (await callProgram('ocs/begin', 'POST', { path, ...(stamp ? { stamp } : {}) })).json()) as { id: number }
  const job = { id: String(id) }
  const held: Bytes[] = []
  let waiting = 0
  let sent = 0
  const send = async () => {
    const whole = new Uint8Array(waiting)
    let at = 0
    for (const piece of held.splice(0)) {
      whole.set(piece, at)
      at += piece.length
    }
    waiting = 0
    await callProgram('ocs/part', 'POST', job, whole)
    sent += whole.length
    useOcsFiles.setState((s) => ({ saving: { ...s.saving, [projectId]: sent } }))
  }
  try {
    const { manifest, size } = await writeOcs([projectId], async (bytes) => {
      held.push(bytes)
      waiting += bytes.length
      if (waiting >= AT_ONCE) await send()
    })
    if (waiting) await send()
    const done = (await (await callProgram('ocs/end', 'POST', { ...job, size: String(size) })).json()) as { stamp: string }
    return { stamp: done.stamp, missing: manifest.projects.reduce((n, p) => n + p.missing.length, 0) }
  } catch (error) {
    await callProgram('ocs/drop', 'POST', job).catch(() => {})
    throw error
  }
}

/**
 * Save the project in its file, or in one the user picks now: when it has none yet,
 * when `as` says so, and when the one it had is not there any more.
 */
export async function saveProject(projectId: string, as = false): Promise<void> {
  const t = desktopCopy()
  const project = useStore.getState().projects[projectId]
  if (!project || projectId in useOcsFiles.getState().saving) return
  useOcsFiles.setState((s) => ({ saving: { ...s.saving, [projectId]: 0 } }))
  const over = stayOpen()
  try {
    const had = readLinks()[projectId]
    let file: { path: string; name: string; stamp: string | null } | undefined = as ? undefined : had
    for (let first = true; ; first = false) {
      if (!file) {
        const picked = (await (await callProgram('ocs/place', 'POST', { name: had?.name ?? ocsFileName(project.name) })).json()) as OcsFile | null
        if (!picked) return
        file = picked
      }
      try {
        await handOver()
        // before it is written: what changes while it is being saved is not in the file
        const saved = await fingerprintOf(projectId)
        const { stamp, missing } = await write(projectId, file.path, file.stamp)
        link(projectId, file, stamp, saved)
        if (missing) toast.warning(t.ocsSaved(file.name), ocsCopy().notHere(missing))
        else if (file !== had) toast.success(t.ocsSaved(file.name), ocsCopy().inClear)
        void look(projectId)
        void readRecent()
        return
      } catch (error) {
        if (first && refused(error, 403, 410)) file = undefined
        else if (refused(error, 409)) {
          const sure = await confirmDialog({ title: t.ocsChangedTitle(file.name), body: t.ocsOverwriteBody, confirmLabel: t.ocsOverwrite, danger: true })
          if (!sure) return
          file = { ...file, stamp: (await facts(file.path)).stamp }
        } else throw error
      }
    }
  } catch (error) {
    console.error('[ocs] not saved', error)
    toast.error(t.ocsNotSaved, why(error))
  } finally {
    over()
    const { [projectId]: _, ...saving } = useOcsFiles.getState().saving
    useOcsFiles.setState({ saving })
  }
}

/* ---------------- opening ---------------- */

const sourceOf = (file: OcsFile & { stamp: string }): Source => ({
  size: file.size ?? 0,
  read: async (from, to) => {
    const bytes = new Uint8Array(await (await callProgram('ocs/read', 'GET', { path: file.path, stamp: file.stamp, from: String(from), size: String(to - from) })).arrayBuffer())
    if (bytes.length !== to - from) throw new Error('a piece of the file is missing')
    return bytes
  },
})

const isThere = (file: OcsFile): file is OcsFile & { stamp: string } => file.stamp !== null

/** The project a file is saved from, if it is here and not in the trash. */
function projectOf(path: string): string | undefined {
  const { projects } = useStore.getState()
  return Object.entries(readLinks()).find(([id, l]) => l.path === path && projects[id] && !projects[id].deletedAt)?.[0]
}

/** The file as a new project, which is from then on the one saved in it. */
async function take(file: OcsFile & { stamp: string }): Promise<string | null> {
  const opened = await bringIn(sourceOf(file), file.name)
  if (!opened) return null
  // a whole vault in a file is not one project's to save over
  const [only, ...others] = opened.projects
  if (only && !others.length) link(only, file, file.stamp, await fingerprintOf(only))
  arrived(opened)
  return only ?? null
}

/** One at a time: two of the same file would be two projects. */
let turn: Promise<unknown> = Promise.resolve()

export function openFile(file: OcsFile): Promise<void> {
  const now = turn.then(() => open(file))
  turn = now.catch(() => {})
  return now
}

async function open({ path, name }: OcsFile): Promise<void> {
  const t = desktopCopy()
  const file = await facts(path)
  if (!isThere(file)) {
    toast.error(ocsCopy().failed, t.ocsGone(name))
    return void readRecent()
  }
  await callProgram('ocs/used', 'POST', { path })
  void readRecent()
  const here = projectOf(path)
  if (!here) return void (await take(file))
  if (readLinks()[here].stamp === file.stamp) return useStore.getState().setActiveProject(here)
  await handOver()
  if ((await fingerprintOf(here)) !== readLinks()[here].saved) {
    const both = await confirmDialog({ title: t.ocsChangedTitle(name), body: t.ocsBothBody, confirmLabel: t.ocsBothOpen, cancelLabel: t.ocsBothKeep })
    if (both) await take(file)
    else useStore.getState().setActiveProject(here)
    return
  }
  // nothing was written here since: the file's is the project, and the one it was before can be had back
  if (!(await take(file))) return
  useStore.getState().deleteProject(here)
  toast.info(t.ocsTaken(name), t.ocsTakenBody)
}

/** The system's own window for picking one. */
export async function pickFile(): Promise<void> {
  const picked = (await (await callProgram('ocs/pick', 'POST')).json()) as OcsFile | null
  if (picked) await openFile(picked)
}

/** From a button or a key: what goes wrong is said. */
export const opening = (act: () => Promise<unknown>) => () =>
  void act().catch((error: unknown) => {
    console.error('[ocs]', error)
    toast.error(ocsCopy().failed, why(error))
  })

/* ---------------- the two sides ---------------- */

const turns = new Map<string, number>()

/** Is the project ahead of its file, and is the file the one that was saved? */
async function look(projectId: string): Promise<void> {
  const mine = (turns.get(projectId) ?? 0) + 1
  turns.set(projectId, mine)
  const had = useOcsFiles.getState().links[projectId]
  if (!had || !useStore.getState().projects[projectId]) return
  const [now, file] = await Promise.all([fingerprintOf(projectId), facts(had.path).catch(() => null)])
  if (turns.get(projectId) !== mine || useOcsFiles.getState().links[projectId] !== had || projectId in useOcsFiles.getState().saving) return
  const { ahead, elsewhere } = useOcsFiles.getState()
  if (ahead.has(projectId) !== (now !== had.saved)) {
    const next = new Set(ahead)
    if (!next.delete(projectId)) next.add(projectId)
    useOcsFiles.setState({ ahead: next })
  }
  // the program did not answer, or does not know it any more: a save asks where
  const trouble = !file?.stamp ? 'gone' : file.stamp !== had.stamp ? 'changed' : undefined
  if (elsewhere[projectId] === trouble) return
  const { [projectId]: _, ...others } = elsewhere
  useOcsFiles.setState({ elsewhere: trouble ? { ...others, [projectId]: trouble } : others })
  if (trouble === 'changed') toast.warning(desktopCopy().ocsChangedTitle(had.name), desktopCopy().ocsChangedBody)
}

declare global {
  interface Window {
    /** The program has files to open (`ask_for`, ocs.rs). */
    latticeOpens?: () => void
    /** And waits longer before it closes a window that is saving one (`ask_to_leave`, main.rs). */
    latticeIsInFile?: () => boolean
  }
}

/** Ctrl+S, Ctrl+Shift+S and Ctrl+O, over whatever is open. An editor that saves on Ctrl+S still does. */
function onKey(e: KeyboardEvent): void {
  if (!(__MAC__ ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey || e.repeat) return
  const key = e.key.toLowerCase()
  const s = useStore.getState()
  if (key === 'o' && !e.shiftKey) opening(pickFile)()
  else if (key === 's' && s.navSurface === 'project') void saveProject(s.activeProjectId, e.shiftKey)
  else return
  e.preventDefault()
}

/** Follow the open project and its file for as long as the page is open. Returns how to stop. */
export function followFiles(): () => void {
  let timer = 0
  const soon = () => {
    window.clearTimeout(timer)
    const { activeProjectId } = useStore.getState()
    if (activeProjectId in useOcsFiles.getState().links) timer = window.setTimeout(() => void look(activeProjectId).catch(console.error), LOOK_MS)
  }
  const ready = recover().catch(console.error)
  const asked = async () => {
    await ready
    const files = (await (await callProgram('ocs/asked', 'POST')).json()) as OcsFile[]
    for (const file of files) opening(() => openFile(file))()
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return
    useOcsFiles.setState({ links: readLinks() })
    soon()
  }
  window.latticeIsInFile = () => Object.keys(useOcsFiles.getState().saving).length > 0
  window.latticeOpens = () => void asked().catch(console.error)
  const stops = [useStore.subscribe(soon), creativeDocuments.subscribe(soon), usePhotoStore.subscribe(soon)]
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('focus', soon)
  window.addEventListener('storage', onStorage)
  void readRecent().catch(console.error)
  window.latticeOpens()
  void ready.then(soon)
  return () => {
    window.clearTimeout(timer)
    for (const stop of stops) stop()
    delete window.latticeIsInFile
    delete window.latticeOpens
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('focus', soon)
    window.removeEventListener('storage', onStorage)
  }
}
