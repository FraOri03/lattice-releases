import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { PHOTO_PRESETS } from '@/lib/photo/library'
import { POWER_INTENSITY, bearing, distanceBetween, isFlashLight, powerLabel, FLASH_ICON_IDS, PHOTO_UNITS, stopOfIntensity } from '@/lib/photo/room'
import { IcBoardModel3d } from '@/components/lattice-glyphs/board'
import { IcCommonChevronDown, IcCommonMoreCommands, IcCommonPan, IcCommonSelect } from '@/components/lattice-glyphs/common'
import { IcMotionAlignDistribute, IcMotionTransformSnapGuides } from '@/components/lattice-glyphs/motion'
import { IcPanelsObjectLock, IcPanelsObjectUnlock } from '@/components/lattice-glyphs/panels'
import { IcPpBeam, IcPpCamera, IcPpDuplicate, IcPpEnvironment, IcPpLight, IcPpMeasure, IcPpSubject } from '@/components/photo/photoGlyphs'
import { PpControl, PpMenu, type PpMenuRowSpec } from '@/components/photo/pp'
import { insert, setupRows, type PhotoActions } from '@/components/photo/PhotoMenus'
import { presetName } from '@/components/photo/PhotoLibraryPanel'
import { useStudioWords } from '@/components/photo/studioWords'
import type { PhotoElement, PhotoLightElement, PhotoUnit } from '@/types/photo'

type MenuId = 'select' | 'pan' | 'camera' | 'light' | 'subject' | 'environment' | 'measure' | 'snap' | 'align' | 'more'

const UNIT_LABEL: Record<PhotoUnit, 'unitM' | 'unitCm' | 'unitFt'> = { m: 'unitM', cm: 'unitCm', ft: 'unitFt' }

/** An icon with the small chevron that says a menu opens, as the frames' 36 px buttons are drawn. */
const withChevron = (icon: ReactNode) => (
  <span className="flex items-center gap-0.5">
    {icon}
    <IcCommonChevronDown size={8} aria-hidden />
  </span>
)

/**
 * The canvas toolbar of the frames — select, pan, cameras, lights, subjects,
 * environment, measure, snapping, align, more — plus send to 3D, which builds
 * the shot's set in the 3D Studio (2026-11-21), and render the light, drawn
 * off until a render engine exists. It sits bottom centre, where the other
 * toolbars of the app do. Each button opens its menu.
 */
export function PhotoCanvasToolbar({ actions, onSendTo3d }: { actions: PhotoActions; onSendTo3d?: () => void }) {
  const w = useStudioWords()
  const locale = useLocale()
  const tool = usePhotoStore((s) => s.tool)
  const setTool = usePhotoStore((s) => s.setTool)
  const [open, setOpen] = useState<MenuId | null>(null)
  const refs: Record<MenuId, RefObject<HTMLButtonElement | null>> = {
    select: useRef<HTMLButtonElement | null>(null),
    pan: useRef<HTMLButtonElement | null>(null),
    camera: useRef<HTMLButtonElement | null>(null),
    light: useRef<HTMLButtonElement | null>(null),
    subject: useRef<HTMLButtonElement | null>(null),
    environment: useRef<HTMLButtonElement | null>(null),
    measure: useRef<HTMLButtonElement | null>(null),
    snap: useRef<HTMLButtonElement | null>(null),
    align: useRef<HTMLButtonElement | null>(null),
    more: useRef<HTMLButtonElement | null>(null),
  }

  // what the menus' rows read: subscribed, so a menu built now is not one built before the last click
  usePhotoStore((s) => s.shots)
  usePhotoStore((s) => s.activeShotId)
  usePhotoStore((s) => s.selectedElementId)
  usePhotoStore((s) => s.room)
  usePhotoStore((s) => s.gridSnap)
  usePhotoStore((s) => s.snapObjects)
  usePhotoStore((s) => s.snapRotation)
  usePhotoStore((s) => s.showQuotes)
  const state = usePhotoStore.getState()
  const shot = state.shots.find((s) => s.id === state.activeShotId) ?? state.shots[0]
  const elements: PhotoElement[] = shot?.elements ?? []
  const selected = elements.find((e) => e.id === state.selectedElementId)
  const room = state.room
  const noneSelected = !selected

  const select = (id: string | null) => state.selectElement(id)
  const lightSelected = selected?.type === 'light' ? (selected as PhotoLightElement) : undefined
  const soon = { disabled: true, hint: w.comingSoon }

  const modifiers = PHOTO_PRESETS.filter((p) => p.id.startsWith('lighting.') && (lightSelected ? FLASH_ICON_IDS.has(p.id) === isFlashLight(lightSelected) : FLASH_ICON_IDS.has(p.id)))

  const rows: Record<MenuId, { heading: string; rows: PpMenuRowSpec[] }> = {
    select: {
      heading: w.mSelection,
      rows: [
        { id: 'sel', label: w.mSelect, shortcut: 'V', icon: <IcCommonSelect size={16} />, checked: tool === 'select', onSelect: () => setTool('select') },
        { id: 'multi', label: w.mMultiple, icon: <IcCommonSelect size={16} />, ...soon },
        { id: 'dup', label: w.mDuplicateSelection, icon: <IcPpDuplicate size={16} />, disabled: noneSelected, onSelect: () => selected && state.duplicateElement(selected.id) },
        {
          id: 'lock',
          label: selected?.locked ? w.mUnlockSelection : w.mLockSelection,
          icon: selected?.locked ? <IcPanelsObjectUnlock size={16} /> : <IcPanelsObjectLock size={16} />,
          disabled: noneSelected,
          onSelect: () => {
            if (!selected) return
            state.updateElement(selected.id, { locked: !selected.locked })
            state.pushHistory()
          },
        },
        { id: 'none', label: w.mDeselect, disabled: noneSelected, onSelect: () => select(null) },
      ],
    },
    pan: {
      heading: w.mNavigation,
      rows: [
        { id: 'move', label: w.mMoveCanvas, shortcut: 'H', icon: <IcCommonPan size={16} />, checked: tool === 'pan', onSelect: () => setTool('pan') },
        { id: 'fit', label: w.mFitSet, onSelect: () => state.sendViewCommand('fit') },
        { id: 'center', label: w.mCenterSelection, disabled: noneSelected, onSelect: () => state.sendViewCommand('center') },
        { id: 'z100', label: w.mZoom100, onSelect: () => state.sendViewCommand('zoom100') },
      ],
    },
    camera: {
      heading: w.mCameras,
      rows: [
        { id: 'ins', label: w.mInsertCamera, shortcut: 'C', icon: <IcPpCamera size={16} />, onSelect: insert('cameras.dslr') },
        ...(['cameras.mirrorless', 'cameras.dslr', 'cameras.cinema'] as const).map((id) => ({
          id,
          label: presetName(PHOTO_PRESETS.find((p) => p.id === id)!, locale),
          icon: <IcPpCamera size={16} />,
          onSelect: insert(id),
        })),
        {
          id: 'params',
          label: w.mCameraParameters,
          disabled: !elements.some((e) => e.type === 'camera'),
          onSelect: () => actions.openFraming(selected?.type === 'camera' ? selected.id : undefined),
        },
      ],
    },
    light: {
      heading: w.mLights,
      rows: [
        { id: 'ins', label: w.mInsertLight, shortcut: 'L', icon: <IcPpLight size={16} />, onSelect: insert('lighting.octa') },
        { id: 'key', label: w.mKeyLight, icon: <IcPpLight size={16} />, onSelect: insert('lighting.softbox', { lightRole: 'key' }) },
        { id: 'fill', label: w.mFillLight, icon: <IcPpLight size={16} />, onSelect: insert('lighting.umbrella', { lightRole: 'fill', powerStop: 3, intensity: POWER_INTENSITY[3] }) },
        { id: 'rim', label: w.mRimLight, icon: <IcPpLight size={16} />, onSelect: insert('lighting.strip', { lightRole: 'rim' }) },
        {
          id: 'mod',
          label: w.mModifier,
          submenu: {
            heading: w.mModifier,
            rows: modifiers.map((p) => ({
              id: p.id,
              label: presetName(p, locale),
              checked: lightSelected?.iconKey === p.id,
              onSelect: () => {
                if (!lightSelected) {
                  insert(p.id)()
                  return
                }
                state.updateElement(lightSelected.id, {
                  iconKey: p.id,
                  width: p.width,
                  height: p.height,
                  lightType: p.props?.lightType as PhotoLightElement['lightType'],
                  beamAngle: p.props?.beamAngle as number,
                } as Partial<PhotoLightElement>)
                state.pushHistory()
              },
            })),
          },
        },
        {
          id: 'power',
          label: w.mPower,
          disabled: !lightSelected || !isFlashLight(lightSelected),
          hint: w.fPower,
          submenu: {
            heading: w.mPower,
            rows: POWER_INTENSITY.map((_, stop) => ({
              id: String(stop),
              label: powerLabel(stop, locale),
              checked: lightSelected ? (lightSelected.powerStop ?? stopOfIntensity(lightSelected.intensity)) === stop : false,
              onSelect: () => {
                if (!lightSelected) return
                state.updateElement(lightSelected.id, { powerStop: stop } as Partial<PhotoLightElement>)
                state.pushHistory()
              },
            })),
          },
        },
        {
          id: 'aim',
          label: w.mAimSubject,
          icon: <IcPpSubject size={16} />,
          disabled: !lightSelected || !elements.some((e) => e.type === 'person'),
          onSelect: () => {
            if (!lightSelected) return
            const subject = elements.filter((e) => e.type === 'person').sort((a, b) => distanceBetween(lightSelected, a) - distanceBetween(lightSelected, b))[0]
            if (!subject) return
            state.updateElement(lightSelected.id, { rotation: bearing(lightSelected, subject), targetId: subject.id, targetX: subject.x, targetY: subject.y, showTargetLine: true } as Partial<PhotoLightElement>)
            state.pushHistory()
          },
        },
      ],
    },
    subject: {
      heading: w.mSubjects,
      rows: [
        { id: 'ins', label: w.mInsertSubject, icon: <IcPpSubject size={16} />, onSelect: insert('subjects.standing') },
        ...(
          [
            ['subjects.seated', 'sitting'],
            ['subjects.arms', 'arms'],
            ['subjects.walking', 'walking'],
            ['subjects.kneeling', 'kneeling'],
          ] as const
        ).map(([id, key]) => ({ id, label: w.poses[key], icon: <IcPpSubject size={16} />, onSelect: insert(id) })),
      ],
    },
    environment: {
      heading: w.mEnvironment,
      rows: [
        ...(['environment.wall', 'environment.corner', 'environment.door', 'environment.window', 'environment.backdrop', 'environment.cyc'] as const).map((id) => ({
          id,
          label: presetName(PHOTO_PRESETS.find((p) => p.id === id)!, locale),
          icon: <IcPpEnvironment size={16} />,
          onSelect: insert(id),
        })),
        { id: 'browse', label: w.mBrowseLibrary, onSelect: () => actions.openBrowser('environment') },
      ],
    },
    measure: {
      heading: w.mMeasures,
      rows: [
        { id: 'dist', label: w.mMeasureDistance, shortcut: 'M', icon: <IcPpMeasure size={16} />, checked: tool === 'measure', onSelect: () => setTool('measure') },
        { id: 'room', label: w.mRoomSize, onSelect: actions.openRoom },
        { id: 'quotes', label: w.mShowQuotes, checked: state.showQuotes, onSelect: () => state.toggleQuotes() },
        {
          id: 'units',
          label: w.mUnits,
          submenu: {
            heading: w.mUnits,
            rows: PHOTO_UNITS.map((u) => ({ id: u, label: w[UNIT_LABEL[u]], checked: room.unit === u, onSelect: () => state.setRoom({ unit: u }) })),
          },
        },
      ],
    },
    snap: {
      heading: w.mSnapping,
      rows: [
        { id: 'grid', label: w.mSnapGrid, checked: state.gridSnap, onSelect: () => state.toggleSnap() },
        { id: 'step', label: w.mSnapStep(`${room.gridStep} cm`), onSelect: actions.openRoom },
        { id: 'objects', label: w.mSnapObjects, checked: state.snapObjects, onSelect: () => state.toggleSnapObjects() },
        { id: 'rot', label: w.mSnapRotation, checked: state.snapRotation, onSelect: () => state.toggleSnapRotation() },
      ],
    },
    align: {
      heading: w.mAlignment,
      rows: [
        ...(
          [
            ['left', w.mAlignLeft],
            ['center', w.mAlignCenter],
            ['right', w.mAlignRight],
            ['top', w.mAlignTop],
            ['bottom', w.mAlignBottom],
          ] as const
        ).map(([edge, label]) => ({
          id: edge,
          label,
          disabled: noneSelected || !!selected?.locked,
          hint: w.mSelectSeveral,
          onSelect: () => {
            if (!selected) return
            const halfW = (selected.width ?? 0) / 2
            const halfH = (selected.height ?? 0) / 2
            const to: Partial<PhotoElement> =
              edge === 'left' ? { x: -room.width / 2 + halfW }
              : edge === 'right' ? { x: room.width / 2 - halfW }
              : edge === 'top' ? { y: -room.depth / 2 + halfH }
              : edge === 'bottom' ? { y: room.depth / 2 - halfH }
              : { x: 0, y: 0 }
            state.updateElement(selected.id, to)
            state.pushHistory()
          },
        })),
        // lining several objects up needs several selected: the plan selects one at a time
        { id: 'dh', label: w.mDistributeH, disabled: true, hint: w.mSelectSeveral },
        { id: 'dv', label: w.mDistributeV, disabled: true, hint: w.mSelectSeveral },
      ],
    },
    more: { heading: w.setup, rows: setupRows(w, actions) },
  }

  const button = (id: MenuId, icon: ReactNode, label: string, extra: { pressed?: boolean; onPress?: () => void } = {}) => (
    <>
      <PpControl
        ref={refs[id]}
        icon={id === 'more' ? icon : withChevron(icon)}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open === id}
        pressed={extra.pressed || open === id}
        className="!px-1.5"
        onClick={() => {
          extra.onPress?.()
          setOpen(open === id ? null : id)
        }}
      />
      <PpMenu
        anchorRef={refs[id]}
        open={open === id}
        onClose={() => setOpen((cur) => (cur === id ? null : cur))}
        heading={rows[id].heading}
        rows={rows[id].rows}
        label={label}
        prefer="above"
      />
    </>
  )

  return (
    <div
      role="toolbar"
      aria-label={w.canvasToolbar}
      className="absolute bottom-4 left-1/2 z-20 flex h-12 -translate-x-1/2 items-center gap-1 rounded-xl border border-bord bg-panel px-2 shadow-xl"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {button('select', <IcCommonSelect size={16} />, w.tSelect, { pressed: tool === 'select', onPress: () => setTool('select') })}
      {button('pan', <IcCommonPan size={16} />, w.tPan, { pressed: tool === 'pan', onPress: () => setTool('pan') })}
      {button('camera', <IcPpCamera size={16} />, w.tCamera)}
      {button('light', <IcPpLight size={16} />, w.tLight)}
      {button('subject', <IcPpSubject size={16} />, w.tSubject)}
      {button('environment', <IcPpEnvironment size={16} />, w.tEnvironment)}
      {button('measure', <IcPpMeasure size={16} />, w.tMeasure, { pressed: tool === 'measure' })}
      {button('snap', <IcMotionTransformSnapGuides size={16} />, w.tSnap)}
      {button('align', <IcMotionAlignDistribute size={16} />, w.tAlign)}
      {button('more', <IcCommonMoreCommands size={16} />, w.moreCommands)}
      <span className="mx-1 h-6 w-px flex-none bg-bord" aria-hidden />
      <PpControl icon={<IcBoardModel3d size={16} />} aria-label={w.sendTo3d} title={`${w.sendTo3d} — ${w.sendTo3dHint}`} disabled={!onSendTo3d} onClick={onSendTo3d} />
      <PpControl icon={<IcPpBeam size={16} />} aria-label={w.renderLight} title={`${w.renderLight} — ${w.comingSoon}`} disabled />
    </div>
  )
}
