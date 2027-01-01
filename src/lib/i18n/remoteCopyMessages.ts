/**
 * What an asset's copy fetched from the project's storage says (#647), which
 * only `src/lib/assets/remoteCopy.ts` says — a chunk loaded when a copy is
 * fetched. Kept out of `messages.ts`, which is on the first load, because only
 * that chunk reads it. `it` is checked against `typeof en`, so a missing
 * translation is a compile error.
 */

const en = {
  /** A copy this browser had no room to keep: said once a session. */
  notKeptTitle: 'This browser’s storage is full',
  notKept:
    'Files fetched from the project’s storage are shown but not kept here, so they are downloaded again each time. Free some space in this browser to keep them.',
}

const it: typeof en = {
  notKeptTitle: 'Lo spazio di questo browser è pieno',
  notKept:
    'I file scaricati dallo storage del progetto vengono mostrati ma non conservati qui, quindi vengono riscaricati ogni volta. Libera spazio in questo browser per conservarli.',
}

export const remoteCopyMessages = { en, it } as const
