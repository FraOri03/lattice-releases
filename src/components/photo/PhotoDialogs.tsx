import { useMemo, useRef, useState } from 'react'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { nid } from '@/lib/id'
import { toast } from '@/components/ui/Toaster'
import { photoIcon } from '@/lib/photo/icons'
import { PHOTO_CATEGORY_IDS, PHOTO_PRESETS, categoryIdOf, categoryName, type PhotoCategoryId } from '@/lib/photo/library'
import { insertPreset } from '@/lib/photo/insert'
import { exportSetup, safeFileName, type ExportFormat } from '@/lib/photo/exportPlan'
import { MAX_SVG_BYTES, sanitizeSvg, svgDataUrl } from '@/lib/photo/svgImport'
import { PHOTO_UNITS, shotDisplayName, formatFootprint, formatNumber, fromUnit, lengthDigits, toUnit, distanceBetween } from '@/lib/photo/room'
import { IcCommonCommandSearch } from '@/components/lattice-glyphs/common'
import { PP_GLYPHS } from '@/components/photo/photoGlyphs'
import { CATEGORY_GLYPH, presetName } from '@/components/photo/PhotoLibraryPanel'
import { PpAssetTile, PpButton, PpControl, PpDialog, PpNumberField, PpSelectField, PpTextField, PpToggleRow } from '@/components/photo/pp'
import { useStudioWords } from '@/components/photo/studioWords'
import type { PhotoCameraElement, PhotoCustomAsset, PhotoRoom, PhotoShot, PhotoUnit } from '@/types/photo'

/* ---------------- asset browser ---------------- */

/** The whole library at 216 px a tile, a category at a time (frames: "Browser / <category>"). */
export function AssetBrowserDialog({ initialCategory, onClose }: { initialCategory: PhotoCategoryId; onClose: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const customAssets = usePhotoStore((s) => s.customAssets)
  const [category, setCategory] = useState<PhotoCategoryId>(initialCategory)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const presets = PHOTO_PRESETS.filter((p) => categoryIdOf(p) === category && (!q || presetName(p, locale).toLowerCase().includes(q)))
  const customs = customAssets.filter((a) => a.category === categoryName(category) && (!q || a.name.toLowerCase().includes(q)))
  return (
    <PpDialog title={w.assetLibrary} width={960} onClose={onClose} closeLabel={w.close}>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={w.assetLibrary}>
        {PHOTO_CATEGORY_IDS.map((id) => {
          const Glyph = PP_GLYPHS[CATEGORY_GLYPH[id]]
          return (
            <PpControl
              key={id}
              role="tab"
              aria-selected={category === id}
              pressed={category === id}
              icon={<Glyph size={16} />}
              label={w.catShort[id]}
              onClick={() => setCategory(id)}
            />
          )
        })}
      </div>
      <div className="mt-4 flex h-8 items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
          {w.catFull[category]}
          <span className="rounded-md bg-panel2 p-1 text-[10px] font-medium text-accent">{presets.length + customs.length}</span>
        </h3>
        <label className="flex h-8 w-52 items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-muted focus-within:border-accent">
          <IcCommonCommandSearch size={16} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={w.searchCategory}
            aria-label={w.searchCategory}
            className="min-h-6 min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-muted"
          />
        </label>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-4">
        {presets.map((p) => (
          <PpAssetTile
            key={p.id}
            wide
            url={photoIcon(p.id)?.url}
            name={presetName(p, locale)}
            size={formatFootprint(p.width, p.height, locale)}
            title={w.addToSet(presetName(p, locale))}
            onClick={() => {
              insertPreset(p)
              onClose()
            }}
          />
        ))}
        {customs.map((a) => (
          <PpAssetTile
            key={a.id}
            wide
            url={a.url}
            name={a.name}
            size={formatFootprint(a.width, a.height, locale)}
            badge={w.customBadge}
            title={w.addToSet(a.name)}
            onClick={() => {
              usePhotoStore.getState().addElement('prop', 0, 0, { name: a.name, width: a.width, height: a.height, iconUrl: a.url, category: a.category, propType: 'custom', color: '#94a3b8' })
              onClose()
            }}
          />
        ))}
      </div>
      <div className="mt-4 flex h-8 items-center justify-between">
        <span className="text-xs text-muted">{w.pickAsset}</span>
        <PpButton onClick={onClose}>{w.close}</PpButton>
      </div>
    </PpDialog>
  )
}

/* ---------------- import SVG ---------------- */

/** Drop SVG files, say how big they are in the set and where they belong in the library. */
export function ImportSvgDialog({ onClose, onImported }: { onClose: () => void; onImported: (category: PhotoCategoryId) => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const room = usePhotoStore((s) => s.room)
  const unit = room.unit
  const [files, setFiles] = useState<{ name: string; markup: string; aspect: number }[]>([])
  const [width, setWidth] = useState(100)
  const [depth, setDepth] = useState(100)
  const [category, setCategory] = useState<PhotoCategoryId>('props')
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement | null>(null)

  const read = async (list: FileList | File[]) => {
    const accepted: typeof files = []
    for (const file of Array.from(list)) {
      const parsed = file.size <= MAX_SVG_BYTES ? sanitizeSvg(await file.text()) : null
      if (!parsed) {
        toast.warning(w.svgRejected(file.name))
        continue
      }
      accepted.push({ name: file.name.replace(/\.svg$/i, ''), markup: parsed.markup, aspect: parsed.aspect })
    }
    if (!accepted.length) return
    setFiles(accepted)
    // a first guess: a meter along the longer side, the other by the drawing's own proportions
    const a = accepted[0].aspect
    setWidth(a >= 1 ? 100 : Math.round(100 * a))
    setDepth(a >= 1 ? Math.round(100 / a) : 100)
  }

  const doImport = () => {
    const assets: PhotoCustomAsset[] = files.map((f) => ({
      id: nid('asset'),
      name: f.name,
      category: categoryName(category),
      width: files.length === 1 ? width : f.aspect >= 1 ? width : Math.round(width * f.aspect),
      height: files.length === 1 ? depth : f.aspect >= 1 ? Math.round(width / f.aspect) : width,
      url: svgDataUrl(f.markup),
    }))
    for (const a of assets) usePhotoStore.getState().addCustomAsset(a)
    toast.success(w.svgImported(assets.length))
    onImported(category)
    onClose()
  }

  return (
    <PpDialog title={w.importSvgTitle} width={480} onClose={onClose} closeLabel={w.close}>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void read(e.dataTransfer.files)
        }}
        className={`flex min-h-36 flex-col items-start justify-center gap-3 rounded-md border border-dashed p-6 ${over ? 'border-accent bg-panel2' : 'border-bord'}`}
      >
        <p className="text-xs text-ink">{files.length ? files.map((f) => f.name).join(', ') : w.dropSvg}</p>
        <PpButton onClick={() => input.current?.click()}>{w.chooseFile}</PpButton>
        <input
          ref={input}
          type="file"
          accept=".svg,image/svg+xml"
          multiple
          className="hidden"
          aria-label={w.chooseFile}
          onChange={(e) => {
            if (e.target.files) void read(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <PpNumberField label={w.fWidth} value={toUnit(width, unit)} unit={unit} digits={lengthDigits(unit)} locale={locale} onCommit={(v) => setWidth(Math.max(1, fromUnit(v, unit)))} />
        <PpNumberField label={w.fDepth} value={toUnit(depth, unit)} unit={unit} digits={lengthDigits(unit)} locale={locale} onCommit={(v) => setDepth(Math.max(1, fromUnit(v, unit)))} />
      </div>
      <PpSelectField
        className="mt-3"
        label={w.fCategory}
        value={category}
        options={PHOTO_CATEGORY_IDS.map((id) => ({ value: id, label: w.catFull[id] }))}
        onChange={(v) => setCategory(v as PhotoCategoryId)}
      />
      <div className="mt-4 flex justify-end gap-2">
        <PpButton onClick={onClose}>{w.cancel}</PpButton>
        <PpButton primary disabled={!files.length} onClick={doImport}>
          {w.importAction}
        </PpButton>
      </div>
    </PpDialog>
  )
}

/* ---------------- room ---------------- */

/** The set's size, its unit and its grid. */
export function RoomDialog({ onClose }: { onClose: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const room = usePhotoStore((s) => s.room)
  const setRoom = usePhotoStore((s) => s.setRoom)
  const [draft, setDraft] = useState<PhotoRoom>(room)
  const unit = draft.unit
  const field = (label: string, key: 'width' | 'depth' | 'height') => (
    <PpNumberField label={label} value={toUnit(draft[key], unit)} unit={unit} digits={lengthDigits(unit)} locale={locale} onCommit={(v) => setDraft((d) => ({ ...d, [key]: Math.max(100, fromUnit(v, unit)) }))} />
  )
  return (
    <PpDialog title={w.roomTitle} width={480} onClose={onClose} closeLabel={w.close}>
      <PpTextField label={w.fRoomName} value={draft.name} onChange={(name) => setDraft((d) => ({ ...d, name }))} />
      <div className="mt-3 grid grid-cols-3 gap-2">
        {field(w.fWidth, 'width')}
        {field(w.fDepth, 'depth')}
        {field(w.fHeight, 'height')}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <PpSelectField
          label={w.fUnit}
          value={unit}
          options={PHOTO_UNITS.map((u) => ({ value: u, label: u === 'm' ? w.unitM : u === 'cm' ? w.unitCm : w.unitFt }))}
          onChange={(u) => setDraft((d) => ({ ...d, unit: u as PhotoUnit }))}
        />
        <PpNumberField label={w.fGridStep} value={draft.gridStep} unit="cm" digits={0} locale={locale} onCommit={(v) => setDraft((d) => ({ ...d, gridStep: Math.max(1, Math.round(v)) }))} />
      </div>
      <div className="mt-4 flex justify-end">
        <PpButton
          primary
          onClick={() => {
            setRoom(draft)
            usePhotoStore.getState().sendViewCommand('fit')
            onClose()
          }}
        >
          {w.apply}
        </PpButton>
      </div>
    </PpDialog>
  )
}

/* ---------------- rename ---------------- */

export function RenameDialog({ onClose }: { onClose: () => void }) {
  const w = useStudioWords()
  const shot = usePhotoStore((s) => s.shots.find((sh) => sh.id === s.activeShotId) ?? s.shots[0])
  const update = usePhotoStore((s) => s.updateShotProperties)
  const [name, setName] = useState(shot.name)
  const done = () => {
    if (name.trim()) update(shot.id, { name: name.trim() })
    usePhotoStore.getState().pushHistory()
    onClose()
  }
  return (
    <PpDialog title={w.renameSetup.replace('…', '')} width={420} onClose={onClose} closeLabel={w.close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          done()
        }}
      >
        <PpTextField label={w.renameSetupPrompt} value={name} onChange={setName} />
        <div className="mt-4 flex justify-end gap-2">
          <PpButton onClick={onClose}>{w.cancel}</PpButton>
          <PpButton primary type="submit">
            {w.apply}
          </PpButton>
        </div>
      </form>
    </PpDialog>
  )
}

/* ---------------- export ---------------- */

const SCALES = [
  { value: '160', label: '1:25' },
  { value: '80', label: '1:50' },
  { value: '40', label: '1:100' },
]

/** Where the plan goes and what comes with it. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const room = usePhotoStore((s) => s.room)
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const shot = shots.find((s) => s.id === activeShotId) ?? shots[0]
  const [name, setName] = useState(safeFileName(`${room.name}-${shotDisplayName(shot.name)}`))
  const [format, setFormat] = useState<ExportFormat>('png')
  const [scale, setScale] = useState('80')
  const [quotes, setQuotes] = useState(true)
  const [legend, setLegend] = useState(true)
  const [list, setList] = useState(true)
  const [busy, setBusy] = useState(false)
  const plan = format !== 'json'

  const run = async () => {
    setBusy(true)
    try {
      const file = await exportSetup(
        { shots, shotId: shot.id, room, locale, format, pxPerMeter: Number(scale), quotes, legend, shotList: list, words: { legend: w.incLegend, shots: w.shotListTitle, noCamera: w.noCameraInShot, statuses: w.shotStatus } },
        name,
      )
      toast.success(w.exported(file))
      onClose()
    } catch (err) {
      toast.warning(w.importFailedTitle, err instanceof Error ? err.message : undefined)
      setBusy(false)
    }
  }

  return (
    <PpDialog title={w.exportTitle} width={480} onClose={onClose} closeLabel={w.close}>
      <PpTextField label={w.fFileName} value={name} onChange={setName} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <PpSelectField
          label={w.fFormat}
          value={format}
          options={[
            { value: 'png', label: w.formatPng },
            { value: 'svg', label: w.formatSvg },
            { value: 'json', label: w.formatJson },
          ]}
          onChange={(v) => setFormat(v as ExportFormat)}
        />
        <PpSelectField label={w.fScale} value={scale} options={SCALES} onChange={setScale} disabled={!plan} />
      </div>
      <div className="mt-3 flex flex-col gap-1">
        <PpToggleRow toggleFirst label={w.incQuotes} checked={quotes} onChange={setQuotes} disabled={!plan} />
        <PpToggleRow toggleFirst label={w.incLegend} checked={legend} onChange={setLegend} disabled={!plan} />
        <PpToggleRow toggleFirst label={w.incShots} checked={list} onChange={setList} disabled={!plan} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <PpButton onClick={onClose}>{w.cancel}</PpButton>
        <PpButton primary disabled={busy || !name.trim()} onClick={() => void run()}>
          {w.export}
        </PpButton>
      </div>
    </PpDialog>
  )
}

/* ---------------- shot ---------------- */

const STATUSES: PhotoShot['status'][] = ['Draft', 'Planned', 'Approved', 'Shot', 'Omitted']
const APERTURES = ['f/1.4', 'f/2', 'f/2.8', 'f/4', 'f/5.6', 'f/8', 'f/11', 'f/16']
const SHUTTERS = ['1/30s', '1/50s', '1/60s', '1/125s', '1/250s', '1/500s', '1/1000s']
const ISOS = ['100', '200', '400', '800', '1600', '3200', '6400']
const withCurrent = (list: string[], current: string) => (list.includes(current) ? list : [current, ...list])

/** One shot in full: its title, camera, exposure, preparation and notes. */
export function ShotDialog({ shotId, onClose }: { shotId: string; onClose: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const shot = usePhotoStore((s) => s.shots.find((sh) => sh.id === shotId))
  const updateShot = usePhotoStore((s) => s.updateShotProperties)
  const updateElement = usePhotoStore((s) => s.updateElement)
  const cameras = (shot?.elements ?? []).filter((e): e is PhotoCameraElement => e.type === 'camera')
  const [cameraId, setCameraId] = useState(cameras[0]?.id ?? '')
  const [draftStep, setDraftStep] = useState('')
  const cam = cameras.find((c) => c.id === cameraId) ?? cameras[0]
  const isActive = usePhotoStore((s) => s.activeShotId === shotId)
  if (!shot) return null

  const setCam = (partial: Partial<PhotoCameraElement>) => {
    // the exposure belongs to the camera of this shot, which the editor edits when the shot is the open one
    if (!cam) return
    if (!isActive) usePhotoStore.getState().selectShot(shotId)
    updateElement(cam.id, partial)
  }
  const done = () => {
    usePhotoStore.getState().pushHistory()
    onClose()
  }
  const num = String(shot.number).padStart(2, '0')

  return (
    <PpDialog title={`${num} / ${shotDisplayName(shot.name)}`} width={720} onClose={done} closeLabel={w.close}>
      <PpTextField label={w.shotTitle} value={shot.name} onChange={(name) => updateShot(shot.id, { name })} />
      <div className="mt-4 grid grid-cols-3 gap-2">
        <PpSelectField
          label={w.fCamera}
          value={cam?.id ?? ''}
          options={cameras.length ? cameras.map((c) => ({ value: c.id, label: `${c.cameraNumber} · ${c.name}` })) : [{ value: '', label: w.noCameraInShot }]}
          onChange={setCameraId}
          disabled={!cameras.length}
        />
        <PpSelectField
          label={w.fShotType}
          value={cam?.shotType ?? 'Medium'}
          options={Object.entries(w.shotTypes).map(([value, label]) => ({ value, label }))}
          onChange={(v) => setCam({ shotType: v as PhotoCameraElement['shotType'] })}
          disabled={!cam}
        />
        <PpSelectField
          label={w.fStatus}
          value={shot.status}
          options={STATUSES.map((s) => ({ value: s, label: w.shotStatus[s] }))}
          onChange={(v) => updateShot(shot.id, { status: v as PhotoShot['status'] })}
        />
      </div>
      <div className="mt-4 grid grid-cols-4 gap-2">
        <PpNumberField label={w.fLens} value={cam?.focalLength ?? 50} unit="mm" digits={0} locale={locale} disabled={!cam} onCommit={(v) => setCam({ focalLength: Math.max(8, Math.min(800, Math.round(v))) })} />
        <PpSelectField label={w.fLensAperture} value={cam?.aperture ?? 'f/2.8'} options={withCurrent(APERTURES, cam?.aperture ?? 'f/2.8').map((a) => ({ value: a, label: a }))} onChange={(v) => setCam({ aperture: v })} disabled={!cam} />
        <PpSelectField label={w.fShutter} value={cam?.shutter ?? '1/50s'} options={withCurrent(SHUTTERS, cam?.shutter ?? '1/50s').map((a) => ({ value: a, label: a }))} onChange={(v) => setCam({ shutter: v })} disabled={!cam} />
        <PpSelectField label={w.fIso} value={String(cam?.iso ?? 800)} options={withCurrent(ISOS, String(cam?.iso ?? 800)).map((a) => ({ value: a, label: a }))} onChange={(v) => setCam({ iso: Number(v) })} disabled={!cam} />
      </div>
      <h3 className="mt-5 text-xs font-semibold text-ink">{w.preparation}</h3>
      <div className="mt-3 flex flex-col gap-1">
        {shot.checklist.map((item) => (
          <PpToggleRow
            key={item.id}
            toggleFirst
            label={item.text}
            checked={item.done}
            onChange={(done) => updateShot(shot.id, { checklist: shot.checklist.map((c) => (c.id === item.id ? { ...c, done } : c)) })}
          />
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const text = draftStep.trim()
            if (!text) return
            updateShot(shot.id, { checklist: [...shot.checklist, { id: nid('chk'), text, done: false }] })
            setDraftStep('')
          }}
        >
          <PpTextField label={w.addCheck} value={draftStep} onChange={setDraftStep} className="mt-2" />
        </form>
      </div>
      <PpTextField className="mt-4" label={w.shotNotes} value={shot.description} onChange={(description) => updateShot(shot.id, { description })} />
      <div className="mt-4 flex justify-end">
        <PpButton primary onClick={done}>
          {w.saveShot}
        </PpButton>
      </div>
    </PpDialog>
  )
}

/* ---------------- framing ---------------- */

/**
 * What a camera sees, as a schematic: the 3:2 frame, its thirds and the
 * nearest subject at the size its distance and lens give it. Indicative —
 * the plan has no depth — and says so.
 */
export function FramingDialog({ cameraId, onClose }: { cameraId?: string; onClose: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const shot = shots.find((s) => s.id === activeShotId) ?? shots[0]
  const cameras = shot.elements.filter((e): e is PhotoCameraElement => e.type === 'camera')
  const cam = cameras.find((c) => c.id === cameraId) ?? cameras[0]
  const frame = useMemo(() => {
    if (!cam) return null
    const people = shot.elements.filter((e) => e.type === 'person' && !e.hidden)
    const near = people.sort((a, b) => distanceBetween(cam, a) - distanceBetween(cam, b))[0]
    const dist = Math.max(60, near ? distanceBetween(cam, near) : cam.targetDistance)
    const height = near && near.type === 'person' ? near.personHeight : 175
    const sensorH = cam.sensor === 'Medium Format' ? 33 : cam.sensor === 'Super 35' ? 14 : cam.sensor === 'APS-C' ? 15.6 : 24
    const vfov = 2 * Math.atan(sensorH / (2 * cam.focalLength))
    const visible = 2 * dist * Math.tan(vfov / 2)
    return { fraction: Math.max(0.06, Math.min(1.1, height / visible)) }
  }, [cam, shot])
  if (!cam || !frame) return null
  const W = 752
  const H = 501
  const subjectH = H * frame.fraction
  const headR = subjectH * 0.075
  const baseY = H * 0.92

  return (
    <PpDialog title={w.framingTitle(cam.cameraNumber)} width={800} onClose={onClose} closeLabel={w.close}>
      <div className="flex items-center justify-between text-xs text-ink">
        <span>{`${cam.focalLength} mm · ${cam.sensor === 'Full Frame' ? w.fullFrame : cam.sensor} · 3:2`}</span>
        <span className="font-medium">{w.fov(formatNumber(cam.fov, locale, 1))}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 h-auto w-full rounded-md border border-bord bg-bg" role="img" aria-label={w.cameraFraming}>
        <g style={{ stroke: 'var(--bord)' }} strokeWidth={1}>
          <line x1={W / 3} y1={0} x2={W / 3} y2={H} />
          <line x1={(W * 2) / 3} y1={0} x2={(W * 2) / 3} y2={H} />
          <line x1={0} y1={H / 3} x2={W} y2={H / 3} />
          <line x1={0} y1={(H * 2) / 3} x2={W} y2={(H * 2) / 3} />
        </g>
        <g style={{ stroke: 'var(--muted)', fill: 'var(--panel2)' }} strokeWidth={2}>
          <circle cx={W / 2} cy={baseY - subjectH + headR} r={headR} />
          <path d={`M ${W / 2 - subjectH * 0.2} ${baseY} L ${W / 2 - subjectH * 0.16} ${baseY - subjectH * 0.78} Q ${W / 2} ${baseY - subjectH * 0.86} ${W / 2 + subjectH * 0.16} ${baseY - subjectH * 0.78} L ${W / 2 + subjectH * 0.2} ${baseY} Z`} />
        </g>
      </svg>
      <p className="mt-3 text-[10px] leading-[14px] font-medium text-muted">{w.framingCaption(`${String(shot.number).padStart(2, '0')} / ${shotDisplayName(shot.name)}`)}</p>
    </PpDialog>
  )
}

