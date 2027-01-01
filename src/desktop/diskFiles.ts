import { create } from 'zustand'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { hasItsName } from '@/components/ui/TitleInput'
import { toast } from '@/components/ui/Toaster'
import { detectKind, extOf, NOTE_EXTS } from '@/lib/assets/detect'
import { isCodeExt } from '@/lib/code/languages'
import { isBodyOpen } from '@/lib/collab/openBodies'
import { realtimeDocumentSync } from '@/lib/collab/RealtimeDocumentSync'
import { reconciledCode } from '@/lib/crdt/CodeCRDT'
import { replaceBody } from '@/lib/crdt/fileBodies'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { importFile, reportErrors, type ImportOutcome } from '@/lib/import/ImportService'
import { storage } from '@/lib/storage/StorageProvider'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { useStore } from '@/store/useStore'
import { desktopCopy } from './desktopMessages'
import { decodeText, digest, inLattice, onDisk } from './diskText'
import { useFolders } from './folders'
import { callProgram, ProgramRefusal } from './program'

/**
 * Files of a workspace's folder, open in Lattice (47.8).
 *
 * Text and code are the file itself: what is written here is saved there, and
 * what another program saves there shows here. Anything else is a copy, which
 * is said when it is opened.
 *
 * `base` is the text the two sides last agreed on, and it decides everything:
 * the side that still has it takes the other's. When neither does, both have
 * been written since, nothing is saved over anything, and the user chooses.
 */

type TextKind = 'note' | 'code'
type Kind = TextKind | 'doc' | 'sheet' | 'present' | 'asset'

export interface DiskLink {
  root: string
  path: string
  /** Which content of the file was last seen. */
  stamp: string
  /** Absent for a copy. */
  base?: string
  /** Why it is not being saved: written on both sides, not there any more, or Windows says no. */
  trouble?: 'both' | 'gone' | 'failed'
}

type Links = Record<string, DiskLink>

/** Each account's own, as the files it names are. */
const KEY = vaultKey('lattice-disk-files')
/** Text above this is not opened: the editors would not hold it. */
const MOST_TEXT = 2 * 1024 * 1024
const SAVE_MS = 300
const LOOK_MS = 2000
/** An editor hands over what was typed within this long. */
const HAND_OVER_MS = 750

const readLinks = (): Links => {
  try {
    return (JSON.parse(vaultLocal.getItem(KEY) ?? '{}') as Links | null) ?? {}
  } catch {
    return {}
  }
}

/** What is on the disk, by `kind:id`; and what is being saved to it now. */
export const useDiskFiles = create<{ links: Links; saving: ReadonlySet<string> }>()(() => ({ links: readLinks(), saving: new Set() }))

export const diskKey = (kind: Kind, id: string) => `${kind}:${id}`

/** Written through what is stored and not what is in memory: another window has the same files. */
function patch(change: (links: Links) => void): void {
  const links = readLinks()
  change(links)
  vaultLocal.setItem(KEY, JSON.stringify(links))
  useDiskFiles.setState({ links })
}

const note = (key: string, change: Partial<DiskLink>) =>
  patch((links) => {
    if (links[key]) links[key] = { ...links[key], ...change }
  })

const split = (key: string): [Kind, string] => {
  const at = key.indexOf(':')
  return [key.slice(0, at) as Kind, key.slice(at + 1)]
}

const LISTS = { note: 'notes', code: 'codeDocs', doc: 'docs', sheet: 'sheetDocs', present: 'presentDocs', asset: 'assets' } as const

/** The file in Lattice, unless it was deleted or is in the trash: a file in the trash is not written to. */
function alive(key: string): { id: string; projectId?: string } | null {
  const [kind, id] = split(key)
  const found = useStore.getState()[LISTS[kind]]?.[id]
  return found && !found.deletedAt ? found : null
}

const where = ({ root, path }: Pick<DiskLink, 'root' | 'path'>) => ({ root, path })

async function readFile(at: Pick<DiskLink, 'root' | 'path'>): Promise<{ stamp: string; bytes: ArrayBuffer }> {
  const answer = await callProgram('files/read', 'GET', where(at))
  return { stamp: /stamp=([\d-]+)/.exec(answer.headers.get('content-type') ?? '')?.[1] ?? '', bytes: await answer.arrayBuffer() }
}

/** What Lattice has. A code file that is open is ahead of its copy in storage. */
async function textHere(key: string): Promise<string | null> {
  const [kind, id] = split(key)
  const s = useStore.getState()
  if (kind === 'note') return s.notes[id]?.content ?? null
  const live = isBodyOpen(id) ? reconciledCode(yjsManager.room(s.codeDocs[id]?.projectId ?? s.activeProjectId), id) : null
  const text = live ?? (await storage.getDocument(id))
  return typeof text === 'string' ? inLattice(text) : null
}

async function putHere(key: string, text: string): Promise<void> {
  const [kind, id] = split(key)
  const s = useStore.getState()
  if (kind === 'note') return s.updateNote(id, { content: text })
  s.persistCodeContent(id, text, { silent: true })
  await replaceBody(yjsManager.room(s.codeDocs[id]?.projectId ?? s.activeProjectId), 'code', id, text)
  // an editor under the one-at-a-time policy is not in the room: it reads it again
  if (realtimeDocumentSync.iHoldLock(id)) realtimeDocumentSync.releaseLock(id)
  realtimeDocumentSync.copied(id, 'code')
}

/* ---------------- the two sides ---------------- */

/** Bring the two together. `choice` is the user's, for a file written on both sides. */
async function settle(key: string, choice?: 'here' | 'disk'): Promise<void> {
  const link = useDiskFiles.getState().links[key]
  if (!link?.base || !alive(key)) return
  try {
    const { stamp, bytes } = await readFile(link)
    // read after the file, so that nothing typed while it was read is missed
    const here = await textHere(key)
    if (here === null) return
    const raw = decodeText(bytes)
    const disk = raw === null ? null : inLattice(raw)
    const agree = (text: string, now: string) => note(key, { stamp: now, base: digest(text), trouble: undefined })
    if (disk === here) return agree(here, stamp)

    const writtenHere = digest(here) !== link.base
    const writtenThere = disk === null || digest(disk) !== link.base
    const locked = split(key)[0] === 'code' && realtimeDocumentSync.iHoldLock(split(key)[1])
    if (disk !== null && (choice === 'disk' || (!choice && !writtenHere && !locked))) {
      await putHere(key, disk)
      return agree(disk, stamp)
    }
    if (choice === 'here' || (writtenHere && !writtenThere)) {
      const saved = await callProgram('files/write', 'POST', { ...where(link), stamp }, raw === null ? here : onDisk(raw, here))
      return agree(here, ((await saved.json()) as { stamp: string }).stamp)
    }
    inTrouble(key, 'both', stamp)
  } catch (error) {
    if (!(error instanceof ProgramRefusal)) throw error
    // written in the instant between: the next look sees it
    if (error.status === 409) return void schedule(key)
    inTrouble(key, error.status === 410 || error.status === 403 ? 'gone' : 'failed')
  }
}

/** Said once, and shown over the file until it is over (`OnDisk`). */
function inTrouble(key: string, trouble: NonNullable<DiskLink['trouble']>, stamp?: string): void {
  const link = useDiskFiles.getState().links[key]
  if (!link) return
  if (link.trouble !== trouble) {
    const t = desktopCopy()
    toast.warning(t.trouble[trouble](link.path), t.troubleBody[trouble])
  }
  note(key, { trouble, ...(stamp ? { stamp } : {}) })
}

/** One thing at a time for each file. */
const turns = new Map<string, Promise<void>>()
const timers = new Map<string, number>()

function showSaving(): void {
  useDiskFiles.setState({ saving: new Set([...turns.keys(), ...timers.keys()]) })
}

function inTurn(key: string, act: () => Promise<void>): Promise<void> {
  const turn = (turns.get(key) ?? Promise.resolve()).then(act).catch(console.error).then(() => {
    if (turns.get(key) === turn) turns.delete(key)
    showSaving()
  })
  turns.set(key, turn)
  return turn
}

const settleNow = (key: string, choice?: 'here' | 'disk') => {
  window.clearTimeout(timers.get(key))
  timers.delete(key)
  const done = inTurn(key, () => settle(key, choice))
  showSaving()
  return done
}

function schedule(key: string): void {
  window.clearTimeout(timers.get(key))
  timers.set(key, window.setTimeout(() => void settleNow(key), SAVE_MS))
  showSaving()
}

/** The user's answer for a file written on both sides. What is not chosen is lost, so it is asked twice. */
export async function choose(key: string, choice: 'here' | 'disk'): Promise<void> {
  const t = desktopCopy()
  const name = useDiskFiles.getState().links[key]?.path
  if (!name) return
  const words = choice === 'here' ? t.keepHere : t.keepDisk
  if (await confirmDialog({ title: words.title(name), body: words.body, confirmLabel: words.confirm, cancelLabel: t.cancel, danger: true })) await settleNow(key, choice)
}

/* ---------------- looking ---------------- */

/** Folders on screen, told when something comes or goes in them. */
const watched = new Map<string, { root: string; path: string; seen: string | null | undefined; tell: () => void }>()
let watchers = 0

export function watchFolder(root: string, path: string, tell: () => void): () => void {
  const id = String(++watchers)
  watched.set(id, { root, path, seen: undefined, tell })
  return () => void watched.delete(id)
}

/** Folders taken off the program's list: not asked about again until the list changes. */
const refused = new Set<string>()
useFolders.subscribe(() => refused.clear())

/** Ask which content every file has now, in one question for each folder. */
async function look(): Promise<void> {
  const files = Object.entries(useDiskFiles.getState().links).filter(([key, link]) => link.base && alive(key))
  const roots = new Set([...files.map(([, link]) => link.root), ...[...watched.values()].map((w) => w.root)])
  for (const root of roots) {
    if (refused.has(root)) continue
    const mine = files.filter(([, link]) => link.root === root)
    const seen = [...watched.values()].filter((w) => w.root === root)
    const paths = [...mine.map(([, link]) => link.path), ...seen.map((w) => w.path)]
    const stamps = await callProgram('files/stamps', 'POST', { root }, JSON.stringify(paths)).then(
      (answer) => answer.json() as Promise<(string | null)[]>,
      (error: unknown) => {
        if (error instanceof ProgramRefusal && error.status === 403) refused.add(root)
        return paths.map(() => null)
      },
    )
    mine.forEach(([key, link], i) => {
      const moved = stamps[i] !== link.stamp && !(stamps[i] === null && link.trouble === 'gone')
      const again = link.trouble === 'failed' || (link.trouble === 'gone' && stamps[i] !== null)
      if ((moved || again) && !turns.has(key) && !timers.has(key)) void settleNow(key)
    })
    seen.forEach((w, i) => {
      const now = stamps[mine.length + i]
      // the first time too: it may have changed after it was listed and before this
      if (w.seen !== now) w.tell()
      w.seen = now
    })
  }
}

declare global {
  interface Window {
    /** The program asks before it closes a window (`ask_to_leave`, main.rs). */
    latticeIsSaving?: () => boolean
  }
}

/** Keep files and disk together for as long as the page is open. Returns how to stop. */
export function followDisk(): () => void {
  let typed = 0
  let timer = 0
  let over = false
  const onInput = () => (typed = Date.now())
  const again = async () => {
    window.clearTimeout(timer)
    if (!document.hidden) await look().catch(console.error)
    window.clearTimeout(timer)
    if (!over) timer = window.setTimeout(again, LOOK_MS)
  }
  const onStorage = (e: StorageEvent) => e.key === KEY && useDiskFiles.setState({ links: readLinks() })
  const isLinked = (key: string) => !!useDiskFiles.getState().links[key]?.base
  const unfollow = useStore.subscribe((now, was) => {
    for (const id of now.notes === was.notes ? [] : Object.keys(now.notes))
      if (now.notes[id].content !== was.notes[id]?.content && isLinked(`note:${id}`)) schedule(`note:${id}`)
    for (const id of now.codeDocs === was.codeDocs ? [] : Object.keys(now.codeDocs))
      if (now.codeDocs[id].updatedAt !== was.codeDocs[id]?.updatedAt && isLinked(`code:${id}`)) schedule(`code:${id}`)
  })
  window.latticeIsSaving = () => {
    for (const key of [...timers.keys()]) void settleNow(key)
    const typing = Date.now() - typed < HAND_OVER_MS && Object.values(useDiskFiles.getState().links).some((link) => link.base)
    return typing || turns.size > 0
  }
  document.addEventListener('input', onInput, true)
  document.addEventListener('keydown', onInput, true)
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', again)
  // what was written here and never reached the disk, had the program been stopped
  for (const [key, link] of Object.entries(useDiskFiles.getState().links)) if (link.base && alive(key)) schedule(key)
  void again()
  return () => {
    over = true
    window.clearTimeout(timer)
    unfollow()
    delete window.latticeIsSaving
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('keydown', onInput, true)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', again)
  }
}

/* ---------------- opening ---------------- */

const OPEN = { note: 'openNote', code: 'openCode', doc: 'openDoc', sheet: 'openSheet', present: 'openPresent', asset: 'openAsset' } as const
const show = (key: string) => {
  const [kind, id] = split(key)
  useStore.getState()[OPEN[kind]](id)
}

/** What a file of the folder is in the open project, if it is there. */
export const openedAs = (links: Links, root: string, path: string, projectId: string): string | undefined =>
  Object.keys(links).find((key) => links[key].root === root && links[key].path === path && alive(key)?.projectId === projectId)

const madeOf = (made: ImportOutcome): string | null => {
  switch (made.kind) {
    case 'note': return diskKey('note', made.noteId)
    case 'code': return diskKey('code', made.codeId)
    case 'richdoc': return diskKey('doc', made.docId)
    case 'sheet': return diskKey('sheet', made.sheetId)
    case 'present': return diskKey('present', made.presentId)
    case 'asset': return diskKey('asset', made.asset.id)
    case 'error': return null
  }
}

/** Text in a kind of file Lattice has no name for: `Dockerfile`, `.gitignore`, `build.log`. */
function bringUnknown(name: string, text: string): string {
  const s = useStore.getState()
  const ext = extOf(name)
  const title = name.slice(0, -ext.length - 1)
  if (!ext || !title) return diskKey('note', s.createNote({ title: name, content: text }))
  const id = s.createCode({ title, extension: ext, language: 'plaintext' })
  s.persistCodeContent(id, text)
  return diskKey('code', id)
}

async function open(root: string, path: string): Promise<void> {
  const t = desktopCopy()
  const known = openedAs(useDiskFiles.getState().links, root, path, useStore.getState().activeProjectId)
  if (known && useDiskFiles.getState().links[known].base) {
    show(known)
    return settleNow(known)
  }
  const { stamp, bytes } = await readFile({ root, path })
  if (known && useDiskFiles.getState().links[known].stamp === stamp) return show(known)

  const name = path.split('/').pop()!
  const ext = extOf(name)
  const words = NOTE_EXTS.includes(ext) || isCodeExt(ext)
  const raw = (words || detectKind(name, '') === 'file') && bytes.byteLength <= MOST_TEXT ? decodeText(bytes) : null
  if (words && raw === null) return void toast.error(t.notOpened(name), bytes.byteLength > MOST_TEXT ? t.tooMuchText : t.notText)

  let key: string | null
  if (raw !== null && !words) key = bringUnknown(name, inLattice(raw))
  else {
    const made = await importFile(new File([raw === null ? bytes : inLattice(raw)], name))
    reportErrors([made])
    key = madeOf(made)
  }
  if (!key) return
  patch((links) => {
    // what this file was before, and is not any more
    for (const old of Object.keys(links)) if (links[old].root === root && links[old].path === path && !alive(old)) delete links[old]
    links[key] = { root, path, stamp, ...(raw === null ? {} : { base: digest(inLattice(raw)) }) }
  })
  hasItsName(split(key)[1])
  show(key)
  if (raw === null) toast.info(t.aCopy(name), t.aCopyBody)
}

const opening = new Map<string, Promise<void>>()

/** Open a file of a folder in the open project; pressed twice, once. */
export function openFromDisk(root: string, path: string): Promise<void> {
  const id = `${root}|${path}`
  const already = opening.get(id)
  if (already) return already
  const done = open(root, path)
    .catch((error: unknown) => {
      const t = desktopCopy()
      const status = error instanceof ProgramRefusal ? error.status : 0
      toast.error(t.notOpened(path), status === 413 ? t.tooBig : status === 410 || status === 403 ? t.notThere : error instanceof ProgramRefusal ? error.why : String(error))
    })
    .finally(() => opening.delete(id))
  opening.set(id, done)
  return done
}
