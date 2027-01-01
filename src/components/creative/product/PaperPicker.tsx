import { useMemo, useRef, useState } from 'react'
import { productType } from '@/lib/product3d/catalogue'
import { withPaper } from '@/lib/product3d/model'
import { caliperOf, choosePaper, findPapers, PAPER_GROUPS, paperName, paperRange, shadeOf, type PaperChoice, type PaperGroup } from '@/lib/product3d/papers'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { SelectField, ToggleRow } from '../forge/forgeControls'
import { Dialog } from './dialogs'
import { FOCUS, PRIMARY, QUIET } from './kit'
import type { ProductPort } from './port'
import { useProductWords } from './words'

type Of = 'paper' | 'insidePaper'

/** The papers a product is printed on, and how the print is shown on them (28.18). */
export function PaperFields({ port }: { port: ProductPort }) {
  const w = useProductWords()
  const [choosing, setChoosing] = useState<Of | null>(null)
  const { doc } = port
  const book = productType(doc.type).form === 'book'
  const on: PaperChoice | null = doc.paper ?? doc.insidePaper
  const field = (of: Of, label: string) => {
    const paper = doc[of]
    const color = shadeOf(paper)?.color
    return (
      <div className="flex flex-col gap-1">
        <span className="text-[10px] leading-[14px] font-medium text-muted">{label}</span>
        <button type="button" onClick={() => setChoosing(of)} title={paper ? paperName(paper) : w.papers.choose} className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-left text-[12px] text-ink hover:border-muted ${FOCUS}`}>
          <span aria-hidden className={`h-5 w-5 flex-none rounded border border-bord ${color ? '' : 'border-dashed'}`} style={{ background: color }} />
          <span className="min-w-0 flex-1 truncate">{paper ? paperName(paper) : w.papers.choose}</span>
        </button>
      </div>
    )
  }
  return (
    <>
      {field('paper', book ? w.papers.cover : w.papers.support)}
      {book && field('insidePaper', w.papers.inside)}
      {on && (
        <>
          <ToggleRow label={w.papers.simulate} on={doc.simulate} onChange={(simulate) => port.edit((d) => ({ ...d, simulate }))} />
          {doc.simulate && <ToggleRow label={w.papers.underprint} on={doc.underprint} onChange={(underprint) => port.edit((d) => ({ ...d, underprint }))} />}
          <p className="text-[10px] leading-snug text-muted">{w.papers.note}</p>
        </>
      )}
      {choosing && (
        <PaperDialog
          title={choosing === 'insidePaper' ? w.papers.inside : book ? w.papers.cover : w.papers.support}
          now={doc[choosing]}
          onClose={() => setChoosing(null)}
          onChoose={(paper) => {
            port.edit((d) => withPaper(d, choosing, paper))
            setChoosing(null)
          }}
        />
      )}
    </>
  )
}

function PaperDialog({ title, now, onChoose, onClose }: { title: string; now: PaperChoice | null; onChoose: (paper: PaperChoice | null) => void; onClose: () => void }) {
  const w = useProductWords()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<PaperGroup | null>(null)
  const [chosen, setChosen] = useState(now)
  const search = useRef<HTMLInputElement>(null)
  const found = useMemo(() => findPapers(query, group), [query, group])
  const shade = shadeOf(chosen)
  const tab = (id: PaperGroup | null, label: string) => (
    <button key={id ?? 'all'} type="button" aria-pressed={group === id} onClick={() => setGroup(id)} className={`h-7 cursor-pointer rounded-md border px-2.5 text-[12px] font-medium hover:bg-panel2 ${group === id ? 'border-accent bg-panel2 text-ink' : 'border-transparent text-muted hover:text-ink'} ${FOCUS}`}>
      {label}
    </button>
  )
  return (
    <Dialog title={title} onClose={onClose} width="760px" initial={search}>
      <div className="flex flex-none flex-col gap-2 px-5 pb-3">
        <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={w.papers.search} aria-label={w.papers.search} className="field h-9 w-full rounded-md px-3 text-[13px]" />
        <div role="group" aria-label={w.papers.groupsLabel} className="flex flex-wrap gap-1">
          {tab(null, w.papers.all)}
          {PAPER_GROUPS.map((g) => tab(g, w.papers.groups[g]))}
        </div>
      </div>
      <ul className="min-h-[240px] flex-1 overflow-y-auto border-y border-bord px-5">
        {found.map(({ range, shades }) => (
          <li key={range.id} className="flex flex-col gap-2 border-b border-bord py-3 last:border-0">
            <p className="flex items-baseline gap-2">
              <span className="text-[13px] font-medium text-ink">{range.name}</span>
              <span className="text-[11px] text-muted">{w.papers.about(w.papers.grains[range.grain], range.weights[0], range.weights[range.weights.length - 1])}</span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {shades.map((s) => {
                const on = chosen?.range === range.id && chosen.shade === s.name
                return (
                  <button key={s.name} type="button" aria-pressed={on} title={`${range.name} ${s.name}`} onClick={() => setChosen(choosePaper(range.id, s.name, chosen?.grams))} onDoubleClick={() => onChoose(choosePaper(range.id, s.name, chosen?.grams))} className={`flex cursor-pointer items-center gap-1.5 rounded-md border py-1 pr-2 pl-1 text-[11px] text-ink hover:bg-panel2 ${on ? 'border-accent bg-panel2' : 'border-bord'} ${FOCUS}`}>
                    <span aria-hidden className="h-6 w-6 rounded-sm border border-black/15" style={{ background: s.color }} />
                    {s.name}
                  </button>
                )
              })}
            </div>
          </li>
        ))}
        {!found.length && <li className="py-10 text-center text-[12px] text-muted">{w.papers.none}</li>}
      </ul>
      <footer className="flex flex-none items-end gap-3 px-5 py-3">
        {chosen && shade ? (
          <>
            <span aria-hidden className="h-12 w-12 flex-none rounded-md border border-bord" style={{ background: shade.color }} />
            <div className="min-w-0 flex-1 self-center">
              <p className="truncate text-[12px] font-medium text-ink">{`${paperRange(chosen.range)?.name} ${chosen.shade}`}</p>
              <p className="text-[11px] text-muted">{w.papers.caliper(caliperOf(chosen), !!paperRange(chosen.range)?.stated)}</p>
            </div>
            <div className="w-32 flex-none">
              <SelectField label={w.papers.weight} value={String(chosen.grams)} options={shade.weights.map((g) => ({ value: String(g), label: `${g} g/m²` }))} onChange={(g) => setChosen({ ...chosen, grams: Number(g) })} />
            </div>
          </>
        ) : (
          <p className="flex-1 self-center text-[11px] text-muted">{w.papers.source}</p>
        )}
        {now && (
          <button type="button" onClick={() => onChoose(null)} className={QUIET}>
            {w.papers.clear}
          </button>
        )}
        <button type="button" disabled={!chosen} onClick={() => onChoose(chosen)} className={PRIMARY}>
          <CreativeIcon id="product.ok" size={14} className="text-accent" />
          {w.papers.use}
        </button>
      </footer>
    </Dialog>
  )
}
