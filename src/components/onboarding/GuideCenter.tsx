import { useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useGuideCopy } from '@/lib/i18n/guideCopy'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useOnboardingStore } from '@/store/onboardingStore'
import { useAdminSession } from '@/lib/admin/useAdminSession'
import { SHEET_FUNCTION_COUNT } from '@/lib/onboarding/sheetFunctionCount'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import {
  FAMILY_ENVIRONMENT,
  GOAL_FAMILIES,
  GUIDES,
  familyOfView,
  guidesOf,
  isFamilyId,
  isPlanned,
  visibleFamilies,
  type FamilyId,
  type GuideDef,
} from '@/lib/onboarding/guidedPath'
import { GuideShell } from './GuideShell'

/**
 * The guide centre (phase 42): every environment, the guides that exist for it,
 * and a way back to the quick start. Always reachable, and never a gate.
 *
 * ## It lists what is not written, and says so
 *
 * The design counts 48 guides. This product has seven, for the six surfaces it
 * has had since phase 23 plus the basics. The other environments are listed —
 * the centre is where somebody looks to see what Lattice covers — but each is
 * marked as having no guide yet and opens onto a sentence saying so, with the
 * tool itself when it can be opened, instead of a card that looks finished and
 * leads nowhere. The footer counts the guides that
 * exist rather than the ones the design drew.
 *
 * Every guide's body is the sentence the first-look note already carries
 * (`t.tour.lessons`), so the centre and the tour cannot disagree about what a
 * surface is, and the caveats they hold — the board's missing keyboard routes,
 * the graph's "a view, not a section" — travel with it.
 */
export function GuideCenter() {
  const g = useGuideCopy()
  const h = g.hub

  const closeGuide = useUiStore((s) => s.closeGuide)
  const openGuide = useUiStore((s) => s.openGuide)
  const startFamily = useUiStore((s) => s.guideFamily)
  const { isAdmin } = useAdminSession()

  const status = useOnboardingStore((s) => s.pathStatus)
  const step = useOnboardingStore((s) => s.pathStep)
  const savedGoal = useOnboardingStore((s) => s.pathGoal)

  const families = visibleFamilies(isAdmin)
  /** What the reader was looking at when they asked: Home is the start. */
  const [family, setFamily] = useState<FamilyId>(() => {
    if (isFamilyId(startFamily) && families.includes(startFamily)) return startFamily
    const s = useStore.getState()
    return s.navSurface === 'dashboard' ? 'start' : familyOfView(s.viewMode, s.activeCreativeModeId)
  })
  // a section with one guide opens on it: there is nothing to choose between
  const [guideId, setGuideId] = useState<GuideDef['id'] | null>(() => {
    const guides = guidesOf(family)
    return !startFamily && family !== 'start' && guides.length === 1 ? guides[0].id : null
  })

  const guide = guideId ? GUIDES.find((x) => x.id === guideId) : undefined
  const available = GUIDES.length

  const goalFamilies: readonly FamilyId[] =
    savedGoal === 'none' || savedGoal === 'first-lap' ? [] : GOAL_FAMILIES[savedGoal]

  const pick = (f: FamilyId) => {
    setFamily(f)
    setGuideId(null)
  }

  const startPath = (at?: 'map') => {
    const ob = useOnboardingStore.getState()
    if (ob.pathStatus === 'done') ob.setPathStep('welcome')
    if (at) ob.setPathStep(at)
    openGuide('path')
  }

  // nothing to open below: no guide on screen, and no tool this window can show
  const environment = FAMILY_ENVIRONMENT[family]
  const quickIsNext =
    !guide &&
    (family === 'start' ||
      (isPlanned(family) && !(environment && creativeModes.get(environment)?.available().ok)))

  const resume = status !== 'done' && step !== 'welcome'
  const quickLabel = resume ? h.quickResume : h.quickStart

  // the ones with something to read first; what has no guide yet closes the list
  const written = families.filter((f) => !isPlanned(f))
  const planned = families.filter(isPlanned)
  const entry = (f: FamilyId) => (
    <li key={f}>
      <button
        className={`flex min-h-10 w-full cursor-pointer items-center rounded-lg border px-3 py-2 text-left text-[13px] ${
          f === family ? 'border-accent bg-panel2 font-semibold' : 'border-bord hover:border-muted'
        }`}
        aria-current={f === family ? 'page' : undefined}
        onClick={() => pick(f)}
      >
        {g.families[f]}
      </button>
    </li>
  )

  const aside = (
    <nav
      aria-label={h.explore}
      className="hidden w-60 flex-none overflow-y-auto border-r border-bord bg-panel p-3 md:block"
    >
      <p className="px-2 pb-2 text-[11px] font-semibold tracking-widest text-muted uppercase">
        {h.explore}
      </p>
      <ul className="grid gap-1.5">{written.map(entry)}</ul>
      <h2 id="guide-planned" className="px-2 pt-5 pb-2 text-[11px] font-semibold tracking-widest text-muted uppercase">
        {h.planned}
      </h2>
      <ul aria-labelledby="guide-planned" className="grid gap-1.5">
        {planned.map(entry)}
      </ul>
    </nav>
  )

  const headerActions = (
    <button className="btn" onClick={closeGuide}>
      {g.closeHub}
    </button>
  )

  const quick = (
    <section className="rounded-xl border border-accent bg-panel p-5">
      <h2 className="text-[15px] font-semibold text-accent">{h.quickTitle}</h2>
      <p className="mt-1 text-[13px] text-muted">
        {status === 'done' ? h.quickDone : h.quickBody}
      </p>
      <button
        // filled only while nothing below it is what the reader came for
        className={`btn mt-3 ${quickIsNext ? 'dh-primary' : ''}`}
        onClick={() => startPath()}
      >
        {quickLabel}
      </button>
    </section>
  )

  return (
    <GuideShell
      eyebrow={h.tag}
      title={h.title}
      lead={h.lead}
      focusKey="hub"
      onEscape={closeGuide}
      aside={aside}
      headerActions={headerActions}
      footerText={h.footer(available)}
    >
      {/* Below 768 px the index is a drawer in the design; a native select is
          the drawer that needs no focus management and no gesture. */}
      <div className="mb-5 md:hidden">
        <label className="block text-[12px] text-muted" htmlFor="guide-family">
          {h.familyPicker}
        </label>
        <select
          id="guide-family"
          className="field mt-1 w-full"
          value={family}
          onChange={(e) => pick(e.target.value as FamilyId)}
        >
          {written.map((f) => (
            <option key={f} value={f}>
              {g.families[f]}
            </option>
          ))}
          <optgroup label={h.planned}>
            {planned.map((f) => (
              <option key={f} value={f}>
                {g.families[f]}
              </option>
            ))}
          </optgroup>
        </select>
      </div>

      {family === 'start' && quick}

      <section className={family === 'start' ? 'mt-6' : undefined} aria-labelledby="guide-family-title">
        <h2 id="guide-family-title" className="text-[18px] font-semibold">
          {g.families[family]}
        </h2>
        {goalFamilies.includes(family) && (
          <p className="mt-1 text-[12px] text-accent">{h.goalMatch}</p>
        )}
        {family === 'admin' && <p className="mt-1 text-[12px] text-muted">{h.adminNote}</p>}

        {guide ? (
          <GuideDetail
            guide={guide}
            familyName={g.families[family]}
            onBack={() => setGuideId(null)}
            onBasics={() => startPath('map')}
            onOpened={closeGuide}
          />
        ) : isPlanned(family) ? (
          <PlannedFamily family={family} name={g.families[family]} onOpened={closeGuide} />
        ) : (
          <ul className="mt-3 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {guidesOf(family).map((x) => (
              <li key={x.id}>
                <button
                  className="h-full w-full cursor-pointer rounded-xl border border-bord bg-panel p-5 text-left hover:border-accent"
                  data-moves={`guide-${x.id}`}
                  onClick={() => setGuideId(x.id)}
                >
                  <span className="block text-[11px] font-semibold tracking-widest text-accent uppercase">
                    {g.families[family]}
                  </span>
                  <span className="mt-2 block text-[17px] font-semibold">
                    {g.guides[x.id].title}
                  </span>
                  <span className="mt-1.5 block text-[12.5px] text-muted">
                    {g.guides[x.id].summary}
                  </span>
                  <span className="mt-3 block text-[11.5px] text-muted">
                    {h.guideCount(1)} →
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {family !== 'start' && <div className="mt-6">{quick}</div>}
    </GuideShell>
  )
}

/**
 * An environment nobody has written a guide for. The tool may well be there: when
 * it opens on this machine, opening it is the next step, and the missing guide is
 * the smaller half of the sentence.
 */
function PlannedFamily({
  family,
  name,
  onOpened,
}: {
  family: FamilyId
  name: string
  onOpened: () => void
}) {
  const h = useGuideCopy().hub
  const projectOpen = useProjectOpen()
  const environment = FAMILY_ENVIRONMENT[family]
  const availability = environment && creativeModes.get(environment)?.available()
  const ready = !!availability?.ok
  const tooNarrow = !!availability && !availability.ok && availability.reason === 'viewport'

  return (
    <div className="mt-3 rounded-lg border border-dashed border-bord bg-panel2 p-4">
      <p className="text-[13px] font-semibold">{h.plannedTitle}</p>
      <p className="mt-1 text-[12.5px] text-muted">
        {ready ? h.plannedReady(name) : tooNarrow ? h.plannedNarrow(name) : h.plannedBody}
      </p>
      {environment && ready && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            className="btn dh-primary"
            disabled={!projectOpen}
            onClick={() => {
              useStore.getState().enterCreativeMode(environment)
              onOpened()
            }}
          >
            {h.openMode(name)}
          </button>
          {!projectOpen && <span className="text-[12px] text-muted">{h.needsProject}</span>}
        </div>
      )}
    </div>
  )
}

/** Every "open" needs somewhere to open into. */
function useProjectOpen(): boolean {
  return useStore((s) => {
    const p = s.projects[s.activeProjectId]
    return !!p && !p.deletedAt
  })
}

function GuideDetail({
  guide,
  familyName,
  onBack,
  onBasics,
  onOpened,
}: {
  guide: GuideDef
  familyName: string
  onBack: () => void
  onBasics: () => void
  onOpened: () => void
}) {
  const t = useI18n()
  const g = useGuideCopy()
  const copy = g.guides[guide.id]
  const lessons = t.tour.lessons
  const body =
    guide.id === 'basics'
      ? g.map.lead
      : guide.id === 'board'
        ? lessons.board.body
        : guide.id === 'graph'
          ? lessons.graph.body
          : guide.id === 'doc'
            ? lessons.doc.body
            : guide.id === 'sheet'
              ? lessons.sheet.body(SHEET_FUNCTION_COUNT)
              : guide.id === 'code'
                ? lessons.code.body
                : lessons.present.body

  const projectOpen = useProjectOpen()

  const open = () => {
    if (!guide.mode) return
    useStore.getState().setViewMode(guide.mode)
    onOpened()
  }

  return (
    <article className="mt-3 rounded-xl border border-bord bg-panel p-5">
      <button className="btn mb-3" data-moves={`guide-${guide.id}`} onClick={onBack}>
        {g.hub.back}
      </button>
      <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
        {g.hub.guideLabel(familyName)}
      </p>
      <h3 className="mt-2 text-[20px] font-semibold">{copy.title}</h3>
      <p className="mt-1 text-[13px] text-muted">{copy.summary}</p>
      <p className="mt-4 max-w-3xl text-[13px] leading-relaxed">{body}</p>

      {guide.id === 'board' && (
        <p className="mt-3 max-w-3xl text-[12.5px] leading-relaxed text-muted">
          {t.tour.noKeyboardRoute}
        </p>
      )}
      {guide.id === 'graph' && (
        <div className="mt-3 max-w-3xl rounded-lg border border-bord bg-panel2 p-3">
          <p className="text-[12.5px] font-semibold">{t.tour.model.graphTitle}</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">{t.tour.model.graphBody}</p>
        </div>
      )}

      <div className="mt-4 rounded-lg border border-accent p-3">
        <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
          {g.hub.firstResult}
        </p>
        <p className="mt-1 text-[13px]">{copy.result}</p>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {guide.mode ? (
          <button className="btn dh-primary" disabled={!projectOpen} onClick={open}>
            {g.hub.openMode(t.modes[guide.mode as keyof typeof t.modes] as string)}
          </button>
        ) : (
          <button className="btn dh-primary" onClick={onBasics}>
            {g.hub.quickStart}
          </button>
        )}
        {guide.mode && !projectOpen && (
          <span className="text-[12px] text-muted">{g.hub.needsProject}</span>
        )}
      </div>
    </article>
  )
}
