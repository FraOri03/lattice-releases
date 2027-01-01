import { useLocale } from '@/lib/i18n'
import { ofThisSystem } from '@/lib/i18n/ofThisSystem'

/** What the program says of the AI apps of this PC (47.11). On a Mac, in a Mac’s words (`ofThisSystem`). */
const en = {
  title: 'AI apps on this PC',
  body: 'Connect an app you already have, and it works in your Lattice projects on the plan you pay there: Lattice needs no key for it.',
  may: 'A connected app can read your projects, add pictures and files to them, and make and change presentations, which you can undo. It cannot delete a project or a file, spend money on AI jobs or manage people. It has 90 days, then you connect it again.',
  where: 'What you ask, and what the app reads in Lattice to answer, goes to the company that makes the app. The permission itself stays on this PC, encrypted by Windows, and is in no file of the app’s.',
  signIn: 'Sign in to Lattice to connect an app.',
  connect: 'Connect',
  connectOf: (app: string) => `Connect ${app}`,
  again: 'Connect again',
  disconnect: 'Disconnect',
  disconnectOf: (app: string) => `Disconnect ${app}`,
  open: (app: string) => `Open ${app}`,
  get: 'Download',
  getOf: (app: string) => `Download ${app}`,
  notHere: 'Not on this PC.',
  notYet: 'Not connected.',
  waiting: (day: string) => `Ready, until ${day}. The app has not used it yet.`,
  used: (last: string, ends: string) => `Connected. Last used ${last}, ends ${ends}.`,
  ended: 'The permission has ended or was taken away.',
  another: 'Connected by another account of Lattice.',
  steps: {
    chatgpt: 'If ChatGPT is open, close it and open it again: it finds Lattice by itself. Codex does too.',
    claude: 'Lattice.mcpb is in your Downloads. In Claude, open Settings, Extensions, Advanced settings, press Install Extension and choose it.',
    qwen: 'The configuration is copied. In Qwen, open the MCP settings, add a server from JSON and paste it.',
  },
  toCopy: 'Copy the configuration. Then, in Qwen, open the MCP settings, add a server from JSON and paste it.',
  whileOpen: 'Qwen gets into Lattice only while Lattice is open on this PC.',
  copy: 'Copy the configuration',
  copied: 'Copied',
  left: {
    claude: 'Claude can no longer get into Lattice. To take it off its list too, remove Lattice from its extensions.',
    qwen: 'Qwen can no longer get into Lattice. To take it off its list too, remove Lattice from its MCP servers.',
  },
  failed: {
    config: 'ChatGPT’s file config.toml, in the .codex folder, has a mistake in it, so Lattice left it as it is. Fix it and try again.',
    disk: 'The file for the app could not be written. Nothing was connected.',
    place: 'The app could not find Lattice again from where it is now. Close Lattice, move it to the Applications folder, open it from there and try again.',
    other: 'It could not be done. Try again.',
  },
  google: 'Google',
  googleBody: 'It has no app that Lattice can connect. Gemini works in Lattice with a key of yours, which goes in Settings, API keys.',
  googleKey: 'Get a key',
}

const it: typeof en = {
  title: 'App IA di questo PC',
  body: 'Collega un’app che hai già e lavora nei tuoi progetti Lattice con il piano che paghi lì: a Lattice non serve nessuna chiave.',
  may: 'Un’app collegata può leggere i tuoi progetti, aggiungervi immagini e file, e creare e modificare presentazioni, cosa che puoi annullare. Non può eliminare progetti o file, spendere in lavori IA né gestire persone. Vale 90 giorni, poi la ricolleghi.',
  where: 'Quello che chiedi, e quello che l’app legge in Lattice per rispondere, va all’azienda che fa l’app. Il permesso resta su questo PC, cifrato da Windows, e non è in nessun file dell’app.',
  signIn: 'Accedi a Lattice per collegare un’app.',
  connect: 'Collega',
  connectOf: (app) => `Collega ${app}`,
  again: 'Ricollega',
  disconnect: 'Scollega',
  disconnectOf: (app) => `Scollega ${app}`,
  open: (app) => `Apri ${app}`,
  get: 'Scarica',
  getOf: (app) => `Scarica ${app}`,
  notHere: 'Non è su questo PC.',
  notYet: 'Non collegata.',
  waiting: (day) => `Pronta, fino al ${day}. L’app non l’ha ancora usata.`,
  used: (last, ends) => `Collegata. Ultimo uso ${last}, vale fino al ${ends}.`,
  ended: 'Il permesso è scaduto o è stato tolto.',
  another: 'Collegata da un altro account di Lattice.',
  steps: {
    chatgpt: 'Se ChatGPT è aperto, chiudilo e riaprilo: trova Lattice da solo. Vale anche per Codex.',
    claude: 'Lattice.mcpb è nei tuoi Download. In Claude apri Impostazioni, Estensioni, Impostazioni avanzate, premi Installa estensione e scegli quel file.',
    qwen: 'La configurazione è copiata. In Qwen apri le impostazioni MCP, aggiungi un server da JSON e incollala.',
  },
  toCopy: 'Copia la configurazione. Poi in Qwen apri le impostazioni MCP, aggiungi un server da JSON e incollala.',
  whileOpen: 'Qwen entra in Lattice solo mentre Lattice è aperto su questo PC.',
  copy: 'Copia la configurazione',
  copied: 'Copiata',
  left: {
    claude: 'Claude non può più entrare in Lattice. Per toglierlo anche dal suo elenco, rimuovi Lattice dalle sue estensioni.',
    qwen: 'Qwen non può più entrare in Lattice. Per toglierlo anche dal suo elenco, rimuovi Lattice dai suoi server MCP.',
  },
  failed: {
    config: 'Il file config.toml di ChatGPT, nella cartella .codex, contiene un errore, quindi Lattice l’ha lasciato com’è. Correggilo e riprova.',
    disk: 'Non è stato possibile scrivere il file per l’app. Non è stato collegato nulla.',
    place: 'Da dove si trova ora, l’app non ritroverebbe Lattice. Chiudi Lattice, spostalo nella cartella Applicazioni, aprilo da lì e riprova.',
    other: 'Non è stato possibile. Riprova.',
  },
  google: 'Google',
  googleBody: 'Non ha un’app che Lattice possa collegare. Gemini funziona in Lattice con una tua chiave, che va in Impostazioni, Api-key.',
  googleKey: 'Crea una chiave',
}

export const appsCopy = ofThisSystem({ en, it })
export const useAppsCopy = () => appsCopy[useLocale()]
