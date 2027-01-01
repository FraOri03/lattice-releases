import { useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { mcpLinkCopy } from '@/lib/i18n/mcpLinkMessages'
import { presenceService } from '@/lib/collab/PresenceService'
import { describeEntity } from '@/lib/entities/entityLabel'
import { siteOrigin } from '@/lib/env'
import { selectedPartOf, type SelectedPart } from '@/lib/nav/linkPart'
import { LINK_ITEMS, linkWithPart } from '@/lib/nav/mcpLink'
import { ENTITY_ENVIRONMENT, ENTITY_MODE, serializeNav } from '@/lib/nav/navUrl'
import { currentNav } from '@/lib/nav/useUrlHistory'
import { IcCheck, IcLink } from '@/components/Icons'

/**
 * "Copy MCP link" (44.7): the link to what is open, or to what is selected in
 * it, to paste to an AI client or to send to somebody.
 *
 * Read again at each press, so it is about the selection of that moment.
 */

interface Target {
  title: string | null
  /** the link to all of it */
  whole: string
  /** the page in view and what is selected on it */
  part: SelectedPart | null
  /** the link to that part, or to all of it when there is none */
  url: string
  /** whether an AI client can read what it points to */
  readable: boolean
}

export function linkTarget(): Target | null {
  const s = useStore.getState()
  const nav = currentNav()
  if (nav.surface !== 'project') return null
  // a board's link names the board, and any other only what is open: a tab left behind is not on screen
  const onBoard = nav.mode === 'board'
  // (a section with nothing open keeps the tab of the one before it in front)
  const open = nav.entity
  const shown = open && (nav.split || (nav.mode === ENTITY_MODE[open.kind] && nav.creativeModeId === ENTITY_ENVIRONMENT[open.kind]))
  const entity = shown ? open : undefined
  const whole = `${siteOrigin()}${location.pathname}${serializeNav({ ...nav, settings: undefined, split: undefined, entity, boardId: onBoard ? nav.boardId : undefined })}`
  const about = entity ?? (onBoard && nav.boardId ? { kind: 'board' as const, id: nav.boardId } : null)
  const title = about ? (describeEntity(about.kind, about.id, s)?.title ?? null) : null
  const part: SelectedPart | null = onBoard ? { items: presenceService.self().selection ?? [] } : entity ? selectedPartOf(entity.id) : null
  return { title, whole, part, url: linkWithPart(whole, part), readable: entity?.kind === 'present' }
}

export function McpLinkSection() {
  const c = mcpLinkCopy[useLocale()]
  const [target, setTarget] = useState(linkTarget)
  const [copied, setCopied] = useState<{ url: string; ok: boolean } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  if (!target) return null
  const count = target.part?.items.length ?? 0

  const copy = async (whole: boolean) => {
    const now = linkTarget() ?? target
    setTarget(now)
    const url = whole ? now.whole : now.url
    const ok = await Promise.resolve().then(() => navigator.clipboard.writeText(url)).then(() => true, () => false)
    setCopied({ url, ok })
    if (!ok) window.setTimeout(() => field.current?.select())
  }

  return (
    <section aria-label={c.title} className="space-y-1.5">
      <button type="button" onClick={() => void copy(false)} className="btn w-full !justify-start gap-2">
        {copied?.ok ? <IcCheck size={13} aria-hidden /> : <IcLink size={13} aria-hidden />}
        <span className="flex-none">{copied?.ok ? c.copied : c.copy}</span>
        <span className="min-w-0 flex-1 truncate text-right font-normal text-muted">
          {target.part?.label ?? (count ? c.selected(count) : (target.title ?? c.view))}
        </span>
      </button>
      {copied && (
        <input ref={field} readOnly value={copied.url} aria-label={c.link} onFocus={(e) => e.currentTarget.select()} className="field w-full font-mono !text-[10px]" />
      )}
      <p role="status" className="text-[10px] leading-relaxed text-muted empty:hidden">
        {copied && [!copied.ok && c.failed, count > LINK_ITEMS && copied.url !== target.whole && c.capped(LINK_ITEMS), !target.readable && c.onlyDecks].filter(Boolean).join(' ')}
      </p>
      {target.url !== target.whole && target.title && (
        <button type="button" onClick={() => void copy(true)} className="block min-h-6 max-w-full cursor-pointer truncate text-[10.5px] text-accent hover:underline">
          {c.whole(target.title)}
        </button>
      )}
    </section>
  )
}
