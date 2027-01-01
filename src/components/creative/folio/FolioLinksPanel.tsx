import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { creativeText } from '@/lib/creative/tools/terminology'
import { originLine } from '@/lib/creative/interop/pictureOrigin'
import { creativeAssets } from '@/lib/creative/services/assets'
import { creativeImages, ImageError } from '@/lib/creative/services/images'
import { IMAGE_TYPES } from '@/lib/creative/services/images'
import { onPanelRequest, recentPanelRequest } from '@/lib/creative/shell/panelRequests'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { embedLink, goToPicture, linkEmbedded, relinkFile, relinkFolder, relinkTo, updateLinks, type FolioLink } from '@/lib/creative/modes/folio/editor/links'
import { setSetup } from '@/lib/creative/modes/folio/editor/pages'
import { fileBytes } from '../paint/fileBytes'
import { LinksPanel } from '../CreativePanels'
import { LiveFacts } from './FolioLiveSections'
import { Action, Note, Num, Panel, Section, Select } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

const readFile = async (file: File) => ({ bytes: new Uint8Array(await fileBytes(file)), name: file.name, type: file.type })

/** The pages a file is on, each once. */
export const pagesOfLink = (k: FolioLink) => [...new Set(k.pictures.map((q) => q.page))].join(', ')

/**
 * The files of a publication (29.8): the suite's own list of links, with what a
 * layout needs to know of each — where it is, how finely it prints, in which
 * colours — and what can be done about the one chosen.
 */
export function FolioLinksPanel({ editor, readOnly }: { editor: FolioEditor; readOnly: boolean }) {
  useFolio(editor)
  const t = useI18n()
  const l = useFolioText().pictures
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(() => recentPanelRequest('core.links')?.reveal ?? null)
  const [said, setSaid] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  useEffect(() => onPanelRequest((r) => void (r.panelId === 'core.links' && r.reveal && setChosen(r.reveal))), [])
  // what is chosen on the page is what is looked at here
  const [only] = editor.selected.size === 1 ? editor.selected : []
  const files = editor.files()
  const under = only ? files.find((k) => k.pictures.some((q) => q.frameId === only)) : undefined
  const at = under ?? files.find((k) => k.row.reference.id === chosen)
  const min = editor.payload!.setup.minPpi
  if (!files.length) return <Note>{l.none}</Note>
  const words = query.trim().toLowerCase()
  const shown = words ? files.filter((k) => (k.row.name ?? '').toLowerCase().includes(words)) : files
  const byRow = new Map(files.map((k) => [k.row, k]))
  const stale = files.filter((k) => k.row.status === 'stale')
  const missing = files.filter((k) => k.row.status === 'missing')
  return (
    <Panel>
      <input type="search" className="field h-7 rounded-md px-2 text-[12px]" aria-label={l.search} placeholder={l.search} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      <LinksPanel
        rows={shown.map((k) => k.row)}
        empty={l.none}
        chosen={at?.row.reference.id ?? null}
        onChoose={(row) => {
          setChosen(row.reference.id)
          setSaid(null)
          const k = byRow.get(row)
          if (k) goToPicture(editor, k.pictures[0])
        }}
        detail={(row) => {
          const k = byRow.get(row)!
          return [l.onPages(pagesOfLink(k)), ...(Math.round(k.ppi) < min ? [l.below(min)] : [])].join(' · ')
        }}
      />
      {said && (
        <p role="status" className="text-[11px] text-ink">
          {said}
        </p>
      )}
      {!readOnly && (stale.length > 0 || missing.length > 0) && (
        <div className="flex flex-wrap gap-1">
          {stale.length > 0 && <Action icon="folio.reset" label={l.updateAll(stale.length)} onClick={() => void updateLinks(editor, stale)} />}
          {missing.length > 0 && <Action icon="folio.content.image" label={l.relinkFolder} onClick={() => folder.current?.click()} />}
        </div>
      )}
      {at?.document && <LiveFacts key={at.pictures[0].frameId} editor={editor} link={at} readOnly={readOnly} onGoTo={() => goToPicture(editor, next(editor, at))} />}
      {at && !at.document && <FileFacts key={at.row.reference.id} editor={editor} link={at} readOnly={readOnly} onRelink={() => file.current?.click()} />}
      <Num label={l.minPpi} suffix="ppi" min={1} max={2400} disabled={readOnly} value={min} onCommit={(v) => void setSetup(editor, { minPpi: Math.round(v) }, editor.text.documentSetup)} />
      <input
        ref={file}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="hidden"
        aria-label={l.relinkFile}
        tabIndex={-1}
        onChange={async (e) => {
          const [f] = e.currentTarget.files ?? []
          e.currentTarget.value = ''
          if (!f || !at) return
          try {
            if (await relinkFile(editor, at, await readFile(f))) setSaid(l.relinked(1))
          } catch (error) {
            if (!(error instanceof ImageError)) throw error
            editor.say(error.reason === 'too-large' ? 'tooLarge' : 'notAnImage', f.name)
          }
        }}
      />
      <input
        ref={(el) => {
          folder.current = el
          // React has no word for it, and without it a folder cannot be chosen
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        multiple
        className="hidden"
        aria-label={l.relinkFolder}
        tabIndex={-1}
        onChange={async (e) => {
          const list = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (!list.length) return
          const r = await relinkFolder(editor, missing, list.map((f) => ({ name: f.name, read: () => readFile(f) })))
          setSaid([...(r.relinked ? [l.relinked(r.relinked)] : []), ...(r.notFound.length ? [l.notFound(r.notFound.join(', '))] : [])].join(' '))
        }}
      />
      <span className="sr-only">{creativeText(t, 'creative.link.title')}</span>
    </Panel>
  )
}

const Fact = ({ name, value, strong }: { name: string; value: string; strong?: boolean }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="flex-none text-[11px] text-muted">{name}</dt>
    <dd className={`min-w-0 truncate text-right tabular-nums ${strong ? 'font-medium' : ''}`} title={value}>
      {value}
    </dd>
  </div>
)

/** Everything known of a file, and what can be done with it. */
function FileFacts({ editor, link, readOnly, onRelink }: { editor: FolioEditor; link: FolioLink; readOnly: boolean; onRelink: () => void }) {
  const t = useI18n()
  const l = useFolioText().pictures
  const open = useStore((s) => s.openCreativeDocument)
  const drawings = useStore((s) => s.drawings)
  const project = useStore((s) => s.projects[editor.projectId]?.name ?? '')
  const [uses, setUses] = useState<readonly string[] | null>(null)
  const info = creativeImages.info(link.blobId)
  const min = editor.payload!.setup.minPpi
  const asset = link.assetId ? creativeAssets.get(link.assetId) : null
  const owner = asset?.origin ? creativeModes.ownerOf(asset.origin.kind) : null
  const own = !readOnly && link.pictures.some((q) => q.own)
  const library = creativeAssets.listProject(editor.projectId).filter((a) => a.id !== link.assetId)
  const low = Math.round(link.ppi) < min
  return (
    <Section title={link.row.name ?? t.creative.link.forbidden}>
      <dl className="flex flex-col gap-1.5">
        <Fact name={l.effective} strong={low} value={`${l.ppi(Math.round(link.ppi), info?.ppi ? Math.round(info.ppi) : null)}${low ? ` · ${l.below(min)}` : ''}`} />
        {info && <Fact name={l.profile} value={`${info.profile ?? l.noProfile} · ${l.colorModes[info.colorMode]}`} />}
        {info === undefined && <Fact name={l.profile} value={l.reading} />}
        {info?.width && info.height ? <Fact name={l.format} value={`${info.format.toUpperCase()} · ${l.size(info.width, info.height)}`} /> : null}
        {link.assetId && <Fact name={l.version} value={l.versionOf(link.placed, link.latest)} />}
        <Fact name={l.where} value={pagesOfLink(link)} />
        {asset?.from && <Fact name={l.madeFrom} value={originLine(asset.from)} />}
        <Fact name={l.path} value={link.assetId ? [project, l.library, link.row.name].filter(Boolean).join(' › ') : l.inside} />
      </dl>
      <div className="flex flex-col items-start">
        {link.pictures.length > 0 && <Action icon="folio.position" label={l.goTo} onClick={() => goToPicture(editor, next(editor, link))} />}
        {link.row.status === 'stale' && <Action icon="folio.reset" label={l.update} disabled={!own} onClick={() => void updateLinks(editor, [link])} />}
        <Action icon="folio.unlink" label={l.relinkFile} disabled={!own} onClick={onRelink} />
        {link.assetId ? <Action label={l.embed} disabled={!own || link.row.status === 'missing'} onClick={() => void embedLink(editor, link)} /> : <Action label={l.link} disabled={!own || link.row.status === 'missing'} onClick={() => void linkEmbedded(editor, link)} />}
        {owner && asset?.origin && <Action icon={`mode.${owner.id}`} label={l.editOriginal(creativeText(t, owner.labelKey))} onClick={() => open(owner.id, asset.origin!.documentId)} />}
        {link.assetId && (
          <Action
            icon="ui.links"
            label={l.usages}
            onClick={() => {
              void creativeDocuments.listProject(editor.projectId).then((metas) => setUses(metas.filter((m) => m.id !== editor.documentId && m.assets.includes(link.assetId!)).map((m) => m.id)))
            }}
          />
        )}
      </div>
      {uses && (
        <div role="status" className="text-[11px]">
          <p className="text-muted">{l.usedIn(uses.length)}</p>
          <ul>
            {uses.map((id) => (
              <li key={id} className="truncate">
                {drawings[id]?.title ?? id}
              </li>
            ))}
          </ul>
        </div>
      )}
      {library.length > 0 && own && (
        <Select
          label={l.relinkTo}
          value=""
          options={[{ value: '', label: l.choose }, ...library.map((a) => ({ value: a.id, label: a.name }))]}
          onChange={(id) => id && void relinkTo(editor, link, id)}
        />
      )}
    </Section>
  )
}

/** The placement after the one selected, so that going again goes round them all. */
function next(editor: FolioEditor, link: FolioLink) {
  const at = link.pictures.findIndex((q) => editor.selected.has(q.frameId))
  return link.pictures[(at + 1) % link.pictures.length]
}
