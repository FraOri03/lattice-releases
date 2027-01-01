/**
 * Phase 33.7 — the vault every fresh install starts from.
 *
 * Its own module for the same reason the portal has one: this is prose, and
 * prose that lives beside the code that ships it is prose that gets written in
 * English and translated never. Spread into both catalogues, so a missing
 * Italian key is a compile error.
 *
 * What was here before was worse than untranslated. It was **stale**: it
 * called the product "a local-first thinking canvas — write structured notes
 * like in Obsidian, arrange them spatially like in Figma", a positioning the
 * product left behind many phases ago; it carried a `Roadmap` note whose
 * headings were "Shipped in this prototype" and "Next", listing work that
 * shipped in phases 8–15, inside a repository whose roadmap deliberately lives
 * in GitHub issues; and its second instruction to a new user was to *resize a
 * card from the corners*, which is one of the two board gestures with no
 * keyboard route (`limitations.md`, 23.9 §6). It was the app's own tutorial
 * telling a new user something the app's own first-run tour is careful not to.
 *
 * Three rules the copy here follows:
 *
 *  - **It describes the product as it is.** No "prototype", no comparison to
 *    another product, no roadmap.
 *  - **A gesture with no keyboard route says so.** Resize is named as
 *    pointer-only rather than presented as the way to work.
 *  - **The entity ids are not content.** They are load-bearing: `starterOffer`
 *    decides "this vault is empty" by comparing against the seed's own ids
 *    (23.4). Changing the words is free; changing an id is not.
 */

export const seedEn = {
  seed: {
    project: {
      name: 'My Workspace',
      description: 'Your personal space — boards, notes and files live here.',
    },
    boards: {
      welcome: 'Welcome board',
      scratch: 'Scratch board',
    },
    /** Card titles, captions and edge labels on the welcome board. */
    board: {
      imageCaption: 'Images live on the board too',
      imageHint: 'drop your own images here',
      embed3d: '3D embed',
      repoTitle: 'Lattice on GitHub',
      edgeHowItWorks: 'how it works',
      edge3d: 'yes, real 3D',
    },
    notes: {
      welcomeTitle: 'Welcome to Lattice',
      welcomeBody: `# Welcome to Lattice

Lattice is a workspace that lives **in this browser first**. Documents, boards,
spreadsheets, code and presentations are all in one vault, and none of it needs
an account to open.

## Try this
- **Double-click** a note card to open it in the editor
- **Tab** to a card and press **Enter** to open it, or an **arrow key** to move it
- Drag a card by its **header bar**
- Hover a card and drag the **right-hand dot** onto another card to link them
- Drop **images or files** from your desktop straight onto the canvas

Connected notes: [[The canvas, briefly]] and [[What a project holds]]`,

      canvasTitle: 'The canvas, briefly',
      canvasBody: `# The canvas, briefly

- **Pan**: drag empty canvas space
- **Zoom**: mouse wheel, pinch, or the controls in the bottom-right corner
- **Multi-select**: hold \`Shift\` and drag a box
- **Delete**: select and press \`Delete\`
- **Link cards**: drag from the dot on a card's right edge, or press \`L\` on a
  focused card and \`Enter\` on the one to connect it to

Two gestures need a pointer and have no keyboard route yet: **resizing** a card
from its corners, and dragging a card **into a section**. Everything else on
this list can be done from the keyboard.

> A card is a *view* of an entity, not a copy of it — the same note can sit on
> several boards, and editing it anywhere updates it everywhere.

Back to [[Welcome to Lattice]]`,

      projectTitle: 'What a project holds',
      projectBody: `# What a project holds

A project is one vault with six kinds of thing in it, all listed in the sidebar:

- **Boards** — the spatial view. Cards on a board *reference* the entities below.
- **Notes** — quick capture. Markdown, [[wikilinks]], nothing to configure.
- **Documents** — formatted writing you finish and hand over.
- **Spreadsheets** — formulas, several sheets, CSV/XLSX in and out.
- **Code** — files with syntax highlighting, edited in place.
- **Presentations** — slides built from the same material.

Everything stays in this browser until you connect Google Drive, and the whole
vault exports to a single file from the bottom of the sidebar.

Back to [[Welcome to Lattice]]`,

      inboxTitle: 'Research inbox',
      inboxBody: `# Research inbox

A scratchpad note. Some markdown to play with:

\`\`\`ts
const vault = loadVault('local')
vault.search('canvas')
\`\`\`

1. Collect references on the board
2. Cluster them spatially
3. Write the synthesis as a note`,
    },
    tags: {
      howto: 'howto',
      planning: 'planning',
      research: 'research',
      moodboard: 'moodboard',
    },
  },
}

export const seedIt: typeof seedEn = {
  seed: {
    project: {
      name: 'Il mio spazio',
      description: 'Il tuo spazio personale — board, note e file stanno qui.',
    },
    boards: {
      welcome: 'Board di benvenuto',
      scratch: 'Board di prova',
    },
    board: {
      imageCaption: 'Anche le immagini stanno sulla board',
      imageHint: 'trascina qui le tue immagini',
      embed3d: 'Modello 3D',
      repoTitle: 'Lattice su GitHub',
      edgeHowItWorks: 'come funziona',
      edge3d: 'sì, 3D vero',
    },
    notes: {
      welcomeTitle: 'Benvenuto in Lattice',
      welcomeBody: `# Benvenuto in Lattice

Lattice è uno spazio di lavoro che vive **prima di tutto in questo browser**.
Documenti, board, fogli di calcolo, codice e presentazioni stanno in un unico
vault, e per aprirli non serve nessun account.

## Prova così
- **Doppio clic** su una scheda nota per aprirla nell'editor
- Vai con **Tab** su una scheda e premi **Invio** per aprirla, o una **freccia**
  per spostarla
- Trascina una scheda dalla sua **barra del titolo**
- Passa sopra una scheda e trascina il **punto di destra** su un'altra scheda
  per collegarle
- Trascina **immagini o file** dal desktop direttamente sulla tela

Note collegate: [[La tela, in breve]] e [[Cosa contiene un progetto]]`,

      canvasTitle: 'La tela, in breve',
      canvasBody: `# La tela, in breve

- **Spostarsi**: trascina uno spazio vuoto della tela
- **Zoom**: rotella, pinch, o i controlli in basso a destra
- **Selezione multipla**: tieni \`Shift\` e trascina un riquadro
- **Eliminare**: seleziona e premi \`Canc\`
- **Collegare schede**: trascina dal punto sul bordo destro di una scheda,
  oppure premi \`L\` su una scheda col focus e \`Invio\` su quella da collegare

Due gesti richiedono un puntatore e non hanno ancora un equivalente da
tastiera: **ridimensionare** una scheda dagli angoli e trascinare una scheda
**dentro una sezione**. Tutto il resto di questo elenco si fa da tastiera.

> Una scheda è una *vista* di un'entità, non una copia — la stessa nota può
> stare su più board, e modificarla in un punto la aggiorna ovunque.

Torna a [[Benvenuto in Lattice]]`,

      projectTitle: 'Cosa contiene un progetto',
      projectBody: `# Cosa contiene un progetto

Un progetto è un vault con sei tipi di cose dentro, tutte elencate nella barra
laterale:

- **Board** — la vista spaziale. Le schede su una board *fanno riferimento*
  alle entità qui sotto.
- **Note** — cattura veloce. Markdown, [[wikilink]], niente da configurare.
- **Documenti** — scrittura formattata, quella che finisci e consegni.
- **Fogli di calcolo** — formule, più fogli, CSV/XLSX in entrata e in uscita.
- **Codice** — file con evidenziazione della sintassi, modificati sul posto.
- **Presentazioni** — slide costruite con lo stesso materiale.

Tutto resta in questo browser finché non colleghi Google Drive, e l'intero
vault si esporta in un solo file dal fondo della barra laterale.

Torna a [[Benvenuto in Lattice]]`,

      inboxTitle: 'Raccolta di ricerca',
      inboxBody: `# Raccolta di ricerca

Una nota di appunti. Un po' di markdown con cui giocare:

\`\`\`ts
const vault = loadVault('local')
vault.search('canvas')
\`\`\`

1. Raccogli i riferimenti sulla board
2. Raggruppali nello spazio
3. Scrivi la sintesi come nota`,
    },
    tags: {
      howto: 'guida',
      planning: 'pianificazione',
      research: 'ricerca',
      moodboard: 'moodboard',
    },
  },
}
