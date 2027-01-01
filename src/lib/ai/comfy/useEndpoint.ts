import { useSyncExternalStore } from 'react'
import { engineHostAt, localEndpoint, subscribeEndpoint } from '../localSettings.js'

/**
 * The ComfyUI address in use, kept current while a surface is showing it.
 *
 * `localEndpoint()` is read from `localStorage`, so a component that calls it
 * during render only notices a change when something else happens to re-render
 * it. The settings panel and the section that frames ComfyUI are different
 * parts of the page, and switching between the local and the remote address in
 * one used to leave the other on the old one until the next unrelated update.
 * A string compares by value, so this re-renders exactly when the address does.
 */
export function useEndpoint(): string {
  return useSyncExternalStore(subscribeEndpoint, localEndpoint, localEndpoint)
}

/** Whether there is a page to open there: always, but for a ComfyUI the program has not started yet (47.10). */
export function useEngineUp(endpoint: string): boolean {
  const up = () => engineHostAt(endpoint)?.up ?? true
  return useSyncExternalStore(subscribeEndpoint, up, up)
}
