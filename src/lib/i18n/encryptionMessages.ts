import { ofThisSystem } from './ofThisSystem'

/** Settings → Security, the card on encryption (48.5). */
const en = {
  title: 'Encryption on this device',
  body: 'Encrypts what Lattice keeps in this browser: projects, documents, files, comments, history and your keys. It takes a password.',
  bodyProgram: 'Encrypts what Lattice keeps on this PC: projects, documents, files, comments, history and your keys. Windows can open it for you, or a password.',
  off: 'Off. Anyone who can open this browser, or copy its folder, can read your work.',
  offProgram: 'Off. Anyone who can use this PC with your Windows account, or copy the program’s folder, can read your work.',
  on: 'On. Without the password or the recovery code nobody can read what is on this device.',
  onWindows: 'On. Windows opens it for your account on this PC. Whoever copies the program’s folder, or takes the disk, cannot read it.',
  /** The first and the last of the points, where Windows opens it. */
  windowsLost: 'If Windows stops opening it, as on another PC, it takes the recovery code. Without that, what is on this PC is lost, and we cannot recover it.',
  windowsOpen: 'Whoever uses this PC with your Windows account can open Lattice and read your work.',
  points: [
    'If you lose both the password and the recovery code, what is on this device is lost. We cannot recover it.',
    'Google Drive, shared projects, exported files and folders on your PC are not encrypted by this.',
    'While Lattice is open and unlocked, your data can be read here.',
  ],
  before: 'Lattice reloads, and closes in the other tabs while it encrypts. Take a copy first: the copy is not encrypted.',
  copy: 'Download a copy',
  copyFailed: 'The copy could not be made',
  turnOn: 'Turn on encryption…',
  turnOff: 'Turn off…',
  password: 'Change password…',
  addPassword: 'Add a password…',
  toWindows: 'Open without a password…',
  code: 'New recovery code…',
  lock: 'Lock now',
  idle: 'Lock by itself',
  idleWhy: 'After a time in which nobody touches Lattice. Never during a call, a film being made or an upload.',
  never: 'Never',
  after: (minutes: number) => (minutes === 60 ? 'After 1 hour' : `After ${minutes} minutes`),
  unavailable: 'This browser cannot do it: it does not let Lattice encrypt, or list everything it keeps here.',
}

const it: typeof en = {
  title: 'Cifratura su questo dispositivo',
  body: 'Cifra quello che Lattice conserva in questo browser: progetti, documenti, file, commenti, cronologia e le tue chiavi. Serve una password.',
  bodyProgram: 'Cifra quello che Lattice conserva su questo PC: progetti, documenti, file, commenti, cronologia e le tue chiavi. Può aprirli Windows per te, o una password.',
  off: 'Disattivata. Chi può aprire questo browser, o copiarne la cartella, può leggere il tuo lavoro.',
  offProgram: 'Disattivata. Chi può usare questo PC con il tuo account Windows, o copiare la cartella del programma, può leggere il tuo lavoro.',
  on: 'Attiva. Senza la password o il codice di recupero nessuno può leggere quello che è su questo dispositivo.',
  onWindows: 'Attiva. La apre Windows, per il tuo account su questo PC. Chi copia la cartella del programma, o prende il disco, non può leggere nulla.',
  windowsLost: 'Se Windows smette di aprirli, come su un altro PC, serve il codice di recupero. Senza, i dati su questo PC sono persi e noi non possiamo recuperarli.',
  windowsOpen: 'Chi usa questo PC con il tuo account Windows può aprire Lattice e leggere il tuo lavoro.',
  points: [
    'Se perdi sia la password sia il codice di recupero, i dati su questo dispositivo sono persi. Noi non possiamo recuperarli.',
    'Google Drive, i progetti condivisi, i file esportati e le cartelle del PC non vengono cifrati.',
    'Mentre Lattice è aperto e sbloccato, qui i tuoi dati si possono leggere.',
  ],
  before: 'Lattice si ricarica, e si chiude nelle altre schede mentre cifra. Prima scarica una copia: la copia non è cifrata.',
  copy: 'Scarica una copia',
  copyFailed: 'Non è stato possibile creare la copia',
  turnOn: 'Attiva la cifratura…',
  turnOff: 'Disattiva…',
  password: 'Cambia password…',
  addPassword: 'Aggiungi una password…',
  toWindows: 'Apri senza password…',
  code: 'Nuovo codice di recupero…',
  lock: 'Blocca ora',
  idle: 'Blocco automatico',
  idleWhy: 'Dopo un periodo in cui nessuno tocca Lattice. Mai durante una chiamata, la creazione di un film o un caricamento.',
  never: 'Mai',
  after: (minutes) => (minutes === 60 ? 'Dopo 1 ora' : `Dopo ${minutes} minuti`),
  unavailable: 'Questo browser non lo permette: non lascia cifrare a Lattice, o non gli dice tutto quello che conserva qui.',
}

export const encryptionCopy = ofThisSystem({ en, it })
