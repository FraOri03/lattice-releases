import { useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { sanitizeEmbedUrl, faviconUrlFor } from '@/lib/web/WebEmbedService'
import { hostnameOf } from '@/lib/media'
import { toast } from '@/components/ui/Toaster'
import { promptDialog } from '@/components/ui/ConfirmDialog'
import { CardChrome } from './CardChrome'
import {
  IcAlert,
  IcExternal,
  IcEye,
  IcGlobe,
  IcMaximize,
} from '@/components/Icons'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useLocale } from '@/lib/i18n'

/**
 * WebEmbedCard — a webpage on the board. Renders the site in a sandboxed
 * iframe; falls back to a link preview when the user switches mode or the
 * site refuses to be framed (X-Frame-Options — undetectable from JS, so
 * the card offers the switch explicitly). URLs are sanitized before ever
 * reaching the iframe; blocked schemes render a warning instead.
 */
/**
 * What a page dropped on a board is allowed to do (22.23).
 *
 * ## The two flags that were cancelling the sandbox
 *
 * The attribute used to read:
 *
 * ```
 * allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox
 * ```
 *
 * `allow-scripts` together with `allow-same-origin` is the documented
 * combination that undoes the sandbox for the framed site: the frame keeps
 * its own origin and can script within it, so the restriction restricts
 * nothing. `allow-popups-to-escape-sandbox` then let any window it opened
 * leave the sandbox entirely — a fully unprivileged page launching a fully
 * unsandboxed one, from inside a board.
 *
 * This does not expose Lattice's own origin: the frame is cross-origin, and
 * `allow-same-origin` refers to the framed site rather than to the framer.
 * What it meant is that a page the user does not control ran with the
 * privileges it would have in a normal tab, while
 * [docs/limitations.md](../../../docs/limitations.md) listed `sandbox` under
 * *security notes (documented, not defects)* — the attribute was present, so
 * the claim read as true, and it bought much less than it implied.
 *
 * ## What is left, and what it costs
 *
 * Scripts, forms and popups stay: without them most embeddable pages render
 * nothing useful. The frame now gets an opaque origin, which is the sandbox
 * doing what its name says — and the price is real: an embed that needs
 * cookies or storage to render (anything behind a login) will show its
 * signed-out state or nothing at all. That is the right default for
 * "put a page you do not control on your canvas", and the card offers
 * **Open in a new tab** for the cases where it is not.
 *
 * The comment that used to sit here described the restrictions that WERE in
 * force — no top-navigation, no downloads, no modals — which is exactly what
 * made the two missing ones easy to miss.
 */
export const EMBED_SANDBOX = 'allow-scripts allow-forms allow-popups'

export function WebEmbedCardNode({ id, data, selected }: NodeProps<BoardNode>) {
  const tx = boardCardCopy[useLocale()]
  const embed = data.embed
  const updateWebEmbed = useStore((s) => s.updateWebEmbed)
  const resizeCard = useStore((s) => s.resizeCard)
  const [faviconBroken, setFaviconBroken] = useState(false)

  const changeUrl = async () => {
    const raw = await promptDialog({
      title: tx.changeUrlTitle,
      label: 'URL',
      initialValue: embed?.url ?? 'https://',
      confirmLabel: tx.updateUrl,
    })
    if (!raw) return
    const res = sanitizeEmbedUrl(raw)
    if (!res.ok) {
      toast.error(tx.badUrl, res.reason)
      return
    }
    updateWebEmbed(id, {
      url: res.url,
      title: hostnameOf(res.url),
      faviconUrl: faviconUrlFor(res.url),
      embedAllowed: true,
      fallbackMode: 'iframe',
    })
    setFaviconBroken(false)
  }

  const actions = embed && (
    <>
      <button
        className="icon-btn h-6 w-6"
        title={
          embed.fallbackMode === 'iframe'
            ? tx.switchToLinkPreview
            : tx.tryLiveEmbed
        }
        onClick={() =>
          updateWebEmbed(id, {
            fallbackMode: embed.fallbackMode === 'iframe' ? 'preview' : 'iframe',
          })
        }
      >
        {embed.fallbackMode === 'iframe' ? <IcEye size={11} /> : <IcGlobe size={11} />}
      </button>
      <button
        className="icon-btn h-6 w-6"
        title={tx.resizeToFullPage}
        onClick={() => resizeCard(id, 1100, 800)}
      >
        <IcMaximize size={11} />
      </button>
      <a
        className="icon-btn h-6 w-6"
        href={embed.url}
        target="_blank"
        rel="noreferrer noopener"
        title={tx.openInANew}
      >
        <IcExternal size={11} />
      </a>
    </>
  )

  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={
        embed?.faviconUrl && !faviconBroken ? (
          <img
            src={embed.faviconUrl}
            alt=""
            width={13}
            height={13}
            className="rounded-sm"
            onError={() => setFaviconBroken(true)}
          />
        ) : (
          <IcGlobe size={13} />
        )
      }
      title={embed?.title || tx.webEmbed}
      minWidth={240}
      minHeight={140}
      actions={actions}
    >
      {!embed ? (
        <div className="placeholder">
          <IcGlobe size={22} />
          {tx.noUrlYet}
          <button className="btn nodrag" onClick={changeUrl}>
            {tx.setUrl}
          </button>
        </div>
      ) : !embed.embedAllowed ? (
        <div className="placeholder">
          <IcAlert size={22} className="text-warn" />
          <span className="font-medium text-ink">{tx.embedBlocked}</span>
          <span>{tx.thisUrlUsesAn}</span>
          <button className="btn nodrag" onClick={changeUrl}>
            {tx.changeUrl}
          </button>
        </div>
      ) : embed.fallbackMode === 'iframe' ? (
        <div className="flex h-full flex-col">
          <iframe
            src={embed.url}
            title={embed.title}
            className="nodrag nowheel min-h-0 w-full flex-1 bg-white"
            sandbox={EMBED_SANDBOX}
            referrerPolicy="no-referrer"
            loading="lazy"
          />
          <div className="flex flex-none items-center gap-1 border-t border-bord px-2 py-1 text-[10px] text-muted">
            <IcGlobe size={10} />
            <span className="min-w-0 flex-1 truncate">{hostnameOf(embed.url)}</span>
            <button
              className="nodrag cursor-pointer text-accent hover:underline"
              onClick={() => updateWebEmbed(id, { fallbackMode: 'preview' })}
              title={tx.sitesThatSendX}
            >
              {tx.blankUsePreview}
            </button>
          </div>
        </div>
      ) : (
        <a
          href={embed.url}
          target="_blank"
          rel="noreferrer noopener"
          className="nodrag flex h-full flex-col items-center justify-center gap-2 px-4 text-center hover:bg-panel2"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-bord bg-panel2">
            {embed.faviconUrl && !faviconBroken ? (
              <img
                src={embed.faviconUrl}
                alt=""
                width={24}
                height={24}
                onError={() => setFaviconBroken(true)}
              />
            ) : (
              <IcGlobe size={22} className="text-muted" />
            )}
          </span>
          <span className="max-w-full truncate text-[13px] font-semibold">
            {embed.title}
          </span>
          <span className="max-w-full truncate text-[11px] text-muted">{embed.url}</span>
          <span className="mt-1 flex items-center gap-1 text-[11px] text-accent">
            <IcExternal size={11} /> {tx.openWebsite}
          </span>
        </a>
      )}
    </CardChrome>
  )
}
