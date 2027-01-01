/**
 * Phase 42 — the strings of the guided path and the guide centre.
 *
 * Its own module for the reason `onboardingMessages` is: the path and the centre
 * are a large body of prose, and prose that lives beside the component that
 * renders it is edited in English and translated never. Spread into both
 * catalogues, so `it` is checked against `en` and a missing Italian key is a
 * compile error.
 *
 * The Italian is the design's own wording (the Figma file "Lattice — Onboarding");
 * the English is a translation of it. Where the design names something this
 * product does not have, the copy here says what it does have — the sample
 * project is the one the starter catalogue builds, not a project called Aurora,
 * and the first-panel step teaches the board's Inspector because the sample
 * project holds no Forge composition to select a layer in.
 *
 * Nothing here is written to a width: Italian runs 15–25 % longer.
 */

export const guideEn = {
  guide: {
    dialogLabel: 'Product guide',
    brand: 'Lattice',
    tag: 'Product guide',
    hubButton: 'Guide center',
    skip: 'Skip for now',
    closeHub: 'Close guide',
    back: 'Back',
    next: 'Continue',
    progressLabel: 'Progress',
    stepOf: (n: number, total: number, name: string) => `${n} of ${total} · ${name}`,
    announceStep: (n: number, total: number, title: string) => `Step ${n} of ${total}. ${title}`,
    announceSkipped: 'Guide set aside. Your place is kept; the Guide center resumes it.',
    announceDone: 'First lap complete.',
    announceEnd: 'End of the first lap. What you have not tried is still there.',

    /** The short label above each title, after the “NN / 05”. */
    eyebrow: {
      welcome: 'Your connected creative space.',
      goals: 'Your goal',
      project: 'Your first project',
      map: 'Get oriented',
      focus: 'A small action',
      finish: 'First lap complete',
      finishOpen: 'End of the first lap',
    },
    /** The left half of the bottom bar: where this screen sits. */
    footer: {
      welcome: 'Welcome',
      goals: 'Choose a path',
      project: 'Sample project',
      map: 'Map of the space · read the five zones',
      focus: 'First panel · one instruction, one action',
      finish: 'Short path complete · carry on freely',
      finishOpen: 'End of the path · the rest is still there',
    },

    welcome: {
      title: 'One project. All your ideas.',
      lead: 'Collect, write, draw and give your ideas movement. Lattice keeps the work together, from the first note to the hand-off.',
      note: 'One step at a time. You can skip and pick it up whenever you like.',
      resultTitle: 'A first result, right away',
      resultBody: (project: string) =>
        `Open the “${project}” sample project, get to know the space and complete one small action.`,
      start: 'Start the first lap',
    },

    goals: {
      title: 'Where do you want to start?',
      lead: 'Pick a path. You can explore every other mode whenever you like.',
      groupLabel: 'Starting points',
      noteTitle: 'The choice only helps you get your bearings',
      noteBody: 'Every mode stays available from the project and the Guide center.',
      selected: 'Selected',
      options: {
        'first-lap': {
          kicker: 'First lap · recommended',
          title: 'I want to get to know Lattice',
          body: 'A sample project, the basics of the interface and a first action.',
          meta: '3 minutes · no preparation',
        },
        content: {
          kicker: 'Research and writing',
          title: 'Organise ideas and content',
          body: 'Board, Graph, notes, documents and sheets in the same project.',
          meta: 'Open the content path →',
        },
        visual: {
          kicker: 'Design and print',
          title: 'Create a visual project',
          body: 'Trace for vector work, Forge for images and Folio for layout.',
          meta: 'Tools ready on a computer · guides on the way',
        },
        motion: {
          kicker: 'Video and storytelling',
          title: 'Give a message movement',
          body: 'Presentations with movement, timing and notes, and Flux for video.',
          meta: 'Open the presentations path →',
        },
      },
      startFirstLap: 'Start the first lap',
      openCenter: 'Open the Guide center',
    },

    project: {
      title: 'A safe place to try things.',
      lead: (project: string) =>
        `The “${project}” sample project collects example content to explore Lattice with.`,
      kicker: 'Sample project',
      whereTitle: 'Where you work',
      whereBody: 'Sample project · on this device',
      create: 'Create the sample project',
      decline: 'Continue without it',
      ready: (project: string) => `“${project}” is ready.`,
      readyNote: 'It is ordinary content: edit it, export it, share it or delete it in one action.',
      declined:
        'You chose not to have a sample project. The first lap carries on without it, and Settings can still add one.',
      enough: 'That is enough to begin. The advanced guides stay in the Guide center.',
    },

    map: {
      title: 'Everything has its place.',
      lead: 'The project stays the same: tools and panels change with the mode.',
      diagramLabel: 'The five zones of the workspace',
      zonesLabel: 'The five zones',
      zones: {
        sidebar: { name: 'Sidebar', body: 'Project files and resources.' },
        modes: { name: 'Modes', body: 'Choose how to work.' },
        toolbar: { name: 'Toolbar', body: 'The active tool and its options.' },
        canvas: { name: 'Canvas', body: 'Create and select content.' },
        panels: { name: 'Panels', body: 'Properties of the selection.' },
      },
    },

    focus: {
      title: 'Start with the Inspector.',
      lead: 'Panels update with what you select. One control at a time, in its own context.',
      kicker: 'Your first panel · Inspector',
      panelTitle: 'Find what you are working on.',
      panelBody:
        'On a board, the Inspector shows the properties of the card you select. With nothing selected there is nothing to show — select something first.',
      tryTitle: 'Try it in your project',
      trySteps: '1. Open the sample project. 2. Select a card on the board. 3. Read its properties in the Inspector.',
      noProject:
        'There is no sample project on this device. Open any project, select a card on its board and read the Inspector.',
      openProject: 'Open the sample project',
      confirm: 'I have tried it',
      confirmed: 'Noted. This step is done.',
      confirmHint: 'The step counts as done when you say so, not when you click through.',
      returnHint: 'Opening it closes the guide. Come back from the Guide center to say you have tried it.',
      lostTitle: 'Cannot find it?',
      lostBody: 'Select a card first. The Inspector explains what to select when nothing is.',
    },

    finish: {
      title: 'Now you know where to start.',
      lead: 'You have met the space and found the panels.',
      leadOpen: 'You can start working now. What is still to try stays here, for whenever you want it.',
      count: (done: number, total: number) => `${done} of ${total} · done`,
      stateDone: 'done',
      stateOpen: 'not done',
      milestones: {
        project: 'Got to know the project',
        map: 'Found the five zones',
        focus: 'Tried the first panel',
      },
      nextTitle: 'The next step is yours.',
      nextBody:
        'Try the modes your work needs. Each guide explains what the mode is and suggests one concrete action.',
      helpTitle: 'The guide stays with you',
      helpBody: (reset: string) =>
        `Reopen it from the Guide center. To start over: Settings → Account → ${reset}.`,
      done: 'Start working',
    },

    hub: {
      tag: 'Guide center / all modes',
      title: 'Learn what you need, when you need it.',
      lead: 'Pick an environment: each path explains the panels and suggests a first action.',
      explore: 'Explore Lattice',
      familyPicker: 'Environment',
      quickTitle: 'New to Lattice?',
      quickBody: 'Finish the 3-minute first lap, or pick up from where you were.',
      quickStart: 'Quick start · 3 minutes',
      quickResume: 'Resume the quick start',
      quickDone: 'You reached the end of the quick start. It is here whenever you want it again.',
      footer: (available: number) =>
        `${available} guides available · more are on the way · quick start always within reach`,
      planned: 'No guide yet',
      plannedTitle: 'This environment has no guide yet.',
      plannedNarrow: (mode: string) =>
        `${mode} needs a wider window: open it from a computer. Here you can take the first lap.`,
      plannedReady: (mode: string) => `${mode} is ready to use: open it and try it. The guide will come later.`,
      plannedBody:
        'It is listed so you can see what the Guide center will cover, and it is marked rather than left looking finished.',
      goalMatch: 'Matches the goal you chose',
      guideCount: (n: number) => (n === 1 ? '1 guide' : `${n} guides`),
      back: 'All guides',
      guideLabel: (family: string) => `${family} · guide`,
      firstResult: 'Your first result',
      openMode: (mode: string) => `Open ${mode}`,
      needsProject: 'Open a project first, then come back to open this mode.',
      adminNote: 'Shown only to the accounts that administer this deployment.',
    },

    families: {
      start: 'Start',
      board: 'Board',
      graph: 'Graph',
      writing: 'Doc',
      sheets: 'Calc',
      code: 'Code',
      trace: 'Trace',
      forge: 'Forge',
      folio: 'Folio',
      folioForge: 'Folio × Forge',
      flux: 'Flux',
      presentation: 'Pitch',
      system: 'System',
      ai: 'Lattice AI',
      admin: 'Administration',
    },

    guides: {
      basics: {
        title: 'The basics of the project',
        summary: 'Home, navigation and shared panels.',
        result: 'Walk the five zones of the workspace and open the sample project.',
      },
      board: {
        title: 'Give your ideas room',
        summary: 'Collect content on a canvas and turn it into a readable map.',
        result: 'Create two notes, link them and group them in a section.',
      },
      graph: {
        title: 'Read the connections',
        summary: 'See how everything in a project is linked.',
        result: 'Open the graph and follow one link from a card to what it points at.',
      },
      doc: {
        title: 'Write with structure',
        summary: 'Markdown notes and rich documents.',
        result: 'Open a document and link it to another entity with a wikilink.',
      },
      sheet: {
        title: 'Shape your data',
        summary: 'Cells, formulas and formats.',
        result: 'Enter two columns of numbers and total them with a formula.',
      },
      code: {
        title: 'Edit and keep the source',
        summary: 'Editor, files and GitHub sync.',
        result: 'Open a code file, change a line and see it saved.',
      },
      present: {
        title: 'Present with control',
        summary: 'Slides that move on a timeline, with notes and export.',
        result: 'Open the presentation, change a title and start the presenter view.',
      },
    },
  },
}

export const guideIt: typeof guideEn = {
  guide: {
    dialogLabel: 'Guida al prodotto',
    brand: 'Lattice',
    tag: 'Guida al prodotto',
    hubButton: 'Centro guida',
    skip: 'Salta per ora',
    closeHub: 'Chiudi guida',
    back: 'Indietro',
    next: 'Continua',
    progressLabel: 'Avanzamento',
    stepOf: (n: number, total: number, name: string) => `${n} di ${total} · ${name}`,
    announceStep: (n: number, total: number, title: string) => `Passo ${n} di ${total}. ${title}`,
    announceSkipped:
      'Guida messa da parte. Il punto è conservato; il Centro guida la riprende.',
    announceDone: 'Primo giro completato.',
    announceEnd: 'Fine del primo giro. Quello che non hai provato resta disponibile.',

    eyebrow: {
      welcome: 'Il tuo spazio creativo, connesso.',
      goals: 'Il tuo obiettivo',
      project: 'Il tuo primo progetto',
      map: 'Orientati',
      focus: 'Una piccola azione',
      finish: 'Primo giro completato',
      finishOpen: 'Fine del primo giro',
    },
    footer: {
      welcome: 'Benvenuto',
      goals: 'Scegli un percorso',
      project: 'Progetto di prova',
      map: 'Mappa dello spazio · scorri per leggere le cinque zone',
      focus: 'Il primo pannello · una istruzione, una azione',
      finish: 'Percorso breve completato · puoi continuare liberamente',
      finishOpen: 'Fine del percorso · il resto ti aspetta',
    },

    welcome: {
      title: 'Un progetto. Tutte le tue idee.',
      lead: 'Raccogli, scrivi, disegna e dai movimento alle idee. Lattice tiene insieme il lavoro, dal primo appunto alla consegna.',
      note: 'Un passo alla volta. Puoi saltare e riprendere quando vuoi.',
      resultTitle: 'Un primo risultato, subito',
      resultBody: (project: string) =>
        `Apri il progetto di prova “${project}”, conosci lo spazio e completa una piccola azione.`,
      start: 'Avvia il primo giro',
    },

    goals: {
      title: 'Da cosa vuoi partire?',
      lead: 'Scegli un percorso. Potrai esplorare tutte le altre modalità quando vorrai.',
      groupLabel: 'Punti di partenza',
      noteTitle: 'La scelta serve a orientarti',
      noteBody: 'Ogni modalità resta disponibile dal progetto e dal Centro guida.',
      selected: 'Scelto',
      options: {
        'first-lap': {
          kicker: 'Primo giro · consigliato',
          title: 'Voglio conoscere Lattice',
          body: 'Un progetto di prova, le basi dell’interfaccia e una prima azione.',
          meta: '3 minuti · nessuna preparazione',
        },
        content: {
          kicker: 'Ricerca e scrittura',
          title: 'Organizzare idee e contenuti',
          body: 'Board, Graph, note, documenti e fogli nello stesso progetto.',
          meta: 'Apri il percorso per contenuti →',
        },
        visual: {
          kicker: 'Design e stampa',
          title: 'Creare un progetto visivo',
          body: 'Trace per il vettoriale, Forge per le immagini e Folio per l’impaginato.',
          meta: 'Strumenti pronti su computer · guide in arrivo',
        },
        motion: {
          kicker: 'Video e narrazione',
          title: 'Dare movimento a un messaggio',
          body: 'Presentazioni con movimento, tempi e note, e Flux per i video.',
          meta: 'Apri il percorso per presentazioni →',
        },
      },
      startFirstLap: 'Avvia il primo giro',
      openCenter: 'Apri il Centro guida',
    },

    project: {
      title: 'Un posto sicuro per provare.',
      lead: (project: string) =>
        `Il progetto di prova “${project}” raccoglie contenuti di esempio per esplorare Lattice.`,
      kicker: 'Progetto di prova',
      whereTitle: 'Dove lavori',
      whereBody: 'Progetto di esempio · su questo dispositivo',
      create: 'Crea il progetto di prova',
      decline: 'Continua senza',
      ready: (project: string) => `“${project}” è pronto.`,
      readyNote:
        'È contenuto normale: modificalo, esportalo, condividilo o eliminalo con una sola azione.',
      declined:
        'Hai scelto di non avere un progetto di prova. Il primo giro prosegue senza, e le Impostazioni possono sempre aggiungerne uno.',
      enough: 'Ti basta questo per iniziare. Le guide avanzate restano disponibili nel Centro guida.',
    },

    map: {
      title: 'Ogni cosa ha il suo posto.',
      lead: 'Il progetto resta lo stesso: cambiano strumenti e pannelli in base alla modalità.',
      diagramLabel: 'Le cinque zone dello spazio di lavoro',
      zonesLabel: 'Le cinque zone',
      zones: {
        sidebar: { name: 'Sidebar', body: 'File e risorse del progetto.' },
        modes: { name: 'Modalità', body: 'Scegli come lavorare.' },
        toolbar: { name: 'Toolbar', body: 'Strumento e opzioni attive.' },
        canvas: { name: 'Canvas', body: 'Crea e seleziona il contenuto.' },
        panels: { name: 'Pannelli', body: 'Proprietà della selezione.' },
      },
    },

    focus: {
      title: 'Parti dall’Inspector.',
      lead: 'I pannelli si aggiornano con ciò che selezioni. Un controllo alla volta, nel suo contesto.',
      kicker: 'Il primo pannello · Inspector',
      panelTitle: 'Trova ciò su cui lavori.',
      panelBody:
        'In una board l’Inspector mostra le proprietà della scheda che selezioni. Se non c’è nessuna selezione non c’è nulla da mostrare: seleziona prima qualcosa.',
      tryTitle: 'Prova nel tuo progetto',
      trySteps:
        '1. Apri il progetto di prova. 2. Seleziona una scheda sulla board. 3. Leggi le sue proprietà nell’Inspector.',
      noProject:
        'Su questo dispositivo non c’è un progetto di prova. Apri un progetto qualsiasi, seleziona una scheda della sua board e leggi l’Inspector.',
      openProject: 'Apri il progetto di prova',
      confirm: 'Ho provato',
      confirmed: 'Annotato. Questo passo è completato.',
      confirmHint: 'Il passo conta come fatto quando lo dici tu, non quando scorri oltre.',
      returnHint: 'Aprirlo chiude la guida. Torna dal Centro guida per dire che hai provato.',
      lostTitle: 'Non lo trovi?',
      lostBody: 'Seleziona prima una scheda. L’Inspector spiega che cosa selezionare quando non c’è nulla.',
    },

    finish: {
      title: 'Ora sai dove iniziare.',
      lead: 'Hai conosciuto lo spazio e trovato i pannelli.',
      leadOpen: 'Puoi già metterti al lavoro. Quello che manca resta qui, per quando vorrai provarlo.',
      count: (done: number, total: number) => `${done} di ${total} · completati`,
      stateDone: 'fatto',
      stateOpen: 'non fatto',
      milestones: {
        project: 'Conosciuto il progetto',
        map: 'Trovate le cinque zone',
        focus: 'Provato il primo pannello',
      },
      nextTitle: 'Il prossimo passo è tuo.',
      nextBody:
        'Prova le modalità che servono al tuo lavoro. Ogni guida spiega che cos’è la modalità e propone una azione concreta.',
      helpTitle: 'La guida resta con te',
      helpBody: (reset: string) =>
        `Riaprila dal Centro guida. Per ricominciare: Impostazioni → Account → ${reset}.`,
      done: 'Inizia a lavorare',
    },

    hub: {
      tag: 'Centro guida / tutte le modalità',
      title: 'Impara ciò che ti serve, quando ti serve.',
      lead: 'Scegli un ambiente: ogni percorso spiega i pannelli e propone una prima azione.',
      explore: 'Esplora Lattice',
      familyPicker: 'Ambiente',
      quickTitle: 'Nuovo in Lattice?',
      quickBody: 'Completa il primo giro di 3 minuti oppure riprendi dal punto che stavi esplorando.',
      quickStart: 'Avvio rapido · 3 minuti',
      quickResume: 'Riprendi l’avvio rapido',
      quickDone: 'Sei arrivato alla fine dell’avvio rapido. È qui ogni volta che lo vuoi rivedere.',
      footer: (available: number) =>
        `${available} guide disponibili · altre in arrivo · avvio rapido sempre accessibile`,
      planned: 'Guida in arrivo',
      plannedTitle: 'Questo ambiente non ha ancora una guida.',
      plannedNarrow: (mode: string) =>
        `${mode} ha bisogno di una finestra più larga: aprilo da un computer. Qui puoi fare il primo giro.`,
      plannedReady: (mode: string) => `${mode} è pronto all’uso: aprilo e provalo. La guida arriverà più avanti.`,
      plannedBody:
        'È elencato per mostrarti che cosa coprirà il Centro guida, ed è segnato come tale invece di sembrare finito.',
      goalMatch: 'Corrisponde all’obiettivo che hai scelto',
      guideCount: (n: number) => (n === 1 ? '1 guida' : `${n} guide`),
      back: 'Tutte le guide',
      guideLabel: (family: string) => `${family} · guida`,
      firstResult: 'Il tuo primo risultato',
      openMode: (mode: string) => `Apri ${mode}`,
      needsProject: 'Apri prima un progetto, poi torna qui per aprire questa modalità.',
      adminNote: 'Mostrato solo agli account che amministrano questo deployment.',
    },

    families: {
      start: 'Inizia',
      board: 'Board',
      graph: 'Grafo',
      writing: 'Doc',
      sheets: 'Calc',
      code: 'Code',
      trace: 'Trace',
      forge: 'Forge',
      folio: 'Folio',
      folioForge: 'Folio × Forge',
      flux: 'Flux',
      presentation: 'Pitch',
      system: 'Sistema',
      ai: 'Lattice AI',
      admin: 'Amministrazione',
    },

    guides: {
      basics: {
        title: 'Le basi del progetto',
        summary: 'Home, navigazione e pannelli condivisi.',
        result: 'Percorri le cinque zone dello spazio di lavoro e apri il progetto di prova.',
      },
      board: {
        title: 'Dai spazio alle idee',
        summary: 'Raccogli contenuti su un canvas e trasformali in una mappa leggibile.',
        result: 'Crea due note, collegale e raggruppale in una sezione.',
      },
      graph: {
        title: 'Leggi le connessioni',
        summary: 'Vedi come è collegato tutto ciò che sta in un progetto.',
        result: 'Apri il grafo e segui un collegamento da una scheda a ciò che indica.',
      },
      doc: {
        title: 'Scrivi con struttura',
        summary: 'Note Markdown e documenti ricchi.',
        result: 'Apri un documento e collegalo a un’altra entità con un wikilink.',
      },
      sheet: {
        title: 'Dai forma ai dati',
        summary: 'Celle, formule e formati.',
        result: 'Inserisci due colonne di numeri e sommale con una formula.',
      },
      code: {
        title: 'Modifica e conserva i sorgenti',
        summary: 'Editor, file e sync con GitHub.',
        result: 'Apri un file di codice, cambia una riga e guarda che si salvi.',
      },
      present: {
        title: 'Presenta con controllo',
        summary: 'Diapositive in movimento su una timeline, con note ed export.',
        result: 'Apri la presentazione, cambia un titolo e avvia la vista relatore.',
      },
    },
  },
}
