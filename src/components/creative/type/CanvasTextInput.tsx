import { useEffect, useLayoutEffect, useRef } from 'react'
import { selectedText, type Motion, type TextCaret } from '@/lib/creative/services/textEdit'
import { commonAttributes, plainText, type RichText } from '@/lib/creative/services/richText'
import type { CharacterAttributes } from '@/lib/creative/services/typeStyles'

/** The text being edited on a canvas, as its environment holds it: what {@link CanvasTextInput} reads and asks for. */
export interface CanvasTextHost {
  /** The text being edited; null for none. */
  id: string | null
  content: RichText | null
  caret: TextCaret | null
  /** What the field is called to assistive technology. */
  label: string
  roleDescription: string
  /** Where the caret is on the canvas, screen pixels: where the system's input method appears. */
  caretScreen(): { x: number; y: number } | null
  setCaret(anchor: number, focus: number): void
  move(motion: Motion, extend: boolean): void
  type(text: string): void
  /** Tab, or with Shift back: true when it went somewhere, and is not a character. */
  tab?(by: -1 | 1): boolean
  remove(dir: -1 | 1, unit?: 'char' | 'word'): void
  format(change: Partial<CharacterAttributes>): void
  undo(): void
  redo(): void
  end(): void
}

/**
 * The input behind text editing on the canvas (26.8; the suite's since
 * Forge edits text on its own, 28.11).
 *
 * The canvas draws text; a `<textarea>` holds it. The textarea mirrors the
 * edited text and its selection, sits invisibly at the caret, and has focus
 * while a text is edited — so the system's input methods (IME, dictation,
 * the on-screen keyboard), the clipboard and assistive technology all meet a
 * real text field, reading real characters and a real caret, and the canvas
 * never pretends to be one.
 *
 * Every change is intercepted before the textarea applies it and made to the
 * document instead (`beforeinput`); the textarea is then set to what the
 * document says. Composition is the exception — an input method must be free
 * to show its candidates — and is committed when it ends. Up, down and a
 * line's start and end ask the layout, because only it knows where lines wrap.
 *
 * A long text is not all in it: a browser lays a textarea out again at every
 * change, and one holding a book takes a fifth of a second a key. It holds the
 * stretch the caret is in ({@link stretchAt}), and what is selected beyond it
 * is remembered here.
 */

/** The longest text held whole, how much of a longer one is held, and how near its ends the caret comes before another stretch is. */
const WHOLE = 16_000
const HELD = 4_000
const NEAR = 800

/** Where the stretch of `text` to hold begins, for a caret at `focus`: where it does (`from`) while that will do. */
export function stretchAt(text: string, focus: number, from: number): number {
  if (text.length <= WHOLE) return 0
  const fits = from <= text.length - NEAR && (from === 0 || focus - from >= NEAR) && (focus - from <= HELD - NEAR || from + HELD >= text.length) && focus >= from
  if (fits) return from
  const about = Math.max(0, focus - HELD / 2)
  // at a paragraph's start, if one begins near
  const start = about && text.lastIndexOf('\n', about) + 1
  return about - start <= HELD / 4 ? start : about
}

export function CanvasTextInput({ host, readOnly, onExit }: { host: CanvasTextHost; readOnly: boolean; onExit: () => void }) {
  const ref = useRef<HTMLTextAreaElement | null>(null)
  const composing = useRef(false)
  // what the listeners read: one set of them per textarea, the host always the latest
  const live = useRef(host)
  live.current = host
  const te = host.caret
  const content = host.content
  const plain = content ? plainText(content).slice(0, -1) : ''
  // the stretch held: where it begins, and the selection as it was put there
  const held = useRef({ id: host.id, from: 0, anchor: 0, focus: 0 })

  // the document into the textarea
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !te || composing.current) return
    const from = stretchAt(plain, te.focus, held.current.id === host.id ? held.current.from : 0)
    const value = plain.length <= WHOLE ? plain : plain.slice(from, from + HELD)
    if (el.value !== value) el.value = value
    const within = (at: number) => Math.max(0, Math.min(value.length, at - from))
    held.current = { id: host.id, from, anchor: within(te.anchor), focus: within(te.focus) }
    const a = within(Math.min(te.anchor, te.focus))
    const b = within(Math.max(te.anchor, te.focus))
    if (el.selectionStart !== a || el.selectionEnd !== b) el.setSelectionRange(a, b, te.focus < te.anchor ? 'backward' : 'forward')
  })

  // focus arrives with editing
  useEffect(() => {
    if (host.id) ref.current?.focus({ preventScroll: true })
  }, [host.id])

  // the textarea's selection into the document, after a native caret move
  const sync = () => {
    const el = ref.current
    const { caret } = live.current
    if (!el || composing.current || !caret) return
    const backward = el.selectionDirection === 'backward'
    const anchor = backward ? el.selectionEnd : el.selectionStart
    const focus = backward ? el.selectionStart : el.selectionEnd
    const { from, ...put } = held.current
    // an end left where it was put is where it is in the text, which may be beyond what is held
    if (anchor === focus && put.anchor !== put.focus) {
      const at = anchor === put.anchor ? caret.anchor : anchor === put.focus ? caret.focus : anchor + from
      live.current.setCaret(at, at)
    } else live.current.setCaret(anchor === put.anchor ? caret.anchor : anchor + from, focus === put.focus ? caret.focus : focus + from)
  }

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType === 'insertCompositionText') return
      e.preventDefault()
      if (readOnly) return
      switch (e.inputType) {
        case 'insertText':
        case 'insertReplacementText':
          live.current.type(e.data ?? e.dataTransfer?.getData('text/plain') ?? '')
          break
        case 'insertLineBreak':
        case 'insertParagraph':
          live.current.type('\n')
          break
        case 'deleteContentBackward':
          live.current.remove(-1)
          break
        case 'deleteContentForward':
          live.current.remove(1)
          break
        case 'deleteWordBackward':
        case 'deleteSoftLineBackward':
        case 'deleteHardLineBackward':
          live.current.remove(-1, 'word')
          break
        case 'deleteWordForward':
        case 'deleteSoftLineForward':
        case 'deleteHardLineForward':
          live.current.remove(1, 'word')
          break
        case 'historyUndo':
          live.current.undo()
          break
        case 'historyRedo':
          live.current.redo()
          break
        default:
          break
      }
    }
    const onSelectionChange = () => {
      if (document.activeElement === el) sync()
    }
    el.addEventListener('beforeinput', onBeforeInput)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      el.removeEventListener('beforeinput', onBeforeInput)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
    // one set of listeners per textarea; `sync` reads the editor fresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, host.id])

  if (!te || !content) return null
  const at = host.caretScreen() ?? { x: 0, y: 0 }
  return (
    <textarea
      ref={ref}
      aria-label={host.label}
      aria-roledescription={host.roleDescription}
      readOnly={readOnly}
      wrap="off"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      className="pointer-events-none absolute m-0 resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] leading-none whitespace-pre text-transparent caret-transparent opacity-0 outline-none"
      style={{ left: at.x, top: at.y, width: 2, height: 20 }}
      onKeyDown={(e) => {
        // the text's keys are the text's: the canvas and the shell must not act on them too
        e.stopPropagation()
        const mod = e.ctrlKey || e.metaKey
        const move = (motion: Motion) => {
          e.preventDefault()
          live.current.move(motion, e.shiftKey)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          live.current.end()
          onExit()
        } else if (e.key === 'ArrowUp' || e.key === 'PageUp') move('up')
        else if (e.key === 'ArrowDown' || e.key === 'PageDown') move('down')
        else if (e.key === 'Home') move(mod ? 'start' : 'lineStart')
        else if (e.key === 'End') move(mod ? 'end' : 'lineEnd')
        else if (e.key === 'Tab' && !mod && !e.altKey) {
          e.preventDefault()
          if (!live.current.tab?.(e.shiftKey ? -1 : 1) && !readOnly) live.current.type('\t')
        } else if (mod && !e.altKey && (e.key === 'a' || e.key === 'A')) {
          e.preventDefault()
          live.current.setCaret(0, plain.length)
        } else if (mod && (e.key === 'z' || e.key === 'Z')) {
          e.preventDefault()
          if (e.shiftKey) live.current.redo()
          else live.current.undo()
        } else if (mod && (e.key === 'y' || e.key === 'Y')) {
          e.preventDefault()
          live.current.redo()
        } else if (mod && (e.key === 'b' || e.key === 'B') && !readOnly) {
          e.preventDefault()
          const w = commonAttributes(content, te.anchor, te.focus).attributes.weight ?? 400
          live.current.format({ weight: w >= 600 ? 400 : 700 })
        } else if (mod && (e.key === 'i' || e.key === 'I') && !readOnly) {
          e.preventDefault()
          const italic = commonAttributes(content, te.anchor, te.focus).attributes.italic
          live.current.format({ italic: !italic })
        }
      }}
      onKeyUp={sync}
      onMouseUp={sync}
      onCopy={(e) => {
        e.preventDefault()
        e.clipboardData.setData('text/plain', selectedText(content, te))
      }}
      onCut={(e) => {
        e.preventDefault()
        e.clipboardData.setData('text/plain', selectedText(content, te))
        if (!readOnly) live.current.remove(-1)
      }}
      onPaste={(e) => {
        e.preventDefault()
        if (readOnly) return
        live.current.type(e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'))
      }}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={(e) => {
        composing.current = false
        if (!readOnly && e.data) live.current.type(e.data)
        else {
          const el = ref.current
          if (el) el.value = plain.length <= WHOLE ? plain : plain.slice(held.current.from, held.current.from + HELD)
        }
      }}
    />
  )
}
