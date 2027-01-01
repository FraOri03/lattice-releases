import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useMediaDeviceSelect } from '@livekit/components-react'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { useCall } from './CallProvider'
import { callCopy } from '@/lib/i18n/callMessages'
import { useLocale } from '@/lib/i18n'
import {
  IcCheck,
  IcChevronDown,
  IcMic,
  IcMicOff,
  IcPhoneOff,
  IcScreenShare,
  IcVideo,
  IcVideoOff,
} from '@/components/Icons'

/**
 * Mic / camera / screen share / leave, plus the device menu.
 *
 * Controls the role cannot use are hidden rather than shown broken — but that
 * is only a courtesy: the server already refused those capabilities in the
 * signed token, so hiding them cannot be the security boundary.
 *
 * Every toggle is an `aria-pressed` button whose state is carried by an icon
 * shape (a slashed mic, a slashed camera) and not by colour alone.
 */
export function MediaControls({ compact = false }: { compact?: boolean }) {
  const {
    capabilities,
    micOn,
    cameraOn,
    screenOn,
    toggleMic,
    toggleCamera,
    toggleScreenShare,
    leave,
  } = useCall()

  const c = callCopy[useLocale()]
  const size = compact ? 14 : 15

  return (
    <div className="flex items-center gap-0.5">
      {capabilities?.audio && (
        <ControlButton
          onClick={() => void toggleMic()}
          active={micOn}
          label={micOn ? c.mute : c.unmute}
          title={micOn ? c.mute : c.unmute}
        >
          {micOn ? <IcMic size={size} /> : <IcMicOff size={size} />}
        </ControlButton>
      )}
      {capabilities?.video && (
        <ControlButton
          onClick={() => void toggleCamera()}
          active={cameraOn}
          label={cameraOn ? c.cameraOff : c.cameraOn}
          title={cameraOn ? c.cameraOff : c.cameraOn}
        >
          {cameraOn ? <IcVideo size={size} /> : <IcVideoOff size={size} />}
        </ControlButton>
      )}
      {capabilities?.screenShare && (
        <ControlButton
          onClick={() => void toggleScreenShare()}
          active={screenOn}
          label={screenOn ? c.shareStop : c.share}
          title={screenOn ? c.shareStop : c.share}
        >
          <IcScreenShare size={size} />
        </ControlButton>
      )}
      <DeviceMenu />
      <button
        type="button"
        onClick={() => void leave()}
        aria-label={c.leave}
        title={c.leave}
        className="ml-0.5 flex cursor-pointer items-center justify-center rounded-md px-2 py-1.5 text-danger hover:bg-[#f24822]/15 focus-visible:ring-2 focus-visible:ring-[#f24822] focus-visible:outline-none"
      >
        <IcPhoneOff size={size} />
      </button>
    </div>
  )
}

function ControlButton({
  onClick,
  active,
  label,
  title,
  children,
}: {
  onClick: () => void
  active: boolean
  label: string
  title: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={title}
      className={`flex cursor-pointer items-center justify-center rounded-md px-2 py-1.5 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
        active ? 'bg-panel2 text-ink' : 'text-muted hover:bg-panel2 hover:text-ink'
      }`}
    >
      {children}
    </button>
  )
}

/**
 * Input picker. Devices are only enumerated when the menu is opened, so simply
 * being in a call never touches the camera or the microphone.
 */
function DeviceMenu() {
  const c = callCopy[useLocale()]
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // the wrapper is the layer, which is what makes the trigger inside it count
  // as inside without being listed
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: ref })

  const items = () => [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
  // the list arrives after the menu does: LiveKit asks the browser for it
  useEffect(() => {
    if (!open) return
    const first = setTimeout(() => items()[0]?.focus(), 60)
    return () => clearTimeout(first)
  }, [open])

  const onKeyDown = (e: KeyboardEvent) => {
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
    if (to !== undefined && all.length) {
      e.preventDefault()
      all.at(to % all.length)?.focus()
    } else if (e.key === 'Escape') ref.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus()
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={c.devices}
        title={c.devices}
        className="flex cursor-pointer items-center justify-center rounded-md px-1 py-1.5 text-muted hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <IcChevronDown size={12} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={c.deviceMenu}
          onKeyDown={onKeyDown}
          className="popover-in-up absolute right-0 bottom-9 z-50 w-60 rounded-xl border border-bord bg-panel p-1 shadow-xl"
        >
          <DeviceList kind="audioinput" label={c.microphone} />
          <DeviceList kind="videoinput" label={c.camera} />
        </div>
      )}
    </div>
  )
}

function DeviceList({ kind, label }: { kind: MediaDeviceKind; label: string }) {
  const c = callCopy[useLocale()]
  const { devices, activeDeviceId, setActiveMediaDevice } = useMediaDeviceSelect({ kind })
  return (
    <div className="mb-1 last:mb-0">
      <p className="px-2 py-1 text-[10px] font-semibold tracking-widest text-muted uppercase">
        {label}
      </p>
      {devices.length === 0 && (
        <p className="px-2 pb-1 text-[11px] text-muted">
          {c.noDevice(label.toLowerCase())}
        </p>
      )}
      {devices.map((d, i) => (
        <button
          key={d.deviceId || i}
          role="menuitemradio"
          aria-checked={d.deviceId === activeDeviceId}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-muted hover:bg-panel2 hover:text-ink focus:bg-panel2 focus:outline-none"
          onClick={() => void setActiveMediaDevice(d.deviceId)}
        >
          <span className="flex-1 truncate">{d.label || `${label} ${i + 1}`}</span>
          {d.deviceId === activeDeviceId && <IcCheck size={12} aria-hidden />}
        </button>
      ))}
    </div>
  )
}
