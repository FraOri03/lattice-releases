/** What an agent did in a deck, undoing it (44.5), and watching it come in (44.6). */

const en = {
  region: 'An agent’s changes',
  did: (by: string, n: number, when: string): string => `${by} changed ${n} ${n === 1 ? 'slide' : 'slides'} at ${when}`,
  undone: (by: string): string => `${by}’s changes were undone`,
  undo: 'Undo its changes',
  redo: 'Bring them back',
  go: 'Show',
  watch: 'Watch',
  playing: 'Any key or click skips',
  /** what each of an agent's cursors works on */
  role: { words: 'words', numbers: 'numbers', pictures: 'pictures', layout: 'layout' },
  close: 'Hide this message',
  nothing: 'Nothing was undone: people have changed all of it since.',
}

const it: typeof en = {
  region: 'Le modifiche di un agente',
  did: (by, n, when) => `${by} ha modificato ${n} slide alle ${when}`,
  undone: (by) => `Modifiche di ${by} annullate`,
  undo: 'Annulla le sue modifiche',
  redo: 'Ripristinale',
  go: 'Mostra',
  watch: 'Guarda',
  playing: 'Un tasto o un clic per saltare',
  role: { words: 'testi', numbers: 'numeri', pictures: 'immagini', layout: 'forme' },
  close: 'Nascondi questo messaggio',
  nothing: 'Non è stato annullato nulla: da allora le persone hanno cambiato tutto.',
}

export const agentCopy = { en, it }
