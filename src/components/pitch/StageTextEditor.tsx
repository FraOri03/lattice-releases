import { useEffect, useLayoutEffect, useRef } from 'react'
import type { JSONContent } from '@tiptap/core'
import type { PitchBody, TextComponent } from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import { linesOf } from '@/lib/present/richtext'
import { renderLines } from '@/lib/pitch/runtime/render'
import { docFromDom } from '@/lib/pitch/markdown'

/**
 * A text component edited where it stands (after 43): double-click it on
 * the stage and type into the very box the deck shows, in its font, size and
 * colour, instead of a textarea in the inspector. It starts from the
 * runtime's own DOM for the text and reads back into the document with
 * `docFromDom`, so bold, italic, underline, lists and links survive;
 * Ctrl/⌘+B, I and U toggle the marks. Esc or a click elsewhere ends it.
 */
export function StageTextEditor({
  c,
  body,
  at,
  label,
  hint,
  onCommit,
  onExit,
}: {
  c: ResolvedComponent & TextComponent
  body: PitchBody
  /** where the double-click landed, to put the caret there */
  at?: { x: number; y: number }
  label: string
  hint: string
  onCommit: (doc: JSONContent) => void
  onExit: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const start = useRef('')
  const done = useRef(false)
  const s = c.style
  const { theme } = body
  const family = s.fontFamily ?? (c.variant === 'heading' && theme.headingFamily ? theme.headingFamily : theme.fontFamily)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.replaceChildren(renderLines(document, linesOf(c.doc)))
    if (!el.childNodes.length) el.append(document.createElement('p'))
    start.current = JSON.stringify(linesOf(docFromDom(el)))
    el.focus()
    const sel = window.getSelection()
    const caret = at && (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(at.x, at.y)
    if (sel && caret && el.contains(caret.startContainer)) {
      sel.removeAllRanges()
      sel.addRange(caret)
    } else if (sel) {
      const r = document.createRange()
      r.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(r)
    }
    // the document as it opened: a later change to it from elsewhere does not restart the editor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id])

  const finish = () => {
    if (done.current) return
    done.current = true
    const el = ref.current
    if (el) {
      const doc = docFromDom(el)
      if (JSON.stringify(linesOf(doc)) !== start.current) onCommit(doc)
    }
    onExit()
  }

  // a click anywhere else ends it; blur alone also fires when the window loses focus, which should not
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) finish()
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  })

  return (
    <div
      className="absolute z-10"
      style={{ left: c.x, top: c.y, width: c.w, minHeight: c.h, transform: c.rotation ? `rotate(${c.rotation}deg)` : undefined }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        title={hint}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        className="pitch-text-editor flex min-h-full w-full cursor-text flex-col outline outline-2 outline-offset-0 outline-[#ff9a3c] [overflow-wrap:break-word] [&_a]:text-inherit [&_ol]:m-0 [&_ol]:pl-[1.2em] [&_p]:m-0 [&_ul]:m-0 [&_ul]:pl-[1.2em] [&_ol]:list-decimal [&_ul]:list-disc"
        style={{
          minHeight: c.h,
          fontFamily: family,
          fontWeight: s.weight,
          fontSize: s.size,
          lineHeight: s.lineHeight,
          letterSpacing: `${s.letterSpacing}em`,
          fontStyle: s.italic ? 'italic' : 'normal',
          color: s.color ?? theme.text,
          textAlign: s.align,
          justifyContent: s.valign === 'middle' ? 'center' : s.valign === 'bottom' ? 'flex-end' : 'flex-start',
          padding: s.padding,
          background: c.box ? (c.box.fill ?? theme.surface) : undefined,
          borderRadius: c.box ? c.box.radius : undefined,
        }}
        onKeyDown={(e) => {
          const mod = e.ctrlKey || e.metaKey
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            finish()
          } else if (mod && ['b', 'i', 'u'].includes(e.key.toLowerCase())) {
            e.preventDefault()
            document.execCommand(e.key.toLowerCase() === 'b' ? 'bold' : e.key.toLowerCase() === 'i' ? 'italic' : 'underline')
          }
        }}
        onPaste={(e) => {
          // words, not the source's styling: the deck's text has its own
          e.preventDefault()
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
        }}
      />
    </div>
  )
}
