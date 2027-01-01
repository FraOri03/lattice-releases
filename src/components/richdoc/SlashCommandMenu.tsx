import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useState,
  type ReactNode,
} from 'react'
import { Extension, type Editor, type Range } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import { documentCopy, type SlashId } from '@/lib/i18n/documentMessages'
import { useLocale } from '@/lib/i18n'
import { preferredLocale } from '@/lib/i18n/localePreference'
import { IcAlert, IcCode, IcImage, IcInfo, IcListChecks, IcTable } from '@/components/Icons'
import { IcPaperclip } from '@/components/IconsEditor'
import {
  IcDocumentHorizontalRule,
  IcDocumentListBulleted,
  IcDocumentListNumbered,
  IcDocumentQuote,
} from '@/components/lattice-glyphs/document'

/** Callbacks the editor host injects for items that need UI (pickers). */
export interface SlashActions {
  openImagePicker: (insertAt: number) => void
  openAssetPicker: (insertAt: number) => void
}

export interface SlashItem {
  id: SlashId
  /** what the item is, drawn; the headings and plain text are their letters */
  badge: ReactNode
  keywords: string
  run: (editor: Editor, range: Range) => void
}

function buildSlashItems(actions: SlashActions): SlashItem[] {
  const block = (fn: (e: Editor) => void) => (editor: Editor, range: Range) => {
    editor.chain().focus().deleteRange(range).run()
    fn(editor)
  }
  return [
    { id: 'text', badge: 'T', keywords: 'paragraph plain',
      run: block((e) => e.chain().focus().setParagraph().run()) },
    { id: 'h1', badge: 'H1', keywords: 'h1 title',
      run: block((e) => e.chain().focus().setHeading({ level: 1 }).run()) },
    { id: 'h2', badge: 'H2', keywords: 'h2',
      run: block((e) => e.chain().focus().setHeading({ level: 2 }).run()) },
    { id: 'h3', badge: 'H3', keywords: 'h3',
      run: block((e) => e.chain().focus().setHeading({ level: 3 }).run()) },
    { id: 'bullets', badge: <IcDocumentListBulleted size={14} aria-hidden />, keywords: 'ul bullet list',
      run: block((e) => e.chain().focus().toggleBulletList().run()) },
    { id: 'numbers', badge: <IcDocumentListNumbered size={14} aria-hidden />, keywords: 'ol numbered ordered',
      run: block((e) => e.chain().focus().toggleOrderedList().run()) },
    { id: 'checklist', badge: <IcListChecks size={14} aria-hidden />, keywords: 'task todo check',
      run: block((e) => e.chain().focus().toggleTaskList().run()) },
    { id: 'quote', badge: <IcDocumentQuote size={14} aria-hidden />, keywords: 'quote blockquote',
      run: block((e) => e.chain().focus().toggleBlockquote().run()) },
    { id: 'code', badge: <IcCode size={14} aria-hidden />, keywords: 'code pre',
      run: block((e) => e.chain().focus().toggleCodeBlock().run()) },
    { id: 'table', badge: <IcTable size={14} aria-hidden />, keywords: 'table grid',
      run: block((e) =>
        e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      ) },
    { id: 'callout', badge: <IcInfo size={14} aria-hidden />, keywords: 'callout info note',
      run: block((e) => e.chain().focus().toggleCallout('info').run()) },
    { id: 'warning', badge: <IcAlert size={14} aria-hidden />, keywords: 'callout warning',
      run: block((e) => e.chain().focus().toggleCallout('warning').run()) },
    { id: 'divider', badge: <IcDocumentHorizontalRule size={14} aria-hidden />, keywords: 'hr divider rule',
      run: block((e) => e.chain().focus().setHorizontalRule().run()) },
    { id: 'image', badge: <IcImage size={14} aria-hidden />, keywords: 'image picture photo upload',
      run: (editor, range) => {
        const at = range.from
        editor.chain().focus().deleteRange(range).run()
        actions.openImagePicker(at)
      } },
    { id: 'asset', badge: <IcPaperclip size={14} aria-hidden />, keywords: 'asset embed file pdf video 3d',
      run: (editor, range) => {
        const at = range.from
        editor.chain().focus().deleteRange(range).run()
        actions.openAssetPicker(at)
      } },
  ]
}

/* ---------------- menu list component ---------------- */

interface SlashMenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean
}

interface SlashMenuListProps {
  items: SlashItem[]
  command: (item: SlashItem) => void
}

const SlashMenuList = forwardRef<SlashMenuHandle, SlashMenuListProps>(
  function SlashMenuList({ items, command }, ref) {
    const tx = documentCopy[useLocale()]
    const [index, setIndex] = useState(0)
    useEffect(() => setIndex(0), [items])

    useImperativeHandle(ref, () => ({
      onKeyDown(event) {
        if (event.key === 'ArrowDown') {
          setIndex((i) => (i + 1) % Math.max(items.length, 1))
          return true
        }
        if (event.key === 'ArrowUp') {
          setIndex((i) => (i - 1 + items.length) % Math.max(items.length, 1))
          return true
        }
        if (event.key === 'Enter') {
          if (items[index]) command(items[index])
          return true
        }
        return false
      },
    }))

    if (!items.length) {
      return <div className="slash-menu"><div className="slash-empty">{tx.noMatches}</div></div>
    }
    return (
      <div className="slash-menu">
        {items.map((item, i) => (
          <button
            key={item.id}
            className={`slash-item ${i === index ? 'is-active' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onClick={() => command(item)}
          >
            <span className="slash-badge">{item.badge}</span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium">{tx.slash[item.id][0]}</span>
              <span className="block truncate text-[10.5px] text-muted">{tx.slash[item.id][1]}</span>
            </span>
          </button>
        ))}
      </div>
    )
  },
)

/* ---------------- suggestion plumbing ---------------- */

type SlashSuggestionProps = SuggestionProps<SlashItem>

function createSlashRenderer() {
  let renderer: ReactRenderer<SlashMenuHandle, SlashMenuListProps> | null = null
  let anchor: HTMLDivElement | null = null

  const position = (clientRect?: (() => DOMRect | null) | null) => {
    const rect = clientRect?.()
    if (!rect || !anchor) return
    const menuH = anchor.offsetHeight || 320
    const menuW = anchor.offsetWidth || 260
    const top =
      rect.bottom + menuH + 8 > window.innerHeight
        ? Math.max(8, rect.top - menuH - 6)
        : rect.bottom + 6
    anchor.style.top = `${top}px`
    anchor.style.left = `${Math.min(rect.left, window.innerWidth - menuW - 8)}px`
  }

  const destroy = () => {
    renderer?.destroy()
    anchor?.remove()
    renderer = null
    anchor = null
  }

  return {
    onStart: (props: SlashSuggestionProps) => {
      renderer = new ReactRenderer(SlashMenuList, {
        props: { items: props.items, command: props.command },
        editor: props.editor,
      })
      anchor = document.createElement('div')
      anchor.style.position = 'fixed'
      anchor.style.zIndex = '1000'
      anchor.appendChild(renderer.element)
      document.body.appendChild(anchor)
      position(props.clientRect)
    },
    onUpdate: (props: SlashSuggestionProps) => {
      renderer?.updateProps({ items: props.items, command: props.command })
      position(props.clientRect)
    },
    onKeyDown: (props: { event: KeyboardEvent }) => {
      if (props.event.key === 'Escape') {
        destroy()
        return true
      }
      return renderer?.ref?.onKeyDown(props.event) ?? false
    },
    onExit: destroy,
  }
}

/** The slash-command extension. Create one per editor instance. */
export function SlashCommands(actions: SlashActions) {
  const allItems = buildSlashItems(actions)
  return Extension.create({
    name: 'slashCommands',
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem>({
          editor: this.editor,
          char: '/',
          pluginKey: new PluginKey('slashCommands'),
          command: ({ editor, range, props }) => props.run(editor, range),
          items: ({ query }) => {
            const q = query.toLowerCase()
            const names = documentCopy[preferredLocale()].slash
            return allItems.filter(
              (i) =>
                !q ||
                // in the reader's words, and in English for whoever learnt them there
                names[i.id][0].toLowerCase().includes(q) ||
                documentCopy.en.slash[i.id][0].toLowerCase().includes(q) ||
                i.keywords.includes(q),
            )
          },
          render: createSlashRenderer,
        }),
      ]
    },
  })
}
