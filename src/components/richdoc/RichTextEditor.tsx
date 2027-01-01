import { savesWhenAsked } from '@/lib/storage/handOver'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import { Placeholder } from '@tiptap/extensions'
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { EMPTY_DOC } from '@/lib/richdoc/docjson'
import { ASSET_DRAG_MIME, DOC_DRAG_MIME, NOTE_DRAG_MIME } from '@/lib/dnd'
import { importFile } from '@/lib/import/ImportService'
import { useReadOnly } from '@/lib/collab/useCollab'
import { holdBody } from '@/lib/collab/openBodies'
import { presenceService } from '@/lib/collab/PresenceService'
import {
  colorForUser,
  currentIdentity,
} from '@/lib/collab/CollaborationProvider'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import {
  documentFragment,
  documentNeedsSeed,
  seedDocument,
} from '@/lib/crdt/DocumentCRDT'
import { writeRich } from '@/lib/crdt/richBody'
import { toast } from '@/components/ui/Toaster'
import { collabBaseExtensions } from './extensions'
import { SlashCommands } from './SlashCommandMenu'
import { AssetPickerDialog } from './AssetPickerDialog'
import { DocumentToolbar, useEditorTick } from './DocumentToolbar'
import { EditorMenus } from './EditorMenus'
import { pageStyleVars } from '@/lib/richdoc/pageSetup'
import { detached } from '@/lib/async/detached'
import { docSaveState } from '@/lib/richdoc/saveState'
import { editAt } from '@/lib/richdoc/lastEdit'
import { documentCopy } from '@/lib/i18n/documentMessages'
import { useLocale } from '@/lib/i18n'
import { useLinkPart } from '@/lib/nav/linkPart'

export interface RichTextEditorProps {
  docId: string
  /** full: workspace editor with toolbar · mini: inline board-card editor */
  variant: 'full' | 'mini'
}

/**
 * The RichTextEditor — CRDT-native since Phase 8.
 *
 * The editor binds to the document's Y.XmlFragment in the project room:
 * every keystroke is a CRDT update that merges deterministically across
 * tabs (BroadcastChannel) and devices (realtime backend). Last-writer-
 * wins is gone as the active editing model.
 *
 * The stored Tiptap JSON body remains the durable representation: it
 * seeds the fragment once (migration, marker-guarded, original preserved)
 * and is re-exported from CRDT state on every save so Drive backup,
 * version history and the digested metadata keep working unchanged.
 */
export function RichTextEditor({ docId, variant }: RichTextEditorProps) {
  const tx = documentCopy[useLocale()]
  const projectIdOfDoc = useStore((s) => s.docs[docId]?.projectId)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const projectId = projectIdOfDoc ?? activeProjectId
  // rebind collaboration (fragment + awareness) when the transport changes
  const attachEpoch = useCrdtStore((s) => s.attachEpoch)
  /**
   * The body read from storage, with the document and project it was read for.
   * On the first render after a switch this still holds the last document's: an
   * effect clears it too late, because the inner editor's own effects run first
   * and would seed the new document with it.
   */
  const of = `${projectId}:${docId}`
  const [loaded, setLoaded] = useState<{ of: string; body: JSONContent } | null>(null)

  useEffect(() => {
    let alive = true
    setLoaded(null)
    const room = yjsManager.room(projectId)
    void Promise.all([
      room.loaded,
      storage.getDocument(docId).catch(() => undefined),
    ]).then(([, body]) => {
      if (alive) setLoaded({ of, body: (body as JSONContent) ?? EMPTY_DOC })
    })
    return () => {
      alive = false
    }
  }, [docId, projectId, of])

  if (loaded?.of !== of) {
    return <div className="placeholder">{tx.loadingDocument}</div>
  }
  return (
    <EditorInner
      key={`${docId}:${attachEpoch}`}
      docId={docId}
      projectId={projectId}
      initial={loaded.body}
      variant={variant}
    />
  )
}

function EditorInner({
  docId,
  projectId,
  initial,
  variant,
}: {
  docId: string
  projectId: string
  initial: JSONContent
  variant: 'full' | 'mini'
}) {
  const copy = documentCopy[useLocale()]
  const persistDocContent = useStore((s) => s.persistDocContent)
  const pageSetup = useStore((s) => s.docs[docId]?.page)
  const readOnly = useReadOnly()
  const saveTimer = useRef<number | undefined>(undefined)
  /** true when at least one local (non-CRDT-remote) edit awaits saving */
  const locallyDirty = useRef(false)
  const insertAtRef = useRef<number | null>(null)
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)

  // CRDT bindings — stable for the lifetime of this mount (keyed above)
  const { room, fragment, cursorProvider, user } = useMemo(() => {
    const room = yjsManager.room(projectId)
    const identity = currentIdentity()
    return {
      room,
      fragment: documentFragment(room, docId),
      cursorProvider: { awareness: yjsManager.contentAwareness(projectId) },
      user: {
        name: identity.name || copy.someone,
        color: colorForUser(identity.userId),
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, docId])

  const editor = useEditor({
    editable: !readOnly,
    extensions: [
      ...collabBaseExtensions,
      Placeholder.configure({
        placeholder: variant === 'full' ? copy.typeSlash : copy.write,
      }),
      SlashCommands({
        openImagePicker: (at) => {
          insertAtRef.current = at
          imageInput.current?.click()
        },
        openAssetPicker: (at) => {
          insertAtRef.current = at
          setAssetPickerOpen(true)
        },
      }),
      Collaboration.configure({ fragment }),
      // `color` must be #RRGGBB: the caret extension replaces anything else with
      // `transparent` (colorForUser's palette is held to that by a test)
      CollaborationCaret.configure({ provider: cursorProvider, user }),
    ],
    editorProps: {
      attributes: { class: 'richdoc-content', 'aria-label': copy.documentText, 'aria-multiline': 'true' },
      handleClickOn(_view, _pos, node) {
        if (node.type.name === 'wikilink') {
          useStore.getState().openWikilink(String(node.attrs.target))
          return true
        }
        return false
      },
      // Dropping sidebar items into the text: assets embed, notes/docs
      // become wikilinks — the document joins the knowledge graph.
      handleDrop(view, event) {
        const dt = event.dataTransfer
        if (!dt) return false
        const assetId = dt.getData(ASSET_DRAG_MIME)
        const noteId = dt.getData(NOTE_DRAG_MIME)
        const droppedDocId = dt.getData(DOC_DRAG_MIME)
        if (!assetId && !noteId && !droppedDocId) return false
        event.preventDefault()
        const pos =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from
        const s = useStore.getState()
        if (assetId && s.assets[assetId]) {
          editorRef.current
            ?.chain()
            .focus()
            .insertContentAt(pos, { type: 'assetEmbed', attrs: { assetId } })
            .run()
        } else {
          const title = noteId
            ? s.notes[noteId]?.title
            : s.docs[droppedDocId]?.title
          if (title) {
            editorRef.current
              ?.chain()
              .focus()
              .insertContentAt(pos, [
                { type: 'wikilink', attrs: { target: title } },
                { type: 'text', text: ' ' },
              ])
              .run()
          }
        }
        return true
      },
    },
    onUpdate: ({ editor, transaction }) => {
      // export the durable JSON body from the current CRDT state; remote
      // CRDT changes persist silently (the author logs their own edit)
      if (!isChangeOrigin(transaction)) {
        locallyDirty.current = true
        // 37.16: the inspector says "Saving…" until it is written
        docSaveState.mark(docId, true)
      }
      window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = undefined
        const silent = !locallyDirty.current
        locallyDirty.current = false
        persistDocContent(docId, editor.getJSON(), silent ? { silent } : { edit: editAt(editor, user.name) })
        docSaveState.mark(docId, false)
      }, 700)
    },
    onFocus: () => {
      const meta = useStore.getState().docs[docId]
      presenceService.setEditing({ kind: 'doc', id: docId, title: meta?.title ?? 'document' })
    },
    onBlur: () => presenceService.setEditing(undefined),
  })
  const editorRef = useRef(editor)
  editorRef.current = editor
  useEditorTick(variant === 'mini' ? null : editor)

  // Migration: seed the fragment from the stored body exactly once. Runs
  // after the editor exists because seeding needs its ProseMirror schema.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (documentNeedsSeed(room, docId)) {
      // preserve the pre-CRDT representation as a restorable version
      void import('@/lib/collab/VersionHistoryService').then(({ versionHistory }) =>
        versionHistory.create(
          projectId,
          'doc',
          docId,
          'Before CRDT migration',
          'Automatic backup before the document became collaborative',
        ),
      ).catch(detached('VersionHistoryService'))
      seedDocument(room, docId, (frag) =>
        writeRich(frag, initial, editor.schema),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, docId])

  // the AI panel's link to this document, or to the blocks selected in it (44.7):
  // by number, since a block has no id of its own
  useLinkPart(
    editor && variant === 'full' ? docId : null,
    () => {
      const selection = editor?.state.selection
      if (!editor || !selection || selection.empty) return null
      const items: string[] = []
      editor.state.doc.forEach((node, offset, i) => {
        if (offset < selection.to && offset + node.nodeSize > selection.from) items.push(`block-${i + 1}`)
      })
      return { items }
    },
    ({ items }) => {
      const wanted = new Set(items)
      const at: { from: number; to: number }[] = []
      editor?.state.doc.forEach((node, offset, i) => {
        if (wanted.has(`block-${i + 1}`)) at.push({ from: offset, to: offset + node.nodeSize })
      })
      if (at.length) editor!.chain().setTextSelection({ from: at[0].from + 1, to: at[at.length - 1].to - 1 }).scrollIntoView().run()
    },
  )

  // role changes (or "view as" preview) flip editability live. `false`: in
  // Tiptap 3 `setEditable` emits `update` unless told not to, and `onUpdate`
  // above would take that for a local edit, save the document and name this
  // user as its last editor every time one is opened.
  useEffect(() => {
    editor?.setEditable(!readOnly, false)
  }, [editor, readOnly])

  // never leave a stale "editing…" indicator behind
  useEffect(() => () => presenceService.setEditing(undefined), [docId])

  // this editor keeps the device's copy of the document itself (45.1)
  useEffect(() => holdBody(docId), [docId])

  // Flush pending changes when the editor unmounts (tab switch, card close…)
  useEffect(() => {
    const save = () => {
      if (saveTimer.current !== undefined) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = undefined
        const ed = editorRef.current
        const local = locallyDirty.current
        locallyDirty.current = false
        if (ed && !ed.isDestroyed) persistDocContent(docId, ed.getJSON(), local ? { edit: editAt(ed, user.name) } : { silent: true })
      }
      docSaveState.mark(docId, false)
    }
    const unasked = savesWhenAsked(save)
    return () => {
      unasked()
      save()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, persistDocContent])

  const insertEmbed = (assetId: string) => {
    const at = insertAtRef.current
    insertAtRef.current = null
    const chain = editorRef.current?.chain().focus()
    if (!chain) return
    if (at != null) {
      chain.insertContentAt(at, { type: 'assetEmbed', attrs: { assetId } }).run()
    } else {
      chain.insertContent({ type: 'assetEmbed', attrs: { assetId } }).run()
    }
  }

  const onPickImageFile = async (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    const outcome = await importFile(file)
    if (outcome.kind === 'asset') insertEmbed(outcome.asset.id)
    else if (outcome.kind === 'error') {
      const { importWords } = await import('@/lib/import/importWords')
      toast.error(importWords().imageNotImported, `${outcome.fileName}: ${outcome.message}`)
    }
  }

  // A4/Letter sheet layout is a full-editor affordance only (board-card
  // minis stay compact and continuous).
  const paged = variant === 'full' && pageSetup?.mode === 'paged'

  return (
    <div className={`richdoc richdoc-${variant} flex h-full min-h-0 flex-col`}>
      {variant === 'full' && editor && (
        <DocumentToolbar
          editor={editor}
          onImage={() => {
            insertAtRef.current = null
            imageInput.current?.click()
          }}
          onAsset={() => {
            insertAtRef.current = null
            setAssetPickerOpen(true)
          }}
        />
      )}

      {editor && <EditorMenus editor={editor} block={variant === 'full'} />}

      <div
        className={`min-h-0 flex-1 overflow-y-auto ${variant === 'mini' ? 'nowheel nodrag' : ''} ${
          paged ? 'richdoc-paged' : ''
        }`}
        style={paged ? (pageStyleVars(pageSetup!) as React.CSSProperties) : undefined}
      >
        <EditorContent editor={editor} className="h-full" />
      </div>

      <AssetPickerDialog
        open={assetPickerOpen}
        onClose={() => setAssetPickerOpen(false)}
        onPick={(asset) => {
          setAssetPickerOpen(false)
          insertEmbed(asset.id)
        }}
      />
      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void onPickImageFile(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
