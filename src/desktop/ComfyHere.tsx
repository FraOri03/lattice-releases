import { useEffect, useState } from 'react'
import { Toggle } from '@/components/settings/panels'
import { formatSize } from '@/components/storage/format'
import { AI_ACTION_IDS } from '@/lib/ai/actions'
import { modelFilesFor } from '@/lib/ai/comfy/graph'
import { useI18n, useLocale } from '@/lib/i18n'
import { storedLocalEndpoint } from '@/lib/ai/localSettings'
import { pickComfy, pressComfy, readComfyEngine, useComfyEngine, type ComfyModel } from './comfyEngine'
import { useComfyCopy } from './comfyMessages'

const DOWNLOAD = 'https://www.comfy.org/download'

/**
 * The ComfyUI of this PC (47.10): whether Lattice may use it, what it is doing,
 * and the models it lacks. `brief` is for a place that is about something else,
 * and says a word only when there is one to say.
 */
export default function ComfyHere({ brief = false }: { brief?: boolean }) {
  const t = useComfyCopy()
  const engine = useComfyEngine((s) => s.engine)
  const [notThere, setNotThere] = useState(false)
  useEffect(() => void readComfyEngine(), [])
  if (!engine) return null

  const { found, chosen, phase, use } = engine
  const one = found.find((install) => install.id === chosen)
  const answer = async () => {
    if ((await pressComfy(use ? 'no' : 'yes'))?.use) await pressComfy('wake')
  }
  const pick = async () => setNotThere(!(await pickComfy().catch(() => false)))
  const failed = phase === 'failed' && t.failed(engine.why)
  const missing = engine.models?.filter((model) => !model.here) ?? []

  if (brief) {
    if (!use || (phase !== 'starting' && !failed)) return null
    return (
      <p role="status" className="text-[10.5px] leading-relaxed text-muted">
        {failed || t.phase.starting}
      </p>
    )
  }

  return (
    <div className="mt-3 space-y-2 border-t border-bord pt-2.5 text-left text-[10.5px] leading-relaxed">
      <h4 className="text-[10px] font-semibold tracking-widest text-muted uppercase">{t.title}</h4>
      {one ? (
        <>
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 break-words">{t.use}</span>
            <Toggle on={!!use} label={t.use} onToggle={() => void answer()} />
          </div>
          <p className="text-muted">{t.useHint}</p>
          {found.length > 1 ? (
            <select className="field" aria-label={t.which} value={one.id} onChange={(e) => void pressComfy('choose', { id: e.target.value })}>
              {found.map(({ id, name, path }) => (
                <option key={id} value={id}>
                  {name} — {path}
                </option>
              ))}
            </select>
          ) : (
            <p className="break-words text-muted">{one.path}</p>
          )}
        </>
      ) : (
        <p>{t.none}</p>
      )}

      {use && storedLocalEndpoint() !== '' && <p>{t.typed}</p>}
      {use && (one || phase === 'outside') && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="min-w-0 flex-1 break-words">
            {phase === 'failed' ? failed : t.phase[phase]}
          </span>
          {(phase === 'running' || phase === 'starting') && (
            <button type="button" className="btn" onClick={() => void pressComfy('stop')}>
              {t.stop}
            </button>
          )}
          {(phase === 'stopped' || phase === 'asleep' || phase === 'failed') && (
            <button type="button" className="btn" onClick={() => void pressComfy('wake')}>
              {t.start}
            </button>
          )}
        </div>
      )}

      {use && one && (missing.length > 0 ? <Models models={missing} folder={engine.folder ?? ''} /> : <p className="text-muted">{t.allModels}</p>)}

      <div className="flex flex-wrap items-center gap-2">
        {!one && (
          <a className="btn" href={DOWNLOAD} target="_blank" rel="noreferrer noopener">
            {t.install}
          </a>
        )}
        <button type="button" className="btn" onClick={() => void pick()}>
          {one ? t.pickOther : t.pick}
        </button>
      </div>
      {notThere && <p role="alert">{t.notThere}</p>}
    </div>
  )
}

function Models({ models, folder }: { models: ComfyModel[]; folder: string }) {
  const t = useComfyCopy()
  const app = useI18n()
  const locale = useLocale()
  const uses = (name: string) => AI_ACTION_IDS.filter((id) => modelFilesFor(id).some((file) => file.filename === name)).map((id) => app.ai.actions[id])
  return (
    <div className="space-y-2">
      <p className="break-words text-muted">{t.missing(folder)}</p>
      <ul className="divide-y divide-bord rounded-md border border-bord">
        {models.map((model) => (
          <li key={model.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-2">
            <span className="min-w-0 flex-1">
              <span className="block font-medium break-words">{model.name}</span>
              <span className="block text-muted">
                {formatSize(model.size, locale)} · {uses(model.name).join(', ')} ·{' '}
                <a className="underline" href={model.licenceUrl} target="_blank" rel="noreferrer noopener">
                  {model.licence}
                </a>
              </span>
              {model.failed && (
                <span role="alert" className="block">
                  {t.modelFailed[model.failed]}
                </span>
              )}
            </span>
            {model.got === null ? (
              <button type="button" className="btn" aria-label={t.bringOf(model.name)} onClick={() => void pressComfy('bring', { name: model.name })}>
                {model.failed ? t.again : t.bring}
              </button>
            ) : (
              <>
                <progress aria-label={t.bringing(model.name)} className="h-1.5 w-24 accent-[var(--accent)]" value={model.got} max={model.size} />
                <button type="button" className="btn" aria-label={t.cancelOf(model.name)} onClick={() => void pressComfy('cancel', { name: model.name })}>
                  {t.cancel}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
