import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react'
import { useI18n } from '@/lib/i18n'
import {
  DEFAULT_LOCAL_ENDPOINT,
  ENGINE_CHOICES,
  engineChoice,
  localAddress,
  localEndpoint,
  needsHttps,
  parseEndpoint,
  remoteEndpoint,
  setEngineChoice,
  setLocalEndpoint,
  setRemoteEndpoint,
  storedLocalEndpoint,
  storedRemoteEndpoint,
  subscribeEndpoint,
  type EngineChoice,
} from '@/lib/ai'
import {
  localHealth,
  probeLocalHealth,
  resetLocalHealth,
  type LocalHealth,
} from '@/lib/ai/comfy/health'
import { IcCheck, IcRefresh, IcX } from '@/components/Icons'

/** The Windows program starts the ComfyUI of the PC itself (47.10). */
const ComfyHere = __DESKTOP__ ? lazy(() => import('@/desktop/ComfyHere')) : null

const GREEN = '#14ae5c'

type Kind = 'local' | 'remote'

/**
 * Which engine runs an AI action, and whether the ComfyUI it points at answers.
 *
 * The settings half of 21.6, laid out as the "Motore AI — indirizzi locale e
 * remoto" frame draws it: one list of choices, with the address that choice
 * needs directly under it — localhost under "local only", the remote server
 * under "remote only" — each with its own status and its own check.
 *
 * Everything here is a fact the user needs *before* pressing a button
 * somewhere else: which engine is active, where each ComfyUI is, and — when
 * one is not answering — which of the four things went wrong. The rule that
 * nothing ever moves from a free engine to a paid one on its own is
 * `backendChoice.ts`'s, and is untouched: "remote ComfyUI" is the local engine
 * pointed at another address (`localSettings.ts`), not a billed backend.
 *
 * ## Two addresses, one probe cache
 *
 * The health cache holds one answer, for the address the engine reads. The
 * address in use is asked through it; the other one is asked through
 * `probeLocalHealth`, which leaves it alone, so looking at the remote server
 * from here never makes the local engine look absent.
 */
export function AiEngineSettings({ intro = true }: { intro?: boolean } = {}) {
  const t = useI18n()
  const [choice, setChoice] = useState<EngineChoice>(() => engineChoice())
  const [localText, setLocalText] = useState(() => storedLocalEndpoint())
  const [remoteText, setRemoteText] = useState(() => storedRemoteEndpoint())
  const [health, setHealth] = useState<Record<Kind, LocalHealth | null>>({
    local: null,
    remote: null,
  })
  const [checking, setChecking] = useState<Record<Kind, boolean>>({ local: false, remote: false })
  const remoteInput = useRef<HTMLInputElement>(null)
  // an answer about an address somebody has since changed is not shown
  const turn = useRef<Record<Kind, number>>({ local: 0, remote: 0 })

  const addressOf = (kind: Kind): string | null =>
    kind === 'local' ? localAddress() : remoteEndpoint()

  const check = (kind: Kind, force = false) => {
    const address = addressOf(kind)
    const mine = ++turn.current[kind]
    if (address === null) {
      setHealth((h) => ({ ...h, [kind]: null }))
      setChecking((c) => ({ ...c, [kind]: false }))
      return
    }
    setChecking((c) => ({ ...c, [kind]: true }))
    const answer =
      address === localEndpoint() ? localHealth(address, force) : probeLocalHealth(address)
    void answer
      .then((result) => {
        if (turn.current[kind] === mine) setHealth((h) => ({ ...h, [kind]: result }))
      })
      .finally(() => {
        if (turn.current[kind] === mine) setChecking((c) => ({ ...c, [kind]: false }))
      })
  }

  // Asked once when the rows appear, not on every keystroke — the probe is
  // two requests to somebody's own machine and the answer is cached.
  useEffect(() => {
    check('local')
    check('remote')
    // the program's own ComfyUI comes and goes while this is on screen
    if (__DESKTOP__) return subscribeEndpoint(() => check('local', true))
  }, [])

  // The answer belonged to the old address; keeping it would report the
  // health of a machine the user just stopped pointing at.
  const askAgain = () => {
    resetLocalHealth()
    setHealth({ local: null, remote: null })
    check('local', true)
    check('remote', true)
  }

  // "remote only" with no usable address is stored all the same (#798): it
  // waits, not configured, and the cursor goes where the address belongs
  const choose = (next: EngineChoice) => {
    const usable = setEngineChoice(next)
    setChoice(next)
    if (!usable) remoteInput.current?.focus()
    askAgain()
  }

  // Leaving a field the user did not change is not a reason to ask a machine
  // again — and, for the local one, must not store the default as if typed.
  const commitLocal = (raw: string) => {
    setLocalText(raw)
    if (raw.trim() === storedLocalEndpoint()) return
    setLocalEndpoint(raw)
    askAgain()
  }

  const commitRemote = (raw: string) => {
    setRemoteText(raw)
    if (raw.trim() === storedRemoteEndpoint()) return
    setRemoteEndpoint(raw)
    // the choice outlives the address: clearing it leaves "remote only"
    // chosen and not configured (#795)
    setChoice(engineChoice())
    askAgain()
  }

  const selected: EngineChoice = choice
  const remoteConfigured = parseEndpoint(remoteText) !== null
  const insecureRemote =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    needsHttps(remoteText)

  const row = (option: EngineChoice) => (
    <label
      key={`row-${option}`}
      className="mt-1 flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 hover:bg-panel2"
    >
      <input
        type="radio"
        name="ai-engine"
        className="mt-0.5"
        checked={selected === option}
        onChange={() => choose(option)}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-medium">{t.ai.engine[option]}</span>
        <span className="block text-[10px] leading-relaxed text-muted">
          {t.ai.engineHint[option]}
        </span>
      </span>
    </label>
  )

  return (
    <div>
      <h4 className="mb-1 text-[10px] font-semibold tracking-widest text-muted uppercase">
        {t.ai.engineTitle}
      </h4>
      {/* Settings → AI says this as the engine card's description instead */}
      {intro && <p className="mb-1.5 text-[10.5px] leading-relaxed text-muted">{t.ai.engineBody}</p>}

      <div role="radiogroup" aria-label={t.ai.engineTitle}>
        {ENGINE_CHOICES.map((option) => (
          <div key={option}>
            {row(option)}
            {option === 'local' && ComfyHere && (
              <Suspense fallback={null}>
                <ComfyHere />
              </Suspense>
            )}
            {option === 'local' && (
              <ConnectionBlock
                id="ai-local-endpoint"
                title={t.ai.localTitle}
                label={t.ai.localEndpointLabel}
                placeholder={DEFAULT_LOCAL_ENDPOINT}
                hint={t.ai.localEndpointHint}
                value={localText}
                onChange={setLocalText}
                onCommit={commitLocal}
                health={health.local}
                checking={checking.local}
                configured
                notConfigured=""
                checkLabel={t.ai.localCheck}
                onCheck={() => check('local', true)}
                setup=""
              />
            )}
            {option === 'remote' && (
              <ConnectionBlock
                id="ai-remote-endpoint"
                title={t.ai.remoteTitle}
                label={t.ai.remoteEndpointLabel}
                placeholder={t.ai.remoteEndpointPlaceholder}
                hint={t.ai.remoteEndpointHint}
                value={remoteText}
                onChange={setRemoteText}
                onCommit={commitRemote}
                health={health.remote}
                checking={checking.remote}
                configured={remoteConfigured}
                notConfigured={
                  remoteText.trim() ? t.ai.remoteEndpointInvalid : t.ai.remoteNotConfigured
                }
                checkLabel={t.ai.remoteCheck}
                onCheck={() => check('remote', true)}
                setup={t.ai.remoteSetup}
                inputRef={remoteInput}
                warning={insecureRemote ? t.ai.remoteEndpointNeedsHttps : undefined}
                note={remoteConfigured ? t.ai.remotePrivacy : undefined}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * One ComfyUI address, with its status and its check: the frame's
 * "ComfyUI / Connessione" component. Local and remote are the same thing with
 * different text, which is how the frame draws them.
 */
function ConnectionBlock({
  id,
  title,
  label,
  placeholder,
  hint,
  value,
  onChange,
  onCommit,
  health,
  checking,
  configured,
  notConfigured,
  checkLabel,
  onCheck,
  setup,
  inputRef,
  warning,
  note,
}: {
  id: string
  title: string
  label: string
  placeholder: string
  hint: string
  value: string
  onChange: (raw: string) => void
  onCommit: (raw: string) => void
  health: LocalHealth | null
  checking: boolean
  /** There is an address to ask about; when not, the status says why instead. */
  configured: boolean
  notConfigured: string
  checkLabel: string
  onCheck: () => void
  /** What to do when there is nothing to ask about yet. */
  setup: string
  inputRef?: RefObject<HTMLInputElement | null>
  warning?: string
  note?: string
}) {
  const t = useI18n()
  const ready = configured && health?.state === 'ready'

  return (
    <div className="mt-3 space-y-1.5 border-t border-bord pt-2.5">
      <h4 className="text-[10px] font-semibold tracking-widest text-muted uppercase">{title}</h4>
      <label className="block text-[10px] font-medium text-muted" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        className="field font-mono"
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => onCommit(e.target.value)}
      />
      <p className="text-[10px] leading-relaxed text-muted">{hint}</p>
      {warning && (
        <p role="alert" className="text-[10px] leading-relaxed text-[var(--danger,#e5484d)]">
          {warning}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-1 text-[10.5px]" style={{ color: ready ? GREEN : undefined }}>
          {configured && (ready ? <IcCheck size={9} /> : <IcX size={9} />)}
          {!configured
            ? notConfigured
            : checking || !health
              ? t.ai.localChecking
              : t.ai.localState[health.state]}
        </span>
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1 text-[10.5px] text-accent hover:underline"
          onClick={onCheck}
        >
          <IcRefresh size={10} /> {checkLabel}
        </button>
      </div>

      {!configured && setup && (
        <p className="text-[10px] leading-relaxed text-muted">{setup}</p>
      )}
      {configured && health && health.state !== 'ready' && (
        <p className="text-[10px] leading-relaxed text-muted">{t.ai.localFix[health.state]}</p>
      )}
      {configured && health?.state === 'ready' && (
        <p className="text-[10px] text-muted">{t.ai.localActions(health.actions.length)}</p>
      )}
      {configured && health && health.state !== 'ready' && health.missing.length > 0 && (
        <p className="text-[10px] break-words text-muted">
          {t.ai.localMissing(health.missing.slice(0, 6).join(', '))}
        </p>
      )}
      {note && <p className="text-[10px] leading-relaxed text-muted">{note}</p>}
    </div>
  )
}
