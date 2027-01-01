import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { useEditorState } from '@tiptap/react'
import { BubbleMenu, FloatingMenu, type BubbleMenuProps } from '@tiptap/react/menus'
import { useI18n, useLocale } from '@/lib/i18n'
import { IcListChecks } from '@/components/Icons'
import { IcDocumentListBulleted } from '@/components/lattice-glyphs/document'
import { setOrUnsetLink } from './DocumentToolbar'
import { documentCopy } from '@/lib/i18n/documentMessages'

/**
 * The two menus of the document editor: the selection menu (formatting) and,
 * in the full editor, the block menu on an empty line.
 *
 * ## Their props are module-level on purpose
 *
 * Tiptap 3's React `BubbleMenu` and `FloatingMenu` re-send their options to
 * the plugin through a transaction every time `options`, `shouldShow` or
 * `appendTo` changes *identity*. Written inline (`options={{ placement: 'top' }}`,
 * `shouldShow={() => …}`) they change on every render, so every render
 * dispatches a transaction; the full editor re-renders on every transaction
 * (`useEditorTick`), which renders again, which dispatches again — until React
 * stops it with "Maximum update depth exceeded", a few thousand times a
 * minute. Nothing here depends on a prop or on state, so nothing here is made
 * inside a render.
 */
const BUBBLE_OPTIONS = { placement: 'top' } as const
const BLOCK_OPTIONS = { placement: 'left' } as const

const shouldShowBubble: NonNullable<BubbleMenuProps['shouldShow']> = ({ editor, state }) =>
  editor.isEditable &&
  !state.selection.empty &&
  !(state.selection instanceof NodeSelection) &&
  !editor.isActive('codeBlock')

export function EditorMenus({ editor, block }: { editor: Editor; block: boolean }) {
  const tx = documentCopy[useLocale()]
  return (
    <>
      <BubbleMenu editor={editor} options={BUBBLE_OPTIONS} shouldShow={shouldShowBubble}>
        <BubbleControls editor={editor} />
      </BubbleMenu>

      {block && (
        <FloatingMenu editor={editor} options={BLOCK_OPTIONS}>
          {/* BlockMenu: quick block picker on empty lines */}
          <div className="block-menu">
            <button className="toolbar-control toolbar-control--sm" aria-label={tx.heading1} title={tx.heading1} onClick={() => editor.chain().focus().setHeading({ level: 1 }).run()}><span aria-hidden>H1</span></button>
            <button className="toolbar-control toolbar-control--sm" aria-label={tx.heading2} title={tx.heading2} onClick={() => editor.chain().focus().setHeading({ level: 2 }).run()}><span aria-hidden>H2</span></button>
            <button className="toolbar-control toolbar-control--sm" aria-label={tx.bulletList} title={tx.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()}><IcDocumentListBulleted size={13} aria-hidden /></button>
            <button className="toolbar-control toolbar-control--sm" aria-label={tx.checklist} title={tx.checklist} onClick={() => editor.chain().focus().toggleTaskList().run()}><IcListChecks size={13} aria-hidden /></button>
            <span className="px-1 text-[10px] text-muted">{tx.slashForMore}</span>
          </div>
        </FloatingMenu>
      )}
    </>
  )
}

/**
 * The selection menu's controls.
 *
 * Tiptap 2 re-rendered the component that called `useEditor` on every
 * transaction, which is what kept the pressed states below honest. Tiptap 3
 * does not (`shouldRerenderOnTransaction` is off, and turning it on re-renders
 * the whole editor, toolbar and all, on every keystroke), so these controls
 * subscribe to exactly what they show: `useEditorState` re-renders them when
 * one of the six answers changes and not otherwise. They are their own
 * component so this holds for the board-card variant too, which has no toolbar
 * to tick the parent.
 */
function BubbleControls({ editor }: { editor: Editor }) {
  const tx = documentCopy[useLocale()]
  const t = useI18n()
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
    }),
  })
  // Migrated off `.tbtn` onto the toolbar primitive (12.5, part of
  // #48). Three things change and none of them is cosmetic: every
  // control has a NAME (they were a bare `B`, `I`, `<>` to a screen
  // reader), the pressed state is `aria-pressed` rather than a class,
  // and the primitive draws that state as an underline as well as a
  // tint — `--accent` on `--accent-soft` measures 3.84:1 in dark and
  // 2.38:1 in light, so colour alone was never carrying it (WCAG
  // 1.4.1). This is the surface that matters most at the Viewer tier:
  // documents stay editable there, so this menu is what formatting on
  // a phone goes through.
  return (
    <div className="bubble-menu">
      <button
        className="toolbar-control toolbar-control--sm"
        aria-pressed={active.bold}
        aria-label={tx.bold}
        title={tx.bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <b aria-hidden>B</b>
      </button>
      <button
        className="toolbar-control toolbar-control--sm"
        aria-pressed={active.italic}
        aria-label={tx.italic}
        title={tx.italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <i aria-hidden>I</i>
      </button>
      <button
        className="toolbar-control toolbar-control--sm"
        aria-pressed={active.underline}
        aria-label={tx.underline}
        title={tx.underline}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <u aria-hidden>U</u>
      </button>
      <button
        className="toolbar-control toolbar-control--sm"
        aria-pressed={active.strike}
        aria-label={tx.strikethrough}
        title={tx.strikethrough}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <s aria-hidden>S</s>
      </button>
      <button
        className="toolbar-control toolbar-control--sm"
        aria-pressed={active.code}
        aria-label={tx.inlineCode}
        title={tx.inlineCode}
        onClick={() => editor.chain().focus().toggleCode().run()}
      >
        <span aria-hidden>{'<>'}</span>
      </button>
      <button
        className="toolbar-control toolbar-control--sm toolbar-control--icon-text"
        aria-pressed={active.link}
        aria-label={tx.link}
        title={tx.link}
        onClick={() => setOrUnsetLink(editor, t)}
      >
        {tx.link}
      </button>
    </div>
  )
}
