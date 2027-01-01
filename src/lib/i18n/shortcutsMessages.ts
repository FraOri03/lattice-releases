/** The keyboard shortcuts overview. Fetched with the dialog that shows it. */

type Groups = { title: string; rows: [keys: string, what: string][] }[]

const en: Groups = [
  {
    title: 'Everywhere',
    rows: [
      ['Ctrl K', 'Search and commands'],
      ['Ctrl /', 'This shortcuts overview'],
      ['G G', 'Open the graph'],
      ['Esc', 'Close dialogs and panels'],
    ],
  },
  {
    // Cmd/Ctrl+W belongs to the browser, so the tab keys all take Alt too
    title: 'Tabs',
    rows: [
      ['Ctrl/⌘ + Alt + PageDown', 'Next open file'],
      ['Ctrl/⌘ + Alt + PageUp', 'Previous open file'],
      ['Ctrl/⌘ + Alt + W', 'Close the current tab'],
      ['← / →', 'Move along the tabs when one has focus'],
    ],
  },
  {
    title: 'Graph',
    rows: [
      ['↑ / ↓', 'Move between nodes'],
      ['← / →', 'Go through connected nodes'],
      ['Enter', 'Open the node'],
      ['Ctrl + Enter', 'Open it beside the graph'],
      ['Space', 'Select the node'],
      ['F', 'Fit the graph to the view'],
      ['+ / −', 'Zoom in / out'],
      ['Drag a node', 'Move it (and keep it there)'],
    ],
  },
  {
    title: 'Board',
    rows: [
      ['Ctrl/⌘ + Z', 'Undo'],
      ['Ctrl/⌘ + Shift + Z', 'Redo'],
      ['V', 'Select tool'],
      ['H', 'Hand: move the view from anywhere, over cards too'],
      ['C', 'Comment tool'],
      ['Drag the header', 'Move a card'],
      ['Shift + drag', 'Select cards with a box'],
      ['Delete / Backspace', 'Delete the selection'],
      ['Ctrl/⌘ + D', 'Duplicate the selection (same file)'],
      ['Double-click a card', 'Open its note or file'],
      ['Mouse wheel / pinch', 'Zoom the board'],
      ['Paste an address', 'Add the web page as a card'],
    ],
  },
  {
    title: 'Editors',
    rows: [
      ['Ctrl F', 'Find in code'],
      ['Ctrl H', 'Replace in code'],
      ['/', 'Insert menu in documents'],
      ['[[', 'Link to a note or document'],
      ['@name', 'Mention a member in comments'],
    ],
  },
]

const it: Groups = [
  {
    title: 'Ovunque',
    rows: [
      ['Ctrl K', 'Cerca e comandi'],
      ['Ctrl /', 'Questo elenco di scorciatoie'],
      ['G G', 'Apri il grafo'],
      ['Esc', 'Chiudi finestre e pannelli'],
    ],
  },
  {
    title: 'Schede',
    rows: [
      ['Ctrl/⌘ + Alt + Pag giù', 'File aperto successivo'],
      ['Ctrl/⌘ + Alt + Pag su', 'File aperto precedente'],
      ['Ctrl/⌘ + Alt + W', 'Chiudi la scheda attuale'],
      ['← / →', 'Scorri le schede quando una ha il focus'],
    ],
  },
  {
    title: 'Grafo',
    rows: [
      ['↑ / ↓', 'Passa da un nodo all’altro'],
      ['← / →', 'Percorri i nodi collegati'],
      ['Invio', 'Apri il nodo'],
      ['Ctrl + Invio', 'Aprilo accanto al grafo'],
      ['Spazio', 'Seleziona il nodo'],
      ['F', 'Adatta il grafo alla vista'],
      ['+ / −', 'Ingrandisci / riduci'],
      ['Trascina un nodo', 'Spostalo (e resta lì)'],
    ],
  },
  {
    title: 'Board',
    rows: [
      ['Ctrl/⌘ + Z', 'Annulla'],
      ['Ctrl/⌘ + Maiusc + Z', 'Ripeti'],
      ['V', 'Strumento di selezione'],
      ['H', 'Mano: sposta la vista da qualsiasi punto, anche sopra le card'],
      ['C', 'Strumento commento'],
      ['Trascina l’intestazione', 'Sposta una card'],
      ['Maiusc + trascina', 'Seleziona più card con un riquadro'],
      ['Canc / Backspace', 'Elimina la selezione'],
      ['Ctrl/⌘ + D', 'Duplica la selezione (stesso file)'],
      ['Doppio clic su una card', 'Apri la nota o il file'],
      ['Rotellina / pizzico', 'Zoom della board'],
      ['Incolla un indirizzo', 'Aggiungi la pagina web come card'],
    ],
  },
  {
    title: 'Editor',
    rows: [
      ['Ctrl F', 'Cerca nel codice'],
      ['Ctrl H', 'Sostituisci nel codice'],
      ['/', 'Menu di inserimento nei documenti'],
      ['[[', 'Collegamento a una nota o a un documento'],
      ['@nome', 'Menziona un membro nei commenti'],
    ],
  },
]

export const shortcutsCopy = { en, it }
