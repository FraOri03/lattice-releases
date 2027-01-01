import { lazy, Suspense, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { IcChevronDown, IcSparkles } from '@/components/Icons'
import type { EditorAiProps } from './EditorAiPanel'

const EditorAiPanel = lazy(() => import('./EditorAiPanel'))

/**
 * An editor's own AI actions (41.13), in its inspector. Folded, because what
 * opens it loads the AI seam and asks the deployment what it runs. `id` is
 * what is open: on another one the answer of the last is not shown.
 */
export function EditorAi(props: EditorAiProps & { id: string }) {
  const t = useI18n().modes
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="insp-h flex min-h-6 w-full cursor-pointer items-center gap-1.5 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <IcSparkles size={11} /> <span className="flex-1">{t.ai}</span>
        <IcChevronDown size={10} aria-hidden className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <Suspense fallback={null}>
          <EditorAiPanel key={props.id} editor={props.editor} title={props.title} read={props.read} />
        </Suspense>
      )}
    </>
  )
}
