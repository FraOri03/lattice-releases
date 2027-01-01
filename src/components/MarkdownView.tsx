import { useMemo, type SyntheticEvent } from 'react'
import { renderMarkdown } from '@/lib/markdown'
import { useStore } from '@/store/useStore'

/**
 * Rendered markdown with clickable [[wikilinks]].
 * Clicking a wikilink opens (or creates) the target note in the editor.
 */
export function MarkdownView({
  content,
  className = '',
}: {
  content: string
  className?: string
}) {
  const openWikilink = useStore((s) => s.openWikilink)
  const html = useMemo(() => renderMarkdown(content), [content])

  const follow = (e: SyntheticEvent) => {
    const link = (e.target as HTMLElement).closest('a[data-wikilink]')
    if (!link) return
    e.preventDefault()
    e.stopPropagation()
    openWikilink(link.getAttribute('data-wikilink')!)
  }

  return (
    <div
      className={`md ${className}`}
      onClick={follow}
      onKeyDown={(e) => {
        if (e.key === 'Enter') follow(e)
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
