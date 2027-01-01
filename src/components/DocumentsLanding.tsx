import { useId, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useCan } from '@/lib/collab/useCollab'
import { IcPlus } from '@/components/Icons'
import { IcFileText, IcPenLine } from '@/components/IconsDocuments'

/**
 * Notes & documents (37.15): the page the Documents section shows when
 * nothing is open, as the owner's frame (16:6205) draws it — the two text
 * editors side by side, each saying what it is for, with a button that starts
 * a new one — and named for it: a button called Open that made a file each
 * time is how a project fills with untitled ones — over the project's own,
 * most recent first, one click from being open again.
 *
 * It replaces a single "No note open" with a New note button: the section
 * holds two editors, and the page that opens on it is where the choice
 * between them is made, so it says what each is for (see `textEntities`).
 */

/** A project's notes or documents, not in the bin, the most recently changed first. */
function recent<T extends { id: string; title: string; projectId?: string; updatedAt: number; deletedAt?: number }>(items: Record<string, T>, projectId: string): T[] {
  return Object.values(items)
    .filter((item) => item.projectId === projectId && !item.deletedAt)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 6)
}

/** The frame draws its icons at 2 px strokes, whatever their size. */
const stroke = (size: number) => (2 * 24) / size

function EditorCard(props: {
  icon: ReactNode
  title: string
  kind: string
  lead: string
  detail: string
  features: readonly string[]
  /** The New button, absent for whoever may not make one. */
  create: string
  onCreate?: () => void
  /** What the project has of them. */
  inProject: string
  files: readonly { id: string; title: string }[]
  onOpen: (id: string) => void
}) {
  const id = useId()
  return (
    <section aria-labelledby={`${id}-t`} className="flex min-h-0 flex-col gap-6 rounded-xl border border-bord bg-panel2 p-6">
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] bg-bord text-ink">
              {props.icon}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 id={`${id}-t`} className="truncate text-[18px] leading-6 font-semibold text-ink">
                {props.title}
              </h3>
              <p className="truncate text-[12px] leading-4 text-muted">{props.kind}</p>
            </div>
          </div>
          {props.onCreate && (
            <button type="button" className="btn flex-none" onClick={props.onCreate}>
              <IcPlus size={14} aria-hidden />
              {props.create}
            </button>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-[14px] leading-5 text-ink">{props.lead}</p>
          <p className="text-[12px] leading-[18px] text-muted">{props.detail}</p>
        </div>
        <ul className="flex flex-col gap-2.5">
          {props.features.map((f) => (
            <li key={f} className="flex items-center gap-2.5 text-[12px] leading-4 text-muted">
              <span aria-hidden className="h-1.5 w-1.5 flex-none rounded-full bg-muted" />
              {f}
            </li>
          ))}
        </ul>
      </div>
      {props.files.length > 0 && (
        <div>
          <p id={`${id}-l`} className="mb-1 text-[11px] font-semibold text-muted">
            {props.inProject}
          </p>
          <ul aria-labelledby={`${id}-l`} className="overflow-hidden rounded-lg border border-bord bg-panel">
            {props.files.map((file) => (
              <li key={file.id} className="border-b border-bord last:border-b-0">
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center px-3 py-2 text-left text-[12px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset"
                  onClick={() => props.onOpen(file.id)}
                >
                  <span className="min-w-0 truncate">{file.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function DocumentsLanding() {
  const { documentsLanding: t, emptyState } = useI18n()
  const mayCreate = useCan('content.create')
  const projectId = useStore((s) => s.activeProjectId)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const openNote = useStore((s) => s.openNote)
  const createNote = useStore((s) => s.createNote)
  const openDoc = useStore((s) => s.openDoc)
  const createDoc = useStore((s) => s.createDoc)
  const id = useId()
  return (
    <section aria-labelledby={`${id}-t`} className="@container flex h-full min-w-0 flex-1 flex-col gap-5 overflow-y-auto border-r border-bord bg-panel p-6">
      <header className="flex flex-col gap-1.5">
        <h2 id={`${id}-t`} className="text-[20px] leading-7 font-semibold text-ink">
          {t.title}
        </h2>
        <p className="text-[13px] leading-[18px] text-muted">{t.subtitle}</p>
      </header>
      <div className="grid min-h-[320px] flex-1 grid-cols-1 gap-4 @min-[44rem]:grid-cols-2">
        <EditorCard
          icon={<IcPenLine size={18} strokeWidth={stroke(18)} />}
          title={t.notes.title}
          kind={t.notes.kind}
          lead={t.notes.lead}
          detail={t.notes.detail}
          features={t.notes.features}
          create={t.notes.create}
          onCreate={mayCreate ? () => openNote(createNote()) : undefined}
          inProject={emptyState.inProject}
          files={recent(notes, projectId)}
          onOpen={openNote}
        />
        <EditorCard
          icon={<IcFileText size={18} strokeWidth={stroke(18)} />}
          title={t.documents.title}
          kind={t.documents.kind}
          lead={t.documents.lead}
          detail={t.documents.detail}
          features={t.documents.features}
          create={t.documents.create}
          onCreate={mayCreate ? () => openDoc(createDoc()) : undefined}
          inProject={emptyState.inProject}
          files={recent(docs, projectId)}
          onOpen={openDoc}
        />
      </div>
    </section>
  )
}
