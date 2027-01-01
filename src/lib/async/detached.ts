/**
 * The rejection handler for a side effect nobody awaits (33.12).
 *
 * The store and the services around it fire a number of fire-and-forget
 * dynamic-import chains: a log entry, a snapshot mark, a toast, a mirror to
 * the server. They are deliberately not awaited — the action they describe has
 * already succeeded, and a background note must not be able to fail it.
 *
 * Not awaiting a promise is not the same as handling it. Seventeen of those
 * chains carried no `.catch`, so a rejection became an *unhandled* one, and
 * `npm test` reported 42 of them while exiting 0:
 *
 *     EnvironmentTeardownError: Cannot load '/src/lib/auth/sessionClient.ts'
 *     imported from …/AuthService.ts after the environment was torn down.
 *
 * That is the shape the defect ledger keeps finding in a browser too: work
 * that outlives its owner. A test finishes, the module graph is still being
 * fetched, and the loader rejects into nobody's hands — the same thing that
 * happens when a component unmounts mid-import.
 *
 * So the failure is *reported* rather than swallowed and rather than thrown.
 * `logActivity` in `useStore` was already doing exactly this, one site out of
 * eighteen; this is that sentence, shared.
 */
export const detached =
  (what: string) =>
  (error: unknown): void => {
    console.error(`[detached] ${what} did not run`, error)
  }
