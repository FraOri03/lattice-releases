import { useGuideCopy } from '@/lib/i18n/guideCopy'
import { PATH_GOALS, type PathGoal } from '@/types/onboarding'
import { IcCheck } from '@/components/Icons'

/**
 * The bodies of the six path screens (phase 42). Each is a plain view over what
 * it is given: the decisions — what advances, what completes, what opens the
 * guide centre — are `GuidedPath`'s, so a screen can be read without knowing
 * the state machine behind it.
 */

const card = 'rounded-xl border border-bord bg-panel p-5'

export function WelcomeScreen({ project }: { project: string }) {
  const guide = useGuideCopy()
  const w = guide.welcome
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className={card}>
        <p className="text-[13px] leading-relaxed text-muted">{w.note}</p>
      </div>
      <div className={`${card} border-accent`}>
        <h2 className="text-[15px] font-semibold">{w.resultTitle}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{w.resultBody(project)}</p>
      </div>
    </div>
  )
}

export function GoalsScreen({
  value,
  onPick,
}: {
  value: PathGoal
  onPick: (goal: PathGoal) => void
}) {
  const guide = useGuideCopy()
  const g = guide.goals
  return (
    <>
      <fieldset>
        <legend className="sr-only">{g.groupLabel}</legend>
        <div className="grid gap-4 md:grid-cols-2">
          {PATH_GOALS.map((goal) => {
            const o = g.options[goal]
            const selected = value === goal
            return (
              // A real radio, visually replaced: Tab, the arrow keys and Space
              // are the browser's and need no handler of ours.
              <label key={goal} className="relative block cursor-pointer">
                <input
                  type="radio"
                  name="path-goal"
                  className="peer sr-only"
                  checked={selected}
                  onChange={() => onPick(goal)}
                />
                <div
                  className={`h-full rounded-xl border bg-panel p-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                    selected ? 'border-accent' : 'border-bord hover:border-muted'
                  }`}
                >
                  <p className="flex items-center justify-between gap-3 text-[11px] font-semibold tracking-widest text-accent uppercase">
                    <span>{o.kicker}</span>
                    {selected && (
                      <span className="inline-flex items-center gap-1 text-[10.5px]">
                        <IcCheck size={11} aria-hidden /> {g.selected}
                      </span>
                    )}
                  </p>
                  <h2 className="mt-2 text-[19px] leading-snug font-semibold">{o.title}</h2>
                  <p className="mt-2 text-[13px] leading-relaxed">{o.body}</p>
                  <p className="mt-3 text-[12px] text-muted">{o.meta}</p>
                </div>
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="mt-5 rounded-lg border border-bord bg-panel2 p-4">
        <h2 className="text-[13px] font-semibold text-accent">{g.noteTitle}</h2>
        <p className="mt-1 text-[12.5px] text-muted">{g.noteBody}</p>
      </div>
    </>
  )
}

export function ProjectScreen({
  name,
  description,
  body,
  starter,
  busy,
  onCreate,
  onDecline,
}: {
  name: string
  description: string
  body: string
  starter: 'pending' | 'created' | 'declined' | 'deleted'
  busy: boolean
  onCreate: () => void
  onDecline: () => void
}) {
  const guide = useGuideCopy()
  const p = guide.project
  return (
    <>
      <div className={`${card} max-w-3xl`}>
        <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
          {p.kicker}
        </p>
        <h2 className="mt-2 text-[22px] font-semibold">{name}</h2>
        <p className="mt-1 text-[13px] text-muted">{description}</p>
        <p className="mt-3 text-[13px] leading-relaxed">{body}</p>
        <div className="mt-4 rounded-lg border border-bord bg-panel2 p-3">
          <p className="text-[12px] font-semibold">{p.whereTitle}</p>
          <p className="mt-0.5 text-[12px] text-muted">{p.whereBody}</p>
        </div>

        <div className="mt-4">
          {starter === 'pending' ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                className="btn dh-primary"
                disabled={busy}
                onClick={onCreate}
              >
                {p.create}
              </button>
              <button className="btn" onClick={onDecline}>
                {p.decline}
              </button>
            </div>
          ) : starter === 'created' ? (
            <p className="flex items-start gap-2 text-[13px]" role="status">
              <IcCheck size={14} className="mt-0.5 flex-none text-accent" aria-hidden />
              <span>
                {p.ready(name)} <span className="text-muted">{p.readyNote}</span>
              </span>
            </p>
          ) : (
            <p className="text-[13px] text-muted" role="status">
              {p.declined}
            </p>
          )}
        </div>
      </div>
      <p className="mt-4 text-[12.5px] text-muted">{p.enough}</p>
    </>
  )
}

const ZONES = ['sidebar', 'modes', 'toolbar', 'canvas', 'panels'] as const
type Zone = (typeof ZONES)[number]

/**
 * The five zones, drawn from boxes rather than from a screenshot: the design's
 * picture is a Forge composition, this product's surfaces differ from one mode
 * to the next, and the schematic is the part that is true of all of them. The
 * numbered list beside it carries the same information as text, so the diagram
 * is decoration and is hidden from assistive technology.
 */
export function MapScreen() {
  const guide = useGuideCopy()
  const m = guide.map
  const zone = (z: Zone, className: string) => (
    <div
      className={`flex items-start gap-2 rounded-md border border-bord bg-panel2 p-2 ${className}`}
    >
      <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-bg">
        {ZONES.indexOf(z) + 1}
      </span>
      <span className="text-[11px] font-medium">{m.zones[z].name}</span>
    </div>
  )
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div
        aria-hidden
        data-testid="zones-diagram"
        className="grid min-h-72 grid-cols-[7rem_1fr] grid-rows-[auto_1fr] gap-2 rounded-xl border border-bord bg-panel p-3"
      >
        {zone('sidebar', 'row-span-2')}
        {zone('modes', '')}
        <div className="grid grid-cols-[7rem_1fr_8rem] gap-2">
          {zone('toolbar', '')}
          {zone('canvas', '')}
          {zone('panels', '')}
        </div>
      </div>
      <ol aria-label={m.zonesLabel} className="grid content-start gap-3">
        {ZONES.map((z, i) => (
          <li key={z} className="flex gap-3 rounded-lg border border-bord bg-panel p-3">
            <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-accent text-[12px] font-semibold text-bg">
              {i + 1}
            </span>
            <div>
              <p className="text-[13px] font-semibold">{m.zones[z].name}</p>
              <p className="text-[12.5px] text-muted">{m.zones[z].body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function FocusScreen({
  hasProject,
  confirmed,
  onOpenProject,
  onConfirm,
}: {
  hasProject: boolean
  confirmed: boolean
  onOpenProject: () => void
  onConfirm: () => void
}) {
  const guide = useGuideCopy()
  const f = guide.focus
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className={card}>
        <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
          {f.kicker}
        </p>
        <h2 className="mt-2 text-[19px] font-semibold">{f.panelTitle}</h2>
        <p className="mt-2 text-[13px] leading-relaxed">{f.panelBody}</p>
      </div>
      <div className={`${card} border-accent`}>
        <h2 className="text-[15px] font-semibold">{f.tryTitle}</h2>
        <p className="mt-2 text-[13px] leading-relaxed">
          {hasProject ? f.trySteps : f.noProject}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {hasProject && (
            <button className="btn" onClick={onOpenProject}>
              {f.openProject}
            </button>
          )}
          <button className={confirmed ? 'btn' : 'btn dh-primary'} disabled={confirmed} onClick={onConfirm}>
            {f.confirm}
          </button>
        </div>
        <p className="mt-2 text-[12px] text-muted" role="status">
          {confirmed ? f.confirmed : f.confirmHint}
        </p>
        {hasProject && <p className="mt-2 text-[12px] text-muted">{f.returnHint}</p>}
      </div>
      <div className="rounded-lg border border-bord bg-panel2 p-4 lg:col-span-2">
        <h2 className="text-[13px] font-semibold">{f.lostTitle}</h2>
        <p className="mt-1 text-[12.5px] text-muted">{f.lostBody}</p>
      </div>
    </div>
  )
}

export function FinishScreen({
  done,
  milestones,
  reset,
}: {
  done: Record<'project' | 'map' | 'focus', boolean>
  milestones: number
  reset: string
}) {
  const guide = useGuideCopy()
  const f = guide.finish
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className={card}>
        <p className="text-[11px] font-semibold tracking-widest text-accent uppercase">
          {f.count(milestones, 3)}
        </p>
        <ul className="mt-3 grid gap-2 text-[13px]">
          {(['project', 'map', 'focus'] as const).map((m) => (
            <li key={m} className="flex items-center gap-2">
              {done[m] ? (
                <IcCheck size={14} className="flex-none text-accent" aria-hidden />
              ) : (
                <span
                  aria-hidden
                  className="inline-block h-3 w-3 flex-none rounded-full border border-bord"
                />
              )}
              <span className={done[m] ? '' : 'text-muted'}>
                {f.milestones[m]}
                <span className="sr-only">, {done[m] ? f.stateDone : f.stateOpen}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className={`${card} border-accent`}>
        <h2 className="text-[15px] font-semibold">{f.nextTitle}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{f.nextBody}</p>
      </div>
      <div className="rounded-lg border border-bord bg-panel2 p-4 md:col-span-2">
        <h2 className="text-[13px] font-semibold">{f.helpTitle}</h2>
        <p className="mt-1 text-[12.5px] text-muted">{f.helpBody(reset)}</p>
      </div>
    </div>
  )
}
