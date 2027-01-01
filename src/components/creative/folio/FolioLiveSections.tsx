import { useEffect, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { findUsages, type UsageReport } from '@/lib/creative/interop/findUsages'
import { graphFromMetas, usageLookupFor } from '@/lib/creative/interop/projectGraph'
import type { SourceDescription } from '@/lib/creative/interop/renderContract'
import { creativeText } from '@/lib/creative/tools/terminology'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { embedLink, relinkToDocument, updateLinks, type FolioLink } from '@/lib/creative/modes/folio/editor/links'
import { describeDocument, documentPicture, originalOpened, placeableDocuments, type LiveChoice, type PlaceableDocument } from '@/lib/creative/modes/folio/editor/live'
import type { FrameImage } from '@/lib/creative/modes/folio/model/types'
import { Action, Note, Primary, Section, Select, Toggle } from './folioFields'
import { useFolioText } from './useFolioText'

/** Which part of a document is shown: a page of it, a saved state, a symbol; every layer, or some. */
function Part({ of, view, layers, disabled, onView, onLayers }: { of: SourceDescription; view: string | null; layers: readonly string[] | null; disabled: boolean; onView: (view: string | null) => void; onLayers: (layers: readonly string[] | null) => void }) {
  const l = useFolioText().live
  // a symbol is drawn by itself: the drawing's layers are not in it
  const layered = of.layers.length > 1 && of.views.find((v) => v.id === view)?.kind !== 'symbol'
  const shown = (id: string) => (layers ? layers.includes(id) : !of.layers.find((x) => x.id === id)?.hidden)
  return (
    <>
      {of.views.length > 0 && <Select label={l.show} disabled={disabled} value={view ?? ''} options={[{ value: '', label: l.whole }, ...of.views.map((v) => ({ value: v.id, label: `${l.kinds[v.kind]}: ${v.name}` }))]} onChange={(id) => onView(id || null)} />}
      {layered && (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[11px] text-muted">{l.layers}</legend>
          {of.layers.map((x) => (
            <Toggle
              key={x.id}
              label={x.hidden ? l.hidden(x.name) : x.name}
              on={shown(x.id)}
              // what is hidden in the original stays the original's to show
              disabled={disabled || x.hidden}
              onChange={(on) => {
                const next = of.layers.filter((o) => !o.hidden && (o.id === x.id ? on : shown(o.id))).map((o) => o.id)
                onLayers(next.length === of.layers.filter((o) => !o.hidden).length ? null : next)
              }}
            />
          ))}
        </fieldset>
      )}
    </>
  )
}

/** A document's description, read when it is chosen and again when it changes. */
function useDescription(choice: { kind: string; id: string; at: number } | null): SourceDescription | null | undefined {
  const [read, setRead] = useState<{ key: string; of: SourceDescription | null } | null>(null)
  const key = choice ? `${choice.kind}/${choice.id}@${choice.at}` : ''
  useEffect(() => {
    if (!choice) return
    let live = true
    void describeDocument(choice.kind, choice.id)
      .catch(() => null)
      .then((of) => live && setRead({ key, of }))
    return () => void (live = false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the choice
  }, [key])
  return read?.key === key ? read.of : undefined
}

function useDocuments(editor: FolioEditor): readonly PlaceableDocument[] | null {
  const [list, setList] = useState<readonly PlaceableDocument[] | null>(null)
  useEffect(() => {
    let live = true
    const read = () => void placeableDocuments(editor.projectId, editor.documentId).then((l) => live && setList(l), () => live && setList([]))
    read()
    const off = creativeDocuments.subscribe(read)
    return () => {
      live = false
      off()
    }
  }, [editor])
  return list
}

const kindName = (t: ReturnType<typeof useI18n>, kind: string) => {
  const owner = creativeModes.ownerOf(kind)
  return owner ? creativeText(t, owner.labelKey) : ''
}

/** Placing a document of the project live. */
export function PlaceLive({ editor, disabled, put }: { editor: FolioEditor; disabled: boolean; put: (read: () => Promise<FrameImage[]>) => Promise<void> }) {
  const t = useI18n()
  const l = useFolioText().live
  const list = useDocuments(editor)
  const [id, setId] = useState('')
  const [picked, setView] = useState<string | null>()
  const [layers, setLayers] = useState<readonly string[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const doc = list?.find((d) => d.id === id)
  const of = useDescription(doc ? { kind: doc.kind, id: doc.id, at: doc.modifiedAt } : null)
  // a drawing with artboards is usually wanted an artboard at a time
  const view = picked === undefined ? (of?.views.find((v) => v.kind === 'page')?.id ?? null) : picked
  return (
    <Section title={l.title}>
      {list && !list.length ? (
        <Note>{l.none}</Note>
      ) : (
        <Select
          label={l.document}
          disabled={disabled || !list}
          value={id}
          options={[{ value: '', label: l.choose }, ...(list ?? []).map((d) => ({ value: d.id, label: `${d.title} · ${kindName(t, d.kind)}` }))]}
          onChange={(next) => {
            setId(next)
            setView(undefined)
            setLayers(null)
            setFailed(null)
          }}
        />
      )}
      {doc && of === undefined && <Note>{l.reading}</Note>}
      {doc && of === null && <Note>{l.failures.missing}</Note>}
      {doc && of && (
        <>
          <Part of={of} view={view} layers={layers} disabled={disabled} onView={setView} onLayers={setLayers} />
          <Note>{l.note}</Note>
          <Primary
            label={l.place}
            disabled={disabled}
            onClick={() =>
              void put(async () => {
                setFailed(null)
                const made = await documentPicture({ documentId: doc.id, documentKind: doc.kind, view, layers })
                if ('image' in made) return [made.image]
                setFailed(l.failures[made.failed])
                return []
              })
            }
          />
        </>
      )}
      {failed && (
        <p role="status" className="text-[11px]">
          {failed}
        </p>
      )}
    </Section>
  )
}

/** A live document chosen in Links: what it is, and everything that can be done with it. */
export function LiveFacts({ editor, link, readOnly, onGoTo }: { editor: FolioEditor; link: FolioLink; readOnly: boolean; onGoTo: () => void }) {
  const t = useI18n()
  const text = useFolioText()
  const l = text.live
  const source = link.document!
  const list = useDocuments(editor)
  const open = useStore((s) => s.openCreativeDocument)
  const [part, setPart] = useState<{ view: string | null; layers: readonly string[] | null } | null>(null)
  const [uses, setUses] = useState<UsageReport | null>(null)
  const [busy, setBusy] = useState(false)
  const { status } = link.row
  const here = status === 'current' || status === 'stale'
  const of = useDescription(here ? { kind: source.documentKind, id: source.documentId, at: list?.find((d) => d.id === source.documentId)?.modifiedAt ?? 0 } : null)
  const owner = creativeModes.ownerOf(source.documentKind)
  const own = !readOnly && !busy && link.pictures.some((q) => q.own)
  const at = part ?? { view: source.view, layers: source.layers }
  const run = async (what: () => Promise<unknown> | unknown) => {
    setBusy(true)
    try {
      await what()
      setPart(null)
    } finally {
      setBusy(false)
    }
  }
  const relink = (choice: LiveChoice) => void run(() => relinkToDocument(editor, link, choice))
  return (
    <Section title={link.row.name ?? t.creative.link.forbidden}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px]">
        <dt className="text-muted">{l.from}</dt>
        <dd className="text-right">{`${kindName(t, source.documentKind)} · ${l.live}`}</dd>
        <dt className="text-muted">{l.part}</dt>
        <dd className="text-right">{l.partOf(source.viewName || l.whole, source.layers?.length ?? null)}</dd>
        <dt className="text-muted">{text.pictures.effective}</dt>
        <dd className="text-right tabular-nums">{Number.isFinite(link.ppi) ? text.pictures.ppi(Math.round(link.ppi), null) : l.vector}</dd>
        {source.spots.length > 0 && (
          <>
            <dt className="text-muted">{l.spots}</dt>
            <dd className="text-right">{source.spots.join(', ')}</dd>
          </>
        )}
        <dt className="text-muted">{text.pictures.where}</dt>
        <dd className="text-right">{[...new Set(link.pictures.map((q) => q.page))].join(', ')}</dd>
      </dl>
      {status === 'missing' && <Note>{l.notHere}</Note>}
      {status === 'forbidden' && <Note>{l.notYours}</Note>}
      {status === 'stale' && <Note>{l.changed}</Note>}
      <div className="flex flex-col items-start">
        <Action icon="folio.position" label={text.pictures.goTo} onClick={onGoTo} />
        {status === 'stale' && <Action icon="folio.reset" label={l.update} disabled={!own} onClick={() => void run(() => updateLinks(editor, [link]))} />}
        {here && owner && (
          <Action
            icon={`mode.${owner.id}`}
            label={text.pictures.editOriginal(creativeText(t, owner.labelKey))}
            onClick={() => {
              if (editor.documentId) originalOpened(editor.documentId, source.documentId)
              open(owner.id, source.documentId)
            }}
          />
        )}
        <Action
          icon="ui.links"
          label={l.usages}
          onClick={() => void creativeDocuments.listProject(editor.projectId).then((metas) => setUses(findUsages(graphFromMetas(metas).graph, source.documentId, usageLookupFor(metas))))}
        />
        <Action label={text.pictures.embed} disabled={!own} onClick={() => void run(() => embedLink(editor, link))} />
      </div>
      <Note>{l.embedNote}</Note>
      {uses && (
        <ul role="status" className="text-[11px]">
          {[...new Set(uses.rows.map((r) => r.documentTitle ?? t.creative.link.forbidden))].map((title) => (
            <li key={title} className="truncate">
              {title}
            </li>
          ))}
        </ul>
      )}
      {own && of && (of.views.length > 0 || of.layers.length > 1) && (
        <Section title={l.another}>
          <Part of={of} view={at.view} layers={at.layers} disabled={!own} onView={(view) => setPart({ ...at, view })} onLayers={(layers) => setPart({ ...at, layers })} />
          <Action label={l.apply} disabled={!part} onClick={() => relink({ documentId: source.documentId, documentKind: source.documentKind, ...at })} />
        </Section>
      )}
      {own && list && list.some((d) => d.id !== source.documentId) && (
        <Select
          label={l.relink}
          value=""
          options={[{ value: '', label: l.choose }, ...list.filter((d) => d.id !== source.documentId).map((d) => ({ value: d.id, label: `${d.title} · ${kindName(t, d.kind)}` }))]}
          onChange={(id) => {
            const d = list.find((x) => x.id === id)
            if (d) relink({ documentId: d.id, documentKind: d.kind })
          }}
        />
      )}
    </Section>
  )
}
