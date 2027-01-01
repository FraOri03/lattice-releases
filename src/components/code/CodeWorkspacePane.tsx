import { lazy, Suspense } from 'react'
import { useStore } from '@/store/useStore'
import { useOpenId } from '@/lib/tabs/openEntity'
import { useI18n, useLocale } from '@/lib/i18n'
import { LANGUAGES, extForLang } from '@/lib/code/languages'
import { useCollabStore, isLockFresh } from '@/lib/collab/collabStore'
import { SESSION_ID } from '@/lib/collab/CollaborationProvider'
import { realtimeDocumentSync } from '@/lib/collab/RealtimeDocumentSync'
import { useCan, useReadOnly } from '@/lib/collab/useCollab'
import { githubProvider } from '@/lib/github/GithubCodeProvider'
import { toast } from '@/components/ui/Toaster'
import { IcGithub, IcLock, IcUnlock, IcX } from '@/components/Icons'
import CodeEditor from './CodeEditor'
import { TitleInput } from '@/components/ui/TitleInput'
import { fileCopy } from '@/lib/i18n/fileMessages'

// where a file of a folder is, and whether it is saved there: the Windows program only (47.8)
const OnDisk = __DESKTOP__ ? lazy(() => import('@/desktop/OnDisk')) : null

/** Ties the tabs to the editor they control. */
const CODE_PANEL_ID = 'code-editor-panel'

/**
 * VS Code-style workspace pane: tab strip for open files, breadcrumbs,
 * language selector and the Monaco editor. Find/replace comes from Monaco
 * itself (Ctrl+F / Ctrl+H).
 *
 * Phase 7: shows the file's lock state ("‹name› is editing"), lets others
 * request edit control (owner/admin can force-unlock), and surfaces the
 * project's GitHub link state in the footer.
 */

/** Banner shown when another session holds this file's edit lock. */
function LockBanner({ fileId }: { fileId: string }) {
  const tx = fileCopy[useLocale()]
  const lock = useCollabStore((s) => s.locks[fileId])
  const mayForce = useCan('locks.force-unlock')
  if (!isLockFresh(lock) || lock.sessionId === SESSION_ID) return null
  return (
    <div className="flex flex-none items-center gap-2 border-b border-[#ffa629]/30 bg-[#ffa629]/10 px-3 py-1.5 text-[11.5px]">
      <IcLock size={12} className="flex-none text-warn" />
      <span className="min-w-0 truncate">
        <b>{lock.userName}</b> is editing this file — it is read-only for you.
      </span>
      <div className="flex-1" />
      <button
        className="cursor-pointer text-[11px] font-medium text-accent hover:underline"
        onClick={() => realtimeDocumentSync.requestEditControl(fileId)}
      >
        {tx.requestEdit}
      </button>
      {mayForce && (
        <button
          className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-danger hover:underline"
          title={tx.ownerAdminBreakThe}
          onClick={() => {
            if (realtimeDocumentSync.forceUnlock(fileId))
              toast.success(tx.lockRemoved, tx.theFileIsEditable)
          }}
        >
          <IcUnlock size={11} /> {tx.forceUnlock}
        </button>
      )}
    </div>
  )
}

export default function CodeWorkspacePane() {
  const codeDocs = useStore((s) => s.codeDocs)
  const activeCodeId = useOpenId('code')
  const closeCode = useStore((s) => s.closeCode)
  const updateCodeMeta = useStore((s) => s.updateCodeMeta)
  const project = useStore((s) => s.projects[s.activeProjectId])
  const readOnly = useReadOnly()
  const { toolbar, untitled } = useI18n()
  const tc = toolbar.code

  const meta = activeCodeId ? codeDocs[activeCodeId] : undefined
  if (!meta) return null

  const github = project?.settings.github
  const githubConnected = githubProvider.isConnected()

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col border-r border-bord bg-panel">
      {/* The file tabs moved OUT of this pane in 11.3.3: they listed the same
          tab session, filtered to code, so on screen they were the shell
          strip's files printed twice. What is left here is the pane's own
          affordance — closing the code workspace itself. */}
      <div className="flex flex-none items-center justify-end border-b border-bord bg-panel2 px-1 py-1">
        <button
          type="button"
          className="icon-btn flex-none"
          title={tc.closeWorkspace}
          aria-label={tc.closeWorkspace}
          onClick={closeCode}
        >
          <IcX size={13} />
        </button>
      </div>

      <LockBanner fileId={meta.id} />
      {OnDisk && (
        <Suspense fallback={null}>
          <OnDisk kind="code" id={meta.id} />
        </Suspense>
      )}

      {/* breadcrumbs + file header */}
      <div className="flex flex-none items-center gap-2 border-b border-bord px-3 py-1.5">
        <span className="flex-none text-[11px] text-muted">
          vault / code /
        </span>
        <TitleInput
          className="min-h-6 min-w-0 flex-1 bg-transparent text-[13px] font-semibold outline-none"
          value={meta.title}
          fallback={untitled.code}
          created={{ id: meta.id, at: meta.createdAt }}
          disabled={readOnly}
          onSave={(title) => updateCodeMeta(meta.id, { title })}
          placeholder={tc.fileNamePlaceholder}
          aria-label={tc.fileName}
        />
        <span className="flex-none text-[11px] text-muted">{tc.lines(meta.lineCount)}</span>
        <select
          className="field h-6 w-32 flex-none cursor-pointer px-1 py-0 text-[11.5px]"
          value={meta.language}
          title={tc.language}
          aria-label={tc.language}
          disabled={readOnly}
          onChange={(e) =>
            updateCodeMeta(meta.id, {
              language: e.target.value,
              extension: extForLang(e.target.value),
            })
          }
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </div>

      {/* A region, not a `tabpanel`: the tabs that used to point here live in
          the shell now, and a panel whose tab is in another component is a
          relationship assistive tech cannot follow. The editor keeps its
          accessible name either way. */}
      <div
        id={CODE_PANEL_ID}
        role="region"
        aria-label={tc.editor}
        className="min-h-0 flex-1"
      >
        <CodeEditor codeId={meta.id} />
      </div>

      {/* 37.18: the frame's status line — the keys on the left, where the file is linked on the right, the mark after the words */}
      <div className="flex flex-none items-center gap-2 border-t border-bord px-3 py-1 text-[10.5px] text-muted">
        <span>{tc.status}</span>
        <div className="flex-1" />
        <span
          className="flex items-center gap-1"
          title={
            github
              ? githubConnected
                ? tc.linkedTitle(github.repo, github.branch)
                : tc.linkedOfflineTitle(github.repo, github.branch)
              : tc.notLinkedTitle
          }
        >
          {github
            ? githubConnected
              ? tc.linked(github.repo, github.branch)
              : tc.linkedOffline(github.repo, github.branch)
            : tc.notLinked}
          <IcGithub size={11} aria-hidden />
        </span>
      </div>
    </section>
  )
}
