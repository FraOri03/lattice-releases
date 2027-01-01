import { useLocale } from '@/lib/i18n'
import { ofThisSystem } from '@/lib/i18n/ofThisSystem'

/** What the Windows program says of the ComfyUI of this PC (47.10). */
const en = {
  title: 'ComfyUI on this PC',
  use: 'Let Lattice start ComfyUI',
  useHint: 'It starts by itself when you use it, with your models and your custom nodes, and stops when you no longer do. If it is open already, Lattice uses that one. Everything stays on this PC.',
  which: 'Which ComfyUI',
  none: 'There is no ComfyUI on this PC that Lattice knows of. Install Comfy Desktop, or choose the folder your ComfyUI is in.',
  install: 'Download ComfyUI',
  pick: 'Choose the folder…',
  pickOther: 'Use another folder…',
  notThere: 'There is no ComfyUI in that folder that can be started: Lattice looks for main.py and for the Python installed with it.',
  typed: 'An address is written below, and that one is used. Clear it to use the ComfyUI of this PC.',
  phase: {
    stopped: 'Off. It starts when you open ComfyUI or the AI panel.',
    starting: 'ComfyUI is starting. It can take a minute.',
    running: 'On. It stops after 10 minutes without work, and when you close Lattice.',
    asleep: 'Stopped, to free the graphics card. It starts again when you use it.',
    outside: 'Open already: Lattice uses it as it is, and does not close it.',
  },
  failed: (why: string) => (why ? `ComfyUI did not start, or stopped by itself: ${why}` : 'ComfyUI did not start, or stopped by itself.'),
  start: 'Start',
  stop: 'Stop',
  allModels: 'The models of Lattice’s AI actions are all here.',
  missing: (folder: string) => `These models are missing. They are downloaded only if you ask, into ${folder}.`,
  bring: 'Download',
  bringOf: (name: string) => `Download ${name}`,
  bringing: (name: string) => `Downloading ${name}`,
  again: 'Try again',
  cancel: 'Cancel',
  cancelOf: (name: string) => `Cancel the download of ${name}`,
  modelFailed: {
    network: 'The download broke off. Try again, and it goes on from where it was.',
    space: 'There is not enough room on that disk.',
    other: 'What came is not the file it should be, and it was thrown away.',
    disk: 'It could not be written in that folder.',
  },
}

const it: typeof en = {
  title: 'ComfyUI su questo PC',
  use: 'Lascia che Lattice avvii ComfyUI',
  useHint: 'Si avvia da solo quando lo usi, con i tuoi modelli e i tuoi nodi, e si ferma quando non serve più. Se è già aperto, Lattice usa quello. Tutto resta su questo PC.',
  which: 'Quale ComfyUI',
  none: 'Lattice non trova nessun ComfyUI su questo PC. Installa Comfy Desktop, oppure scegli la cartella in cui sta il tuo ComfyUI.',
  install: 'Scarica ComfyUI',
  pick: 'Scegli la cartella…',
  pickOther: 'Usa un’altra cartella…',
  notThere: 'In quella cartella non c’è un ComfyUI che si possa avviare: Lattice cerca main.py e il Python installato insieme.',
  typed: 'Qui sotto è scritto un indirizzo, e viene usato quello. Cancellalo per usare il ComfyUI di questo PC.',
  phase: {
    stopped: 'Spento. Si avvia quando apri ComfyUI o il pannello IA.',
    starting: 'ComfyUI si sta avviando. Può volerci un minuto.',
    running: 'Acceso. Si ferma dopo 10 minuti senza lavoro, e quando chiudi Lattice.',
    asleep: 'Fermo, per liberare la scheda grafica. Riparte quando lo usi.',
    outside: 'È già aperto: Lattice lo usa così com’è, e non lo chiude.',
  },
  failed: (why) => (why ? `ComfyUI non è partito, o si è fermato da solo: ${why}` : 'ComfyUI non è partito, o si è fermato da solo.'),
  start: 'Avvia',
  stop: 'Ferma',
  allModels: 'I modelli delle azioni IA di Lattice ci sono tutti.',
  missing: (folder) => `Mancano questi modelli. Si scaricano solo se lo chiedi, in ${folder}.`,
  bring: 'Scarica',
  bringOf: (name) => `Scarica ${name}`,
  bringing: (name) => `Scarico ${name}`,
  again: 'Riprova',
  cancel: 'Annulla',
  cancelOf: (name) => `Annulla lo scaricamento di ${name}`,
  modelFailed: {
    network: 'Lo scaricamento si è interrotto. Riprova: continua da dov’era.',
    space: 'Su quel disco non c’è abbastanza spazio.',
    other: 'Quello che è arrivato non è il file giusto, ed è stato buttato.',
    disk: 'Non è stato possibile scriverlo in quella cartella.',
  },
}

export const comfyCopy = ofThisSystem({ en, it })
export const useComfyCopy = () => comfyCopy[useLocale()]
