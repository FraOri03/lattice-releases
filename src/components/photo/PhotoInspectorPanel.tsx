import { useMemo, useRef, useState } from 'react'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { resolvePhotoIcon } from '@/lib/photo/icons'
import { PHOTO_PRESETS } from '@/lib/photo/library'
import {
  FLASH_ICON_IDS,
  HEAD_WS,
  POWER_INTENSITY,
  bearing,
  distanceBetween,
  elementCode,
  elementLabel,
  formatNumber,
  fromRoomX,
  fromRoomY,
  fromUnit,
  isFlashLight,
  lengthDigits,
  powerLabel,
  stopOfIntensity,
  toRoomX,
  toRoomY,
  toUnit,
} from '@/lib/photo/room'
import { IcCommonMoreCommands } from '@/components/lattice-glyphs/common'
import { IcPanelsObjectLock, IcPanelsObjectUnlock } from '@/components/lattice-glyphs/panels'
import { IcPpAim, IcPpDuplicate } from '@/components/photo/photoGlyphs'
import { IcCube } from '@/components/Icons'
import { PpControl, PpMenu, PpNumberField, PpPanelHeader, PpSelectField, PpTextField, PpToggleRow, type PpOption } from '@/components/photo/pp'
import { PhotoSceneObjects } from '@/components/photo/PhotoSceneObjects'
import { presetName } from '@/components/photo/PhotoLibraryPanel'
import { useStudioWords } from '@/components/photo/studioWords'
import type { PhotoCameraElement, PhotoElement, PhotoLightElement, PhotoPersonElement } from '@/types/photo'

const SECTION = 'text-[10px] leading-[14px] font-medium tracking-wide text-muted uppercase'

/** The poses a subject can take, each a drawing of the library. */
const POSES = [
  { key: 'standing', asset: 'subjects.standing', pose: 'standing' },
  { key: 'sitting', asset: 'subjects.seated', pose: 'sitting' },
  { key: 'arms', asset: 'subjects.arms', pose: 'action' },
  { key: 'walking', asset: 'subjects.walking', pose: 'action' },
  { key: 'kneeling', asset: 'subjects.kneeling', pose: 'kneeling' },
] as const

const APERTURES = ['f/1.4', 'f/2', 'f/2.8', 'f/4', 'f/5.6', 'f/8', 'f/11', 'f/16']
const SHUTTERS = ['1/30s', '1/50s', '1/60s', '1/125s', '1/250s', '1/500s', '1/1000s']
const ISOS = [100, 200, 400, 800, 1600, 3200, 6400]
const SENSORS = ['Full Frame', 'APS-C', 'Super 35', 'Medium Format']

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
/** Degrees as the frames show them: −180…180. */
const signed = (deg: number) => (((Math.round(deg) + 180) % 360) + 360) % 360 - 180
const wrap = (deg: number) => ((Math.round(deg) % 360) + 360) % 360

function poseKeyOf(p: PhotoPersonElement) {
  return POSES.find((x) => x.asset === p.iconKey)?.key ?? (p.pose === 'sitting' ? 'sitting' : p.pose === 'kneeling' ? 'kneeling' : p.pose === 'action' ? 'arms' : 'standing')
}

/**
 * The inspector of the frames: the selected object's drawing and name, then
 * the fields its kind has — a light's power, temperature, modifier and aim; a
 * subject's pose, stature and gaze; a camera's exposure — then the set's
 * object list and Duplicate / Lock. Lengths are in the room's unit.
 */
export function PhotoInspectorPanel({ onOpenFraming }: { onOpenFraming: (cameraId: string) => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const shots = usePhotoStore((s) => s.shots)
  const activeShotId = usePhotoStore((s) => s.activeShotId)
  const selectedId = usePhotoStore((s) => s.selectedElementId)
  const room = usePhotoStore((s) => s.room)
  const update = usePhotoStore((s) => s.updateElement)
  const pushHistory = usePhotoStore((s) => s.pushHistory)
  const duplicate = usePhotoStore((s) => s.duplicateElement)
  const remove = usePhotoStore((s) => s.deleteElement)

  const elements: PhotoElement[] = (shots.find((s) => s.id === activeShotId) ?? shots[0])?.elements ?? []
  const el = elements.find((e) => e.id === selectedId)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const unit = room.unit
  const digits = lengthDigits(unit)

  const apply = (partial: Partial<PhotoElement>) => {
    if (!el) return
    update(el.id, partial)
    pushHistory()
  }

  const targets: PpOption[] = useMemo(
    () => [{ value: '', label: w.none }, ...elements.filter((e) => e.id !== el?.id).map((e) => ({ value: e.id, label: elementLabel(e, elements) }))],
    [elements, el?.id, w.none],
  )

  const len = (label: string, cm: number, set: (cm: number) => void, extra?: { disabled?: boolean }) => (
    <PpNumberField label={label} value={toUnit(cm, unit)} unit={unit} digits={digits} locale={locale} onCommit={(v) => set(fromUnit(v, unit))} {...extra} />
  )
  const deg = (label: string, value: number, set: (deg: number) => void) => (
    <PpNumberField label={label} value={signed(value)} unit="°" digits={0} locale={locale} onCommit={(v) => set(wrap(v))} />
  )

  const positionFields = (what: 'z' | 'none' = 'none', zLabel = w.fHeight, zCm = 0, setZ?: (cm: number) => void) => (
    <>
      <div className={SECTION}>{w.positionInSet}</div>
      <div className={`grid gap-2 ${what === 'z' ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {len(w.fX, toRoomX(el!.x, room), (cm) => apply({ x: fromRoomX(cm, room) }))}
        {len(w.fY, toRoomY(el!.y, room), (cm) => apply({ y: fromRoomY(cm, room) }))}
        {what === 'z' && setZ && len(zLabel, zCm, setZ)}
      </div>
    </>
  )

  /* ----- what is selected, by kind ----- */
  let title = w.inspectorObject
  let subtitle = ''
  let fields: React.ReactNode = null

  if (el?.type === 'light') {
    const light = el as PhotoLightElement
    const flash = isFlashLight(light)
    title = w.inspectorLight
    const role = light.lightRole ? w.roles[light.lightRole] : w.inspectorLight
    subtitle = `${elementCode(light, elements)} · ${role} · ${flash ? w.sourceFlash(HEAD_WS) : w.sourceContinuous}`
    const stop = light.powerStop ?? stopOfIntensity(light.intensity)
    const modifiers = PHOTO_PRESETS.filter((p) => p.id.startsWith('lighting.') && FLASH_ICON_IDS.has(p.id) === flash)
    const target = elements.find((e) => e.id === light.targetId)
    fields = (
      <>
        <div className="grid grid-cols-2 gap-2">
          {flash ? (
            <PpSelectField
              label={w.fPower}
              value={String(stop)}
              options={POWER_INTENSITY.map((_, i) => ({ value: String(i), label: powerLabel(i, locale) }))}
              onChange={(v) => apply({ powerStop: Number(v) } as Partial<PhotoLightElement>)}
            />
          ) : (
            <PpNumberField label={w.fPower} value={light.intensity} unit="%" digits={0} locale={locale} onCommit={(v) => apply({ intensity: clamp(Math.round(v), 0, 100) })} />
          )}
          <PpNumberField label={w.fTemperature} value={light.colorTemperature} unit="K" digits={0} locale={locale} onCommit={(v) => apply({ colorTemperature: clamp(Math.round(v), 1000, 10000) })} />
          <PpSelectField
            label={w.fModifier}
            value={modifiers.some((p) => p.id === light.iconKey) ? light.iconKey! : ''}
            options={[{ value: '', label: w.none }, ...modifiers.map((p) => ({ value: p.id, label: presetName(p, locale) }))]}
            onChange={(id) => {
              const preset = modifiers.find((p) => p.id === id)
              if (!preset) return
              const was = PHOTO_PRESETS.find((p) => p.id === light.iconKey)
              apply({
                iconKey: preset.id,
                width: preset.width,
                height: preset.height,
                lightType: preset.props?.lightType as PhotoLightElement['lightType'],
                beamAngle: preset.props?.beamAngle as number,
                ...(was && light.name === was.name ? { name: preset.name } : {}),
              } as Partial<PhotoLightElement>)
            }}
          />
          <PpNumberField label={w.fAperture} value={light.beamAngle} unit="°" digits={0} locale={locale} onCommit={(v) => apply({ beamAngle: clamp(Math.round(v), 10, 180) })} />
        </div>
        {positionFields('z', w.fHeight, light.lightHeight, (cm) => apply({ lightHeight: Math.max(0, cm) }))}
        <div className="grid grid-cols-2 gap-2">
          {deg(w.fRotation, light.rotation, (v) => apply({ rotation: v }))}
          <PpNumberField label={w.fTilt} value={light.tilt ?? 0} unit="°" digits={0} locale={locale} onCommit={(v) => apply({ tilt: clamp(Math.round(v), -90, 90) } as Partial<PhotoLightElement>)} />
        </div>
        <div className="flex items-end gap-2">
          <PpSelectField
            className="flex-1"
            label={w.fAimAt}
            value={light.targetId ?? ''}
            options={targets}
            onChange={(id) => {
              const to = elements.find((e) => e.id === id)
              apply({
                targetId: id || undefined,
                ...(to ? { rotation: bearing(light, to), targetX: to.x, targetY: to.y, showTargetLine: true } : {}),
              } as Partial<PhotoLightElement>)
            }}
          />
          <PpControl
            icon={<IcPpAim size={16} />}
            aria-label={w.mAimSubject}
            title={w.mAimSubject}
            disabled={!target}
            onClick={() => target && apply({ rotation: bearing(light, target), targetX: target.x, targetY: target.y } as Partial<PhotoLightElement>)}
          />
        </div>
        <PpToggleRow label={w.fShowCone} checked={light.showCone !== false} onChange={(v) => apply({ showCone: v } as Partial<PhotoLightElement>)} />
      </>
    )
  } else if (el?.type === 'person') {
    const person = el as PhotoPersonElement
    title = w.inspectorSubject
    const key = poseKeyOf(person)
    subtitle = `${elementCode(person, elements)} · ${w.person} · ${w.poses[key]}`
    fields = (
      <>
        <PpTextField label={w.fName} value={person.name} onChange={(v) => update(person.id, { name: v })} />
        {positionFields('z', w.fElevation, person.elevation ?? 0, (cm) => apply({ elevation: Math.max(0, cm) }))}
        <div className="grid grid-cols-2 gap-2">
          {len(w.fStature, person.personHeight, (cm) => apply({ personHeight: clamp(cm, 20, 260) } as Partial<PhotoPersonElement>))}
          {deg(w.fRotation, person.rotation, (v) => apply({ rotation: v }))}
          {len(w.fWidth, person.width ?? 60, (cm) => apply({ width: Math.max(5, cm) }))}
          {len(w.fDepth, person.height ?? 45, (cm) => apply({ height: Math.max(5, cm) }))}
          <PpSelectField
            label={w.fPose}
            value={key}
            options={POSES.map((p) => ({ value: p.key, label: w.poses[p.key] }))}
            onChange={(k) => {
              const pose = POSES.find((p) => p.key === k)
              const preset = PHOTO_PRESETS.find((p) => p.id === pose?.asset)
              if (!pose || !preset) return
              apply({ iconKey: preset.id, pose: pose.pose, width: preset.width, height: preset.height } as Partial<PhotoPersonElement>)
            }}
          />
          <PpSelectField
            label={w.fLookAt}
            value={person.lookTargetId ?? ''}
            options={targets}
            onChange={(id) => {
              const to = elements.find((e) => e.id === id)
              apply({ lookTargetId: id || undefined, ...(to ? { rotation: bearing(person, to) } : {}) } as Partial<PhotoPersonElement>)
            }}
          />
        </div>
        <PpToggleRow label={w.fShowFootprint} checked={person.showFootprint === true} onChange={(v) => apply({ showFootprint: v } as Partial<PhotoPersonElement>)} />
      </>
    )
  } else if (el?.type === 'camera') {
    const cam = el as PhotoCameraElement
    title = w.inspectorCamera
    subtitle = `${elementCode(cam, elements)} · ${cam.focalLength} mm · ${cam.sensor}`
    const nearest = elements.filter((e) => e.type === 'person').sort((a, b) => distanceBetween(cam, a) - distanceBetween(cam, b))[0]
    fields = (
      <>
        <div className="grid grid-cols-2 gap-2">
          <PpNumberField label={w.fLens} value={cam.focalLength} unit="mm" digits={0} locale={locale} onCommit={(v) => apply({ focalLength: clamp(Math.round(v), 8, 800) } as Partial<PhotoCameraElement>)} />
          <PpSelectField label={w.fLensAperture} value={cam.aperture} options={APERTURES.map((a) => ({ value: a, label: a }))} onChange={(v) => apply({ aperture: v } as Partial<PhotoCameraElement>)} />
          <PpSelectField label={w.fShutter} value={cam.shutter} options={(SHUTTERS.includes(cam.shutter) ? SHUTTERS : [cam.shutter, ...SHUTTERS]).map((a) => ({ value: a, label: a }))} onChange={(v) => apply({ shutter: v } as Partial<PhotoCameraElement>)} />
          <PpSelectField label={w.fIso} value={String(cam.iso)} options={(ISOS.includes(cam.iso) ? ISOS : [cam.iso, ...ISOS]).map((a) => ({ value: String(a), label: String(a) }))} onChange={(v) => apply({ iso: Number(v) } as Partial<PhotoCameraElement>)} />
          <PpSelectField label={w.fSensor} value={cam.sensor} options={SENSORS.map((a) => ({ value: a, label: a }))} onChange={(v) => apply({ sensor: v } as Partial<PhotoCameraElement>)} />
          <PpSelectField label={w.fShotType} value={cam.shotType} options={Object.entries(w.shotTypes).map(([value, label]) => ({ value, label }))} onChange={(v) => apply({ shotType: v } as Partial<PhotoCameraElement>)} />
        </div>
        {positionFields('z', w.fHeight, cam.cameraHeight, (cm) => apply({ cameraHeight: Math.max(0, cm) } as Partial<PhotoCameraElement>))}
        <div className="grid grid-cols-2 gap-2">
          {deg(w.fRotation, cam.rotation, (v) => apply({ rotation: v }))}
          <PpNumberField label={w.fTilt} value={cam.tilt} unit="°" digits={0} locale={locale} onCommit={(v) => apply({ tilt: clamp(Math.round(v), -90, 90) } as Partial<PhotoCameraElement>)} />
        </div>
        <PpControl icon={<IcPpAim size={16} />} label={w.framingButton} onClick={() => onOpenFraming(cam.id)} className="w-full justify-start" />
        {nearest && (
          <p className="text-[10px] leading-[14px] text-muted">
            {elementLabel(nearest, elements)} · {formatNumber(toUnit(distanceBetween(cam, nearest), unit), locale, unit === 'cm' ? 0 : 2)} {unit}
          </p>
        )}
      </>
    )
  } else if (el) {
    title = w.inspectorObject
    subtitle = `${elementCode(el, elements)} · ${el.category ?? ''}`.replace(/ · $/, '')
    fields = (
      <>
        <PpTextField label={w.fName} value={el.name} onChange={(v) => update(el.id, { name: v })} />
        {positionFields('z', w.fElevation, el.elevation ?? 0, (cm) => apply({ elevation: Math.max(0, cm) }))}
        <div className="grid grid-cols-2 gap-2">
          {len(w.fWidth, el.width ?? 100, (cm) => apply({ width: Math.max(5, cm) }))}
          {len(w.fDepth, el.height ?? 100, (cm) => apply({ height: Math.max(5, cm) }))}
          {deg(w.fRotation, el.rotation, (v) => apply({ rotation: v }))}
          <PpNumberField label={w.fOpacity} value={Math.round(el.opacity * 100)} unit="%" digits={0} locale={locale} onCommit={(v) => apply({ opacity: clamp(v, 5, 100) / 100 })} />
        </div>
      </>
    )
  }

  const art = el ? resolvePhotoIcon(el) : undefined

  return (
    <aside aria-label={title} className="flex h-full w-[288px] flex-none flex-col border-l border-bord bg-panel">
      <PpPanelHeader title={el ? title : w.nothingSelected} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {el ? (
          <>
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 flex-none items-center justify-center overflow-hidden rounded-md">
                {art ? <img src={art.url} alt="" draggable={false} className="max-h-10 max-w-10 object-contain" /> : <IcCube size={20} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base leading-6 font-semibold text-ink">{el.label || el.name}</p>
                <p className="truncate text-[10px] leading-[14px] font-medium text-muted">{subtitle}</p>
              </div>
              <PpControl
                ref={moreRef}
                icon={<IcCommonMoreCommands size={16} />}
                aria-label={w.moreCommands}
                title={w.moreCommands}
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((o) => !o)}
              />
              <PpMenu
                anchorRef={moreRef}
                open={moreOpen}
                onClose={() => setMoreOpen(false)}
                heading={el.label || el.name}
                label={w.moreCommands}
                align="end"
                rows={[
                  { id: 'dup', label: w.duplicate, icon: <IcPpDuplicate size={16} />, onSelect: () => duplicate(el.id) },
                  { id: 'lock', label: el.locked ? w.unlock : w.lock, icon: el.locked ? <IcPanelsObjectUnlock size={16} /> : <IcPanelsObjectLock size={16} />, onSelect: () => apply({ locked: !el.locked }) },
                  { id: 'del', label: w.delete, onSelect: () => remove(el.id) },
                ]}
              />
            </div>
            {fields}
          </>
        ) : (
          <p className="text-xs leading-[18px] text-muted">{w.nothingSelectedHint}</p>
        )}

        <div className="h-px flex-none bg-bord" />
        <div className="flex h-6 flex-none items-center justify-between">
          <span className={SECTION}>{w.setObjects}</span>
          <span className="text-[10px] font-medium text-muted">{elements.length}</span>
        </div>
        <PhotoSceneObjects className="max-h-64 overflow-y-auto" />

        {el && (
          <div className="grid grid-cols-2 gap-2">
            <PpControl icon={<IcPpDuplicate size={16} />} label={w.duplicate} onClick={() => duplicate(el.id)} className="justify-center border-bord" />
            <PpControl
              icon={el.locked ? <IcPanelsObjectUnlock size={16} /> : <IcPanelsObjectLock size={16} />}
              label={el.locked ? w.unlock : w.lock}
              onClick={() => apply({ locked: !el.locked })}
              className="justify-center border-bord"
            />
          </div>
        )}
      </div>
    </aside>
  )
}
