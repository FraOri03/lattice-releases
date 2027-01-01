/**
 * What is between this device and everybody else: how far collaboration
 * reaches, the Google session, Drive's refusals, the project call.
 *
 * They were English literals in the modules that notice them — `lib/collab`,
 * `lib/auth`, `lib/storage` — so an Italian screen quoted them in English, and
 * several named an environment variable to somebody who has no build to set one
 * in. A person using Lattice is told what they can do; what a host has to
 * configure is behind "For whoever runs this installation".
 */

export const connectionEn = {
  /** `lib/collab/collabPresentation`: who a change reaches. */
  collabModes: {
    realtime: {
      shortLabel: 'Live',
      scopeLabel: 'everyone, live',
      presenceScope: 'live',
      description:
        'Documents, code and boards merge live across devices, and the server checks what each role may do.',
    },
    drive: {
      shortLabel: 'Drive',
      scopeLabel: 'same Google Drive',
      presenceScope: 'Drive',
      description:
        'Members, comments and content sync through this project’s Google Drive folder, about every 20 seconds. Tabs of this browser co-edit live. There is no live cross-device presence.',
    },
    local: {
      shortLabel: 'This browser',
      scopeLabel: 'tabs of this browser',
      presenceScope: 'same browser',
      description:
        'What you change reaches the tabs of this browser only. Connect Google Drive to have the project on your other devices.',
    },
  },
  /** `lib/auth/tokenStateCopy`: one sentence per state of the Google session. */
  tokenStates: {
    ready: 'Your Google session is active.',
    renewing: 'Restoring your Google session. Nothing to do — this finishes on its own.',
    reauth: 'Your Google session ended. Reconnect Drive to resume syncing and realtime.',
    'not-connected':
      'Google Drive is not connected to this account. Connect it to sync your projects through your Drive.',
    'signed-out': 'Sign in with Google to use Drive sync and realtime collaboration.',
    unconfigured: 'Google Drive is not available in this installation of Lattice.',
  },
  driveErrors: {
    network:
      'Could not reach Google Drive (network error) — changes stay local and sync will resume once Drive is reachable.',
    failed: 'Google Drive request failed',
    expired: 'Google Drive session expired — use “Reconnect Drive” to sign in again.',
    ended: 'Your Google session ended — reconnect Drive to resume syncing.',
    rateLimit: 'Google Drive rate limit reached — sync will retry automatically; your data stays safe locally.',
    apiDisabled:
      'The Google Drive API is disabled for this installation. Whoever runs it can enable “Google Drive API” in the Google Cloud project.',
    scope:
      'The Google session is missing the Drive permission. Use “Reconnect Drive” and grant access to files created with this app.',
    quota: 'Google Drive API quota exceeded for this project — try again later.',
    refused: (reason: string) => `Google Drive refused the request (403 ${reason}).`,
    pullFailed: (names: string[]) =>
      `Could not read ${names.length === 1 ? 'one project' : `${names.length} projects`} from Drive (${names.join(', ')}). The others synced; retry with “Sync now”.`,
  },
  realtimeSignIn: 'Sign in to connect realtime collaboration.',
  callUnavailable: {
    'not-configured': 'Project calls are not available in this installation.',
    'signed-out': 'Sign in with Google to join the project call.',
  },
  callFailed: (status: number) => `Could not join the call (HTTP ${status}).`,
}

export const connectionIt: typeof connectionEn = {
  collabModes: {
    realtime: {
      shortLabel: 'Dal vivo',
      scopeLabel: 'tutti, dal vivo',
      presenceScope: 'dal vivo',
      description:
        'Documenti, codice e board si uniscono dal vivo tra i dispositivi, e il server verifica che cosa può fare ogni ruolo.',
    },
    drive: {
      shortLabel: 'Drive',
      scopeLabel: 'lo stesso Google Drive',
      presenceScope: 'Drive',
      description:
        'Membri, commenti e contenuti si sincronizzano con la cartella Google Drive del progetto, circa ogni 20 secondi. Le schede di questo browser collaborano dal vivo. Non si vede chi è presente sugli altri dispositivi.',
    },
    local: {
      shortLabel: 'Questo browser',
      scopeLabel: 'le schede di questo browser',
      presenceScope: 'stesso browser',
      description:
        'Quello che modifichi arriva solo alle schede di questo browser. Collega Google Drive per avere il progetto sugli altri tuoi dispositivi.',
    },
  },
  tokenStates: {
    ready: 'La sessione Google è attiva.',
    renewing: 'Ripristino della sessione Google. Non devi fare niente: finisce da solo.',
    reauth: 'La sessione Google è terminata. Ricollega Drive per riprendere la sincronizzazione e il tempo reale.',
    'not-connected':
      'Google Drive non è collegato a questo account. Collegalo per sincronizzare i progetti con il tuo Drive.',
    'signed-out': 'Accedi con Google per usare la sincronizzazione con Drive e la collaborazione in tempo reale.',
    unconfigured: 'Google Drive non è disponibile in questa installazione di Lattice.',
  },
  driveErrors: {
    network:
      'Google Drive non è raggiungibile (errore di rete): le modifiche restano su questo dispositivo e la sincronizzazione riprende quando Drive risponde.',
    failed: 'Richiesta a Google Drive non riuscita',
    expired: 'La sessione di Google Drive è scaduta: usa “Ricollega Drive” per accedere di nuovo.',
    ended: 'La sessione Google è terminata: ricollega Drive per riprendere la sincronizzazione.',
    rateLimit:
      'Raggiunto il limite di richieste di Google Drive: la sincronizzazione riprova da sola e i tuoi dati restano al sicuro su questo dispositivo.',
    apiDisabled:
      'Le API di Google Drive sono disattivate per questa installazione. Chi la gestisce può attivare “Google Drive API” nel progetto Google Cloud.',
    scope:
      'Alla sessione Google manca il permesso per Drive. Usa “Ricollega Drive” e consenti l’accesso ai file creati con questa app.',
    quota: 'Quota delle API di Google Drive esaurita per questo progetto: riprova più tardi.',
    refused: (reason) => `Google Drive ha rifiutato la richiesta (403 ${reason}).`,
    pullFailed: (names) =>
      `Impossibile leggere ${names.length === 1 ? 'un progetto' : `${names.length} progetti`} da Drive (${names.join(', ')}). Gli altri sono sincronizzati; riprova con “Sincronizza ora”.`,
  },
  realtimeSignIn: 'Accedi per collegare la collaborazione in tempo reale.',
  callUnavailable: {
    'not-configured': 'Le chiamate di progetto non sono disponibili in questa installazione.',
    'signed-out': 'Accedi con Google per entrare nella chiamata del progetto.',
  },
  callFailed: (status) => `Impossibile entrare nella chiamata (HTTP ${status}).`,
}
