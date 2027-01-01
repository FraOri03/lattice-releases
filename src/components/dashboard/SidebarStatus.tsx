import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { formatDollars, runwayHours } from '@/lib/infra/runpodCredit'
import { useRunPodCredit } from '@/lib/admin/useRunPodCredit'
import { formatBytes } from '@/lib/media'
import { useStorageEstimate } from '@/lib/storage/useStorageEstimate'
import { usageSegments, vaultUsage, type UsageSegmentKey } from '@/lib/storage/vaultUsage'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { IcChevronDown, IcInfo, IcSettings } from '@/components/Icons'

/**
 * The states at the foot of the dashboard's navigation.
 *
 * These are 13.3's **shape (1), "reserved and named"**: the row exists, states
 * that the integration does not, and explains why nothing is estimated. The
 * document calls this "the right default for anything structural", and names
 * these exact two rows as the pattern to copy.
 *
 * Which is why one of them still reads *off*, and that is the point rather
 * than an omission:
 *
 * - **RunPod** was reserved here for phase 21, because nothing read RunPod and
 *   a balance invented from nothing would be the one thing the row exists to
 *   avoid. It reads now — but only for an administrator, because the
 *   balance is the operator's account's — and the rule did not change: each
 *   figure is what RunPod reported, a dash is what it did not, and a reading
 *   that could not be taken says why instead of keeping the last number.
 * - **System** (CPU, memory, GPU, disk, network) is marked *not planned* in
 *   13.3: a browser cannot read any of it without a native host. The row says
 *   so instead of reporting a plausible-looking guess.
 * - **Storage** is the partial one, and less partial with every phase.
 *
 * ## As the owner's frames draw it (37.19)
 *
 * One card, *Status*, with its count: a row per state — its dot, its name,
 * its reading as a pill — and the settings and the shortcuts at its foot.
 * A row opens its state as a card of its own beside the navigation, where
 * there is room for a figure per line: Storage's usage drawn as a bar split
 * by what takes the room, the categories with their size and count, the free
 * space, the Drive copy, and the way to the full table in Settings › Storage.
 * Glanced at, the column says what is on; asked, it says how much and why —
 * the reasoning stays behind the info buttons, one per state.
 */

/** The vault's three parts, in the order they stack in the bar. */
const SEGMENT_COLOR: Record<UsageSegmentKey, string> = {
  assets: 'var(--accent)',
  documents: '#14ae5c',
  trash: '#ffa629',
}

type StateId = 'runpod' | 'system' | 'storage'

/** A state, in the card: its dot, its name, its reading as a pill — Storage's under its name, in the accent. */
function StateRow({
  label,
  value,
  live,
  open,
  anchor,
  onToggle,
}: {
  label: string
  value: string
  /** A live reading gets the accent; a reserved one stays grey. */
  live?: boolean
  open: boolean
  anchor: RefObject<HTMLButtonElement | null>
  onToggle: () => void
}) {
  return (
    <button
      ref={anchor}
      type="button"
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onToggle}
      className="flex w-full cursor-pointer items-center gap-2.5 border-b border-bord px-3 py-2.5 text-left hover:bg-panel2/60 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset"
    >
      <span aria-hidden className={`h-2 w-2 flex-none rounded-full ${live ? 'bg-accent' : 'bg-muted/50'}`} />
      {live ? (
        <span className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
          <span className="max-w-full truncate text-[12px] leading-4 font-semibold text-ink">{label}</span>
          <span className="max-w-full truncate rounded-full bg-accent/10 px-2 py-0.5 text-[11px] leading-4 font-semibold text-accent">
            {value}
          </span>
        </span>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-ink">{label}</span>
          <span className="flex-none rounded-full bg-panel2 px-2 py-0.5 text-[11px] leading-4 font-semibold text-muted">{value}</span>
        </>
      )}
      <IcChevronDown size={11} aria-hidden className={`flex-none text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  )
}

/**
 * One labelled figure.
 *
 * **The label is the fixed half and the value is the one that yields**: with
 * the value fixed and the label truncating, a long value collapsed its label
 * to nothing — free space did exactly that in Italian, where it read as a
 * quota that was full. A value that still does not fit wraps rather than
 * truncating: half a figure with an ellipsis through it is worse than a figure
 * on two lines.
 */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[11px] leading-4">
      <span className="flex-none text-muted">{label}</span>
      <span className="min-w-0 text-right font-semibold text-ink">{value}</span>
    </div>
  )
}

/** A part of the vault, with the colour it has in the bar above it. */
function Category({ tone, label, value }: { tone: string; label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg bg-panel2 px-2.5 py-2 text-[11px] leading-4">
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="h-1.5 w-1.5 flex-none rounded-full" style={{ background: tone }} />
        <span className="truncate text-muted">{label}</span>
      </span>
      <span className="flex-none font-semibold text-ink">{value}</span>
    </li>
  )
}

/** A state opened: its name and reading at the head — the reading closes it — then what it has to say. */
function StateCard({
  label,
  value,
  live,
  closeLabel,
  onClose,
  children,
}: {
  label: string
  value: string
  live?: boolean
  closeLabel: string
  onClose: () => void
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement | null>(null)
  // in on opening, back to the row on closing — however it closes
  useFocusTrap({ open: true, surface })
  return (
    <div ref={surface} className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span aria-hidden className={`h-1.5 w-1.5 flex-none rounded-full ${live ? 'bg-accent' : 'bg-muted/50'}`} />
          <h3 className="text-[12px] leading-4 font-semibold text-ink">{label}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          title={closeLabel}
          className="flex w-fit cursor-pointer items-center gap-1.5 rounded text-[11px] leading-4 font-semibold text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {value}
          <IcChevronDown size={11} aria-hidden className="rotate-180 text-muted" />
        </button>
      </div>
      {children}
    </div>
  )
}

export function SidebarStatus() {
  const t = useI18n()
  const openSettings = useStore((s) => s.openSettings)
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen)
  const provider = useSyncStore((s) => s.provider)
  const driveUsage = useSyncStore((s) => s.driveUsage)
  const estimate = useStorageEstimate()
  const assets = useStore((s) => s.assets)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const boards = useStore((s) => s.boards)
  const trashedDrawings = useStore((s) => s.trashedDrawings)
  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)
  const locale = useLocale()
  const { view: credit, refresh: refreshCredit } = useRunPodCredit()
  const [open, setOpen] = useState<StateId | null>(null)
  // opening the card asks again when the reading it holds has gone stale
  useEffect(() => {
    if (open === 'runpod') refreshCredit()
  }, [open, refreshCredit])
  const anchors: Record<StateId, RefObject<HTMLButtonElement | null>> = {
    runpod: useRef<HTMLButtonElement | null>(null),
    system: useRef<HTMLButtonElement | null>(null),
    storage: useRef<HTMLButtonElement | null>(null),
  }

  const usage = vaultUsage(
    { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, trashedDrawings },
    workspaces,
    estimate,
    Date.now(),
  )
  const segments = usageSegments(usage)
  const synced = provider !== 'none'
  const dash = '—'
  const size = (n: number) => formatBytes(n) || '0 B'

  const sliceLabel: Record<UsageSegmentKey, string> = {
    assets: t.status.assets,
    documents: t.status.documentsAndIndexes,
    trash: t.status.trash,
  }
  const sliceValue = (key: UsageSegmentKey, bytes: number) => {
    if (key === 'assets') return t.status.vaultLine(size(bytes), usage.assetFiles)
    if (key === 'trash') return t.status.trashLine(size(bytes), usage.trashCount)
    return t.status.vaultLine(size(bytes), usage.docFiles)
  }

  const money = (usd: number) => formatDollars(locale, usd)
  const reading = credit.status === 'ready' ? credit.reading : null
  const runway = reading?.state === 'ok' ? runwayHours(reading.balanceUsd, reading.spendPerHourUsd) : null
  const runpodValue =
    credit.status === 'loading'
      ? t.status.measuring
      : credit.status === 'failed'
        ? t.status.runpodUnavailablePill
        : reading?.state === 'ok'
          ? reading.balanceUsd === null
            ? dash
            : money(reading.balanceUsd)
          : reading?.state === 'refused'
            ? t.status.runpodRefusedPill
            : reading?.state === 'unavailable'
              ? t.status.runpodUnavailablePill
              : t.status.off
  const runpodNote =
    credit.status === 'hidden'
      ? t.status.runpodAdminsOnly
      : credit.status === 'loading'
        ? t.status.runpodLoading
        : credit.status === 'failed'
          ? t.status.runpodFailed
          : reading?.state === 'not-configured'
            ? t.status.runpodNoKey
            : reading?.state === 'refused'
              ? t.status.runpodRefused
              : reading?.state === 'unavailable'
                ? t.status.runpodDown
                : t.status.runpodWhy
  const readAt =
    reading?.state === 'ok'
      ? new Date(reading.at).toLocaleTimeString(locale === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
      : ''

  const states: Record<StateId, { label: string; value: string; live?: boolean }> = {
    runpod: { label: t.status.runpod, value: runpodValue, live: reading?.state === 'ok' && reading.balanceUsd !== null },
    system: { label: t.status.system, value: t.status.off },
    storage: { label: t.status.storage, value: t.status.storageLine(size(usage.headline), synced), live: true },
  }
  const order: StateId[] = ['runpod', 'system', 'storage']
  const close = () => setOpen(null)
  const shown = open ? states[open] : null

  return (
    <section
      aria-labelledby="sidebar-status-title"
      className="mx-3 mb-3 flex-none overflow-hidden rounded-2xl bg-panel"
    >
      {/* a div, not a header: inside the navigation it is a card's title row, not the page's banner */}
      <div className="flex items-center justify-between border-b border-bord px-3.5 py-2.5">
        <h2 id="sidebar-status-title" className="text-[12px] leading-[14px] font-semibold text-ink">
          {t.status.title}
        </h2>
        <span className="text-[11px] leading-[14px] text-muted">{order.length}</span>
      </div>

      {order.map((id) => (
        <StateRow
          key={id}
          anchor={anchors[id]}
          label={states[id].label}
          value={states[id].value}
          live={states[id].live}
          open={open === id}
          onToggle={() => setOpen((o) => (o === id ? null : id))}
        />
      ))}

      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-bord bg-panel2 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          onClick={() => openSettings()}
          aria-label={t.settings.title}
          title={t.settings.title}
        >
          <IcSettings size={14} />
        </button>
        <button
          type="button"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-bord bg-panel2 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          onClick={() => setShortcutsOpen(true)}
          aria-label={t.palette.commands.shortcuts}
          title={t.palette.commands.shortcuts}
        >
          <IcInfo size={14} />
        </button>
      </div>

      {/* the state opened, as a card of its own beside the navigation: room for a figure per line */}
      <AnchoredPopover
        anchorRef={open ? anchors[open] : anchors.storage}
        open={!!open && !!shown}
        onClose={close}
        placement="side"
        role="dialog"
        label={shown?.label}
        className="w-[300px] max-w-[calc(100vw-16px)] overflow-y-auto p-3 shadow-[0_8px_20px_rgba(0,0,0,0.15)]"
      >
        {open && shown && (
          <StateCard key={open} label={shown.label} value={shown.value} live={shown.live} closeLabel={t.status.collapse(shown.label)} onClose={close}>
            {open === 'runpod' && (
              <>
                {reading?.state === 'ok' && (
                  <div className="flex flex-col gap-2">
                    <Figure label={t.status.balance} value={reading.balanceUsd === null ? dash : money(reading.balanceUsd)} />
                    <Figure label={t.status.spentToday} value={reading.spentTodayUsd === null ? dash : money(reading.spentTodayUsd)} />
                    <Figure
                      label={t.status.spendPerHour}
                      value={reading.spendPerHourUsd === null ? dash : t.status.perHour(money(reading.spendPerHourUsd))}
                    />
                    <Figure label={t.status.runway} value={runway === null ? dash : t.status.runwayLine(runway)} />
                  </div>
                )}
                {reading?.state === 'not-configured' && (
                  <div className="flex flex-col gap-2">
                    <Figure label={t.status.apiKey} value={t.status.notSet} />
                  </div>
                )}
                <p className="rounded-lg bg-panel2 px-2.5 py-2 text-[11px] leading-4 text-muted">{runpodNote}</p>
                {credit.status === 'ready' && reading?.state === 'ok' && (
                  <p className="text-[11px] leading-4 text-muted">
                    {t.status.runpodReadAt(readAt)}
                    {credit.stale ? ` ${t.status.runpodStale}` : ''}
                  </p>
                )}
              </>
            )}

            {open === 'system' && (
              <>
                <div className="flex flex-col gap-2">
                  {[t.status.cpu, t.status.memory, t.status.gpu, t.status.disk, t.status.network].map((label) => (
                    <Figure key={label} label={label} value={dash} />
                  ))}
                </div>
                <p className="rounded-lg bg-panel2 px-2.5 py-2 text-[11px] leading-4 text-muted">{t.status.systemWhy}</p>
              </>
            )}

            {open === 'storage' && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Figure label={t.status.usage} value={size(usage.headline)} />
                  {/* aria-hidden: the categories under it carry every figure the bar
                      encodes, so announcing both would read the vault out twice. No
                      origin estimate, no bar: assets alone would draw one claiming
                      that documents cost nothing */}
                  {segments && (
                    <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-bg" data-testid="usage-bar">
                      {segments.map((s) => (
                        <span
                          key={s.key}
                          style={{
                            width: `${s.percent}%`,
                            // a slice that exists but rounds to nothing still has to
                            // be visible, or the bar quietly says the trash is empty
                            minWidth: s.bytes > 0 ? 2 : 0,
                            background: SEGMENT_COLOR[s.key],
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <h4 className="text-[11px] leading-4 font-semibold text-muted">{t.status.categories}</h4>
                  <ul className="flex flex-col gap-1.5">
                    {segments
                      ? segments.map((s) => <Category key={s.key} tone={SEGMENT_COLOR[s.key]} label={sliceLabel[s.key]} value={sliceValue(s.key, s.bytes)} />)
                      : [
                          <Category key="assets" tone={SEGMENT_COLOR.assets} label={t.status.assets} value={t.status.vaultLine(size(usage.assetBytes), usage.assetFiles)} />,
                          <Category key="documents" tone={SEGMENT_COLOR.documents} label={t.status.documents} value={t.status.documentsLine(usage.docFiles)} />,
                          <Category key="vault" tone="var(--muted)" label={t.status.localVault} value={t.status.unmeasured} />,
                        ]}
                  </ul>
                </div>

                <div className="flex flex-col gap-2">
                  <Figure
                    label={t.status.freeSpace}
                    value={usage.freeSpace === null || usage.quota === null ? dash : t.status.allowance(size(usage.freeSpace), size(usage.quota))}
                  />
                  {/* measured on Drive, never derived from the local total — the two
                      differ by design and that difference is worth seeing */}
                  <Figure
                    label={t.status.driveMirror}
                    value={!synced ? t.status.notConnected : driveUsage ? t.status.vaultLine(size(driveUsage.bytes), driveUsage.files) : t.status.measuring}
                  />
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-panel2 py-1 pr-1 pl-2.5">
                    <button
                      type="button"
                      className="min-w-0 cursor-pointer rounded text-left text-[11px] leading-4 text-muted underline-offset-2 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      onClick={() => {
                        close()
                        openSettings('storage')
                      }}
                    >
                      {t.status.detailsInSettings}
                    </button>
                    <InfoPopover label={t.status.howAria(t.status.storage)} title={t.status.storage} className="flex-none">
                      {t.status.compositionWhy}
                    </InfoPopover>
                  </div>
                </div>
              </>
            )}
          </StateCard>
        )}
      </AnchoredPopover>
    </section>
  )
}
