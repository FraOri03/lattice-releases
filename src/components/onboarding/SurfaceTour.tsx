import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useOnboardingStore } from '@/store/onboardingStore'
import { SHEET_FUNCTION_COUNT } from '@/lib/onboarding/sheetFunctionCount'
import type { ViewMode } from '@/types/model'
import { IcBulb } from '@/components/Icons'

/**
 * The tour (23.5) — six lessons, each taught in the surface it is about, the
 * first time that surface is opened.
 *
 * ## Why this is designed rather than installed
 *
 * Lattice's navigation is unusual and the unusual part is exactly what a new
 * user gets wrong. There is no router: the sections are the `viewMode` state,
 * **Split is a layout** rather than a mode, and **Graph is a content view**
 * rather than a section — both settled in phase 11 and written down in
 * `docs/navigation.md`. A generic product tour cannot teach a model like that.
 * It would describe six buttons and leave the user with the wrong idea of what
 * they do, which is worse than saying nothing, because a wrong model is harder
 * to correct than an absent one.
 *
 * So: no lightbox, no dimmed app, no carousel. One short note above the
 * surface, in the page's flow so it covers neither the work nor a command, that
 * never takes focus, never blocks input, and can be ignored forever.
 *
 * ## The two model facts
 *
 * They are attached deterministically rather than sprinkled: the Split fact
 * rides on the **first** lesson the user ever sees, because Split is offered
 * from the top bar of every surface and there is no better moment; the Graph
 * fact rides on the Graph lesson, because that is the surface it is about.
 * Both are therefore taught to anybody who sees any of the tour at all.
 *
 * ## Where it ends
 *
 * A surface is marked as toured once its note has been **on screen** for a
 * second (`SEEN_AFTER_MS`), not when it is dismissed — the note stays for this visit either way, and the record is about
 * whether the lesson has been given rather than about whether the user clicked
 * to acknowledge it. Marking on unmount was the obvious alternative and is
 * wrong twice over: React's StrictMode runs an effect's cleanup immediately in
 * development, so the note marked itself as seen before anybody had read it,
 * and a user who leaves a surface and comes back would be taught it again.
 *
 * "Turn these off" ends all six at once, permanently, and Help brings them back.
 */
export function SurfaceTour({ mode }: { mode: ViewMode }) {
  const t = useI18n()
  const dismissed = useOnboardingStore((s) => s.tourDismissed)
  const dismissTour = useOnboardingStore((s) => s.dismissTour)
  const count = useOnboardingStore((s) => s.count)

  const lesson = LESSONS[mode as TouredMode]
  /**
   * Whether this surface still owed a lesson when it was opened, decided once
   * per opening. It is a decision and not a live read, because the note records
   * itself while it stands: a `toured.includes(mode)` in the render would hide it
   * a second after it appeared. It is made in the render, so the note is in the
   * first layout and the surface below fits itself to the room it really has.
   */
  const [owed, setOwed] = useState(() => lessonOwed(mode))
  const [closed, setClosed] = useState(false)
  if (owed.mode !== mode) {
    setOwed(lessonOwed(mode))
    setClosed(false)
  }

  const showing = !!lesson && !dismissed && !closed && owed.owes
  const first = owed.first

  // The app opens on the project for an instant before it lands on Home. A note
  // recorded in that instant was a lesson nobody saw and nobody got again.
  useEffect(() => {
    if (!showing) return
    const seen = window.setTimeout(
      () => useOnboardingStore.getState().markToured(mode),
      SEEN_AFTER_MS,
    )
    return () => window.clearTimeout(seen)
  }, [showing, mode])

  const name = lesson ? t.modes[lesson.label] : ''
  const body = lesson ? lesson.body(t) : ''

  useEffect(() => {
    if (showing && body) announce(t.tour.announce(name, body))
  }, [showing, body, name, t])

  if (!showing || !lesson) return null

  return (
    <aside
      // Beside the page, not a dialog: it must never take focus and never block input.
      aria-label={t.tour.regionLabel(name)}
      className="max-h-[38vh] flex-none overflow-y-auto border-b border-bord bg-panel px-4 py-2.5"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // only when the keystroke happened inside the note: the surface behind
        // it has its own Escape and must keep it
        e.stopPropagation()
        useOnboardingStore.getState().markToured(mode)
        setClosed(true)
      }}
    >
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="min-w-0 max-w-[90ch] flex-1 basis-80">
          <p className="flex items-center gap-2 text-[12px] font-semibold text-muted">
            <IcBulb size={14} className="flex-none text-accent" aria-hidden />
            {t.tour.label} · {name}
          </p>
          <p className="mt-1 text-[12.5px] leading-relaxed">{body}</p>

          {/* The limit, where the lesson would otherwise leave an instruction
              the reader cannot carry out (23.9 §6), and the model facts: one
              press away, so the note stays a line or two over the work. */}
          {(lesson.noKeyboardRoute || first || mode === 'graph') && (
            <details className="mt-1 text-[12px]">
              <summary className="w-fit cursor-pointer py-1 text-muted hover:text-ink">
                {t.tour.more}
              </summary>
              {lesson.noKeyboardRoute && (
                <p className="leading-relaxed text-muted">{t.tour.noKeyboardRoute}</p>
              )}
              {first && (
                <ModelFact title={t.tour.model.splitTitle} body={t.tour.model.splitBody} />
              )}
              {mode === 'graph' && (
                <ModelFact title={t.tour.model.graphTitle} body={t.tour.model.graphBody} />
              )}
            </details>
          )}
        </div>
        <div className="flex flex-none flex-wrap items-center gap-2">
          <button
            className="min-h-8 cursor-pointer rounded-lg border border-bord px-2.5 py-1 text-[12px] hover:border-accent"
            onClick={() => {
              useOnboardingStore.getState().markToured(mode)
              setClosed(true)
            }}
          >
            {t.tour.dismiss}
          </button>
          <button
            className="min-h-8 cursor-pointer rounded-lg px-2.5 py-1 text-[12px] text-muted hover:text-ink"
            title={t.tour.dismissAllHint}
            onClick={() => {
              dismissTour()
              count('tourFinished')
              announce(t.tour.dismissedAll)
            }}
          >
            {t.tour.dismissAll}
          </button>
        </div>
      </div>
    </aside>
  )
}

/** The Split fact rides on the first note this account ever sees. */
function lessonOwed(mode: ViewMode): { mode: ViewMode; owes: boolean; first: boolean } {
  const { toured, tourDismissed } = useOnboardingStore.getState()
  const owes = !!LESSONS[mode as TouredMode] && !tourDismissed && !toured.includes(mode)
  return { mode, owes, first: toured.length === 0 }
}

/** How long a note has to stand before it counts as shown. */
export const SEEN_AFTER_MS = 1000

function ModelFact({ title, body }: { title: string; body: string }) {
  return (
    <p className="mt-1 text-[12px] leading-relaxed text-muted">
      <span className="font-semibold text-ink">{title}</span> {body}
    </p>
  )
}

/** The six surfaces that have a lesson. Photo and ComfyUI are not sections. */
type TouredMode = 'doc' | 'board' | 'sheet' | 'code' | 'presentation' | 'graph'

interface Lesson {
  /** Key into `t.modes`, so the surface is named the way the top bar names it. */
  label: 'doc' | 'board' | 'sheet' | 'code' | 'presentation' | 'graph'
  body: (t: ReturnType<typeof useI18n>) => string
  /**
   * The surface has no keyboard route for what the lesson describes. Named
   * rather than left silent: an onboarding flow is the worst possible place to
   * hand somebody an instruction they cannot carry out (23.9 §6).
   */
  noKeyboardRoute?: boolean
}

const LESSONS: Record<TouredMode, Lesson> = {
  doc: { label: 'doc', body: (t) => t.tour.lessons.doc.body },
  board: { label: 'board', body: (t) => t.tour.lessons.board.body, noKeyboardRoute: true },
  sheet: { label: 'sheet', body: (t) => t.tour.lessons.sheet.body(SHEET_FUNCTION_COUNT) },
  code: { label: 'code', body: (t) => t.tour.lessons.code.body },
  presentation: { label: 'presentation', body: (t) => t.tour.lessons.present.body },
  graph: { label: 'graph', body: (t) => t.tour.lessons.graph.body },
}
