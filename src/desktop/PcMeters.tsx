import type { ReactNode, SVGProps } from 'react'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { toast } from '@/components/ui/Toaster'
import { Bar, Figure, LOW, Ring, useMeterCard } from '@/components/sidebar/meterParts'
import { useLocale } from '@/lib/i18n'
import { formatBytes } from '@/lib/media'
import { useDesktopCopy } from './desktopMessages'
import { usePcMeters, usePcReading } from './performance'

const glyph = (path: ReactNode) =>
  function Glyph({ size = 15, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...rest}>
        {path}
      </svg>
    )
  }
const ICONS = {
  cpu: glyph(<path d="M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM10 10h4v4h-4zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" />),
  memory: glyph(<path d="M4 7h16a1 1 0 0 1 1 1v9H3V8a1 1 0 0 1 1-1zM7 11v2M12 11v2M17 11v2M6 17v3M10 17v3M14 17v3M18 17v3" />),
  gpu: glyph(<path d="M3 5v15M3 7h17a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM7 17v2.5h6V17" />),
  vram: glyph(<path d="M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5" />),
}
type MeterId = keyof typeof ICONS
const IDS = ['cpu', 'memory', 'gpu', 'vram'] as const

/** How often the PC is read: seldom for four rings, every second for somebody reading the figures. */
const GLANCE_MS = 3000
const WATCH_MS = 1000

/** What is left of a whole, for a ring that fills with what is used. */
const left = (used: number | null | undefined, total = 1) => (used === null || used === undefined ? null : 1 - used / total)

/**
 * How hard the PC is working (47.6), as four rings under the ones for what is
 * left. In the Windows program only: a browser cannot know any of it.
 */
export default function PcMeters() {
  const t = useDesktopCopy()
  const locale = useLocale() === 'it' ? 'it-IT' : 'en-GB'
  const { open, close, anchor, button, card } = useMeterCard()
  const pc = usePcReading(open ? WATCH_MS : GLANCE_MS)
  const show = usePcMeters((s) => s.show)
  const main = pc?.gpus[0]

  const share = (n: number | null | undefined) =>
    n === null || n === undefined ? t.unknown : new Intl.NumberFormat(locale, { style: 'percent' }).format(n)
  const bytes = (n: number | null | undefined) => {
    if (n === null || n === undefined) return t.unknown
    return n >= 1024 ** 4 ? `${(n / 1024 ** 4).toFixed(1)} TB` : formatBytes(n) || '0 B'
  }

  const meters: Record<MeterId, { label: string; left: number | null }> = {
    cpu: { label: t.cpu, left: left(pc?.cpu) },
    memory: { label: t.memory, left: left(pc?.memory?.used, pc?.memory?.total) },
    gpu: { label: t.gpu, left: left(main?.load) },
    vram: { label: t.vram, left: left(main?.used, main?.total) },
  }
  const spoken = IDS.map((id) => {
    const { label, left } = meters[id]
    return `${label}: ${left === null ? t.unknown : share(1 - left)}${left !== null && left < LOW ? `, ${t.high}` : ''}`
  }).join('; ')

  const section = (label: string, value: string, id: MeterId | null, body: ReactNode) => {
    const Icon = id && ICONS[id]
    return (
      <section key={label} aria-label={label} className="flex flex-col gap-2 py-4">
        <h3 className="flex items-center gap-2 text-[14px] font-bold text-ink">
          {Icon && <Icon size={14} className="flex-none" />}
          <span className="min-w-0 flex-1 leading-tight">{label}</span>
          <span className="tabular-nums">{value}</span>
        </h3>
        {body}
      </section>
    )
  }
  const unread = <p className="text-muted">{t.unread}</p>

  return (
    <>
      <button ref={anchor} {...button} aria-label={`${t.pc}. ${spoken}`}>
        {IDS.map((id) => (
          <Ring key={id} left={meters[id].left} icon={ICONS[id]} />
        ))}
      </button>
      <AnchoredPopover
        anchorRef={anchor}
        open={open}
        onClose={close}
        placement="side"
        role="dialog"
        label={t.pc}
        className="w-[320px] max-w-[calc(100vw-16px)] overflow-y-auto"
      >
        <div {...card}>
          {section(
            t.cpu,
            share(pc?.cpu),
            'cpu',
            pc?.cpu == null ? (
              unread
            ) : (
              <>
                <Bar left={meters.cpu.left} />
                <Figure label={t.lattice} value={share(pc.latticeCpu)} />
              </>
            ),
          )}
          {section(
            t.memory,
            share(pc?.memory ? pc.memory.used / pc.memory.total : null),
            'memory',
            pc?.memory ? (
              <>
                <Bar left={meters.memory.left} />
                <Figure label={t.inUse} value={t.of(bytes(pc.memory.used), bytes(pc.memory.total))} />
                <Figure label={t.lattice} value={bytes(pc.latticeMemory)} />
              </>
            ) : (
              unread
            ),
          )}
          {pc?.gpus.map((gpu) =>
            section(
              gpu.name || t.gpu,
              share(gpu.load),
              'gpu',
              <>
                <Bar left={left(gpu.load)} />
                <Figure label={t.lattice} value={share(gpu.lattice)} />
                <Figure label={gpu.own ? t.vram : t.sharedVram} value={gpu.used === null ? t.unknown : t.of(bytes(gpu.used), bytes(gpu.total))} />
                <Figure label={t.latticeVram} value={bytes(gpu.latticeUsed)} />
              </>,
            ),
          )}
          {pc && !pc.gpus.length && section(t.gpu, t.unknown, 'gpu', unread)}
          {pc?.disk &&
            section(
              t.disk(pc.disk.name),
              share(1 - pc.disk.free / pc.disk.total),
              null,
              <>
                <Bar left={pc.disk.free / pc.disk.total} />
                <p className="text-muted">{t.freeOf(bytes(pc.disk.free), bytes(pc.disk.total))}</p>
              </>,
            )}
          <div className="flex flex-col gap-3 py-4">
            <p className="text-muted">{t.note}</p>
            <button
              type="button"
              className="btn"
              onClick={() => {
                close()
                show(false)
                toast.info(t.hidden, t.hiddenHow)
              }}
            >
              {t.hide}
            </button>
          </div>
        </div>
      </AnchoredPopover>
    </>
  )
}
