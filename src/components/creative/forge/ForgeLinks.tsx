import { useEffect, useState } from 'react'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import type { UsageReport } from '@/lib/creative/interop/findUsages'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { linkedLayers, outdatedSources, updateStaleLinks } from '@/lib/creative/modes/forge/editor/linkedObjects'
import { usagesOf } from '@/lib/creative/modes/forge/interop/projectLinks'
import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { ActionButton, SectionTitle } from './forgeControls'
import { linkWords } from './ForgeLayerKindPanels'
import { useEditorVersion } from './ForgePanels'
import { useForgeText } from './useForgeText'

/**
 * The links of this picture (28.14, 25.6): how many of its layers point at another
 * document or a file of the library, and how many of those are out of date — and the one
 * action, Update all, that brings the out-of-date ones up to date, each as its own undo
 * step. A link that is current is not drawn again. Nothing is shown for a picture with no
 * links: there is nothing to say.
 */
export function LinksSection({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  const l = text.interop.links
  const shared = useI18n().creative.link
  const version = useEditorVersion(editor)
  const [links, setLinks] = useState<Awaited<ReturnType<typeof linkedLayers>> | null>(null)
  const [outdated, setOutdated] = useState<string[]>([])
  const [message, setMessage] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => {
      void linkedLayers(editor).then(
        (r) => alive && setLinks(r),
        () => alive && setLinks([]),
      )
      void outdatedSources(editor).then(
        (r) => alive && setOutdated(r.map((d) => d.title)),
        () => alive && setOutdated([]),
      )
    }
    load()
    // a source saved in this window can make a link stale, here or further down
    const off = creativeDocuments.subscribe(load)
    return () => {
      alive = false
      off()
    }
  }, [editor, version])
  if (!links?.length) return null
  const stale = links.filter((x) => x.status === 'stale').length
  return (
    <>
      <SectionTitle>{shared.title}</SectionTitle>
      <p role="status" className="text-[11px] leading-snug text-ink">
        {l.summary(links.length, stale)}
      </p>
      {outdated.length > 0 && <p className="text-[11px] leading-snug text-ink">{l.outdated(outdated.join(', '))}</p>}
      <ActionButton
        label={shared.updateAll}
        onClick={() => {
          if (readOnly) return
          void (async () => {
            const r = await updateStaleLinks(editor, undefined, linkWords(text))
            setMessage(r.updated || r.failed ? l.updated(r.updated, r.failed) : l.nothing)
            setLinks(await linkedLayers(editor))
          })()
        }}
      />
      {message && (
        <p role="status" aria-live="polite" className="text-[11px] text-ink">
          {message}
        </p>
      )}
    </>
  )
}

/**
 * Where this picture is used (28.14, 25.6) — Find Usages for a Forge document: every
 * other document of the project that places it, with how many times, read from the
 * references each one's envelope recorded when it was saved, so no document is opened to
 * answer. A row opens that document in the environment that made it.
 *
 * It follows the project: whenever any creative document is saved in this window, it asks
 * again. A usage in a document the reader cannot open is counted and never named.
 */
export function UsedInSection({ editor }: { editor: ForgeEditor }) {
  const text = useForgeText()
  const u = text.interop.usedIn
  const [report, setReport] = useState<UsageReport | null>(null)
  const id = editor.documentId
  useEffect(() => {
    if (!id) return
    let alive = true
    const load = () =>
      void usagesOf(editor.projectId, id).then(
        (r) => alive && setReport(r),
        () => alive && setReport({ total: 0, hidden: 0, rows: [] }),
      )
    load()
    const off = creativeDocuments.subscribe(load)
    return () => {
      alive = false
      off()
    }
  }, [editor, id])
  if (!id) return null
  return (
    <>
      <SectionTitle>{u.title}</SectionTitle>
      {report === null ? (
        <p role="status" className="text-[11px] text-muted">
          {u.loading}
        </p>
      ) : report.total === 0 ? (
        <p className="text-[11px] leading-snug text-muted">{u.none}</p>
      ) : (
        <ul aria-label={u.title} className="flex flex-col gap-0.5 text-[12px]">
          {report.rows.map((row) =>
            row.documentTitle !== null ? (
              <li key={row.documentId}>
                <button
                  type="button"
                  aria-label={u.open(row.documentTitle)}
                  disabled={!row.modeId}
                  onClick={() => row.modeId && useStore.getState().openCreativeDocument(row.modeId, row.documentId)}
                  className="w-full cursor-pointer truncate rounded-md px-1.5 py-1 text-left text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  {u.row(row.documentTitle, row.count)}
                </button>
              </li>
            ) : null,
          )}
          {report.hidden > 0 && <li className="px-1.5 text-muted">{u.hidden(report.hidden)}</li>}
        </ul>
      )}
    </>
  )
}
