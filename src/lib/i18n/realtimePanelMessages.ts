/** What the realtime chip opens: the state in a sentence, and the setup for whoever hosts. Fetched with the panel. */

const en = {
  synced: 'All changes synced. Documents, code and boards merge live across devices.',
  unconfigured:
    'Working live from one device to another is not available in this installation. Tabs of this browser still work together live; your other devices sync through Google Drive.',
  noAccount: 'Working live needs to know who you are. Sign in to join this project’s live session.',
  serverVerified: (role: string) => `${role} (confirmed by the server)`,
  queued: (n: number) => `${n} change${n === 1 ? '' : 's'} waiting to sync…`,
  offline: (n: number) =>
    `Edits keep working offline and are merged when the connection returns${n ? ` (${n} waiting so far)` : ''}.`,
  forHosts: 'For whoever runs this installation',
  setup: [
    'Create a free Liveblocks project at liveblocks.io and copy its secret key.',
    'On Vercel: Project → Settings → Environment Variables → set LIVEBLOCKS_SECRET_KEY (server-side, no VITE_ prefix).',
    'Set VITE_REALTIME_BACKEND=liveblocks for the same environments.',
    'Redeploy: VITE_* variables are read when the app is built.',
    'Sign in: the server checks who each person is before it opens a project to them.',
  ],
}

const it: typeof en = {
  synced: 'Tutte le modifiche sono sincronizzate. Documenti, codice e board si uniscono dal vivo tra i dispositivi.',
  unconfigured:
    'In questa installazione non si può lavorare dal vivo da un dispositivo all’altro. Le schede di questo browser lavorano comunque insieme; gli altri tuoi dispositivi si sincronizzano con Google Drive.',
  noAccount: 'Per lavorare dal vivo bisogna sapere chi sei. Accedi per entrare nella sessione del progetto.',
  serverVerified: (role) => `${role} (confermato dal server)`,
  queued: (n) => `${n} ${n === 1 ? 'modifica' : 'modifiche'} in attesa di sincronizzazione…`,
  offline: (n) =>
    `Puoi continuare a modificare: le modifiche si uniscono quando torna la connessione${n ? ` (${n} in attesa finora)` : ''}.`,
  forHosts: 'Per chi gestisce questa installazione',
  setup: [
    'Crea un progetto gratuito su liveblocks.io e copia la sua chiave segreta.',
    'Su Vercel: Project → Settings → Environment Variables → imposta LIVEBLOCKS_SECRET_KEY (lato server, senza il prefisso VITE_).',
    'Imposta VITE_REALTIME_BACKEND=liveblocks per gli stessi ambienti.',
    'Ripeti il deploy: le variabili VITE_* vengono lette quando l’app viene costruita.',
    'Accedi: il server verifica chi è ogni persona prima di aprirle un progetto.',
  ],
}

export const realtimePanelCopy = { en, it }
