import { useCallback, useSyncExternalStore } from 'react'
import { copyStyle, dropStyle, projectTypeStyles, sharedState, type ProjectTypeStyles, type StyleKind } from '@/lib/creative/services/projectTypeStyles'
import type { TypeStyles } from '@/lib/creative/services/typeStyles'
import { TypeSection, useTypeText } from './TypePanels'

const BUTTON = 'h-6 flex-none cursor-pointer rounded-md border border-bord bg-panel2 px-2 text-[10px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-50'

/**
 * The type styles the project's documents share (28.14), the same in every environment:
 * one to take into this document, one to bring up to date, one of this document's to give.
 */
export function ProjectStylesSection({
  projectId,
  styles,
  readOnly,
  canTake = true,
  onStyles,
  store = projectTypeStyles,
}: {
  projectId: string
  /** The document's own. */
  styles: TypeStyles
  readOnly?: boolean
  /** Whether the document has somewhere to keep a style. */
  canTake?: boolean
  onStyles: (next: TypeStyles) => void
  store?: ProjectTypeStyles
}) {
  const t = useTypeText()
  const shared = useSyncExternalStore(
    useCallback((fn: () => void) => store.subscribe(projectId, fn), [store, projectId]),
    () => store.get(projectId),
  )
  const share = (kind: StyleKind, id: string) => store.update(projectId, (s) => copyStyle(s, styles, kind, id))
  const take = (kind: StyleKind, id: string) => onStyles(copyStyle(styles, shared, kind, id))
  const list = (kind: StyleKind) => {
    const title = kind === 'paragraph' ? t.paragraphStyles : t.characterStyles
    const mine = styles[kind].filter((s) => !shared[kind].some((x) => x.id === s.id))
    const button = (label: string, name: string, onClick: () => void, disabled = false) => (
      <button type="button" className={BUTTON} aria-label={`${label}: ${name}`} disabled={readOnly || disabled} onClick={onClick}>
        {label}
      </button>
    )
    if (!shared[kind].length && !mine.length) return null
    return (
      <div className="flex flex-col gap-1">
        <h4 className="text-[10px] text-muted">{title}</h4>
        <ul aria-label={`${t.projectStyles}: ${title}`} className="flex flex-col gap-1">
          {shared[kind].map((s) => {
            const state = sharedState(styles, shared, kind, s.id)
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-1 text-[11px] text-ink">
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                {state === 'same' && <span className="text-[10px] text-muted">{t.styleInUse}</span>}
                {state === 'absent' && button(t.takeStyle, s.name, () => take(kind, s.id), !canTake)}
                {state === 'different' && (
                  <>
                    {button(t.updateStyle, s.name, () => take(kind, s.id), !canTake)}
                    {button(t.shareStyle, s.name, () => share(kind, s.id))}
                  </>
                )}
                {button(t.unshareStyle, s.name, () => store.update(projectId, (x) => dropStyle(x, kind, s.id)))}
              </li>
            )
          })}
          {mine.map((s) => (
            <li key={s.id} className="flex items-center gap-1 text-[11px] text-muted">
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {button(t.shareStyle, s.name, () => share(kind, s.id))}
            </li>
          ))}
        </ul>
      </div>
    )
  }
  const lists = [list('paragraph'), list('character')]
  return (
    <TypeSection title={t.projectStyles}>
      {lists.some(Boolean) ? (
        <>
          {lists[0]}
          {lists[1]}
        </>
      ) : (
        <p className="text-[10px] leading-snug text-muted">{t.noProjectStyles}</p>
      )}
    </TypeSection>
  )
}
