import { ofThisSystem } from './ofThisSystem'

/** The words of the pages that turn encryption on and off (48.5). Fetched when somebody asks for one. */
const en = {
  cancel: 'Not now',
  next: 'Continue',
  working: 'One moment…',

  onTitle: 'Encrypt the data on this device',
  onBody:
    'Choose a password. Lattice will ask for it when you open it on this device.\nOnly what is on this device is encrypted: Google Drive, shared projects and exported files stay as they are.',

  chooseBody:
    'What should open it?\nOnly what is on this PC is encrypted: Google Drive, shared projects, exported files and folders of the PC stay as they are.',
  withWindows: 'Windows, with no password',
  withWindowsWhy: 'Lattice opens as it does now, for your Windows account on this PC. It protects your work if somebody copies the folder or takes the disk, but not from somebody using the PC as you.',
  withPassword: 'A password',
  withPasswordWhy: 'Lattice asks for it when you open it. It also protects your work from somebody using the PC with your Windows account.',
  windowsRefused: 'Windows did not take the key. Nothing was changed: try again, or use a password.',

  codeTitle: 'Your recovery code',
  codeBody: {
    password:
      'If you forget the password, this code is the only way in. We have no copy of it, and it is shown only now. Write it down or keep it in a password manager, and not only on this device.',
    windows:
      'Windows can stop opening your data: on another PC, after a reinstallation, or if an administrator sets your Windows password. This code is then the only way in. We have no copy of it, and it is shown only now. Write it down or keep it in a password manager, and not only on this PC.',
  },
  copy: 'Copy',
  copied: 'Copied',
  save: 'Save as a file',
  file: {
    password: (code: string) => `Lattice recovery code\n\n${code}\n\nIt opens the data encrypted on your device if you forget the password. Keep it somewhere else.\n`,
    windows: (code: string) => `Lattice recovery code\n\n${code}\n\nIt opens the data encrypted on your PC if Windows no longer does. Keep it somewhere else.\n`,
  },
  kept: 'I have kept it',
  checkTitle: 'Check the code you kept',
  checkBody: 'Copy these two groups from it. Encryption starts only after this.',
  checkBodyNew: 'Copy these two groups from it. The old code stops working after this.',
  group: (n: number) => `Group ${n} of 7`,
  wrongGroup: 'It is not the same. Look at the code again.',
  seeAgain: 'Show the code again',
  start: 'Encrypt',
  use: 'Use the new code',

  offTitle: 'Turn encryption off',
  offBody: 'What is on this device will be kept in clear again. Anyone who can open this browser, or copy its folder, will be able to read it.',
  offBodyProgram: 'What is on this PC will be kept in clear again. Anyone who can use this PC with your Windows account, or copy the program’s folder, will be able to read it.',
  off: 'Turn off',
  newCodeTitle: 'New recovery code',
  newCodeBody: 'You get another code. The one you have now stops opening the data on this device.',
  newCode: 'Make a new code',
  password: 'Password',
  currentPassword: 'Current password',
  code: 'Recovery code',
  useCode: 'Use the recovery code instead',
  usePassword: 'Use the password instead',
  wrongPassword: 'That is not the password. Check the keyboard language and the capitals.',
  wrongCode: 'That is not the recovery code of this device.',

  changeTitle: 'Change the password',
  changeBody: 'The recovery code stays the same.',
  change: 'Change password',
  firstTitle: 'Add a password',
  firstBody: 'From now on Lattice asks for it when you open it, and Windows alone no longer opens it. The recovery code stays the same.',
  first: 'Use this password',
  toWindowsTitle: 'Open without a password',
  toWindowsBody:
    'Windows keeps the key and opens Lattice by itself, for your Windows account on this PC. Whoever uses the PC as you can then read your work. The password stops working; the recovery code stays the same.',
  toWindows: 'Leave it to Windows',

  waitTitle: 'Close the other Lattice tabs',
  waitBody: 'Lattice is still open in another tab or window, and nothing else may write meanwhile. This goes on by itself once they are closed. Nothing has changed yet.',
  elsewhereTitle: 'Lattice is busy in another tab',
  elsewhereBody: 'Another tab is turning encryption on or off. This one opens by itself when it is done.',
  doing: { on: 'Encrypting', off: 'Turning encryption off' },
  doingBody: 'It can take some minutes if there are many videos. If this page closes, it goes on from here the next time.',

  notBegunTitle: 'It could not begin',
  notBegun: 'Nothing was changed. Your data is as it was.',
  toLattice: 'Back to Lattice',
  stoppedTitle: { on: 'Encryption stopped', off: 'Encryption is not off yet' },
  why: {
    full: 'There is not enough room on this device. Free some space and try again.',
    damaged: 'Some of the data does not open: it is damaged.',
    other: 'Something went wrong.',
  },
  nothingLost: 'Nothing was lost. You can try again, or go back to how it was.',
  again: 'Try again',
  back: { on: 'Go back to no encryption', off: 'Keep encryption on' },

  doneTitle: 'This device is encrypted',
  doneBody: {
    password:
      'From now on Lattice asks for the password when you open it here. You can lock it at any time from the account menu.\nWhat was in clear before may stay recoverable for a while: browsers and disks free old copies with time.',
    windows:
      'Lattice opens as before, for your Windows account on this PC. You can add a password later, in Settings.\nWhat was in clear before may stay recoverable for a while: disks free old copies with time.',
  },
  open: 'Open Lattice',
}

const it: typeof en = {
  cancel: 'Non ora',
  next: 'Continua',
  working: 'Un momento…',

  onTitle: 'Cifra i dati su questo dispositivo',
  onBody:
    'Scegli una password. Lattice la chiederà quando lo apri su questo dispositivo.\nSi cifra solo quello che è su questo dispositivo: Google Drive, i progetti condivisi e i file esportati restano come sono.',

  chooseBody:
    'Che cosa li apre?\nSi cifra solo quello che è su questo PC: Google Drive, i progetti condivisi, i file esportati e le cartelle del PC restano come sono.',
  withWindows: 'Windows, senza password',
  withWindowsWhy: 'Lattice si apre come adesso, per il tuo account Windows su questo PC. Protegge da chi copia la cartella o prende il disco, non da chi usa il PC al posto tuo.',
  withPassword: 'Una password',
  withPasswordWhy: 'Lattice la chiede quando lo apri. Protegge anche da chi usa il PC con il tuo account Windows.',
  windowsRefused: 'Windows non ha accettato la chiave. Non è cambiato nulla: riprova, o usa una password.',

  codeTitle: 'Il tuo codice di recupero',
  codeBody: {
    password:
      'Se dimentichi la password, questo codice è l’unico modo per entrare. Noi non ne abbiamo una copia, e lo vedi solo adesso. Scrivilo o tienilo in un gestore di password, e non solo su questo dispositivo.',
    windows:
      'Windows può smettere di aprire i tuoi dati: su un altro PC, dopo una reinstallazione, o se un amministratore imposta la tua password di Windows. Allora questo codice è l’unico modo per entrare. Noi non ne abbiamo una copia, e lo vedi solo adesso. Scrivilo o tienilo in un gestore di password, e non solo su questo PC.',
  },
  copy: 'Copia',
  copied: 'Copiato',
  save: 'Salva come file',
  file: {
    password: (code) => `Codice di recupero di Lattice\n\n${code}\n\nApre i dati cifrati sul tuo dispositivo se dimentichi la password. Tienilo da un’altra parte.\n`,
    windows: (code) => `Codice di recupero di Lattice\n\n${code}\n\nApre i dati cifrati sul tuo PC se Windows non li apre più. Tienilo da un’altra parte.\n`,
  },
  kept: 'L’ho conservato',
  checkTitle: 'Controlla il codice che hai conservato',
  checkBody: 'Ricopia da lì questi due gruppi. La cifratura comincia solo dopo.',
  checkBodyNew: 'Ricopia da lì questi due gruppi. Dopo, il vecchio codice non funziona più.',
  group: (n) => `Gruppo ${n} di 7`,
  wrongGroup: 'Non è uguale. Riguarda il codice.',
  seeAgain: 'Mostra di nuovo il codice',
  start: 'Cifra',
  use: 'Usa il nuovo codice',

  offTitle: 'Disattiva la cifratura',
  offBody: 'I dati su questo dispositivo torneranno in chiaro. Chi può aprire questo browser, o copiarne la cartella, potrà leggerli.',
  offBodyProgram: 'I dati su questo PC torneranno in chiaro. Chi può usare questo PC con il tuo account Windows, o copiare la cartella del programma, potrà leggerli.',
  off: 'Disattiva',
  newCodeTitle: 'Nuovo codice di recupero',
  newCodeBody: 'Ricevi un altro codice. Quello che hai adesso non aprirà più i dati su questo dispositivo.',
  newCode: 'Crea un nuovo codice',
  password: 'Password',
  currentPassword: 'Password attuale',
  code: 'Codice di recupero',
  useCode: 'Usa il codice di recupero',
  usePassword: 'Usa la password',
  wrongPassword: 'La password non è questa. Controlla la lingua della tastiera e le maiuscole.',
  wrongCode: 'Non è il codice di recupero di questo dispositivo.',

  changeTitle: 'Cambia la password',
  changeBody: 'Il codice di recupero resta lo stesso.',
  change: 'Cambia password',
  firstTitle: 'Aggiungi una password',
  firstBody: 'Da ora Lattice la chiede quando lo apri, e Windows da solo non lo apre più. Il codice di recupero resta lo stesso.',
  first: 'Usa questa password',
  toWindowsTitle: 'Apri senza password',
  toWindowsBody:
    'Windows tiene la chiave e apre Lattice da solo, per il tuo account Windows su questo PC. Chi usa il PC al posto tuo potrà quindi leggere il tuo lavoro. La password smette di funzionare; il codice di recupero resta lo stesso.',
  toWindows: 'Affida la chiave a Windows',

  waitTitle: 'Chiudi le altre schede di Lattice',
  waitBody: 'Lattice è ancora aperto in un’altra scheda o finestra, e intanto nessun altro deve scrivere. Quando le chiudi si va avanti da soli. Non è ancora cambiato nulla.',
  elsewhereTitle: 'Lattice è occupato in un’altra scheda',
  elsewhereBody: 'Un’altra scheda sta attivando o disattivando la cifratura. Questa si apre da sola quando ha finito.',
  doing: { on: 'Cifratura in corso', off: 'Disattivazione della cifratura' },
  doingBody: 'Con molti video può volerci qualche minuto. Se questa pagina si chiude, la prossima volta riprende da qui.',

  notBegunTitle: 'Non è stato possibile cominciare',
  notBegun: 'Non è cambiato nulla. I tuoi dati sono come prima.',
  toLattice: 'Torna a Lattice',
  stoppedTitle: { on: 'La cifratura si è fermata', off: 'La cifratura non è ancora disattivata' },
  why: {
    full: 'Non c’è abbastanza spazio su questo dispositivo. Libera un po’ di spazio e riprova.',
    damaged: 'Una parte dei dati non si apre: è danneggiata.',
    other: 'Qualcosa è andato storto.',
  },
  nothingLost: 'Non si è perso nulla. Puoi riprovare, o tornare a com’era prima.',
  again: 'Riprova',
  back: { on: 'Torna senza cifratura', off: 'Tieni la cifratura' },

  doneTitle: 'Questo dispositivo è cifrato',
  doneBody: {
    password:
      'Da ora Lattice chiede la password quando lo apri qui. Puoi bloccarlo quando vuoi dal menu dell’account.\nQuello che prima era in chiaro può restare recuperabile per un po’: browser e dischi liberano le vecchie copie col tempo.',
    windows:
      'Lattice si apre come prima, per il tuo account Windows su questo PC. Puoi aggiungere una password più avanti, in Impostazioni.\nQuello che prima era in chiaro può restare recuperabile per un po’: i dischi liberano le vecchie copie col tempo.',
  },
  open: 'Apri Lattice',
}

export const setupMessages = ofThisSystem({ en, it })
