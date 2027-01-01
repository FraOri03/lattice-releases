import * as Y from 'yjs'
import { childrenOf, treeFromObjects, updateObjects } from '../../../object/tree'
import { normalizeRich, type RichText } from '../../../services/richText'
import { readRecord, sameValue, updateRecord, writeRecord } from '../../../services/sharedFields'
import { fillText, movesOf, readText, replaceText, type TextMove } from '../../../services/sharedText'
import { anchoredFrames, settleAnchors } from './anchors'
import { fieldsIn, notesOf, settleNotes } from './long'
import { applyFolioPatch, type FolioPatch } from './patch'
import { docChanges, DOC_FIELDS, objectChanges, objectFrom, sharedObject, sharedStory, storyChanges, storyFrom, type DocField } from './shared'
import { isFrame, isMaster, isPage, type FolioObject, type FolioPayload, type FolioStory, type FolioTree } from './types'

/**
 * A publication in the shared state (29.14): every page, frame and story a map
 * of its own, a story's words a `Y.Text`. What merges with what is `shared.ts`.
 *
 * ## Nothing is taken out, it is marked
 *
 * A page somebody deletes while somebody else puts a frame on it would leave the
 * frame nowhere. So what is deleted stays, marked, and the reading decides: a
 * deleted page that something new stands on is there again, with that on it and
 * nothing else; a deleted story whose words a frame still shows is there; the
 * last page is never gone, though two people delete the last two. Everybody
 * reads the same state to the same publication, and none of it is written back:
 * a repair that was would be one more change to disagree with. Taking back a
 * deletion takes back the mark, so what others did to it meanwhile is not lost.
 *
 * ## The same copy opened twice is one
 *
 * Two people who have the same saved copy and no connection both start the
 * shared state from it. What they write is written as by one author, named by
 * what the copy holds, so that when they meet the two are the same writing.
 */
const OBJECTS = 'folio.objects'
const STORIES = 'folio.stories'
const DOCUMENT = 'folio.document'
const GONE = 'gone'
const WORDS = 'x'

type YMap = Y.Map<unknown>

interface Known<T> {
  value: T
  gone: boolean
}

interface Touched {
  objects: Set<string>
  stories: Set<string>
  fields: Set<DocField>
  structure: boolean
}

function author(value: unknown): number {
  const s = JSON.stringify(value)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return h >>> 0 || 1
}

const byId = <T extends { id: string }>(list: readonly T[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1))

function putObject(map: Y.Map<YMap>, o: FolioObject): void {
  const own: YMap = new Y.Map()
  map.set(o.id, own)
  writeRecord(own, sharedObject(o))
}

function putStory(map: Y.Map<YMap>, s: FolioStory): void {
  const own: YMap = new Y.Map()
  map.set(s.id, own)
  writeRecord(own, sharedStory(s))
  const text = new Y.Text()
  own.set(WORDS, text)
  fillText(text, s.content)
}

/** A table every row of which has a cell in every column: a row put in by one and a column by another meet in cells nobody made. */
function wholeTable(s: FolioStory): FolioStory {
  const t = s.table
  if (!t) return s
  const columns = new Set(t.columns.map((c) => c.id))
  let changed = false
  const rows = t.rows.map((r) => {
    if (t.columns.every((c) => r.cells[c.id]) && Object.keys(r.cells).length === columns.size) return r
    changed = true
    return { ...r, cells: Object.fromEntries(t.columns.map((c) => [c.id, r.cells[c.id] ?? { storyId: `${s.id}:${r.id}:${c.id}`, columnSpan: 1, rowSpan: 1, style: null, look: {} }])) }
  })
  const headerRows = Math.min(t.headerRows, rows.length)
  const footerRows = Math.min(t.footerRows, rows.length - headerRows)
  return changed || headerRows !== t.headerRows || footerRows !== t.footerRows ? { ...s, table: { ...t, rows, headerRows, footerRows } } : s
}

export class FolioCrdt {
  private readonly objects: Y.Map<YMap>
  private readonly stories: Y.Map<YMap>
  private readonly fields: Y.Map<YMap>
  private readonly knownObjects = new Map<string, Known<FolioObject>>()
  private readonly knownStories = new Map<string, Known<FolioStory>>()
  private readonly knownFields = new Map<DocField, unknown>()
  /** As this device had it when it took it out: what is put back is told apart from that. */
  private readonly taken = new Map<string, FolioObject | FolioStory>()
  /** What was read of a story before it changed: its spans are used again. */
  private readonly words = new Map<string, RichText>()
  private moved = new Map<string, TextMove[] | null>()
  private order: string[] | null = null
  /** What is shown is not only what is written: something was put right as it was read. */
  private mended = false
  private readonly listeners = new Set<() => void>()

  constructor(
    readonly doc: Y.Doc,
    private readonly origin: object = {},
  ) {
    this.objects = doc.getMap<YMap>(OBJECTS)
    this.stories = doc.getMap<YMap>(STORIES)
    this.fields = doc.getMap<YMap>(DOCUMENT)
    this.objects.observeDeep(this.seen)
    this.stories.observeDeep(this.seen)
    this.fields.observeDeep(this.seen)
  }

  private readonly seen = (events: Y.YEvent<Y.AbstractType<unknown>>[], tr: Y.Transaction): void => {
    if (tr.origin === this.origin) return
    for (const e of events) {
      const root = e.currentTarget
      const ids = e.path.length ? [String(e.path[0])] : [...(e as Y.YMapEvent<unknown>).keysChanged]
      for (const id of ids) {
        if (root === this.fields) this.knownFields.delete(id as DocField)
        else if (root === this.objects) this.knownObjects.delete(id)
        else {
          const was = this.knownStories.get(id)
          if (was) this.words.set(id, was.value.content)
          else this.order = null
          this.knownStories.delete(id)
          if (e instanceof Y.YTextEvent) {
            const list = this.moved.get(id)
            if (list !== null) this.moved.set(id, [...(list ?? []), ...movesOf(e)])
          } else if (e.path.length === 0 && was) this.moved.set(id, null)
        }
      }
    }
    for (const fn of [...this.listeners]) fn()
  }

  onRemote(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  destroy(): void {
    this.objects.unobserveDeep(this.seen)
    this.stories.unobserveDeep(this.seen)
    this.fields.unobserveDeep(this.seen)
    this.listeners.clear()
  }

  get isEmpty(): boolean {
    return this.objects.size === 0
  }

  /** The changes others made to texts since this was last asked; `null` for a text that is another altogether. */
  takeMoves(): ReadonlyMap<string, readonly TextMove[] | null> {
    const out = this.moved
    this.moved = new Map()
    return out
  }

  /** A story's words, for a place in them. */
  text(storyId: string): Y.Text | null {
    const x = this.stories.get(storyId)?.get(WORDS)
    return x instanceof Y.Text ? x : null
  }

  /** Start the shared state from a publication. */
  seed(p: FolioPayload): void {
    const own = new Y.Doc()
    const objects = byId(Object.values(p.tree.objects))
    const stories = byId(Object.values(p.stories))
    const fields = DOC_FIELDS.map((k) => p[k])
    own.clientID = author([objects, stories, fields])
    own.transact(() => {
      const [o, s, d] = [own.getMap<YMap>(OBJECTS), own.getMap<YMap>(STORIES), own.getMap<YMap>(DOCUMENT)]
      for (const x of objects) putObject(o, x)
      for (const x of stories) putStory(s, x)
      DOC_FIELDS.forEach((k, i) => {
        const map: YMap = new Y.Map()
        d.set(k, map)
        writeRecord(map, fields[i])
      })
    })
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(own), this.origin)
    own.destroy()
    for (const x of objects) this.knownObjects.set(x.id, { value: x, gone: false })
    for (const x of stories) this.knownStories.set(x.id, { value: x, gone: false })
    DOC_FIELDS.forEach((k, i) => this.knownFields.set(k, fields[i]))
    this.order = null
  }

  /* ------------------------------ writing ------------------------------ */

  /**
   * Write an edit made here. `true` when what is written is not all that is
   * shown, or not as the edit left it: then the publication is to be read again.
   */
  commit(before: FolioPayload, patch: FolioPatch, after: FolioPayload): boolean {
    const touched: Touched = { objects: new Set(), stories: new Set(), fields: new Set(), structure: false }
    let differs = false
    this.doc.transact(() => {
      differs = this.write(before, patch, touched)
    }, this.origin)
    const agree = <T extends object>(known: Map<string, Known<T>>, map: Y.Map<YMap>, id: string, was: T | undefined, is: T | undefined) => {
      const k = known.get(id)
      // what is shown though it was taken out is still taken out
      const gone = map.get(id)?.get(GONE) === true
      if (!is) {
        if (k) known.set(id, { value: k.value, gone })
        return
      }
      if (!k || k.value === was) known.set(id, { value: is, gone })
      else {
        // it was shown otherwise than it is written
        known.delete(id)
        differs = true
      }
    }
    for (const id of touched.objects) agree(this.knownObjects, this.objects, id, before.tree.objects[id], after.tree.objects[id])
    for (const id of touched.stories) agree(this.knownStories, this.stories, id, before.stories[id], after.stories[id])
    for (const k of touched.fields) this.knownFields.set(k, after[k])
    if (touched.stories.size) this.order = null
    // what came or went may be what a rule of the reading is about: a last page, a text still shown
    return differs || touched.structure || (this.mended && touched.objects.size + touched.stories.size > 0)
  }

  /** Whether something put back had been changed by others since. */
  private write(state: FolioPayload, patch: FolioPatch, touched: Touched): boolean {
    if (patch.op === 'insert' || patch.op === 'remove' || patch.op === 'stories') touched.structure = true
    switch (patch.op) {
      case 'batch': {
        let differs = false
        let p = state
        // only what a removal takes with it depends on the parts before it
        const follow = patch.patches.some((q) => q.op === 'remove' || q.op === 'batch' || (q.op === 'text' && !this.text(q.storyId)))
        patch.patches.forEach((q, i) => {
          differs = this.write(p, q, touched) || differs
          if (follow && i < patch.patches.length - 1) p = applyFolioPatch(p, q)
        })
        return differs
      }
      case 'insert': {
        let differs = false
        for (const o of patch.objects) {
          touched.objects.add(o.id)
          const own = this.objects.get(o.id)
          if (!own) {
            putObject(this.objects, o)
            continue
          }
          own.delete(GONE)
          const was = (this.taken.get(o.id) as FolioObject | undefined) ?? this.object(o.id)?.value
          if (was && was !== o) updateRecord(own, objectChanges(was, o))
          const known = this.object(o.id)
          if (known && known.value !== was && !sameValue(known.value, was)) differs = true
          this.knownObjects.delete(o.id)
          if (differs) this.object(o.id)
        }
        return differs
      }
      case 'remove': {
        const take = (o: FolioObject) => {
          touched.objects.add(o.id)
          this.taken.set(o.id, o)
          this.objects.get(o.id)?.set(GONE, true)
          for (const child of childrenOf(state.tree, o.id)) take(child as FolioObject)
        }
        for (const o of patch.objects) take(state.tree.objects[o.id] ?? o)
        return false
      }
      case 'update':
        patch.after.forEach((o, i) => {
          touched.objects.add(o.id)
          const own = this.objects.get(o.id)
          if (own) updateRecord(own, objectChanges(patch.before[i], o))
          else putObject(this.objects, o)
        })
        return false
      case 'stories': {
        let differs = false
        for (const [id, to] of Object.entries(patch.after)) {
          touched.stories.add(id)
          const from = patch.before[id] ?? null
          const own = this.stories.get(id)
          if (!to) {
            if (from) this.taken.set(id, from)
            own?.set(GONE, true)
          } else if (!own) putStory(this.stories, to)
          else {
            const was = from ?? (this.taken.get(id) as FolioStory | undefined) ?? this.story(id)?.value ?? to
            if (!from) {
              own.delete(GONE)
              const known = this.story(id)
              if (known && !sameValue(known.value, was)) differs = true
              this.knownStories.delete(id)
              if (differs) this.story(id)
            }
            updateRecord(own, storyChanges(was, to))
            const text = this.text(id)
            if (text && was.content !== to.content && !sameValue(was.content, to.content)) replaceText(text, 0, was.content, to.content)
          }
        }
        return differs
      }
      case 'text': {
        touched.stories.add(patch.storyId)
        const text = this.text(patch.storyId)
        if (text) replaceText(text, patch.at, patch.before, patch.after)
        else {
          // a cell nobody made: it is made as it is once something is in it
          const p = applyFolioPatch(state, patch)
          const story = p.stories[patch.storyId]
          if (story) putStory(this.stories, story)
        }
        return false
      }
      case 'doc':
        for (const k of Object.keys(patch.after) as DocField[]) {
          touched.fields.add(k)
          const own = this.fields.get(k)
          if (own) updateRecord(own, docChanges(k, patch.before[k], patch.after[k]))
          else {
            const map: YMap = new Y.Map()
            this.fields.set(k, map)
            writeRecord(map, patch.after[k])
          }
        }
        return false
    }
  }

  /* ------------------------------ reading ------------------------------ */

  private object(id: string): Known<FolioObject> | null {
    const known = this.knownObjects.get(id)
    if (known) return known
    const own = this.objects.get(id)
    const record = own && readRecord(own)
    if (!own || !record || typeof record !== 'object') return null
    const made = { value: objectFrom(id, record as Record<string, unknown>), gone: own.get(GONE) === true }
    this.knownObjects.set(id, made)
    return made
  }

  private story(id: string): Known<FolioStory> | null {
    const known = this.knownStories.get(id)
    if (known) return known
    const own = this.stories.get(id)
    const record = own && readRecord(own)
    if (!own || !record || typeof record !== 'object') return null
    const text = this.text(id)
    const made = { value: wholeTable(storyFrom(id, record as Record<string, unknown>, text ? readText(text, this.words.get(id)) : normalizeRich([]))), gone: own.get(GONE) === true }
    this.words.delete(id)
    this.knownStories.set(id, made)
    return made
  }

  private readonly blank = new Map<string, FolioStory>()
  private empty(id: string): FolioStory {
    let s = this.blank.get(id)
    if (!s) this.blank.set(id, (s = { id, name: '', content: normalizeRich([]) }))
    return s
  }

  /** The publication as everybody has it. What is as it was in `known` is the same object. */
  project(known: FolioPayload): FolioPayload {
    let mended = false
    const all = new Map<string, Known<FolioObject>>()
    for (const id of this.objects.keys()) {
      const o = this.object(id)
      if (!o) continue
      // what was written says the same as what is shown: it is not another object
      const shown = known.tree.objects[id]
      if (shown && o.value !== shown && sameValue(o.value, shown)) o.value = shown
      all.set(id, o)
    }
    const live = new Set<string>()
    const back = (id: string | null) => {
      for (let at = id; at !== null && !live.has(at); ) {
        const o = all.get(at)
        if (!o) return
        if (o.gone) mended = true
        live.add(at)
        at = o.value.parentId
      }
    }
    for (const [id, o] of all) if (!o.gone) back(id)
    const pages = [...all.values()].map((o) => o.value).filter((o) => isPage(o) && o.parentId === null)
    if (pages.length && !pages.some((o) => live.has(o.id))) back(pages.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1))[0].id)
    const objects: FolioObject[] = []
    const versions = new Set<string>()
    for (const id of [...live].sort()) {
      const o = all.get(id)!.value
      const parent = o.parentId === null ? null : live.has(o.parentId) ? all.get(o.parentId)!.value : undefined
      const home = isMaster(o) ? parent === null : isPage(o) ? parent === null || isMaster(parent) : isPage(parent ?? undefined) || (parent === null && isFrame(o) && !!o.domain.anchor)
      // two people who both changed one item of a master on one page: one version of it
      const version = isFrame(o) && o.domain.override ? `${o.parentId} ${o.domain.override.itemId}` : null
      if (!home || (version && versions.has(version))) {
        mended = true
        continue
      }
      if (version) versions.add(version)
      objects.push(o)
    }
    let p: FolioPayload = { ...known, tree: this.treeOf(known.tree, objects) }
    const stories = this.storiesOf(objects, known.stories)
    mended ||= stories.mended
    p.stories = this.sameStories(known, stories.list) ? known.stories : stories.list
    for (const k of DOC_FIELDS) {
      if (!this.knownFields.has(k)) {
        const own = this.fields.get(k)
        this.knownFields.set(k, (own && readRecord(own)) ?? known[k])
      }
      Object.assign(p, { [k]: this.knownFields.get(k) })
    }
    if (p.tree !== known.tree || p.stories !== known.stories || this.mended) {
      for (const settle of [settleNotes, settleAnchors]) {
        if (settle === settleNotes ? !notesOf(p.stories).size : !anchoredFrames(p.tree).length) continue
        const patch = settle({ ...p, stories: {} }, p)
        if (!patch) continue
        mended = true
        p = applyFolioPatch(p, patch)
      }
    }
    this.mended = mended
    return p.tree === known.tree && p.stories === known.stories && DOC_FIELDS.every((k) => p[k] === known[k]) ? known : p
  }

  private treeOf(known: FolioTree, objects: readonly FolioObject[]): FolioTree {
    const count = Object.keys(known.objects).length
    const changed: FolioObject[] = []
    let moved = count !== objects.length
    for (const o of objects) {
      const was = known.objects[o.id]
      if (was === o) continue
      changed.push(o)
      if (!was || was.parentId !== o.parentId || was.order !== o.order) moved = true
    }
    if (moved) return treeFromObjects(objects) as FolioTree
    return changed.length ? (updateObjects(known, changed) as FolioTree) : known
  }

  private storiesOf(objects: readonly FolioObject[], known: FolioPayload['stories']): { list: Record<string, FolioStory>; mended: boolean } {
    this.order ??= [...this.stories.keys()].sort()
    const live = new Map<string, FolioStory>()
    let mended = false
    for (const id of this.order) {
      const shown = known[id]
      if (shown && !this.knownStories.has(id) && !this.words.has(id)) this.words.set(id, shown.content)
      const s = this.story(id)
      if (!s) continue
      if (shown && s.value !== shown && s.value.content === shown.content && sameValue(sharedStory(s.value), sharedStory(shown))) s.value = shown
      if (!s.gone) live.set(id, s.value)
    }
    // what is shown must be there, whoever took it out
    const extra: string[] = []
    const need = (id: string, make: boolean) => {
      if (live.has(id)) return
      const s = this.story(id)
      if (!s && !make) return
      mended = true
      live.set(id, s?.value ?? this.empty(id))
      extra.push(id)
      parts(live.get(id)!)
    }
    const parts = (s: FolioStory) => {
      if (s.table) for (const r of s.table.rows) for (const c of Object.values(r.cells)) need(c.storyId, true)
      for (const { field } of fieldsIn(s.content)) if (field.kind === 'footnote' || field.kind === 'endnote') need(field.id, false)
    }
    for (const o of objects) if (isFrame(o) && o.domain.text) need(o.domain.text.storyId, true)
    for (const id of this.order) {
      const s = live.get(id)
      if (s && !extra.includes(id)) parts(s)
    }
    return { list: Object.fromEntries(extra.length ? [...live].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : live), mended }
  }

  private sameStories(known: FolioPayload, list: Readonly<Record<string, FolioStory>>): boolean {
    const ids = Object.keys(list)
    return ids.length === Object.keys(known.stories).length && ids.every((id) => known.stories[id] === list[id])
  }
}

/** Two copies are the same publication when these are equal. */
export function fingerprint(p: FolioPayload): string {
  const plain = { objects: Object.fromEntries(byId(Object.values(p.tree.objects)).map((o) => [o.id, o])), stories: Object.fromEntries(byId(Object.values(p.stories)).map((s) => [s.id, s])), ...Object.fromEntries(DOC_FIELDS.map((k) => [k, p[k]])) }
  return JSON.stringify(plain, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
}

