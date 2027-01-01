import { ofThisSystem } from './ofThisSystem'

/**
 * The words of the page that opens an encrypted vault (48.4). By themselves: it
 * comes before the app, and only where there is something to open.
 */
const en = {
  title: 'Lattice is locked',
  body: 'What is on this device is encrypted. Your password opens it.',
  password: 'Password',
  unlock: 'Unlock',
  useCode: 'I forgot the password',
  codeTitle: 'Choose a new password',
  codeBody: 'The recovery code you were given when encryption was turned on opens your data. Without the password and without the code nobody can, us included.',
  code: 'Recovery code',
  change: 'Set the password and unlock',
  back: 'I have the password',
  wrongPassword: 'That is not the password. Check the keyboard language and the capitals.',
  wrongCode: 'That is not the recovery code of this device.',
  unfinished: {
    on: 'Encrypting this device was interrupted. Unlock it to go on from where it stopped.',
    off: 'Turning encryption off was interrupted. Unlock this device to go on from where it stopped.',
  },
  windowsTitle: 'Windows no longer opens your data',
  windowsBody:
    'It happens on another PC, after a reinstallation, or if an administrator has set your Windows password. Nothing is lost: your recovery code opens it, and Windows does again from then on.',
  usePassword: 'Choose a password instead',
  backToCode: 'Without a password',
  lostCode: 'I do not have the code',
  lost: 'I have neither the password nor the code',
  eraseTitle: 'Delete the data on this device',
  eraseBody:
    'Without the password and the code, nobody can open what is encrypted here. You can delete it and start again with an empty Lattice.\nWhat is on Google Drive, in shared projects and in files you exported is not touched. Everything else in this Lattice is lost for good.',
  eraseBodyWindows:
    'If Windows does not open it, nobody can without the code. You can delete it and start again with an empty Lattice.\nWhat is on Google Drive, in shared projects and in files you exported is not touched. Everything else in this Lattice is lost for good.',
  erase: 'Delete for good',
  erasing: 'Deleting…',
  eraseBack: 'Go back, delete nothing',
  eraseHeld: 'Another Lattice tab still holds some of it. Close the other tabs, and the browser deletes the rest.',
  damaged: 'The key of this data is damaged, so it cannot be opened here. Nothing was changed. If you have a copy of this browser profile, its key still opens it.',
  newer: 'This data was locked by a newer version of Lattice. Nothing was changed: reload to get that version.',
}

const it: typeof en = {
  title: 'Lattice è bloccato',
  body: 'I dati su questo dispositivo sono cifrati. Si aprono con la tua password.',
  password: 'Password',
  unlock: 'Sblocca',
  useCode: 'Ho dimenticato la password',
  codeTitle: 'Scegli una nuova password',
  codeBody: 'I tuoi dati si aprono con il codice di recupero che hai ricevuto attivando la cifratura. Senza password e senza codice non può aprirli nessuno, neanche noi.',
  code: 'Codice di recupero',
  change: 'Imposta la password e sblocca',
  back: 'Ho la password',
  wrongPassword: 'La password non è questa. Controlla la lingua della tastiera e le maiuscole.',
  wrongCode: 'Non è il codice di recupero di questo dispositivo.',
  unfinished: {
    on: 'La cifratura di questo dispositivo si è interrotta. Sbloccalo per riprendere da dove era arrivata.',
    off: 'La disattivazione della cifratura si è interrotta. Sblocca il dispositivo per riprendere da dove era arrivata.',
  },
  windowsTitle: 'Windows non apre più i tuoi dati',
  windowsBody:
    'Succede su un altro PC, dopo una reinstallazione, o se un amministratore ha impostato la tua password di Windows. Non si è perso nulla: li apre il codice di recupero, e da lì in poi di nuovo Windows.',
  usePassword: 'Scegli invece una password',
  backToCode: 'Senza password',
  lostCode: 'Non ho il codice',
  lost: 'Non ho né la password né il codice',
  eraseTitle: 'Elimina i dati su questo dispositivo',
  eraseBody:
    'Senza la password e senza il codice nessuno può aprire quello che qui è cifrato. Puoi eliminarlo e ricominciare con un Lattice vuoto.\nQuello che è su Google Drive, nei progetti condivisi e nei file che hai esportato non viene toccato. Tutto il resto di questo Lattice va perso per sempre.',
  eraseBodyWindows:
    'Se Windows non li apre, senza il codice non può farlo nessuno. Puoi eliminarli e ricominciare con un Lattice vuoto.\nQuello che è su Google Drive, nei progetti condivisi e nei file che hai esportato non viene toccato. Tutto il resto di questo Lattice va perso per sempre.',
  erase: 'Elimina per sempre',
  erasing: 'Eliminazione…',
  eraseBack: 'Torna indietro senza eliminare',
  eraseHeld: 'Un’altra scheda di Lattice ne tiene ancora aperta una parte. Chiudi le altre schede e il browser eliminerà il resto.',
  damaged: 'La chiave di questi dati è danneggiata e qui non si possono aprire. Non è cambiato nulla. Se hai una copia di questo profilo del browser, la sua chiave li apre ancora.',
  newer: 'Questi dati sono stati bloccati da una versione più recente di Lattice. Non è cambiato nulla: ricarica per averla.',
}

/** What every page before the app says (`components/account/gate.ts`). */
const gateEn = {
  show: 'Show',
  hide: 'Hide',
  opening: 'Opening…',
  newPassword: 'New password',
  length: (min: number) => `At least ${min} characters.`,
  repeat: 'New password again',
  short: (min: number) => `The new password needs at least ${min} characters.`,
  different: 'The two new passwords are not the same.',
  failed: 'It did not work. Nothing was changed: reload and try again.',
  reload: 'Reload',
}

const gateIt: typeof gateEn = {
  show: 'Mostra',
  hide: 'Nascondi',
  opening: 'Apertura…',
  newPassword: 'Nuova password',
  length: (min) => `Almeno ${min} caratteri.`,
  repeat: 'Ripeti la nuova password',
  short: (min) => `La nuova password deve avere almeno ${min} caratteri.`,
  different: 'Le due nuove password non sono uguali.',
  failed: 'Non ha funzionato. Non è cambiato nulla: ricarica e riprova.',
  reload: 'Ricarica',
}

export const gateMessages = ofThisSystem({ en: gateEn, it: gateIt })

export const unlockMessages = ofThisSystem({ en, it })
