import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { startBookPdf } from '@/lib/creative/modes/folio/editor/pdf'
import { bookOf, bookRows, bookSources, loadBooks, numberBook, saveBook, syncBook, updateAll, type BookResult, type BookRow, type FolioBook } from '@/lib/creative/modes/folio/editor/book'
import { find, MOST_FOUND, replaceAll, replaceOne } from '@/lib/creative/modes/folio/editor/find'
import { generate, generatedStories, setGenerated } from '@/lib/creative/modes/folio/editor/generate'
import { addMark, goToField, goToText, readingOrder, removeField, selectedWords } from '@/lib/creative/modes/folio/editor/long'
import { fieldsIn } from '@/lib/creative/modes/folio/model/long'
import type { Generated, GeneratedKind } from '@/lib/creative/modes/folio/model/longTypes'
import { FOLIO_DOCUMENT_KIND, FOLIO_MODE_ID } from '@/lib/creative/modes/folio/model/types'
import { plainText } from '@/lib/creative/services/richText'
import { Action, Note, Pair, Panel, Primary, Section, Select, Toggle, Words } from './folioFields'
import { List, Row, useParagraphStyles, type PanelProps } from './FolioLongPanels'
import { useFolio, useFolioText } from './useFolioText'

/** What is made of a whole publication, or of several (29.11): contents, index, the book, and its words looked through. */

type Of<K extends GeneratedKind> = Extract<Generated, { kind: K }>

/** The text of a kind there is already, or how a new one would be made; and how to change and make it. */
function useGenerated<K extends GeneratedKind>(editor: FolioEditor, kind: K, fresh: () => Of<K>) {
  const story = generatedStories(editor.payload!).find((s) => s.generated!.kind === kind)
  const [draft, setDraft] = useState(fresh)
  const now = (story?.generated as Of<K> | undefined) ?? draft
  return {
    story,
    now,
    set: (change: Partial<Of<K>>) => (story ? void setGenerated(editor, story.id, { ...now, ...change }) : setDraft({ ...now, ...change })),
    make: () => void generate(editor, now, editor.phrases, (g) => bookSources(editor, g)),
    old: !!story && editor.outdated.has(story.id),
  }
}

function State({ editor, made, readOnly, onMake, make }: { editor: FolioEditor; made: { storyId: string; old: boolean; book: boolean } | null; readOnly: boolean; onMake: () => void; make: string }) {
  const w = useFolioText().long
  if (!made) return <Primary label={make} disabled={readOnly || editor.scope.kind === 'master'} onClick={onMake} />
  return (
    <>
      <p role="status" className="font-medium">
        {made.old ? w.outdated : made.book ? w.bookNote : w.current}
      </p>
      <div className="flex flex-wrap gap-1">
        <Primary label={w.update} disabled={readOnly} onClick={onMake} />
        <Action label={w.goTo} onClick={() => void goToText(editor, made.storyId, 0)} />
      </div>
    </>
  )
}

export function FolioContentsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().long
  const c = w.contents
  const { paragraph } = editor.payload!.styles
  const plain = useParagraphStyles(editor, c.ownLook)
  const g = useGenerated(editor, 'toc', () => ({ kind: 'toc', title: c.title, levels: headingStyles(editor).map((from) => ({ from, into: null })), pages: true, bookmarks: true, book: false, made: '' }))
  const { now } = g
  const level = (i: number, change: Partial<(typeof now.levels)[number]>) => g.set({ levels: now.levels.map((l, k) => (k === i ? { ...l, ...change } : l)) })
  const free = paragraph.find((s) => !now.levels.some((l) => l.from === s.id))
  return (
    <Panel>
      <Words label={w.title} disabled={readOnly} value={now.title} onCommit={(title) => g.set({ title })} />
      <Section title={c.levels}>
        {!paragraph.length && <Note>{c.noStyles}</Note>}
        {now.levels.map((l, i) => (
          <div key={i} className="flex items-end gap-1">
            <div className="min-w-0 flex-1">
              <Pair>
                <Select label={c.level(i + 1)} disabled={readOnly} value={l.from} options={plain.slice(1)} onChange={(from) => level(i, { from })} />
                <Select label={c.look} disabled={readOnly} value={l.into ?? ''} options={plain} onChange={(into) => level(i, { into: into || null })} />
              </Pair>
            </div>
            <Action icon="folio.delete" hideLabel label={`${w.remove}: ${c.level(i + 1)}`} disabled={readOnly} onClick={() => g.set({ levels: now.levels.filter((_, k) => k !== i) })} />
          </div>
        ))}
        <Action label={c.addLevel} disabled={readOnly || !free || now.levels.length > 5} onClick={() => free && g.set({ levels: [...now.levels, { from: free.id, into: null }] })} />
      </Section>
      <Toggle label={c.pages} disabled={readOnly} on={now.pages} onChange={(pages) => g.set({ pages })} />
      <Toggle label={c.bookmarks} disabled={readOnly} on={now.bookmarks} onChange={(bookmarks) => g.set({ bookmarks })} />
      <Toggle label={w.bookScope} disabled={readOnly} on={now.book} onChange={(book) => g.set({ book })} />
      <State editor={editor} readOnly={readOnly} make={c.make} onMake={g.make} made={g.story ? { storyId: g.story.id, old: g.old, book: now.book } : null} />
    </Panel>
  )
}

/** The styles the headings of a publication are likely in: the largest two. */
function headingStyles(editor: FolioEditor): string[] {
  return [...editor.payload!.styles.paragraph]
    .filter((s) => (s.character.size ?? 0) > 12)
    .sort((a, b) => b.character.size! - a.character.size!)
    .slice(0, 2)
    .map((s) => s.id)
}

export function FolioIndexPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().long
  const x = w.index
  const g = useGenerated(editor, 'index', () => ({ kind: 'index', title: x.title, letters: true, book: false, made: '' }))
  const ends = useGenerated(editor, 'endnotes', () => ({ kind: 'endnotes', title: w.notes.title, made: '' }))
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState<string | null>(null)
  const [sub, setSub] = useState('')
  const [see, setSee] = useState('')
  const p = editor.payload!
  const words = term ?? selectedWords(editor)
  const entries = readingOrder(editor).flatMap((storyId) =>
    fieldsIn(p.stories[storyId].content).flatMap(({ field, at }) => {
      const m = field.kind === 'mark' ? p.long.marks[field.id] : undefined
      const page = m && editor.layout.pageOf(storyId, at)
      return m ? [{ id: field.id, says: [m.term, m.sub].filter(Boolean).join(' › '), see: m.see, page: page && page !== 'unknown' ? page.label : '' }] : []
    }),
  )
  const shown = entries.filter((e) => e.says.toLowerCase().includes(search.toLowerCase())).sort((a, b) => a.says.localeCompare(b.says))
  return (
    <Panel>
      <Section title={x.mark}>
        <Words label={x.term} disabled={readOnly} value={words} onCommit={setTerm} />
        <Pair>
          <Words label={x.sub} disabled={readOnly} value={sub} onCommit={setSub} />
          <Words label={x.see} disabled={readOnly} value={see} onCommit={setSee} />
        </Pair>
        <Primary
          label={x.mark}
          disabled={readOnly || !words || !editor.textEdit}
          onClick={() => {
            if (!addMark(editor, { term: words, sub, see })) return
            setTerm(null)
            setSub('')
            setSee('')
          }}
        />
      </Section>
      <Section title={x.entries}>
        {entries.length ? <Words label={x.search} value={search} onCommit={setSearch} /> : <Note>{x.empty}</Note>}
        <List>
          {shown.map((e) => (
            <Row key={e.id} label={e.says} detail={e.see ? `${w.see} ${e.see}` : undefined} side={e.page} onClick={() => void goToField(editor, 'mark', e.id)}>
              <Action icon="folio.delete" hideLabel label={`${w.remove}: ${e.says}`} disabled={readOnly} onClick={() => void removeField(editor, 'mark', e.id, editor.text.indexMark)} />
            </Row>
          ))}
        </List>
      </Section>
      <Section title={x.title}>
        <Words label={w.title} disabled={readOnly} value={g.now.title} onCommit={(title) => g.set({ title })} />
        <Toggle label={x.letters} disabled={readOnly} on={g.now.letters} onChange={(letters) => g.set({ letters })} />
        <Toggle label={w.bookScope} disabled={readOnly} on={g.now.book} onChange={(book) => g.set({ book })} />
        <State editor={editor} readOnly={readOnly || (!entries.length && !g.story && !g.now.book)} make={x.make} onMake={g.make} made={g.story ? { storyId: g.story.id, old: g.old, book: g.now.book } : null} />
      </Section>
      <Section title={w.notes.end}>
        <Words label={w.title} disabled={readOnly} value={ends.now.title} onCommit={(title) => ends.set({ title })} />
        <State editor={editor} readOnly={readOnly} make={w.notes.make} onMake={ends.make} made={ends.story ? { storyId: ends.story.id, old: ends.old, book: false } : null} />
      </Section>
    </Panel>
  )
}

/* ------------------------------ the book ------------------------------ */

export function FolioBookPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const w = text.long
  const b = w.book
  const [state, setState] = useState<{ books: FolioBook[]; rows: BookRow[]; others: { id: string; title: string }[] } | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const pages = editor.layout.pages.pages.length
  const { startNumber } = editor.payload!.setup
  const book = state?.books.find((x) => x.id === chosen) ?? (state && bookOf(editor, state.books)) ?? state?.books[0] ?? null
  const bookId = book?.id
  const last = useRef(0)
  const read = useCallback(async () => {
    const turn = ++last.current
    const books = await loadBooks(editor.documents, editor.projectId)
    const on = books.find((x) => x.id === bookId) ?? bookOf(editor, books) ?? books[0]
    const rows = on ? await bookRows(editor, on) : []
    const others = (await editor.documents.listProject(editor.projectId)).filter((m) => m.kind === FOLIO_DOCUMENT_KIND && !on?.documents.includes(m.id)).map((m) => ({ id: m.id, title: m.title }))
    if (turn === last.current) setState({ books, rows, others })
  }, [editor, bookId])
  useEffect(() => {
    void read()
    let timer: ReturnType<typeof setTimeout> | undefined
    // saving writes one document at a time: read once, when they have all been
    const off = editor.documents.subscribe(() => {
      clearTimeout(timer)
      timer = setTimeout(() => void read(), 300)
    })
    return () => {
      last.current++
      clearTimeout(timer)
      off()
    }
  }, [editor, read, pages, startNumber])
  if (!state) return <Panel>{null}</Panel>
  const save = async (next: FolioBook) => {
    await saveBook(editor.documents, editor.projectId, next)
    await read()
  }
  const run = (work: (b: FolioBook) => Promise<BookResult>) => async () => {
    if (!book) return
    setBusy(true)
    const { changed, failed } = await work(book)
    const names = failed.map((id) => state.rows.find((r) => r.id === id)?.title || b.gone)
    setSaid([b.changed(changed), names.length ? b.failed(names.join(', ')) : ''].filter(Boolean).join(' '))
    setBusy(false)
    await read()
  }
  const make = async () => {
    if (!editor.documentId) return
    const made = await saveBook(editor.documents, editor.projectId, { title: editor.title, documents: [editor.documentId], source: editor.documentId, continuous: true })
    setChosen(made.id)
    await read()
  }
  if (!book) {
    return (
      <Panel>
        <Note>{b.nothing}</Note>
        <Primary label={b.make} disabled={readOnly || !editor.documentId} onClick={() => void make()} />
      </Panel>
    )
  }
  const move = (i: number, by: number) => {
    const documents = [...book.documents]
    documents.splice(i + by, 0, ...documents.splice(i, 1))
    void save({ ...book, documents })
  }
  const known = state.rows.filter((r) => r.pages)
  const broken = book.continuous && known.some((r, i) => i > 0 && r.pages!.from !== known[i - 1].pages!.to + 1)
  const off = readOnly || busy
  return (
    <Panel>
      {state.books.length > 1 && <Select label={b.choose} value={book.id} options={state.books.map((x) => ({ value: x.id, label: x.title }))} onChange={setChosen} />}
      <Words label={b.name} disabled={off} value={book.title} onCommit={(title) => title.trim() && void save({ ...book, title: title.trim() })} />
      <Section title={b.documents}>
        <Note>{b.counted(book.documents.length)}</Note>
        <List>
          {state.rows.map((r, i) => (
            <Row
              key={r.id}
              label={r.title || b.gone}
              detail={r.id === book.source ? b.isSource : undefined}
              side={r.pages ? (r.pages.count === 1 ? r.pages.first : `${r.pages.first}–${r.pages.last}`) : null}
              current={r.id === editor.documentId}
              onClick={r.pages && r.id !== editor.documentId ? () => useStore.getState().openCreativeDocument(FOLIO_MODE_ID, r.id, 'layout') : undefined}
            >
              <Action icon="folio.up" hideLabel label={`${b.up}: ${r.title}`} disabled={off || i === 0} onClick={() => move(i, -1)} />
              <Action icon="folio.down" hideLabel label={`${b.down}: ${r.title}`} disabled={off || i === state.rows.length - 1} onClick={() => move(i, 1)} />
              <Action icon="folio.delete" hideLabel label={`${w.remove}: ${r.title}`} disabled={off} onClick={() => void save({ ...book, documents: book.documents.filter((id) => id !== r.id) })} />
            </Row>
          ))}
        </List>
        {state.others.length > 0 && <Select label={b.add} disabled={off} value={''} options={[{ value: '', label: '—' }, ...state.others.map((o) => ({ value: o.id, label: o.title }))]} onChange={(id) => id && void save({ ...book, documents: [...book.documents, id] })} />}
      </Section>
      <Section title={b.source}>
        <Select label={b.source} disabled={off} value={book.source} options={state.rows.filter((r) => r.title).map((r) => ({ value: r.id, label: r.title }))} onChange={(source) => void save({ ...book, source })} />
        <Action label={b.sync} disabled={off || book.documents.length < 2} onClick={() => void run((x) => syncBook(editor, x))()} />
      </Section>
      <Section title={b.continuous}>
        <Toggle label={b.continuous} disabled={off} on={book.continuous} onChange={(continuous) => void save({ ...book, continuous })} />
        {broken && <Note>{b.stale}</Note>}
        <Action label={b.number} disabled={off || !book.continuous} onClick={() => void run((x) => numberBook(editor, x))()} />
      </Section>
      <p role="status">{said}</p>
      <Note>{b.alone}</Note>
      <Action
        icon="folio.panel.pdf"
        label={text.pdf.book.make}
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void startBookPdf(editor, book)
            .catch(() => null)
            .then((job) => (setSaid(job ? text.pdf.book.started : text.pdf.book.failed), setBusy(false)))
        }}
      />
      <Primary label={w.updateAll} disabled={off} onClick={() => void updateAll(editor)} />
    </Panel>
  )
}

/* ------------------------------ the story, and what is looked for ------------------------------ */

export function FolioFindPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const w = useFolioText().long
  const f = w.find
  const [text, setText] = useState('')
  const [by, setBy] = useState('')
  const [options, setOptions] = useState({ matchCase: false, wholeWord: false, overset: true })
  const [at, setAt] = useState(0)
  const ask = { text, ...options }
  const found = find(editor, ask)
  const on = found[Math.min(at, found.length - 1)]
  const storyId = editor.textEdit?.storyId ?? editor.selection()[0]?.frame.domain.text?.storyId
  return (
    <Panel>
      <Words label={f.find} value={text} onCommit={(v) => (setText(v), setAt(0))} />
      <Words label={f.by} value={by} disabled={readOnly} onCommit={setBy} />
      <Toggle label={f.matchCase} on={options.matchCase} onChange={(matchCase) => setOptions({ ...options, matchCase })} />
      <Toggle label={f.wholeWord} on={options.wholeWord} onChange={(wholeWord) => setOptions({ ...options, wholeWord })} />
      <Toggle label={f.overset} on={options.overset} onChange={(overset) => setOptions({ ...options, overset })} />
      {text && (
        <Section title={f.results}>
          <p role="status">{f.found(found.length, found.length >= MOST_FOUND)}</p>
          <List>
            {found.map((x, i) => (
              <Row
                key={`${x.storyId}:${x.from}`}
                label={`${x.before}${x.match}${x.after}`}
                side={x.page ?? w.noRoom}
                current={x === on}
                onClick={() => {
                  setAt(i)
                  goToText(editor, x.storyId, x.from, x.to)
                }}
              />
            ))}
          </List>
          <div className="flex flex-wrap gap-1">
            <Action label={f.replace} disabled={readOnly || !on} onClick={() => on && void replaceOne(editor, on, by)} />
            <Action label={f.replaceAll} disabled={readOnly || !found.length} onClick={() => void replaceAll(editor, ask, by)} />
          </div>
        </Section>
      )}
      <Section title={f.story}>{storyId ? <StoryParts editor={editor} storyId={storyId} /> : <Note>{f.needText}</Note>}</Section>
    </Panel>
  )
}

/** The words each frame of a story begins with, and how much of it has no room. */
function StoryParts({ editor, storyId }: { editor: FolioEditor; storyId: string }) {
  const w = useFolioText().long
  const story = editor.payload?.stories[storyId]
  const flow = editor.layout.flowAround(storyId, 0)
  if (!story || !flow || story.table) return <Note>{w.find.needText}</Note>
  const all = plainText(flow.said.content)
  const over = flow.flow.overflowAt >= 0 ? all.length - flow.flow.overflowAt : 0
  const say = (from: number) => all.slice(from, from + 90).replace(/[\s\uFFFC\p{Co}]+/gu, ' ').trim()
  return (
    <List>
      {flow.flow.columns.slice(0, 200).flatMap((c, i) => {
        const [first] = c.lines
        if (!first) return []
        const from = c.base + first.start
        const page = editor.layout.pages.byId.get(c.region.page)
        return [<Row key={i} label={say(from)} side={page?.label} onClick={() => void goToText(editor, storyId, flow.said.story(from))} />]
      })}
      {over > 1 && <Row label={say(flow.flow.overflowAt)} detail={w.find.characters(over - 1)} warn side={w.noRoom} onClick={() => void goToText(editor, storyId, flow.said.story(flow.flow.overflowAt))} />}
    </List>
  )
}
