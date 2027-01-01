import { useLocale } from './index'

/**
 * The copy of a project's AI policy in Share → Settings (27.4.4), which loads
 * on demand.
 *
 * Kept out of `messages.ts`, which is on the first load, because only
 * that chunk ever reads it — the reasoning that keeps a lazy panel's icons in
 * its own file. Typed like the main catalogue: `it` is checked against
 * `typeof en`, so a missing translation is a compile error here too.
 */

const en = {
  policy: {
    title: 'AI in this project',
    body:
      'What this project lets its members do with AI. The server enforces it on every request; neither a key of somebody’s own nor a choice of engine gets around it.',
    allActions: 'Every action',
    chosenActions: 'Only the actions ticked below',
    hosted: 'Hosted backends',
    hostedBody:
      'The deployment’s GPU backend, the language relay and members’ own keys. Off keeps AI work on members’ own machines.',
    storage: 'Storage on this deployment',
    storageBody:
      'Large inputs kept for a job, results waiting to be collected, and files’ copies. Off keeps the project’s files on members’ devices; results come back directly.',
    save: 'Save the policy',
    saved: 'The project’s AI policy is saved.',
    readOnly: 'Only whoever may change this project’s settings can change its policy.',
    notShared:
      'A project has a policy once it is shared: until then, you are the only person it could bind.',
    unavailable: 'The policy could not be read from this deployment.',
  },
}

const it: typeof en = {
  policy: {
    title: 'AI in questo progetto',
    body:
      'Cosa questo progetto consente ai suoi membri di fare con l’AI. Il server la applica a ogni richiesta; né una chiave propria né la scelta del motore la aggirano.',
    allActions: 'Tutte le azioni',
    chosenActions: 'Solo le azioni spuntate qui sotto',
    hosted: 'Backend ospitati',
    hostedBody:
      'Il backend GPU del deployment, il relay per il testo e le chiavi proprie dei membri. Spento, il lavoro AI resta sulle macchine dei membri.',
    storage: 'Spazio su questo deployment',
    storageBody:
      'Input grandi conservati per un lavoro, risultati in attesa di essere raccolti, copie dei file. Spento, i file del progetto restano sui dispositivi dei membri; i risultati arrivano direttamente.',
    save: 'Salva la policy',
    saved: 'La policy AI del progetto è salvata.',
    readOnly: 'Solo chi può cambiare le impostazioni di questo progetto può cambiarne la policy.',
    notShared:
      'Un progetto ha una policy quando è condiviso: fino ad allora, sei l’unica persona che potrebbe vincolare.',
    unavailable: 'Non è stato possibile leggere la policy da questo deployment.',
  },
}

export const limitsMessages = { en, it } as const

/** The policy card's copy, in the active language. */
export function useLimitsCopy(): typeof en {
  return limitsMessages[useLocale()]
}
