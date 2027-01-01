import { ofThisSystem } from './ofThisSystem'
import { preferredLocale } from './localePreference'

/** The words about `.ocs` files, here and in the program. Not in the first load: see `messages.ts`. */

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

const en = {
  downloadFailed: 'The file was not made',
  /** What nobody should find out later. */
  inClear: 'Anybody who has the file can read it: it has no password.',
  opening: (name: string) => `Opening ${name}…`,
  opened: (name: string) => `“${name}” is open`,
  openedMany: (n: number) => `${many(n, 'project', 'projects')} arrived`,
  counts: (documents: number, files: number) => `${many(documents, 'document', 'documents')} and ${many(files, 'file', 'files')}.`,
  missing: (n: number) => `${many(n, 'file was', 'files were')} already missing when it was saved.`,
  notHere: (n: number) => `${many(n, 'file is', 'files are')} not on this device, and not in the file.`,
  failed: 'The file was not opened',
  problem: {
    'not-ocs': 'It is not a Lattice file.',
    newer: 'A newer Lattice made it. Update this one to open it.',
    damaged: 'It is damaged: part of it is missing or does not read. Nothing was changed here.',
    full: 'There is no room for it on this device. Nothing was changed here.',
  },
}

const it: typeof en = {
  downloadFailed: 'Il file non è stato creato',
  inClear: 'Chi ha il file può leggerlo: non ha una password.',
  opening: (name) => `Apro ${name}…`,
  opened: (name) => `“${name}” è aperto`,
  openedMany: (n) => `${many(n, 'progetto arrivato', 'progetti arrivati')}`,
  counts: (documents, files) => `${many(documents, 'documento', 'documenti')} e ${many(files, 'file', 'file')}.`,
  missing: (n) => `${many(n, 'file mancava', 'file mancavano')} già quando è stato salvato.`,
  notHere: (n) => `${many(n, 'file non è', 'file non sono')} su questo dispositivo, e quindi nemmeno nel file.`,
  failed: 'Il file non si è aperto',
  problem: {
    'not-ocs': 'Non è un file di Lattice.',
    newer: 'L’ha creato un Lattice più recente. Aggiorna questo per aprirlo.',
    damaged: 'È danneggiato: una parte manca o non si legge. Qui non è cambiato niente.',
    full: 'Su questo dispositivo non c’è spazio. Qui non è cambiato niente.',
  },
}

const copy = { en: ofThisSystem(en), it: ofThisSystem(it) }

export const ocsCopy = () => copy[preferredLocale()]
