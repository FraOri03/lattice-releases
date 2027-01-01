/** The Drive dialog's checks, and the steps for whoever hosts Lattice. Fetched with the dialog. */

const en = {
  close: 'Close Google Drive',
  unavailable:
    'Google Drive is not available in this installation of Lattice, so your work stays on this device. Nothing is lost: it is saved in this browser as you go.',
  forHosts: 'For whoever runs this installation',
  setup: (origin: string) => [
    'Create an OAuth “Web application” client in Google Cloud Console → APIs & Services → Credentials.',
    `Add ${origin} to “Authorized JavaScript origins”.`,
    'Enable the Google Drive API under APIs & Services → Library.',
    'On Vercel: Project → Settings → Environment Variables → set VITE_GOOGLE_CLIENT_ID (Production) to the client id.',
    'Redeploy: VITE_* variables are read when the app is built, so an existing build will not pick them up.',
  ],
  about: (folder: string) =>
    `Lattice keeps a synced copy of your projects in a folder called “${folder}” in your My Drive, and can only see the files it created there. Your working copy always stays on this device: when Drive cannot be reached, everything keeps working offline.`,
  testFailed: 'The check could not be completed',
  connectFailed: 'Could not connect Google Drive',
  disconnectFailed: 'Could not disconnect',
  checkedAt: (time: string) => `Checked at ${time}`,
  labels: {
    'client-id': 'Google Drive available',
    token: 'Signed in with Google',
    scopes: 'Permission to use Drive',
    api: 'Google Drive reachable',
    folder: (name: string) => `“${name}” folder in My Drive`,
    'last-sync': 'Last sync',
    'last-error': 'Last error',
  },
  yes: 'yes',
  notHere: 'not available in this installation',
  skipped: 'not checked: something above comes first',
  expiresIn: (minutes: number) => `yes, for another ${minutes} min`,
  granted: 'only the files Lattice creates',
  missingScope: 'missing: reconnect and accept the Drive permission',
  scopeCheckFailed: 'Google did not confirm the permission: reconnect Drive',
  connectedAs: (address: string) => `connected as ${address}`,
  folderReady: 'found',
  pending: (n: number) => `${n} change${n === 1 ? '' : 's'} waiting`,
  none: 'none',
}

const it: typeof en = {
  close: 'Chiudi Google Drive',
  unavailable:
    'In questa installazione di Lattice Google Drive non è disponibile, quindi il tuo lavoro resta su questo dispositivo. Non si perde niente: viene salvato in questo browser man mano.',
  forHosts: 'Per chi gestisce questa installazione',
  setup: (origin) => [
    'Crea un client OAuth di tipo “Applicazione web” in Google Cloud Console → API e servizi → Credenziali.',
    `Aggiungi ${origin} alle “Origini JavaScript autorizzate”.`,
    'Attiva le API di Google Drive in API e servizi → Libreria.',
    'Su Vercel: Project → Settings → Environment Variables → imposta VITE_GOOGLE_CLIENT_ID (Production) con l’id del client.',
    'Ripeti il deploy: le variabili VITE_* vengono lette quando l’app viene costruita, quindi una build già fatta non le vede.',
  ],
  about: (folder) =>
    `Lattice tiene una copia sincronizzata dei tuoi progetti in una cartella “${folder}” del tuo Drive, e vede solo i file che ha creato lì. La copia su cui lavori resta sempre su questo dispositivo: se Drive non è raggiungibile, tutto continua a funzionare offline.`,
  testFailed: 'Impossibile completare la verifica',
  connectFailed: 'Impossibile collegare Google Drive',
  disconnectFailed: 'Impossibile scollegare',
  checkedAt: (time) => `Verificato alle ${time}`,
  labels: {
    'client-id': 'Google Drive disponibile',
    token: 'Accesso con Google',
    scopes: 'Permesso di usare Drive',
    api: 'Google Drive raggiungibile',
    folder: (name) => `Cartella “${name}” nel tuo Drive`,
    'last-sync': 'Ultima sincronizzazione',
    'last-error': 'Ultimo errore',
  },
  yes: 'sì',
  notHere: 'non disponibile in questa installazione',
  skipped: 'non verificato: prima serve qualcosa qui sopra',
  expiresIn: (minutes) => `sì, per altri ${minutes} min`,
  granted: 'solo i file creati da Lattice',
  missingScope: 'manca: ricollega Drive e accetta il permesso',
  scopeCheckFailed: 'Google non ha confermato il permesso: ricollega Drive',
  connectedAs: (address) => `collegato come ${address}`,
  folderReady: 'trovata',
  pending: (n) => `${n} ${n === 1 ? 'modifica' : 'modifiche'} in attesa`,
  none: 'nessuno',
}

export const driveDialogCopy = { en, it }
