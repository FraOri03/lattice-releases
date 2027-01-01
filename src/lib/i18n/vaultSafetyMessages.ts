/** The words of `VaultSafety` and of its row in the settings (40.9). Not in the first load: see `messages.ts`. */

const en = {
  unsavedTitle: 'Your changes are not being saved.',
  unsavedBody: 'This browser has no room left for them. They are safe while this tab stays open: download a copy before you close it.',
  download: 'Download a copy',
  downloadFailed: 'The copy could not be made',
  backupTitle: 'Keep a copy of your work?',
  backupBody: 'It is only in this browser. Download it now and then, or connect Drive.',
  keptLabel: 'Kept by the browser',
  kept: 'Yes',
  'not-kept': 'Not guaranteed',
  unknown: 'This browser does not say',
  keptWhy: 'A browser may delete a site’s data when the disk is full, unless it agreed to keep it.',
  ask: 'Ask it to',
}

const it: typeof en = {
  unsavedTitle: 'Le modifiche non vengono salvate.',
  unsavedBody: 'Questo browser non ha più spazio. Finché la scheda resta aperta non si perde niente: scarica una copia prima di chiuderla.',
  download: 'Scarica una copia',
  downloadFailed: 'Non è stato possibile creare la copia',
  backupTitle: 'Vuoi una copia del tuo lavoro?',
  backupBody: 'È solo in questo browser. Scaricala ogni tanto, oppure collega Drive.',
  keptLabel: 'Conservati dal browser',
  kept: 'Sì',
  'not-kept': 'Non garantito',
  unknown: 'Questo browser non lo dice',
  keptWhy: 'Un browser può cancellare i dati di un sito quando il disco è pieno, a meno che non abbia accettato di conservarli.',
  ask: 'Chiediglielo',
}

export const vaultSafetyCopy = { en, it }
