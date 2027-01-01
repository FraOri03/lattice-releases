import { read, type Reading } from './scopes'
import type { ScopeAnswer, ScopeRequest } from './scopes.worker'

/**
 * Asks for a measure of a picture (30.8): by a worker, or here where there are none.
 * One that has not been answered yet is not waited for by the next: whoever asks says
 * whether the answer is still of use.
 */
let worker: Worker | null = null
let failed = false
let serial = 0
const asked = new Map<number, { done: (r: Reading) => void; here: () => Reading }>()

function open(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker
  try {
    worker = new Worker(new URL('./scopes.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<ScopeAnswer>) => {
      const one = asked.get(e.data.id)
      asked.delete(e.data.id)
      one?.done(e.data.reading)
    }
    worker.onerror = () => {
      failed = true
      worker?.terminate()
      worker = null
      for (const one of asked.values()) one.done(one.here())
      asked.clear()
    }
  } catch {
    failed = true
  }
  return worker
}

export function measure(data: Uint8ClampedArray, width: number, height: number): Promise<Reading> {
  const to = open()
  if (!to) return Promise.resolve(read(data, width, height))
  const id = ++serial
  return new Promise((done) => {
    asked.set(id, { done, here: () => read(data, width, height) })
    // a copy goes there: these are few, and one is kept in case it does not answer
    to.postMessage({ id, data, width, height } satisfies ScopeRequest)
  })
}
