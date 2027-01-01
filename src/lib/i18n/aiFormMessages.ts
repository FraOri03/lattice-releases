import { useLocale } from './index'

/**
 * The copy of the AI forms and panels that load on demand (41.5): kept out of
 * `messages.ts`, which is on the first load.
 */

const en = {
  editor: {
    running: 'Working…',
    needsKey: 'Add your own key in the AI settings and this runs on your account.',
    empty: 'There is no text here to read.',
    failed: 'No answer arrived.',
    made: 'Written by AI. Check it before you rely on it.',
    cut: 'The text was too long: only its beginning was read.',
    copy: 'Copy',
    copied: 'Copied.',
    copyFailed: 'Could not copy.',
    keep: 'Keep as a note',
    kept: 'Kept as a note',
  },
  styledForm: {
    prompt: 'What to draw',
    style: 'Style (LoRA)',
    strength: (n: number) => `Strength: ${n.toFixed(2)}`,
    licence: (id: string, use: string) => `Licence of this style: ${id}. ${use}`,
    use: {
      allowed: 'Commercial use is allowed.',
      'allowed-with-restrictions': 'Commercial use is allowed, with conditions that follow the image.',
      forbidden: 'Commercial use is not allowed.',
      unknown: 'Whether it may be used commercially is not known.',
    },
    none: 'No approved style is available on this deployment.',
    run: 'Generate',
    started: 'Submitted. Its progress is in the AI panel.',
    done: 'Done: the image is among this project’s assets.',
    failed: 'The image could not be generated.',
  },
}

const it: typeof en = {
  editor: {
    running: 'In corso…',
    needsKey: 'Aggiungi una chiave tua nelle impostazioni AI e l’azione gira sul tuo account.',
    empty: 'Qui non c’è testo da leggere.',
    failed: 'Non è arrivata nessuna risposta.',
    made: 'Scritto dall’AI. Verificalo prima di farci affidamento.',
    cut: 'Il testo era troppo lungo: ne è stato letto solo l’inizio.',
    copy: 'Copia',
    copied: 'Copiato.',
    copyFailed: 'Non è stato possibile copiare.',
    keep: 'Conserva come nota',
    kept: 'Conservato come nota',
  },
  styledForm: {
    prompt: 'Che cosa disegnare',
    style: 'Stile (LoRA)',
    strength: (n: number) => `Intensità: ${n.toFixed(2)}`,
    licence: (id: string, use: string) => `Licenza di questo stile: ${id}. ${use}`,
    use: {
      allowed: 'L’uso commerciale è permesso.',
      'allowed-with-restrictions': 'L’uso commerciale è permesso, a condizioni che seguono l’immagine.',
      forbidden: 'L’uso commerciale non è permesso.',
      unknown: 'Non si sa se si possa usare commercialmente.',
    },
    none: 'In questo deployment non c’è nessuno stile approvato.',
    run: 'Genera',
    started: 'Inviata. L’avanzamento è nel pannello AI.',
    done: 'Fatto: l’immagine è tra gli asset del progetto.',
    failed: 'Non è stato possibile generare l’immagine.',
  },
}

export function useAiFormCopy(): typeof en {
  return { en, it }[useLocale()]
}

export const aiFormCopyForTests = en
