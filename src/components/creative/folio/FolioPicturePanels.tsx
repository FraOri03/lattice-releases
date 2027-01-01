import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { downloadBlob } from '@/lib/download'
import { formatBytes } from '@/lib/media'
import { creativeAssets } from '@/lib/creative/services/assets'
import { creativeImages, IMAGE_TYPES, ImageError } from '@/lib/creative/services/images'
import type { ImagePath } from '@/lib/creative/services/imageOutline'
import { commonValue } from '@/lib/creative/modes/folio/editor/common'
import { makePdf, pdfGate, pdfSettings } from '@/lib/creative/modes/folio/editor/pdf'
import { Changes } from './FolioPdfPanels'
import { checkPackage, makePackage, type Package } from '@/lib/creative/modes/folio/editor/collect'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { setFrames } from '@/lib/creative/modes/folio/editor/frames'
import { addPoint, deletePoint, editOutline } from '@/lib/creative/modes/folio/editor/shapeEdit'
import { linkOf, newVersion } from '@/lib/creative/modes/folio/editor/links'
import { printedPpi } from '@/lib/creative/modes/folio/editor/images'
import { libraryPicture, pathOutline, picturePaths, traceOutline, type Keep } from '@/lib/creative/modes/folio/editor/pictures'
import { loadPictures, placeGrid, placeInSelection, placePicture, type PlacedFit } from '@/lib/creative/modes/folio/editor/place'
import { gridOf } from '@/lib/creative/modes/folio/editor/snap'
import type { FrameImage, ImageOutline } from '@/lib/creative/modes/folio/model/types'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { fileBytes } from '../paint/fileBytes'
import { readFiles } from './FolioCanvas'
import { PlaceLive } from './FolioLiveSections'
import { Action, Measure, Note, Num, optionsOf, Pair, Panel, Primary, Section, Select, Toggle } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

interface PanelProps {
  editor: FolioEditor
  readOnly: boolean
}

/** Read a picture of the project's own files as one to place. */
export async function readAsset(editor: FolioEditor, assetId: string, keep: Keep): Promise<FrameImage | null> {
  const asset = useStore.getState().assets[assetId]
  const blob = asset && (await storage.getBlob(assetId).catch(() => undefined))
  if (!blob) return null
  const [image] = await readFiles(editor, [new File([await fileBytes(blob)], asset.name, { type: asset.mime })], keep)
  return image ?? null
}

/* ------------------------------ placing ------------------------------ */

type How = 'one' | 'frames' | 'grid' | 'pages'

/** Placing pictures (29.8): from files or from a folder of the project, linked or embedded, one at a time or all at once. */
export function FolioPlacePanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const l = text.pictures.place
  const file = useRef<HTMLInputElement>(null)
  const [keep, setKeep] = useState<Keep>('link')
  const [how, setHow] = useState<How>('one')
  const [fit, setFit] = useState<PlacedFit>('fill')
  const [grid, setGrid] = useState({ rows: 3, columns: 2 })
  const [gutter, setGutter] = useState<number | null>(null)
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const assets = useStore((s) => s.assets)
  const folders = useStore((s) => s.folders)
  const pictures = useMemo(
    () => Object.values(assets).filter((a) => a.projectId === editor.projectId && IMAGE_TYPES.includes(a.mime) && (!folder || a.folderId === folder)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [assets, editor.projectId, folder],
  )
  const kept = useMemo(() => new Set(Object.values(assets).filter((a) => a.projectId === editor.projectId && IMAGE_TYPES.includes(a.mime)).map((a) => a.folderId)), [assets, editor.projectId])
  const page = editor.currentPage
  const between = gutter ?? (page ? gridOf(editor, page).columns.gutter : 12)

  const put = async (read: () => Promise<FrameImage[]>) => {
    if (how === 'frames' && !editor.selected.size) return setSaid(l.noFrames)
    setBusy(true)
    setSaid(null)
    try {
      const images = await read()
      if (!images.length) return
      const left = how === 'one' ? images : how === 'frames' ? placeInSelection(editor, images, fit) : placeGrid(editor, images, { ...(how === 'pages' ? { rows: 1, columns: 1 } : grid), gutter: between, fit })
      loadPictures(editor, left)
      if (how !== 'one' && left.length) setSaid(l.left(left.length))
    } finally {
      setBusy(false)
    }
  }
  const disabled = readOnly || busy
  return (
    <Panel>
      <Select label={l.keep} disabled={disabled} value={keep} options={optionsOf(l.keeps)} onChange={setKeep} />
      <Note>{l.keepNote[keep]}</Note>
      <Select label={l.how} disabled={disabled} value={how} options={optionsOf(l.hows)} onChange={setHow} />
      {how === 'grid' && (
        <Pair>
          <Num label={l.rows} min={1} max={40} disabled={disabled} value={grid.rows} onCommit={(v) => setGrid({ ...grid, rows: Math.round(v) })} />
          <Num label={text.common.columns} min={1} max={40} disabled={disabled} value={grid.columns} onCommit={(v) => setGrid({ ...grid, columns: Math.round(v) })} />
          <Measure label={text.common.gutter} unit={editor.unit} min={0} disabled={disabled} value={between} onCommit={setGutter} />
        </Pair>
      )}
      {how !== 'one' && <Select label={l.fit} disabled={disabled} value={fit} options={[{ value: 'fill', label: text.frame.fits.fill }, { value: 'fit', label: text.frame.fits.fit }, { value: 'stretch', label: text.frame.fits.stretch }]} onChange={setFit} />}
      <Primary label={l.files} disabled={disabled} onClick={() => file.current?.click()} />
      {said && (
        <p role="status" className="text-[11px]">
          {said}
        </p>
      )}
      <PlaceLive editor={editor} disabled={disabled} put={put} />
      <Section title={l.folder}>
        <Select label={l.folder} value={folder} options={[{ value: '', label: l.noFolder }, ...Object.values(folders).filter((f) => kept.has(f.id)).map((f) => ({ value: f.id, label: f.name }))]} onChange={setFolder} />
        {pictures.length ? (
          <Action
            icon="folio.content.image"
            label={l.placeAll(pictures.length)}
            disabled={disabled}
            onClick={() =>
              void put(async () => {
                const out: FrameImage[] = []
                for (const a of pictures) {
                  const image = await readAsset(editor, a.id, keep)
                  if (image) out.push(image)
                }
                return out
              })
            }
          />
        ) : (
          <Note>{l.empty}</Note>
        )}
      </Section>
      <input
        ref={file}
        type="file"
        multiple
        accept={IMAGE_TYPES.join(',')}
        className="hidden"
        aria-label={l.files}
        tabIndex={-1}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (files.length) void put(() => readFiles(editor, files, keep))
        }}
      />
    </Panel>
  )
}

/** The project's library of linked files: place one, or bring in a newer version of it. */
export function FolioAssetsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const file = useRef<HTMLInputElement>(null)
  const [renewing, setRenewing] = useState<string | null>(null)
  const list = creativeAssets.listProject(editor.projectId)
  if (!list.length) return <Note>{text.assets.none}</Note>
  return (
    <Panel>
      <ul className="flex flex-col gap-2">
        {list.map((a) => (
          <li key={a.id} className="flex flex-col">
            <span className="truncate font-medium" title={a.name}>
              {a.name}
            </span>
            <span className="text-[10px] text-muted">{text.assets.versions(a.versions.length)}</span>
            <span className="flex flex-wrap gap-1">
              <Action
                label={text.assets.place}
                disabled={readOnly}
                onClick={async () => {
                  const image = await libraryPicture(a.id)
                  if (image) placePicture(editor, image)
                  else editor.say('notHere', a.name)
                }}
              />
              <Action
                label={text.assets.renew}
                disabled={readOnly}
                onClick={() => {
                  setRenewing(a.id)
                  file.current?.click()
                }}
              />
            </span>
          </li>
        ))}
      </ul>
      <Note>{text.assets.note}</Note>
      <input
        ref={file}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        className="hidden"
        aria-label={text.assets.renew}
        tabIndex={-1}
        onChange={async (e) => {
          const [f] = e.currentTarget.files ?? []
          e.currentTarget.value = ''
          if (!f || !renewing) return
          try {
            await newVersion(renewing, { bytes: new Uint8Array(await fileBytes(f)), name: f.name, type: f.type })
          } catch (error) {
            if (!(error instanceof ImageError)) throw error
            editor.say(error.reason === 'too-large' ? 'tooLarge' : 'notAnImage', f.name)
          }
        }}
      />
    </Panel>
  )
}

/* ------------------------------ the frame's picture ------------------------------ */

/** What the frame panel says of the pictures selected: where they come from, how finely they print, and the outline they have. */
export function PictureFacts({ editor, disabled }: { editor: FolioEditor; disabled: boolean }) {
  const text = useFolioText()
  const l = text.pictures
  const located = editor.selection().filter((q) => q.frame.domain.image)
  const images = located.map((q) => q.frame.domain.image!)
  if (!images.length) return null
  const only = located.length === 1 ? located[0].frame : null
  const ppi = Math.min(...located.map((q) => printedPpi(q.frame.domain.image!, q.frame.transform)))
  const info = only ? creativeImages.info(images[0].source.blobId) : null
  const min = editor.payload!.setup.minPpi
  const link = only ? linkOf(editor, only.id) : null
  return (
    <>
      <p className="flex items-baseline justify-between gap-2" role="status">
        <span className="text-[11px] text-muted">{text.frame.resolution}</span>
        <span className="tabular-nums">{`${l.ppi(Math.round(ppi), info?.ppi ? Math.round(info.ppi) : null)}${Math.round(ppi) < min ? ` · ${l.below(min)}` : ''}`}</span>
      </p>
      {info && (
        <p className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] text-muted">{l.profile}</span>
          <span className="truncate">{`${info.profile ?? l.noProfile} · ${l.colorModes[info.colorMode]}`}</span>
        </p>
      )}
      {link && <Action icon="ui.links" label={link.assetId ? l.linked : l.embedded} onClick={() => requestPanel({ panelId: 'core.links', reveal: link.row.reference.id })} />}
      <Outline key={only?.id ?? 'many'} frameId={only?.id ?? null} editor={editor} images={images} disabled={disabled} />
    </>
  )
}

/** The edge of what a picture shows, taken from its alpha channel or from a path its file carries. */
function Outline({ editor, frameId, images, disabled }: { editor: FolioEditor; frameId: string | null; images: readonly FrameImage[]; disabled: boolean }) {
  const text = useFolioText()
  const l = text.pictures
  const [paths, setPaths] = useState<readonly ImagePath[] | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const blobId = images.length === 1 ? images[0].source.blobId : null
  useEffect(() => {
    let live = true
    if (blobId) void picturePaths(blobId).then((p) => live && setPaths(p))
    return () => void (live = false)
  }, [blobId])
  const o = images[0].outline
  const editing = editor.shapeOf?.of ? editor.shapeOf : null
  // the frames selected may have moved on while the picture was read
  const set = async (make: (image: FrameImage) => Promise<ImageOutline | null>, none: string) => {
    const made = new Map<string, ImageOutline | null>()
    for (const image of images) made.set(image.source.blobId, await make(image))
    const some = [...made.values()].some(Boolean)
    setNote(some ? null : none)
    if (some) setFrames(editor, (d) => (d.image && made.get(d.image.source.blobId) ? { image: { ...d.image, outline: made.get(d.image.source.blobId)! } } : {}), editor.text.outline)
  }
  const alpha = (threshold: number, invert: boolean) => void set((i) => traceOutline(i.source.blobId, threshold, invert), l.noAlpha)
  const change = (c: Partial<FrameImage> | ((i: FrameImage) => Partial<FrameImage>)) => void setFrames(editor, (d) => (d.image ? { image: { ...d.image, ...(typeof c === 'function' ? c(d.image) : c) } } : {}), editor.text.outline)
  return (
    <>
      <Select
        label={l.outline}
        disabled={disabled}
        value={commonValue(images, (i) => i.outline?.from ?? 'none')}
        options={optionsOf(l.outlines)}
        onChange={(from) => {
          setNote(null)
          if (from === 'none') return change({ outline: null, clipped: false })
          if (from === 'alpha') return alpha(o?.threshold ?? 0.5, !!o?.invert)
          void set(async (i) => {
            const [path] = i.source.blobId === blobId && paths ? paths : await picturePaths(i.source.blobId)
            return path ? pathOutline(path) : null
          }, l.noPaths)
        }}
      />
      {note && (
        <p role="status" className="text-[11px]">
          {note}
        </p>
      )}
      {o && (
        <>
          {o.from === 'path' && paths && paths.length > 1 && <Select label={l.paths} disabled={disabled} value={o.name} options={paths.map((p) => ({ value: p.name, label: p.name }))} onChange={(name) => change({ outline: pathOutline(paths.find((p) => p.name === name)!, o.invert) })} />}
          {o.from === 'alpha' && <Num label={l.threshold} suffix="%" min={1} max={99} disabled={disabled} value={Math.round(o.threshold * 100)} onCommit={(v) => alpha(v / 100, o.invert)} />}
          <Toggle label={l.clip} disabled={disabled} on={images.every((i) => i.clipped)} onChange={(clipped) => change((i) => ({ clipped: clipped && !!i.outline }))} />
          <Toggle label={l.invert} disabled={disabled} on={o.invert} onChange={(invert) => change((i) => (i.outline ? { outline: { ...i.outline, invert } } : {}))} />
          {frameId && !editing && <Action icon="folio.tool.pen" label={l.editOutline} disabled={disabled} onClick={() => void editOutline(editor, frameId)} />}
          {editing && (
            <>
              <Note>{l.outlineHint}</Note>
              <div className="flex flex-wrap gap-1">
                <Action label={text.frames.addPoint} disabled={disabled} onClick={() => void addPoint(editor, null)} />
                <Action label={text.frames.removePoint} disabled={disabled || !editing.point} onClick={() => void deletePoint(editor)} />
              </div>
            </>
          )}
          {images.some((i) => i.outline?.edited) && <Note>{l.outlineEdited}</Note>}
        </>
      )}
    </>
  )
}

/* ------------------------------ the package ------------------------------ */

/** Collecting a publication: what would be in it, what is missing, and the archive. */
export function FolioPackagePanel({ editor }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const l = text.pictures.package
  const [options, setOptions] = useState({ links: true, fonts: true, report: true })
  const [withPdf, setWithPdf] = useState(false)
  const gate = pdfGate(editor)
  const [pack, setPack] = useState<Package | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'done'>('idle')
  const work = useRef<AbortController | null>(null)
  useEffect(() => () => work.current?.abort(), [])
  const run = async (task: (signal: AbortSignal) => Promise<'idle' | 'done'>) => {
    const control = new AbortController()
    work.current = control
    setState('busy')
    try {
      setState(await task(control.signal))
    } catch {
      setState(control.signal.aborted ? 'idle' : 'failed')
    }
  }
  const busy = state === 'busy'
  const check = (key: keyof typeof options) => <Toggle label={l[key]} disabled={busy} on={options[key]} onChange={(on) => (setOptions({ ...options, [key]: on }), setPack(null))} />
  return (
    <Panel>
      {check('links')}
      <Toggle label={`${text.pdf.packagePdf} · ${text.pdf.standard[pdfSettings(editor).standard]}`} disabled={busy || gate.refused.length > 0} on={withPdf && !gate.refused.length} onChange={setWithPdf} />
      {gate.refused.length > 0 && <Changes gate={{ ...gate, notes: [] }} w={text.pdf} />}
      {check('fonts')}
      {check('report')}
      <Note>{l.note}</Note>
      {pack && (
        <Section title={editor.title}>
          <p className="flex justify-between gap-2">
            <span className="text-muted">{l.files}</span>
            <span>{l.count(pack.files.filter((f) => f.path).length, formatBytes(pack.files.reduce((n, f) => n + f.bytes, 0)) || '0 B')}</span>
          </p>
          <p className="flex justify-between gap-2">
            <span className="text-muted">{l.fontList}</span>
            <span className="text-right">{[l.families(new Set(pack.fonts.map((f) => f.family)).size), ...(pack.fonts.some((f) => f.state === 'check') ? [l.licences] : [])].join(' · ')}</span>
          </p>
          <div>
            <span className="text-muted">{l.missing}</span>
            {pack.missing.length ? (
              <ul className="list-inside list-disc font-medium">
                {pack.missing.map((m) => (
                  <li key={m} className="truncate">
                    {m}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{l.noneMissing}</p>
            )}
          </div>
        </Section>
      )}
      <p role="status" className="text-[11px] empty:hidden">
        {state === 'busy' ? l.working : state === 'failed' ? l.failed : state === 'done' ? l.done : ''}
      </p>
      {busy ? (
        <Action label={l.cancel} onClick={() => work.current?.abort()} />
      ) : (
        <>
          <Action
            label={l.check}
            onClick={() =>
              void run(async (signal) => {
                setPack(await checkPackage(editor, options, signal))
                return 'idle'
              })
            }
          />
          <Primary
            label={l.make}
            onClick={() =>
              void run(async (signal) => {
                const made = await makePackage(editor, options, text.pictures.report, signal, withPdf && !gate.refused.length ? () => makePdf(editor, pdfSettings(editor), signal) : undefined)
                setPack(made.pack)
                downloadBlob(made.name, made.blob)
                return 'done'
              })
            }
          />
        </>
      )}
    </Panel>
  )
}
