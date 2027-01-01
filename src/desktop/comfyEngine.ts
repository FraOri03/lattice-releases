import { create } from 'zustand'
import { setEngineHost } from '@/lib/ai/localSettings'
import { askProgram, callProgram } from './program'

/** The ComfyUI of this PC, as the program has it (47.10, `desktop/src/comfy.rs`). */
export interface ComfyEngine {
  /** The user's answer, `null` until there is one. */
  use: boolean | null
  /** Where the page finds it, whichever it is; `null` until the user says yes. */
  address: string | null
  /** `asleep` stopped by itself and starts by itself; `outside` was open already. */
  phase: 'stopped' | 'starting' | 'running' | 'asleep' | 'outside' | 'failed'
  /** The last thing it said before it failed. */
  why: string
  found: { id: string; name: string; path: string }[]
  chosen: string | null
  /** Where models go. */
  folder: string | null
  models: ComfyModel[] | null
}

export interface ComfyModel {
  name: string
  size: number
  licence: string
  licenceUrl: string
  here: boolean
  /** Bytes so far, while it is on its way. */
  got: number | null
  failed: 'network' | 'space' | 'other' | 'disk' | null
}

const CHANGED = 'lattice-comfy'

export const useComfyEngine = create<{ engine: ComfyEngine | null }>()(() => ({ engine: null }))

/** What a page that uses the engine has to be told of: not every byte of a model. */
let said = ''
let asking = 0

function take(engine: ComfyEngine): ComfyEngine {
  useComfyEngine.setState({ engine })
  const { address, phase, models } = engine
  const now = JSON.stringify([address, phase, models?.map((model) => model.here)])
  if (now !== said) {
    said = now
    setEngineHost(address === null ? null : { address, up: phase === 'running' || phase === 'outside', asleep: phase === 'asleep', wake })
  }
  if (models?.some((model) => model.got !== null) && !asking) {
    asking = window.setTimeout(() => {
      asking = 0
      void readComfyEngine()
    }, 700)
  }
  return engine
}

export const readComfyEngine = () => askProgram<ComfyEngine>('comfy').then(take, () => null)
window.addEventListener(CHANGED, () => void readComfyEngine())

/** Something pressed; `null` when the program would not. */
export function pressComfy(what: 'yes' | 'no' | 'wake' | 'stop' | 'choose' | 'bring' | 'cancel', query: Record<string, string> = {}): Promise<ComfyEngine | null> {
  return callProgram(`comfy/${what}`, 'POST', query)
    .then((answer) => answer.json() as Promise<ComfyEngine>)
    .then(take, () => null)
}

/** Choose a folder by hand. `false` when there is no ComfyUI in it that can be started. */
export async function pickComfy(): Promise<boolean> {
  const answer = await askProgram<ComfyEngine | { none: string }>('comfy/pick', 'POST')
  if ('none' in answer) return false
  take(answer)
  return true
}

/** Have it running, and come back when it is, or when it is not going to be. */
async function wake(): Promise<void> {
  const now = await pressComfy('wake')
  if (now?.phase !== 'starting') return
  await new Promise<void>((done) => {
    const stop = useComfyEngine.subscribe(({ engine }) => {
      if (engine?.phase === 'starting') return
      stop()
      done()
    })
  })
}
