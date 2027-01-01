import { lazy, Suspense, type ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'
import { useEngineUp } from '@/lib/ai/comfy/useEndpoint'
import { isLoopbackHost } from '@/lib/ai/localSettings'
import type { LocalHealthState } from '@/lib/ai/comfy/health'
import { IcComfyUI, IcExternal } from '@/components/Icons'

/**
 * ComfyUI itself, framed — rather than Lattice's drawing of it.
 *
 * The section beside this one is a graph editor written from scratch, and it
 * stays: a bundled workflow opened there is the same file the AI panel runs,
 * which is the only way to answer "what is that button doing?" honestly. But
 * somebody who has just pointed Lattice at their own ComfyUI is not asking
 * that question. They are asking to see *their* ComfyUI — their nodes, their
 * saved workflows, their queue — and none of that is in Lattice's four
 * bundled graphs. So this is the default view of the tab, and the editor is
 * one click away rather than the other way round.
 *
 * ## Nothing crosses
 *
 * The frame is a different origin and behaves like one. Lattice cannot read
 * what happens inside it, and does not try: a run started here produces a
 * file in ComfyUI's own output folder, with no asset record, no provenance,
 * no ledger entry, and no marking. That is not a gap to close later — a job
 * Lattice did not run is a job Lattice should not claim to have run. The AI
 * panel remains the surface where a result becomes an asset of the project.
 */

/** The Windows program starts the ComfyUI of the PC itself (47.10). */
const ComfyHere = __DESKTOP__ ? lazy(() => import('@/desktop/ComfyHere')) : null

/**
 * The health verdicts in which framing is worth attempting.
 *
 * Deliberately wider than `ready`, and this is the whole subtlety of the
 * view. An iframe is a document load, not a `fetch`: the same-origin policy
 * governs what this page may *read* out of the frame, never whether the
 * frame renders. A ComfyUI that answers `/system_stats` with no
 * `Access-Control-Allow-Origin` — the `cors` verdict, and the default for
 * everybody who has not passed `--enable-cors-header` — frames perfectly
 * while the probe in `health.ts` correctly calls it unreachable.
 *
 * Gating this on `ready` would therefore have hidden a working ComfyUI
 * behind an error about a header this view does not need. `incapable` is in
 * for the same reason: missing node classes are a fact about running
 * *Lattice's* graphs, and the frame is not running Lattice's graphs.
 *
 * `not-comfy` and `absent` stay out. Either nothing is listening or what is
 * listening is not ComfyUI, and the browser's own connection-error page
 * inside our chrome is a worse answer than our own sentence.
 */
const FRAMEABLE: ReadonlySet<LocalHealthState> = new Set<LocalHealthState>([
  'ready',
  'cors',
  'incapable',
])

export function canFrame(state: LocalHealthState | null): boolean {
  return state !== null && FRAMEABLE.has(state)
}

/**
 * Will the browser drop the frame before it is even requested?
 *
 * A frame refused as mixed content fires no `error` event, so it has to be
 * predicted rather than caught; which hosts escape that rule is
 * `isLoopbackHost`, kept with the settings that decide the address.
 */
export function framingBlocked(endpoint: string): boolean {
  if (typeof window === 'undefined') return false
  if (window.location.protocol !== 'https:') return false
  try {
    const url = new URL(endpoint)
    return url.protocol === 'http:' && !isLoopbackHost(url.hostname)
  } catch {
    return false
  }
}

/**
 * `allow-same-origin` here means "same origin as itself", which ComfyUI's
 * frontend needs for its own storage — it says nothing about Lattice's
 * origin, which stays as unreachable from inside the frame as any other
 * cross-origin document. What the list leaves out is the point:
 * `allow-top-navigation` is absent, so the framed page cannot steer the tab
 * away from Lattice.
 */
const SANDBOX = [
  'allow-same-origin',
  'allow-scripts',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-downloads',
].join(' ')

export function EmbeddedComfy({
  endpoint,
  health,
  reloadKey,
  onUseEditor,
}: {
  endpoint: string
  health: LocalHealthState | null
  /** Bumped by the strip's Reload: the frame is cross-origin, so remounting
   *  it is the only reload available — `contentWindow.location` throws. */
  reloadKey: number
  onUseEditor: () => void
}) {
  const t = useI18n()
  const up = useEngineUp(endpoint)

  if (health === null) {
    return <FrameNote headline={t.comfy.engineChecking} />
  }
  if (framingBlocked(endpoint)) {
    return (
      <FrameNote
        headline={t.comfy.embeddedBlockedHeadline}
        body={t.comfy.embeddedBlockedBody}
        endpoint={endpoint}
        onUseEditor={onUseEditor}
      />
    )
  }
  if (ComfyHere && (!up || !canFrame(health))) {
    return (
      <FrameNote headline={t.comfy.embeddedAbsentHeadline} onUseEditor={onUseEditor}>
        <Suspense fallback={null}>
          <ComfyHere />
        </Suspense>
      </FrameNote>
    )
  }
  if (!canFrame(health)) {
    return (
      <FrameNote
        headline={t.comfy.embeddedAbsentHeadline}
        body={t.comfy.embeddedAbsentBody}
        endpoint={endpoint}
        onUseEditor={onUseEditor}
      />
    )
  }

  return (
    <iframe
      key={reloadKey}
      src={endpoint}
      title="ComfyUI"
      className="min-h-0 w-full flex-1 border-0 bg-bg"
      referrerPolicy="no-referrer"
      sandbox={SANDBOX}
      allow="clipboard-read; clipboard-write; fullscreen"
    />
  )
}

/** The body when there is no frame to show, in the empty state's shape. */
function FrameNote({
  headline,
  body,
  endpoint,
  onUseEditor,
  children,
}: {
  headline: string
  body?: string
  endpoint?: string
  onUseEditor?: () => void
  children?: ReactNode
}) {
  const t = useI18n()

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-8 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-bord bg-panel2 text-muted">
        <IcComfyUI size={26} />
      </span>
      <div className="space-y-1.5">
        <p className="text-[14px] font-semibold">{headline}</p>
        {body && <p className="max-w-md text-[12px] leading-relaxed text-muted">{body}</p>}
      </div>
      {children && <div className="w-full max-w-md">{children}</div>}
      {(endpoint || onUseEditor) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {endpoint && (
            <a
              href={endpoint}
              target="_blank"
              rel="noreferrer noopener"
              className="btn flex items-center gap-1"
            >
              <IcExternal size={12} /> {t.comfy.embeddedOpenTab}
            </a>
          )}
          {onUseEditor && (
            <button type="button" className="btn" onClick={onUseEditor}>
              {t.comfy.embeddedUseEditor}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
