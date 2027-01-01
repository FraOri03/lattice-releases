/** What Lattice says of a file it opens, converts or refuses. Read when there is something to say: the first load carries none of it. */

const en = {
  /** Before a refusal, when the file has no name to use. */
  thisFile: 'This file',
  thisSheet: 'This spreadsheet',
  thisDeck: 'This presentation',
  thisDocument: 'This document',
  thisPackage: 'The optimised package',

  /* refusals */
  tooManyEntries: (what: string, n: string) => `${what} contains ${n} entries, far more than a document has. It was not opened.`,
  entryTooLarge: (what: string, size: string, limit: string) =>
    `${what} contains an entry that expands to ${size}, over the ${limit} limit for a single file inside an archive. It was not opened.`,
  expandsTooFar: (what: string, size: string, limit: string) => `${what} expands to ${size}, over the ${limit} limit. It was not opened.`,
  ratioTooHigh: (what: string, times: string, from: string, to: string) =>
    `${what} expands to ${times}× its size (${from} → ${to}), which is far beyond anything a document does. It was not opened.`,
  tooLarge: (mb: number) => `The file is larger than the ${mb} MB import limit.`,
  empty: 'The file is empty (0 bytes), so there is nothing to import.',
  noSpace: 'There is no room left for it in this browser’s storage.',
  unreadable: 'It could not be imported. The file may be damaged, or not what its name says.',
  noSlides: 'There are no slides in this presentation.',
  notADeck: 'This is not a presentation Lattice can read.',
  oldDeck: 'A .ppt file has to be saved as .pptx first.',

  /* notices */
  notImported: (n: number) => (n === 1 ? '1 file could not be imported' : `${n} files could not be imported`),
  notConverted: (n: number) => (n === 1 ? '1 file could not be converted' : `${n} files could not be converted`),
  imageNotImported: 'The image could not be imported',
  importedWithNotes: (name: string) => `Imported “${name}”, with some differences`,
  mayHoldSecrets: (name: string) => `“${name}” may contain secrets`,
  envFile: 'Environment file: check it for credentials before sharing or committing it.',
  likelySecrets: (keys: string) => `Likely secrets found (${keys}). This file is never committed or shared on its own: export it only on purpose.`,

  /** What a presentation lost on the way in. */
  deck: {
    imageEncoding: (name: string, ext: string) => `The image “${name}” was skipped: its format (${ext}) is not supported`,
    imageFailed: (name: string) => `The image “${name}” could not be converted`,
    skippedShapes: (n: number) => (n === 1 ? '1 empty or decorative shape was skipped' : `${n} empty or decorative shapes were skipped`),
    placed: (n: number) =>
      n === 1 ? '1 text box had no position of its own and was placed automatically' : `${n} text boxes had no position of their own and were placed automatically`,
    pptx: 'Masters, themes, animations, charts and grouped shapes are not converted',
    odp: 'Styles, masters and animations are not converted; text has a default size',
  },

  /** Under a file that is kept but does not open as a document. */
  kept: {
    doc: 'The old Word format (.doc) does not open here: save it as .docx and import it again. The original is kept.',
    ppt: 'The old PowerPoint format (.ppt) does not open here: save it as .pptx and import it again. The original is kept.',
    deck: 'The original file, kept as it is. If it could be converted, its editable copy is a Pitch presentation.',
    unknown: 'Lattice cannot convert this format. The original is kept.',
    password: 'It is protected by a password. Remove the password in the program it was made with, and import it again. The original is kept.',
    refused: 'It was not opened, because it expands to far more than a document holds. The original is kept.',
    damaged: 'It could not be converted: the file may be damaged, or not what its name says. The original is kept.',
  },

  /** What an asset is called. */
  kind: {
    pdf: 'PDF',
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    model3d: '3D model',
    document: 'Document',
    spreadsheet: 'Spreadsheet',
    presentation: 'Presentation',
    file: 'File',
  },

  /** The conversion service outside the browser. */
  remote: {
    title: (name: string) => `Convert ${name} outside this device?`,
    body: 'The file is uploaded to the configured conversion service, processed there and deleted afterwards. The original stays in your vault as it is.',
    confirm: 'Upload and convert',
    cancel: 'Cancel',
    action: (ext: string) => `Convert to .${ext}`,
    done: (engine: string, seconds: string) => `Converted with ${engine} in ${seconds} s`,
    notes: (notes: string) => `Differences: ${notes}`,
    failed: 'The conversion failed',
    why: {
      'too-large': 'The file is over the 50 MB limit of the conversion service.',
      'sign-in': 'Sign in with Google: the conversion service only answers signed-in people.',
      stopped: 'It was cancelled, or took too long.',
      rejected: 'The conversion service refused the file.',
      failed: 'The conversion service could not be reached, or gave no usable answer.',
      missing: 'The original file is not on this device.',
    },
  },

  /** A video made playable everywhere, after it is imported. */
  video: {
    queued: 'Queued for conversion…',
    converting: (percent?: number) => (percent ? `Converting… ${percent}%` : 'Converting…'),
    done: 'Converted for the web',
    skipped: 'Not converted: kept as uploaded',
    failed: 'Conversion failed',
    failedWhy: (why: string) => `Conversion failed: ${why}`,
    why: {
      'too-large': 'The file is over the 150 MB automatic conversion limit: kept as uploaded.',
      unavailable: 'Videos cannot be converted in this browser: kept as uploaded.',
      interrupted: 'interrupted by a reload or a closed tab. The original is untouched.',
      engine: 'the conversion engine could not be loaded. The original is untouched.',
      unreadable: 'this video’s format may not be supported. The original is untouched.',
    },
  },

  /** A ComfyUI workflow file. */
  workflow: {
    'not-an-object': 'That file does not contain a workflow.',
    editor: 'That is a ComfyUI editor workflow, not an API one. In ComfyUI, use Workflow → Export (API) and open that file instead.',
    empty: 'That workflow has no nodes in it.',
    'no-nodes': 'Nothing in that file looks like a ComfyUI node. An API workflow is an object of nodes, each with a class and its inputs.',
    'not-json': 'That file is not valid JSON.',
    unreadable: 'That file could not be read.',
  },
}

const it: typeof en = {
  thisFile: 'Questo file',
  thisSheet: 'Questo foglio di calcolo',
  thisDeck: 'Questa presentazione',
  thisDocument: 'Questo documento',
  thisPackage: 'Il pacchetto ottimizzato',

  tooManyEntries: (what, n) => `${what} contiene ${n} elementi, molti più di quelli di un documento. Il file non è stato aperto.`,
  entryTooLarge: (what, size, limit) =>
    `${what} contiene un elemento che si espande fino a ${size}, oltre il limite di ${limit} per un singolo file in un archivio. Il file non è stato aperto.`,
  expandsTooFar: (what, size, limit) => `${what} si espande fino a ${size}, oltre il limite di ${limit}. Il file non è stato aperto.`,
  ratioTooHigh: (what, times, from, to) =>
    `${what} si espande fino a ${times} volte la sua dimensione (${from} → ${to}), molto più di qualsiasi documento. Il file non è stato aperto.`,
  tooLarge: (mb) => `Il file supera il limite di importazione di ${mb} MB.`,
  empty: 'Il file è vuoto (0 byte): non c’è niente da importare.',
  noSpace: 'Non c’è più spazio nella memoria di questo browser.',
  unreadable: 'Non è stato possibile importarlo. Il file potrebbe essere danneggiato, o non essere quello che dice il nome.',
  noSlides: 'In questa presentazione non ci sono diapositive.',
  notADeck: 'Non è una presentazione che Lattice sa leggere.',
  oldDeck: 'Un file .ppt va prima salvato come .pptx.',

  notImported: (n) => (n === 1 ? '1 file non è stato importato' : `${n} file non sono stati importati`),
  notConverted: (n) => (n === 1 ? '1 file non è stato convertito' : `${n} file non sono stati convertiti`),
  imageNotImported: 'L’immagine non è stata importata',
  importedWithNotes: (name) => `“${name}” importato, con qualche differenza`,
  mayHoldSecrets: (name) => `“${name}” potrebbe contenere dati segreti`,
  envFile: 'File di ambiente: controlla che non contenga credenziali prima di condividerlo o farne il commit.',
  likelySecrets: (keys) => `Probabili dati segreti (${keys}). Questo file non viene mai condiviso né messo in un commit da solo: esportalo solo se lo vuoi davvero.`,

  deck: {
    imageEncoding: (name, ext) => `L’immagine “${name}” è stata saltata: il formato (${ext}) non è supportato`,
    imageFailed: (name) => `L’immagine “${name}” non è stata convertita`,
    skippedShapes: (n) => (n === 1 ? '1 forma vuota o decorativa è stata saltata' : `${n} forme vuote o decorative sono state saltate`),
    placed: (n) =>
      n === 1 ? '1 casella di testo non aveva una posizione propria ed è stata messa in automatico' : `${n} caselle di testo non avevano una posizione propria e sono state messe in automatico`,
    pptx: 'Schemi, temi, animazioni, grafici e forme raggruppate non vengono convertiti',
    odp: 'Stili, schemi e animazioni non vengono convertiti; il testo ha una dimensione predefinita',
  },

  kept: {
    doc: 'Il vecchio formato Word (.doc) non si apre qui: salvalo come .docx e importalo di nuovo. L’originale è conservato.',
    ppt: 'Il vecchio formato PowerPoint (.ppt) non si apre qui: salvalo come .pptx e importalo di nuovo. L’originale è conservato.',
    deck: 'Il file originale, conservato com’è. Se è stato possibile convertirlo, la copia modificabile è una presentazione di Pitch.',
    unknown: 'Lattice non sa convertire questo formato. L’originale è conservato.',
    password: 'È protetto da una password. Togli la password con il programma con cui è stato creato e importalo di nuovo. L’originale è conservato.',
    refused: 'Non è stato aperto, perché si espande molto più di quanto occupa un documento. L’originale è conservato.',
    damaged: 'Non è stato possibile convertirlo: il file potrebbe essere danneggiato, o non essere quello che dice il nome. L’originale è conservato.',
  },

  kind: {
    pdf: 'PDF',
    image: 'Immagine',
    video: 'Video',
    audio: 'Audio',
    model3d: 'Modello 3D',
    document: 'Documento',
    spreadsheet: 'Foglio di calcolo',
    presentation: 'Presentazione',
    file: 'File',
  },

  remote: {
    title: (name) => `Convertire ${name} fuori da questo dispositivo?`,
    body: 'Il file viene caricato sul servizio di conversione configurato, elaborato lì e poi eliminato. L’originale resta nel tuo vault com’è.',
    confirm: 'Carica e converti',
    cancel: 'Annulla',
    action: (ext) => `Converti in .${ext}`,
    done: (engine, seconds) => `Convertito con ${engine} in ${seconds} s`,
    notes: (notes) => `Differenze: ${notes}`,
    failed: 'La conversione non è riuscita',
    why: {
      'too-large': 'Il file supera il limite di 50 MB del servizio di conversione.',
      'sign-in': 'Accedi con Google: il servizio di conversione risponde solo a chi ha fatto l’accesso.',
      stopped: 'È stata annullata, o ha impiegato troppo tempo.',
      rejected: 'Il servizio di conversione ha rifiutato il file.',
      failed: 'Il servizio di conversione non è raggiungibile, o non ha dato una risposta utilizzabile.',
      missing: 'Il file originale non è su questo dispositivo.',
    },
  },

  video: {
    queued: 'In coda per la conversione…',
    converting: (percent) => (percent ? `Conversione… ${percent}%` : 'Conversione…'),
    done: 'Convertito per il web',
    skipped: 'Non convertito: resta come l’hai caricato',
    failed: 'Conversione non riuscita',
    failedWhy: (why) => `Conversione non riuscita: ${why}`,
    why: {
      'too-large': 'Il file supera il limite di 150 MB per la conversione automatica: resta come l’hai caricato.',
      unavailable: 'In questo browser i video non si possono convertire: resta come l’hai caricato.',
      interrupted: 'interrotta da un ricaricamento o dalla chiusura della scheda. L’originale è intatto.',
      engine: 'il motore di conversione non si è caricato. L’originale è intatto.',
      unreadable: 'il formato di questo video potrebbe non essere supportato. L’originale è intatto.',
    },
  },

  workflow: {
    'not-an-object': 'Questo file non contiene un flusso di lavoro.',
    editor: 'È un flusso dell’editor di ComfyUI, non uno per l’API. In ComfyUI usa Workflow → Export (API) e apri quel file.',
    empty: 'Questo flusso non ha nodi.',
    'no-nodes': 'In questo file niente somiglia a un nodo di ComfyUI. Un flusso per l’API è un oggetto di nodi, ognuno con una classe e i suoi ingressi.',
    'not-json': 'Questo file non è un JSON valido.',
    unreadable: 'Questo file non si può leggere.',
  },
}

export const importCopy = { en, it }
export type ImportWords = typeof en
