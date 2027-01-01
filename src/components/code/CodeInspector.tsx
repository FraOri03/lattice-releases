import { backlinksToTitle, useStore } from '@/store/useStore'
import { useOpenId } from '@/lib/tabs/openEntity'
import type { CodeEditingPolicy } from '@/types/model'
import { storage } from '@/lib/storage/StorageProvider'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { downloadText } from '@/lib/download'
import { formatBytes } from '@/lib/media'
import { labelForLang } from '@/lib/code/languages'
import { useCan } from '@/lib/collab/useCollab'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { reconciledCode } from '@/lib/crdt/CodeCRDT'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { IcTrash } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { EditorAi } from '@/components/ai/EditorAi'
import { InspectorPanel } from '@/components/shell/InspectorPanel'
import { useI18n, useLocale } from '@/lib/i18n'

/** Right panel of the code workspace: metadata, source file, backlinks, export. */
export function CodeInspector() {
  const openId = useOpenId('code')
  const meta = useStore((s) => (openId ? s.codeDocs[openId] : undefined))
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const openNote = useStore((s) => s.openNote)
  const openDoc = useStore((s) => s.openDoc)
  const openCode = useStore((s) => s.openCode)
  const deleteCode = useStore((s) => s.deleteCode)
  const project = useStore((s) => s.projects[s.activeProjectId])
  const updateProject = useStore((s) => s.updateProject)
  const canSettings = useCan('project.settings')
  const i18n = useI18n()
  const t = i18n.inspector.code
  const shared = i18n.inspector.common
  const locale = useLocale()

  if (!meta) return null

  const backlinks = backlinksToTitle(notes, docs, codeDocs, meta.title, meta.id)
  const sourceAsset = meta.sourceAssetId ? assets[meta.sourceAssetId] : undefined
  const policy: CodeEditingPolicy =
    project?.settings.codeEditingPolicy ?? 'collaborative'

  const setPolicy = (next: CodeEditingPolicy) => {
    if (!project) return
    updateProject(project.id, {
      settings: { ...project.settings, codeEditingPolicy: next },
    })
  }

  const read = async () => {
    // prefer the reconciled CRDT state (may hold unmerged remote edits)
    const projectId = meta.projectId ?? useStore.getState().activeProjectId
    const merged = reconciledCode(yjsManager.room(projectId), meta.id)
    const content = merged ?? (await storage.getDocument(meta.id))
    return typeof content === 'string' ? content : ''
  }

  const download = async () => downloadText(`${meta.title}.${meta.extension}`, await read())

  return (
    <InspectorPanel>
      <div className="insp-h">{t.heading}</div>
      <div className="grid grid-cols-2 gap-x-3 text-[11px] text-muted">
        <span>{labelForLang(meta.language)}</span>
        <span>.{meta.extension}</span>
        <span>{t.lineCount(meta.lineCount)}</span>
        <span>{formatBytes(meta.size)}</span>
        <span>
          {shared.created} {new Date(meta.createdAt).toLocaleDateString(locale)}
        </span>
        <span>
          {shared.edited} {new Date(meta.updatedAt).toLocaleDateString(locale)}
        </span>
      </div>

      {sourceAsset && (
        <>
          <div className="insp-h">{shared.sourceFile}</div>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="min-w-0 flex-1 truncate" title={sourceAsset.originalName}>
              {sourceAsset.originalName}
            </span>
            <button
              className="icon-btn h-6 w-6"
              title={shared.downloadOriginal}
              aria-label={shared.downloadOriginalLabel}
              onClick={() => void downloadAsset(sourceAsset)}
            >
              <ActionIcon.DownloadLocal size={12} />
            </button>
          </div>
        </>
      )}

      {meta.outgoingLinks.length > 0 && (
        <>
          <div className="insp-h">{t.linksInFile}</div>
          {meta.outgoingLinks.map((l) => (
            <button
              key={l}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => useStore.getState().openWikilink(l)}
            >
              [[{l}]]
            </button>
          ))}
        </>
      )}

      {(backlinks.notes.length > 0 ||
        backlinks.docs.length > 0 ||
        backlinks.code.length > 0) && (
        <>
          <div className="insp-h">{shared.backlinks}</div>
          {backlinks.notes.map((n) => (
            <button
              key={n.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openNote(n.id)}
            >
              ← {n.title} <span className="text-muted">{t.fromNote}</span>
            </button>
          ))}
          {backlinks.docs.map((d) => (
            <button
              key={d.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openDoc(d.id)}
            >
              ← {d.title} <span className="text-muted">{t.fromDocument}</span>
            </button>
          ))}
          {backlinks.code.map((c) => (
            <button
              key={c.id}
              className="block w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-accent hover:bg-panel2"
              onClick={() => openCode(c.id)}
            >
              ← {c.title}.{c.extension} <span className="text-muted">{t.fromCode}</span>
            </button>
          ))}
        </>
      )}

      <EditorAi editor="code" id={meta.id} title={`${meta.title}.${meta.extension}`} read={read} />

      <div className="insp-h">{t.collaboration}</div>
      <div
        role="radiogroup"
        aria-label={t.policyLabel}
        className="flex flex-col gap-1 text-xs"
      >
        {(
          [
            {
              value: 'collaborative',
              label: t.collaborative,
              hint: t.collaborativeHint,
            },
            {
              value: 'checkout',
              label: t.checkout,
              hint: t.checkoutHint,
            },
          ] as const
        ).map((opt) => (
          <label
            key={opt.value}
            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2 py-1.5 ${
              policy === opt.value ? 'border-accent bg-accent-soft' : 'border-bord'
            } ${canSettings ? '' : 'cursor-not-allowed opacity-60'}`}
            title={opt.hint}
          >
            <input
              type="radio"
              name="code-editing-policy"
              className="mt-0.5"
              checked={policy === opt.value}
              disabled={!canSettings}
              onChange={() => setPolicy(opt.value)}
            />
            <span>
              <span className="block font-semibold">{opt.label}</span>
              <span className="block text-[10.5px] text-muted">{opt.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <div className="insp-h">{shared.export}</div>
      <button
        className="btn w-full"
        title={t.exportHint}
        onClick={() => void download()}
      >
        <ActionIcon.Export size={12} /> {t.download(`${meta.title}.${meta.extension}`)}
      </button>

      <div className="insp-h">{shared.danger}</div>
      <button
        className="btn w-full text-danger"
        onClick={async () => {
          if (
            await confirmDialog({
              title: shared.deleteTitle(`${meta.title}.${meta.extension}`),
              body: shared.deleteEntityBody,
              confirmLabel: t.delete,
              danger: true,
            })
          )
            deleteCode(meta.id)
        }}
      >
        <IcTrash size={12} /> {t.delete}
      </button>
    </InspectorPanel>
  )
}
