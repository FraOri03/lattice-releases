import type { EditorPhase } from '@/lib/creative/modes/folio/editor/editor'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'

/** In the place of a publication that is not open: it is being opened, or why it was not. */
export function FolioRefusal({ phase, text }: { phase: EditorPhase; text: Pick<FolioCatalog, 'doc'> }) {
  const refused = phase.kind === 'refused'
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-bg p-6" aria-busy={!refused}>
      <p className="max-w-md text-center text-xs leading-relaxed text-muted" role={refused ? 'alert' : 'status'}>
        {!refused ? text.doc.opening : phase.reason === 'newer' ? text.doc.newerBuild : phase.reason === 'corrupt' ? text.doc.damaged : text.doc.openFailed}
      </p>
    </div>
  )
}
