/**
 * Phase 23 — the strings of everything that happens after the account exists.
 *
 * Split from `onboardingMessages` along the line the phase itself is split
 * along: that file is what somebody reads before they have an account, this
 * one is the first ten minutes after. Both are spread into the catalogues in
 * `messages.ts`, and both are type-checked EN against IT.
 *
 * The starter project's content lives here rather than in the generator for
 * the reason 23.9 gives: a workspace that greets an Italian user in English
 * undoes the language switch. `lib/onboarding/starterProject` takes a catalogue
 * and builds entities out of it, so the project a person gets is written in
 * the language they are reading.
 */

export const firstRunEn = {
  /** The starter project (23.4) — the offer, and the content itself. */
  starter: {
    offerTitle: 'Start with something in it',
    offerBody:
      'A small project with a board, a document, a spreadsheet, code and a presentation, already linked to each other. It is ordinary content: edit it, or delete it in one action.',
    offerAccept: 'Create the sample project',
    offerDecline: 'Not now',
    offerDeclineHint: 'You can ask for it later, in Settings.',
    created: (name: string) => `“${name}” is ready.`,
    declined: 'No sample project for now. You can ask for it later, in Settings.',

    project: {
      name: 'Getting started',
      description: 'A board, a document, a spreadsheet, code and a presentation, linked together.',
    },
    board: {
      name: 'Overview',
      sectionTitle: 'Everything in this project',
      edgeReads: 'reads',
      edgeSummarises: 'summarises',
      edgeAnswers: 'answers',
    },
    doc: {
      title: 'How this project fits together',
      h1: 'How this project fits together',
      intro:
        'Everything in Lattice belongs to a project. This one holds a document, a board, a spreadsheet, a code file and a presentation, and they all point at each other.',
      h2References: 'References, not copies',
      references:
        'The card for this document on the board is this document. Rename it there and it is renamed here, because there is only one of it.',
      wikilinkLead: 'A link inside the text works the same way — this one points at ',
      wikilinkTarget: 'Open questions',
      wikilinkTail: ', a note in this project, and the graph draws it as an edge.',
      h2Try: 'Try this',
      tasks: [
        'Open the board and move a card. Nothing here changes; nothing there breaks.',
        'Open the spreadsheet and change an hourly rate. The total recalculates.',
        'Open the graph and see this document at the centre of it.',
        'Delete this project when you are done — it is one action.',
      ],
      h2Image: 'Files live here too',
      imageCaption: 'An image is an entity like any other: it can be embedded, carded and linked.',
      imageAlt: 'A lattice of connected squares, the Lattice mark.',
    },
    note: {
      title: 'Open questions',
      content:
        '# Open questions\n\n' +
        '- What belongs in a document and what belongs in a note?\n' +
        '- Which of these tools will I actually use?\n' +
        '- Do I want Drive sync, or is this machine enough?\n\n' +
        'A note is quick capture: markdown, links, nothing to format. ' +
        'When one grows up, promote it to a document.\n\n' +
        'Back to [[How this project fits together]]',
      tag: 'getting-started',
    },
    sheet: {
      title: 'Hours and cost',
      sheetName: 'Week 1',
      headers: { task: 'Task', hours: 'Hours', rate: 'Rate', cost: 'Cost' },
      rows: ['Reading the document', 'Laying out the board', 'Writing the code file'],
      total: 'Total',
      note: 'The Cost column and the total are formulas, not typed numbers.',
    },
    code: {
      title: 'totals',
      body:
        '/**\n' +
        ' * The same sum the spreadsheet does, written out.\n' +
        ' *\n' +
        ' * There is no Run button in Lattice and no terminal: this file is here to\n' +
        ' * be read, edited and — if you connect a repository — pushed.\n' +
        ' */\n' +
        'export interface Entry {\n' +
        '  task: string\n' +
        '  hours: number\n' +
        '  rate: number\n' +
        '}\n' +
        '\n' +
        'export const cost = (e: Entry): number => e.hours * e.rate\n' +
        '\n' +
        'export function total(entries: Entry[]): number {\n' +
        '  return entries.reduce((sum, e) => sum + cost(e), 0)\n' +
        '}\n',
    },
    present: {
      title: 'What this project is',
      slide1Title: 'One project, all of it connected',
      slide1Sub: 'A sample project you can delete',
      slide2Title: 'Everything references everything',
      slide2Body:
        'A board card is the entity it shows. A wikilink is an edge in the graph. Nothing here is a copy of anything else.',
      slide3Title: 'Yours to take apart',
      slide3Body:
        'Edit it, export it, or delete the project. Nothing in Lattice depends on it existing.',
      notes: 'Speaker notes are per slide, and the presenter view shows them.',
    },
  },

  /**
   * The tour (23.5) — six lessons, taught in the surface they are about,
   * plus the two navigation facts a tour is the only good place for.
   */
  tour: {
    label: 'First look',
    regionLabel: (surface: string) => `First look at ${surface}`,
    dismiss: 'Dismiss',
    dismissAll: 'Turn these off',
    dismissAllHint: 'No first-look note appears again, anywhere. Settings brings them back.',
    reopen: 'Show the first-look notes again',
    reopened: 'First-look notes are back on.',
    dismissedAll: 'First-look notes are off.',
    announce: (surface: string, body: string) => `First look at ${surface}. ${body}`,
    keyboardHint: 'Tab reaches this, Escape dismisses it.',
    /** Named where a lesson would otherwise describe an impossible action. */
    more: 'More about this section',
    noKeyboardRoute:
      'From the keyboard: A adds a card, the arrows move it, Enter opens it and L links it. Resizing a card and dropping one into a section still need a pointer.',
    lessons: {
      doc: {
        body:
          'A real rich editor. Wikilinks connect this document to other entities, and comments and version history are kept per entity rather than per project.',
      },
      board: {
        body:
          'A card is a reference to an entity, not a copy: edit it here or there, it is the same thing. Sections group cards, and a connection you draw between two cards is an edge in the graph.',
      },
      sheet: {
        body: (functions: number) =>
          `A real formula grid — A1 references, ranges and ${functions} functions. It is not Excel, and it does not pretend to be: what is missing is missing.`,
      },
      code: {
        body:
          'Monaco, the editor from VS Code, with two-way GitHub sync for text files. There is no Run button and no terminal — Lattice edits code, it does not execute it.',
      },
      present: {
        body:
          'Slides that move on a timeline, with charts, speaker notes, a presenter view, and HTML, PDF or PPTX export. PDF and PPTX show each slide standing still, and an imported PowerPoint deck keeps only its text and pictures.',
      },
      graph: {
        body:
          'Every entity in this project and every link between them. It draws wikilinks, board membership and the connections you drew — comment, version and author edges are not populated yet.',
      },
    },
    model: {
      splitTitle: 'Split is a layout, not a section',
      splitBody:
        'It opens a second pane beside the section you are in. You never go “to Split” — you stay where you are and get a neighbour.',
      graphTitle: 'Graph is a view, not a section',
      graphBody:
        'It shows the project you are already in as its relationships. Closing it puts you back on the section you left.',
    },
  },

  /**
   * Empty states (23.6). Three cases, one vocabulary, everywhere — the
   * distinction the dashboard already makes, given words the rest of the
   * product can use.
   */
  emptyState: {
    /**
     * The three cases, named. Shown as a small label above the copy so the
     * case is identifiable without reading the sentence — which is the
     * acceptance criterion 23.6 turns on.
     */
    caseLabel: {
      none: 'Nothing here yet',
      unknowable: 'Cannot be known from here',
      filtered: 'Hidden by a filter',
    },
    /** Case 2, kept from the dashboard's own honesty rule. */
    unknowableSuffix: 'Lattice cannot tell from here.',
    needsSession: 'This needs a signed-in session and a server.',
    clearFilter: 'Clear the filter',
    clearSearch: 'Clear the search',
    filteredTitle: 'Nothing here matches',
    filteredBody: (what: string) => `${what} exists in this project — the current filter excludes all of it.`,

    board: {
      title: 'This board is empty',
      body: 'Add cards from the toolbar below, drag files onto the canvas, or drag a note or document in from the sidebar.',
      teach: 'A card is a reference to an entity, not a copy of it: edit it here or there and it is the same thing.',
      action: 'First note',
      section: 'Add a section',
      readOnly: 'Your role here is read-only. An editor can add the first cards.',
    },
    doc: {
      title: 'No document open',
      body: 'Formatted, structured writing — headings, tables, images, comments and version history.',
      action: 'New document',
    },
    sheet: {
      title: 'No spreadsheet open',
      body: 'A formula grid with real functions. Create one, or import CSV, XLSX or ODS.',
      action: 'New spreadsheet',
    },
    code: {
      title: 'No code file open',
      body: 'Monaco, with GitHub sync for text files. There is no Run button and no terminal.',
      action: 'New code file',
      github: 'GitHub sync',
    },
    present: {
      title: 'No presentation open',
      body: 'Slides that move on a timeline, with speaker notes and HTML, PDF or PPTX export.',
      action: 'New presentation',
    },
    graph: {
      title: 'Nothing to draw yet',
      body: 'The graph is built from what a project holds and how it is linked. Create a note or a document, connect them with a wikilink, or arrange cards on a board.',
      action: 'New note',
      openBoard: 'Open the board',
      singleTitle: 'One entity, and no links',
      singleBody: 'One entity is a dot. Link it to another with a wikilink, or put both on a board, and this becomes a graph.',
      filteredTitle: 'Every node is filtered out',
      filteredBody: 'The current filters hide all of them. Nothing has been removed from the project.',
      reset: 'Reset the filters',
      tip: 'The graph draws real relationships. It never invents a link.',
    },
    notes: {
      title: 'Nothing captured yet',
      body: 'A note is quick capture — markdown, links, no formatting to fuss with.',
      action: 'New note',
    },
    inProject: 'In this project',
    loading: (what: string) => `Loading ${what}…`,
  },

  /** Setup progress (23.7) — what is on, what is off, and what does not matter. */
  setup: {
    title: 'Set-up',
    floor:
      'Lattice is complete with nothing connected. Each connection adds something; none of them is required.',
    progress: (done: number, total: number) => `${done} of ${total} connected`,
    dismiss: 'Hide this',
    dismissed: 'Set-up hidden. It is in Settings if you want it back.',
    dismissHint: 'It does not come back on its own.',
    skip: 'Not for me',
    unskip: 'Reconsider',
    openSettings: 'Open in Settings',
    /**
     * The ONLY status word this surface owns. Every other state reuses
     * `settings.connections.states`, which is the same vocabulary the chips
     * use — #293 made a second set of words for the same states a defect.
     */
    stateLabel: { skipped: 'Skipped' },
    collaborators: {
      title: 'Invite somebody',
      body: 'The one thing a solo user cannot discover alone. A member gets a role — owner, admin, editor, commenter or viewer — and the server enforces it.',
      needsDelivery:
        'Delivery needs a mail transport. Without one an invitation is a link you send yourself, which still works.',
      action: 'Open sharing',
    },
  },

  /**
   * The record every first-run element reads and writes (23.8), and the
   * settings that govern it.
   */
  onboarding: {
    title: 'First run',
    intro:
      'What Lattice has already shown you. Onboarding ends when these are done; this is where it starts again.',
    reset: 'Show onboarding again',
    resetHint:
      'Brings back the first-look notes, the set-up reminder and the sample-project offer, as if this account were new.',
    resetDone: 'Onboarding is back on.',
    landingTitle: 'When you open Lattice',
    landingHint: 'Where a returning session lands. A first session always lands on Home.',
    landing: {
      home: 'Home',
      homeHint: 'The workspace summary and the project list.',
      lastProject: 'The last project you had open',
      lastProjectHint: 'Straight back to the work, on the surface you left it.',
    },
    shown: {
      path: 'Guided path',
      tour: 'First-look notes',
      setup: 'Set-up reminder',
      starter: 'Sample project',
      adoption: 'Guest-work notice',
    },
    state: {
      pending: 'Not shown yet',
      seen: 'Shown',
      done: 'Finished',
      dismissed: 'Dismissed',
      declined: 'Declined',
      skipped: 'Set aside',
    },
    openGuide: 'Open the Guide center',
    syncOn: 'This travels with your account, so a second device is not onboarded again.',
    syncOff:
      'This deployment has no server session, so what you have been shown is remembered on this device only. Another device starts over.',
  },

  /** 23.10 — what is counted, where it stays, and how to stop it. */
  privacy: {
    title: 'What Lattice counts',
    intro:
      'Lattice ships no analytics. Nothing about how you use it leaves this device. Two features run somebody else’s code, and only when you use them: connecting Google, and converting a video.',
    localOnly:
      'It does keep a few counters for itself — how far through first run you are, and whether the sample project survived. They live in this browser, next to your vault, and are never sent anywhere.',
    seeIt: 'What is counted',
    clear: 'Clear these counters',
    cleared: 'Counters cleared.',
    off: 'Stop counting',
    on: 'Count again',
    offNote: 'Turning it off changes nothing about how Lattice works.',
    events: {
      portalSeen: 'The portal was opened',
      signedIn: 'Lattice was opened with an account signed in',
      starterCreated: 'The sample project was created',
      starterDeleted: 'The sample project was deleted',
      surfacesOpened: 'How many sections have shown their first-look note',
      tourFinished: 'The first-look notes were finished or dismissed',
      setupFinished: 'The set-up reminder was completed or dismissed',
      sessions: 'How many times Lattice has been opened',
    },
    never: 'Never recorded: titles, content, addresses, filenames, or anything identifying.',
  },
}

export const firstRunIt: typeof firstRunEn = {
  starter: {
    offerTitle: 'Comincia con qualcosa dentro',
    offerBody:
      'Un piccolo progetto con una board, un documento, un foglio di calcolo, del codice e una presentazione, già collegati fra loro. È contenuto normale: modificalo, oppure eliminalo con una sola azione.',
    offerAccept: 'Crea il progetto di prova',
    offerDecline: 'Non ora',
    offerDeclineHint: 'Puoi richiederlo più avanti, nelle Impostazioni.',
    created: (name: string) => `“${name}” è pronto.`,
    declined: 'Per ora niente progetto di prova. Puoi richiederlo più avanti, nelle Impostazioni.',

    project: {
      name: 'Per cominciare',
      description: 'Una board, un documento, un foglio, del codice e una presentazione, collegati fra loro.',
    },
    board: {
      name: 'Panoramica',
      sectionTitle: 'Tutto quello che c’è in questo progetto',
      edgeReads: 'legge',
      edgeSummarises: 'riassume',
      edgeAnswers: 'risponde a',
    },
    doc: {
      title: 'Come sta insieme questo progetto',
      h1: 'Come sta insieme questo progetto',
      intro:
        'Tutto in Lattice appartiene a un progetto. Questo contiene un documento, una board, un foglio di calcolo, un file di codice e una presentazione, e si puntano tutti a vicenda.',
      h2References: 'Riferimenti, non copie',
      references:
        'La card di questo documento sulla board è questo documento. Rinominala lì e viene rinominato anche qui, perché ce n’è uno solo.',
      wikilinkLead: 'Un collegamento dentro al testo funziona allo stesso modo — questo punta a ',
      wikilinkTarget: 'Domande aperte',
      wikilinkTail: ', una nota di questo progetto, e il grafo lo disegna come un arco.',
      h2Try: 'Prova questo',
      tasks: [
        'Apri la board e sposta una card. Qui non cambia niente; lì non si rompe niente.',
        'Apri il foglio di calcolo e cambia una tariffa oraria. Il totale si ricalcola.',
        'Apri il grafo e guarda questo documento al centro.',
        'Elimina questo progetto quando hai finito — è una sola azione.',
      ],
      h2Image: 'Anche i file vivono qui',
      imageCaption: 'Un’immagine è un’entità come le altre: si può incorporare, mettere su una card e collegare.',
      imageAlt: 'Un reticolo di quadrati collegati, il marchio di Lattice.',
    },
    note: {
      title: 'Domande aperte',
      content:
        '# Domande aperte\n\n' +
        '- Cosa va in un documento e cosa va in una nota?\n' +
        '- Quali di questi strumenti userò davvero?\n' +
        '- Voglio la sincronizzazione con Drive, o basta questa macchina?\n\n' +
        'Una nota è cattura rapida: markdown, link, niente da formattare. ' +
        'Quando cresce, promuovila a documento.\n\n' +
        'Torna a [[Come sta insieme questo progetto]]',
      tag: 'per-cominciare',
    },
    sheet: {
      title: 'Ore e costo',
      sheetName: 'Settimana 1',
      headers: { task: 'Attività', hours: 'Ore', rate: 'Tariffa', cost: 'Costo' },
      rows: ['Leggere il documento', 'Impaginare la board', 'Scrivere il file di codice'],
      total: 'Totale',
      note: 'La colonna Costo e il totale sono formule, non numeri scritti a mano.',
    },
    code: {
      title: 'totali',
      body:
        '/**\n' +
        ' * La stessa somma che fa il foglio di calcolo, scritta per esteso.\n' +
        ' *\n' +
        ' * In Lattice non c’è nessun pulsante Esegui e nessun terminale: questo file\n' +
        ' * sta qui per essere letto, modificato e — se colleghi un repository — inviato.\n' +
        ' */\n' +
        'export interface Voce {\n' +
        '  attivita: string\n' +
        '  ore: number\n' +
        '  tariffa: number\n' +
        '}\n' +
        '\n' +
        'export const costo = (v: Voce): number => v.ore * v.tariffa\n' +
        '\n' +
        'export function totale(voci: Voce[]): number {\n' +
        '  return voci.reduce((somma, v) => somma + costo(v), 0)\n' +
        '}\n',
    },
    present: {
      title: 'Cos’è questo progetto',
      slide1Title: 'Un progetto, tutto collegato',
      slide1Sub: 'Un progetto di prova che puoi eliminare',
      slide2Title: 'Tutto fa riferimento a tutto',
      slide2Body:
        'Una card della board è l’entità che mostra. Un wikilink è un arco nel grafo. Qui niente è la copia di qualcos’altro.',
      slide3Title: 'Tuo da smontare',
      slide3Body:
        'Modificalo, esportalo, oppure elimina il progetto. Niente in Lattice dipende dal fatto che esista.',
      notes: 'Le note del relatore sono per diapositiva, e la vista relatore le mostra.',
    },
  },

  tour: {
    label: 'Primo sguardo',
    regionLabel: (surface: string) => `Primo sguardo a ${surface}`,
    dismiss: 'Chiudi',
    dismissAll: 'Disattivali',
    dismissAllHint: 'Nessuna nota di primo sguardo ricompare, da nessuna parte. Le Impostazioni le riportano.',
    reopen: 'Rimostra le note di primo sguardo',
    reopened: 'Le note di primo sguardo sono di nuovo attive.',
    dismissedAll: 'Le note di primo sguardo sono disattivate.',
    announce: (surface: string, body: string) => `Primo sguardo a ${surface}. ${body}`,
    keyboardHint: 'Tab ci arriva, Esc la chiude.',
    more: 'Altro su questa sezione',
    noKeyboardRoute:
      'Da tastiera: A aggiunge una card, le frecce la spostano, Invio la apre e L la collega. Ridimensionare una card e trascinarne una dentro una sezione richiedono ancora un puntatore.',
    lessons: {
      doc: {
        body:
          'Un vero editor ricco. I wikilink collegano questo documento ad altre entità, e commenti e cronologia delle versioni sono tenuti per entità e non per progetto.',
      },
      board: {
        body:
          'Una card è un riferimento a un’entità, non una copia: la modifichi qui o lì, è la stessa cosa. Le sezioni raggruppano le card, e una connessione che disegni fra due card è un arco nel grafo.',
      },
      sheet: {
        body: (functions: number) =>
          `Una vera griglia di formule — riferimenti A1, intervalli e ${functions} funzioni. Non è Excel, e non finge di esserlo: quello che manca, manca.`,
      },
      code: {
        body:
          'Monaco, l’editor di VS Code, con sincronizzazione GitHub bidirezionale per i file di testo. Non c’è nessun pulsante Esegui e nessun terminale — Lattice modifica il codice, non lo esegue.',
      },
      present: {
        body:
          'Diapositive in movimento su una timeline, con grafici, note del relatore, vista relatore ed esportazione HTML, PDF o PPTX. In PDF e PPTX ogni diapositiva è ferma, e una presentazione PowerPoint importata conserva solo testi e immagini.',
      },
      graph: {
        body:
          'Ogni entità di questo progetto e ogni collegamento fra loro. Disegna wikilink, appartenenza alle board e le connessioni che hai disegnato — gli archi di commento, versione e autore non sono ancora popolati.',
      },
    },
    model: {
      splitTitle: 'Diviso è un layout, non una sezione',
      splitBody:
        'Apre un secondo riquadro accanto alla sezione in cui sei. Non vai mai “su Diviso” — resti dove sei e ti arriva un vicino.',
      graphTitle: 'Il grafo è una vista, non una sezione',
      graphBody:
        'Mostra il progetto in cui sei già come insieme di relazioni. Chiuderlo ti riporta sulla sezione che avevi lasciato.',
    },
  },

  emptyState: {
    caseLabel: {
      none: 'Qui non c’è ancora niente',
      unknowable: 'Da qui non si può sapere',
      filtered: 'Nascosto da un filtro',
    },
    unknowableSuffix: 'Da qui Lattice non può saperlo.',
    needsSession: 'Serve una sessione autenticata e un server.',
    clearFilter: 'Azzera il filtro',
    clearSearch: 'Azzera la ricerca',
    filteredTitle: 'Qui non corrisponde niente',
    filteredBody: (what: string) => `${what} esiste in questo progetto — il filtro attuale lo esclude tutto.`,

    board: {
      title: 'Questa board è vuota',
      body: 'Aggiungi card dalla barra qui sotto, trascina file sulla tela, oppure trascina dentro una nota o un documento dalla barra laterale.',
      teach: 'Una card è un riferimento a un’entità, non una sua copia: la modifichi qui o lì, è la stessa cosa.',
      action: 'Prima nota',
      section: 'Aggiungi una sezione',
      readOnly: 'Qui il tuo ruolo è di sola lettura. Un editor può aggiungere le prime card.',
    },
    doc: {
      title: 'Nessun documento aperto',
      body: 'Scrittura formattata e strutturata — titoli, tabelle, immagini, commenti e cronologia delle versioni.',
      action: 'Nuovo documento',
    },
    sheet: {
      title: 'Nessun foglio di calcolo aperto',
      body: 'Una griglia di formule con funzioni vere. Creane uno, oppure importa CSV, XLSX o ODS.',
      action: 'Nuovo foglio di calcolo',
    },
    code: {
      title: 'Nessun file di codice aperto',
      body: 'Monaco, con sincronizzazione GitHub per i file di testo. Non c’è nessun pulsante Esegui e nessun terminale.',
      action: 'Nuovo file di codice',
      github: 'Sincronizzazione GitHub',
    },
    present: {
      title: 'Nessuna presentazione aperta',
      body: 'Diapositive in movimento su una timeline, con note del relatore ed esportazione HTML, PDF o PPTX.',
      action: 'Nuova presentazione',
    },
    graph: {
      title: 'Ancora niente da disegnare',
      body: 'Il grafo è costruito da quello che un progetto contiene e da come è collegato. Crea una nota o un documento, collegali con un wikilink, oppure disponi delle card su una board.',
      action: 'Nuova nota',
      openBoard: 'Apri la board',
      singleTitle: 'Un’entità sola, e nessun collegamento',
      singleBody: 'Un’entità è un punto. Collegala a un’altra con un wikilink, oppure mettile entrambe su una board, e questo diventa un grafo.',
      filteredTitle: 'Ogni nodo è escluso dai filtri',
      filteredBody: 'I filtri attuali li nascondono tutti. Dal progetto non è stato tolto niente.',
      reset: 'Azzera i filtri',
      tip: 'Il grafo disegna relazioni reali. Non inventa mai un collegamento.',
    },
    notes: {
      title: 'Ancora niente catturato',
      body: 'Una nota è cattura rapida — markdown, link, nessuna formattazione da gestire.',
      action: 'Nuova nota',
    },
    inProject: 'In questo progetto',
    loading: (what: string) => `Caricamento ${what}…`,
  },

  setup: {
    title: 'Configurazione',
    floor:
      'Lattice è completo senza nessuna connessione. Ognuna aggiunge qualcosa; nessuna è obbligatoria.',
    progress: (done: number, total: number) => `${done} di ${total} collegati`,
    dismiss: 'Nascondi',
    dismissed: 'Configurazione nascosta. È nelle Impostazioni se la rivuoi.',
    dismissHint: 'Non torna da sola.',
    skip: 'Non fa per me',
    unskip: 'Ripensaci',
    openSettings: 'Apri nelle Impostazioni',
    stateLabel: { skipped: 'Saltato' },
    collaborators: {
      title: 'Invita qualcuno',
      body: 'L’unica cosa che una persona da sola non può scoprire da sola. Un membro riceve un ruolo — proprietario, amministratore, editor, commentatore o lettore — e il server lo applica.',
      needsDelivery:
        'La consegna richiede un trasporto di posta. Senza, un invito è un link che mandi tu, e funziona lo stesso.',
      action: 'Apri la condivisione',
    },
  },

  onboarding: {
    title: 'Primo avvio',
    intro:
      'Quello che Lattice ti ha già mostrato. L’onboarding finisce quando questi sono finiti; qui è dove ricomincia.',
    reset: 'Rimostra l’onboarding',
    resetHint:
      'Riporta le note di primo sguardo, il promemoria di configurazione e l’offerta del progetto di prova, come se questo account fosse nuovo.',
    resetDone: 'L’onboarding è di nuovo attivo.',
    landingTitle: 'Quando apri Lattice',
    landingHint: 'Dove atterra una sessione di ritorno. La prima sessione atterra sempre su Home.',
    landing: {
      home: 'Home',
      homeHint: 'Il riepilogo dello spazio di lavoro e l’elenco dei progetti.',
      lastProject: 'L’ultimo progetto che avevi aperto',
      lastProjectHint: 'Dritto al lavoro, sulla superficie dove l’avevi lasciato.',
    },
    shown: {
      path: 'Percorso guidato',
      tour: 'Note di primo sguardo',
      setup: 'Promemoria di configurazione',
      starter: 'Progetto di prova',
      adoption: 'Avviso sul lavoro da ospite',
    },
    state: {
      pending: 'Non ancora mostrato',
      seen: 'Mostrato',
      done: 'Finito',
      dismissed: 'Chiuso',
      declined: 'Rifiutato',
      skipped: 'Messo da parte',
    },
    openGuide: 'Apri il Centro guida',
    syncOn: 'Viaggia con il tuo account, così un secondo dispositivo non rifà l’onboarding.',
    syncOff:
      'Questa installazione non ha una sessione sul server, quindi quello che ti è stato mostrato è ricordato solo su questo dispositivo. Un altro dispositivo ricomincia.',
  },

  privacy: {
    title: 'Cosa conta Lattice',
    intro:
      'Lattice non include nessun servizio di analytics. Niente di come lo usi esce da questo dispositivo. Due funzioni eseguono codice di altri, e solo quando le usi: il collegamento a Google e la conversione di un video.',
    localOnly:
      'Tiene però qualche contatore per sé — a che punto sei del primo avvio, e se il progetto di prova è sopravvissuto. Vivono in questo browser, accanto al tuo vault, e non vengono mandati da nessuna parte.',
    seeIt: 'Cosa viene contato',
    clear: 'Azzera questi contatori',
    cleared: 'Contatori azzerati.',
    off: 'Smetti di contare',
    on: 'Riprendi a contare',
    offNote: 'Disattivarlo non cambia niente di come funziona Lattice.',
    events: {
      portalSeen: 'Il portale è stato aperto',
      signedIn: 'Lattice è stato aperto con un account collegato',
      starterCreated: 'Il progetto di prova è stato creato',
      starterDeleted: 'Il progetto di prova è stato eliminato',
      surfacesOpened: 'Quante sezioni hanno mostrato la loro nota di primo sguardo',
      tourFinished: 'Le note di primo sguardo sono state finite o chiuse',
      setupFinished: 'Il promemoria di configurazione è stato completato o chiuso',
      sessions: 'Quante volte Lattice è stato aperto',
    },
    never: 'Mai registrati: titoli, contenuti, indirizzi, nomi di file o qualsiasi cosa identificante.',
  },
}
