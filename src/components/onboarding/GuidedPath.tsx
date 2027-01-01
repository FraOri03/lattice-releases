import { useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useGuideCopy } from '@/lib/i18n/guideCopy'
import { announce } from '@/lib/a11y/announcer'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useOnboardingStore } from '@/store/onboardingStore'
import { createStarterProject } from '@/lib/onboarding/starterProject'
import {
  PATH_MILESTONES,
  STAGE_TOTAL,
  familyOfGoal,
  milestonesDone,
  nextStep,
  previousStep,
  stageOf,
} from '@/lib/onboarding/guidedPath'
import type { PathGoal, PathStep } from '@/types/onboarding'
import { GuideShell } from './GuideShell'
import {
  FinishScreen,
  FocusScreen,
  GoalsScreen,
  MapScreen,
  ProjectScreen,
  WelcomeScreen,
} from './PathScreens'

/**
 * The first-run path (phase 42): welcome, goal, sample project, map, first
 * action, finish — six screens in five stages, drawn from the design and held
 * to its behaviour contract.
 *
 * ## What the contract asks, and where it is kept
 *
 *  - **"Skip for now" keeps the point and leaves the path unfinished.** It sets
 *    `skipped`, which stops the path opening by itself and nothing else: the
 *    last screen and what was done stay, and the guide centre resumes it.
 *  - **Opening the guide centre completes nothing.** The header button swaps
 *    the view and touches no step.
 *  - **A step is done when something was done.** The project step counts only
 *    once the offer was answered; the map step on the explicit Continue; the
 *    first-action step only on "I have tried it". Clicking straight through
 *    leaves the finish screen honestly at 0 of 3.
 *  - **Nothing advances by itself.** Every move is a click or a key.
 *
 * The record is `onboardingStore`, which already travels with the account, so
 * a path left on one device resumes on the next.
 */
export function GuidedPath() {
  const t = useI18n()
  const g = useGuideCopy()

  const step = useOnboardingStore((s) => s.pathStep)
  const done = useOnboardingStore((s) => s.pathDone)
  const savedGoal = useOnboardingStore((s) => s.pathGoal)
  const starter = useOnboardingStore((s) => s.starter)
  const starterProjectId = useOnboardingStore((s) => s.starterProjectId)
  // actions read the live record, so a handler never acts on a stale render
  const o = useOnboardingStore.getState

  const [goal, setGoal] = useState<PathGoal>(savedGoal === 'none' ? 'first-lap' : savedGoal)
  const [busy, setBusy] = useState(false)

  const openGuide = useUiStore((s) => s.openGuide)
  const closeGuide = useUiStore((s) => s.closeGuide)
  const projects = useStore((s) => s.projects)

  const sample = starterProjectId ? projects[starterProjectId] : undefined
  const hasSample = !!sample && !sample.deletedAt

  const stage = stageOf(step)
  const goTo = (to: PathStep) => {
    o().setPathStep(to)
    announce(g.announceStep(stageOf(to), STAGE_TOTAL, g.eyebrow[to]))
  }

  const setAside = () => {
    if (o().pathStatus !== 'done') {
      o().skipPath()
      announce(g.announceSkipped)
    }
    closeGuide()
  }

  const advance = () => {
    const to = nextStep(step)
    if (!to) return
    // only what was actually done counts
    if (step === 'project' && o().starter !== 'pending') o().completePathStep('project')
    if (step === 'map') o().completePathStep('map')
    if (to === 'finish') {
      o().finishPath()
      announce(milestonesDone(o().pathDone) === PATH_MILESTONES.length ? g.announceDone : g.announceEnd)
      return
    }
    goTo(to)
  }

  const chooseGoal = () => {
    o().setPathGoal(goal)
    const family = familyOfGoal(goal)
    if (!family) {
      goTo('project')
      return
    }
    // another starting point is an answer: the path stops opening by itself,
    // and the centre — filtered to what was chosen — is where it goes on
    o().skipPath()
    openGuide('hub', family)
  }

  const createSample = () => {
    setBusy(true)
    const { projectId } = createStarterProject(t)
    o().setStarter('created', projectId)
    o().count('starterCreated')
    announce(t.starter.created(t.starter.project.name))
    setBusy(false)
  }

  const declineSample = () => {
    o().setStarter('declined', null)
    announce(t.starter.declined)
  }

  const openSample = () => {
    if (!starterProjectId) return
    const s = useStore.getState()
    s.setActiveProject(starterProjectId)
    s.setViewMode('board')
    closeGuide()
  }

  const name = t.starter.project.name
  const back = previousStep(step)
  const isFinish = step === 'finish'
  // "complete" is only said of a lap whose three things were done
  const complete = milestonesDone(done) === PATH_MILESTONES.length
  // while the screen has its own thing to do, that is the filled button
  const hasOwnAction =
    (step === 'project' && starter === 'pending') || (step === 'focus' && !done.includes('focus'))

  const eyebrow =
    step === 'welcome'
      ? g.eyebrow.welcome
      : `${String(stage).padStart(2, '0')} / ${String(STAGE_TOTAL).padStart(2, '0')} · ${isFinish && !complete ? g.eyebrow.finishOpen : g.eyebrow[step]}`

  const title =
    step === 'welcome'
      ? g.welcome.title
      : step === 'goals'
        ? g.goals.title
        : step === 'project'
          ? g.project.title
          : step === 'map'
            ? g.map.title
            : step === 'focus'
              ? g.focus.title
              : g.finish.title

  const lead =
    step === 'welcome'
      ? g.welcome.lead
      : step === 'goals'
        ? g.goals.lead
        : step === 'project'
          ? g.project.lead(name)
          : step === 'map'
            ? g.map.lead
            : step === 'focus'
              ? g.focus.lead
              : complete
                ? g.finish.lead
                : g.finish.leadOpen

  const primary =
    step === 'welcome'
      ? g.welcome.start
      : step === 'goals'
        ? familyOfGoal(goal)
          ? g.goals.openCenter
          : g.goals.startFirstLap
        : isFinish
          ? g.finish.done
          : g.next

  const onPrimary = () => {
    if (isFinish) closeGuide()
    else if (step === 'goals') chooseGoal()
    else advance()
  }

  return (
    <GuideShell
      eyebrow={eyebrow}
      title={title}
      lead={lead}
      focusKey={step}
      onEscape={setAside}
      headerActions={
        <>
          <button className="btn" onClick={() => openGuide('hub')}>
            {g.hubButton}
          </button>
          {isFinish ? (
            <button className="btn" onClick={closeGuide}>
              {g.closeHub}
            </button>
          ) : (
            <button className="btn" onClick={setAside}>
              {g.skip}
            </button>
          )}
        </>
      }
      footerText={g.stepOf(
        stage,
        STAGE_TOTAL,
        isFinish && !complete ? g.footer.finishOpen : g.footer[step],
      )}
      progress={{ at: stage, of: STAGE_TOTAL }}
      actions={
        <>
          <button className={hasOwnAction ? 'btn' : 'btn dh-primary'} onClick={onPrimary}>
            {primary}
          </button>
          {back && (
            <button className="btn" onClick={() => goTo(back)}>
              {g.back}
            </button>
          )}
        </>
      }
    >
      {step === 'welcome' && <WelcomeScreen project={name} />}
      {step === 'goals' && <GoalsScreen value={goal} onPick={setGoal} />}
      {step === 'project' && (
        <ProjectScreen
          name={name}
          description={t.starter.project.description}
          body={t.starter.offerBody}
          starter={starter}
          busy={busy}
          onCreate={createSample}
          onDecline={declineSample}
        />
      )}
      {step === 'map' && <MapScreen />}
      {step === 'focus' && (
        <FocusScreen
          hasProject={hasSample}
          confirmed={done.includes('focus')}
          onOpenProject={openSample}
          onConfirm={() => {
            o().completePathStep('focus')
            announce(g.focus.confirmed)
          }}
        />
      )}
      {step === 'finish' && (
        <FinishScreen
          done={{
            project: done.includes('project'),
            map: done.includes('map'),
            focus: done.includes('focus'),
          }}
          milestones={milestonesDone(done)}
          reset={t.onboarding.reset}
        />
      )}
    </GuideShell>
  )
}
