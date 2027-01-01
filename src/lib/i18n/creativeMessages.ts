/**
 * Phase 25 — the shared vocabulary of the Creative Suite (25.3).
 *
 * Its own module, and not nine more groups inside `messages.ts`, for the
 * reason `onboardingMessages.ts` gives about prose and the extra one 25.3
 * gives about terminology: **this is a catalogue before it is a translation.**
 * "Eyedropper" has to be one word in Trace, Forge, Folio and Flux, and the
 * mechanism that makes it one word is that all four read one key. A tool that
 * carried its own label would be one word in four places, which is exactly how
 * a suite acquires a Picker and an Eyedropper that do the same thing.
 *
 * Every tool, panel, work mode and status-bar slot registered in
 * `src/lib/creative` names a key in here, and `terminology.test.ts` asserts
 * that every registered key resolves in **both** catalogues — so an untranslated
 * creative surface is a failing test rather than an English word on an Italian
 * screen.
 *
 * Trace, Forge, Folio and Flux are proper nouns and do not translate. Their
 * *domains* do, and that is the line the four `mode` / `modeDomain` pairs draw.
 */

export const creativeEn = {
  creative: {
    /** The environments. Proper nouns; only the domain line below translates. */
    mode: {
      trace: 'Trace',
      forge: 'Forge',
      folio: 'Folio',
      flux: 'Flux',
      stubGeo: 'Core check (shapes)',
      stubTime: 'Core check (time)',
    },
    modeDomain: {
      trace: 'Vector and illustration',
      forge: 'Image and painting',
      folio: 'Layout and publishing',
      flux: 'Video and motion',
      stubGeo: 'A stub environment the Creative Core is tested against',
      stubTime: 'A time-based stub environment the Creative Core is tested against',
    },

    /**
     * The twelve shared tools. One word each, for all four environments —
     * see the module comment on why this list is a contract.
     */
    tool: {
      select: 'Selection',
      hand: 'Hand',
      zoom: 'Zoom',
      eyedropper: 'Eyedropper',
      text: 'Text',
      transform: 'Transform',
      align: 'Align',
      color: 'Color',
      assets: 'Assets',
      history: 'History',
      comments: 'Comments',
      export: 'Export',
    },
    /** What a click, a drag and the modifiers do. Shown in the tooltip. */
    toolHint: {
      select: 'Click to select, drag to marquee, Shift to add to the selection',
      hand: 'Drag to pan. Hold Space for the Hand from any tool',
      zoom: 'Click to zoom in, Alt-click to zoom out, drag for an area',
      eyedropper: 'Click to sample a color, drag to sample continuously',
      text: 'Click to place text, drag to draw a text area',
      transform: 'Drag a handle to scale, Shift to constrain, outside a corner to rotate',
      align: 'Align and distribute the selection',
      color: 'The color of the selection, and the project palette',
      assets: 'The project asset library',
      history: 'Undo, redo and version history',
      comments: 'Comments anchored to what is selected',
      export: 'Export the document or the selection',
    },

    /** Panels published by the Core. A mode adds its own beside these. */
    panel: {
      layers: 'Layers',
      properties: 'Properties',
      colors: 'Colors',
      swatches: 'Swatches',
      assets: 'Assets',
      links: 'Links',
      history: 'History',
      comments: 'Comments',
      typography: 'Typography',
      align: 'Align',
      // 36.26: the project's tree, inside the shell
      navigator: 'Project',
      catalogue: 'Panels',
      addPanel: 'Add panel',
      close: 'Close panel',
      collapse: 'Collapse panel',
      expand: 'Expand panel',
      float: 'Float',
      dock: 'Dock',
      group: 'Group with',
      empty: 'Nothing selected',
      core: 'Shared across the suite',
      modeSpecific: 'Only in this environment',
      arrange: 'Panel position',
      dockLeft: 'Dock on the left',
      dockRight: 'Dock on the right',
      dockBottom: 'Dock at the bottom',
      moveGroup: 'Move the panel group',
      /** 26.20: a right click on a panel's tabs. */
      menu: 'Panel menu',
      closeGroup: 'Close the tab group',
      collapseDock: 'Collapse the panels to icons',
      expandDock: 'Expand the panels',
      iconStrip: 'Panels, as icons',
      closeFlyout: 'Close the panel',
      resizeDock: 'Resize the panels',
      resizeGroups: 'Resize the panel groups',
      resizePanel: 'Panel width',
      resizePanelHeight: 'Panel height',
    },

    /** The bar of workspace tabs an environment can ask for (Forge's "Workspace switcher" frame). */
    bar: {
      workspaces: 'Workspaces',
      workspace: 'Workspace',
      // the entry's name carries its visible word, so a voice command that says the word finds it (WCAG 2.5.3)
      entry: (current: string) => `Workspace: ${current}`,
      panels: 'Panels',
      ai: 'Lattice AI',
      export: 'Export',
      unsaved: 'Unsaved changes to this workspace',
    },

    /** Workspace presets and the menu that manages them. */
    workspace: {
      label: 'Workspace',
      essentials: 'Essentials',
      branding: 'Branding',
      illustration: 'Illustration',
      typography: 'Typography',
      prepress: 'Print and prepress',
      ui: 'UI and icon design',
      save: 'Save workspace…',
      saveAs: 'Save as new workspace',
      rename: 'Rename workspace',
      duplicate: 'Duplicate workspace',
      remove: 'Delete workspace',
      reset: 'Reset to default',
      dirty: 'Changed',
      nameLabel: 'Workspace name',
      perProject: 'Layouts are saved per environment and per project',
      // 36.19: a saved workspace is named, and can be renamed and deleted
      saveTitle: 'Save workspace',
      saveHint: 'The panels as they are now, under a name of your own — for this environment and this project.',
      nextName: (n: number) => `Workspace ${n}`,
      nameEmpty: 'Give it a name',
      namePreset: 'That is a preset’s name',
      nameTaken: 'Another saved workspace has that name',
      replaces: (name: string) => `Replaces the saved workspace “${name}”`,
      saveButton: 'Save',
      replace: 'Replace',
      cancel: 'Cancel',
      manage: 'Manage workspaces…',
      manageTitle: 'Manage workspaces',
      savedList: 'Saved workspaces',
      noneSaved: 'No saved workspaces yet: arrange the panels, then Save workspace…',
      presets: 'Presets',
      presetsFixed: 'Presets cannot be renamed or deleted; Reset brings one back as it was.',
      renameField: (name: string) => `Name of “${name}”`,
      removeOne: (name: string) => `Delete “${name}”`,
      confirmRemove: (name: string) => `Delete the workspace “${name}”?`,
      confirmRemoveBody: 'Only the arrangement of the panels goes; nothing in any document changes.',
      close: 'Close',
      announceSaved: (name: string) => `Workspace “${name}” saved`,
      switcher: (name: string) => `Workspace: ${name}`,
    },

    /** The Project panel (36.26): the project's tree inside the creative shell. */
    navigator: {
      search: 'Search the project',
      open: (name: string) => `Open ${name}`,
      place: (name: string) => `Place ${name} in the drawing`,
      placeShort: 'Place',
      empty: 'Nothing in this project yet',
      noMatch: 'Nothing in the project matches',
      expand: (name: string) => `Expand ${name}`,
      collapse: (name: string) => `Collapse ${name}`,
      dragHint: 'Drag an image onto the canvas to place it, linked',
    },

    /** Work modes (25.9) — the axis that is not the environment. */
    workMode: {
      label: 'Work mode',
      edit: 'Edit',
      review: 'Review',
      present: 'Present',
      editHint: 'Full authoring. Every tool available',
      reviewHint: 'Read and comment. Editing is off by choice, not by permission',
      presentHint: 'Show the work. Chrome recedes and nothing can change',
      readOnlyByIntent: 'Review mode: editing is off. One click returns to Edit',
      readOnlyByRole: 'You have view access to this project, so Edit is unavailable',
      blocked: 'Not available in this work mode',
      changed: (mode: string) => `Work mode: ${mode}`,
    },

    /** The document status bar (25.10). */
    status: {
      label: 'Document status',
      zoom: 'Zoom',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      colorMode: 'Color mode',
      health: 'Document health',
      healthOk: 'No problems',
      healthWarnings: (n: number) => `${n} warning${n === 1 ? '' : 's'}`,
      healthErrors: (n: number) => `${n} error${n === 1 ? '' : 's'}`,
      cursor: 'Pointer and selection',
      persistence: 'Saving',
      saved: (version: number) => `Autosaved · v${version}`,
      unsaved: 'Sample · nothing is saved',
      saving: 'Saving…',
      saveFailed: 'Not saved',
      saveFailedHint: 'The last change could not be written. It is still on this device',
      offline: 'Offline',
      offlineHint: 'Changes are queued on this device and will sync when you are back',
      realtimeDown: 'Realtime unavailable',
      realtimeDownHint: 'You are editing alone. Others will not see changes until it returns',
      quota: 'Storage full',
      quotaHint: 'There is no room left for this document on this device',
      memory: 'Memory',
      memoryLow: 'Memory low',
      memoryLowHint:
        'This tab is running out of memory: what can be drawn again has been let go, the canvas is drawn at a lower resolution and only the latest undo steps are kept. Close other tabs, or save and reload',
      memoryExport: 'Memory is low: export once some is free — close other tabs, or save and reload',
      timecode: 'Timecode',
      frameRate: 'Frame rate',
      hide: 'Hide the status bar',
      show: 'Show the status bar',
    },

    /** The shell itself. */
    shell: {
      canvas: 'Canvas',
      toolRail: 'Tools',
      /** 26.18: a rail button standing for a family of tools, and the menu of the family. */
      toolGroup: (name: string) => `${name} and the tools grouped with it`,
      toolGroupHint: 'Hold, right-click or press → for the other tools of this group; Alt-click cycles through them.',
      /** 26.20: a right click anywhere in an environment that has no menu of its own. */
      menu: 'Workspace menu',
      contextBar: 'Tool options',
      inspector: 'Properties',
      panelsHidden: 'Panels hidden. Press Tab to show them',
      togglePanels: 'Show or hide all panels',
      fit: 'Fit to window',
      zoomToSelection: 'Zoom to selection',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      resetView: 'Reset the view',
      tooNarrow: 'The creative environments need a window at least 768px wide',
      noRenderer: 'This browser cannot run a creative environment: it has neither WebGL2 nor WebGPU',
      workbenchFailed:
        'The environment did not load. Reload the page: the document is saved on this device',
      plannedPhase: (name: string, domain: string, phase: number) =>
        `${name} — ${domain}. Built in phase ${phase}; nothing is behind this tab yet`,
      noEngine: (name: string) =>
        `${name} has no engine yet. This is the Creative Core shell it will run in`,
      shortcutsTitle: 'Creative shortcuts',
      shortcutsSearch: 'Search shortcuts',
      shortcutsEmpty: 'No shortcut matches that',
    },

    /**
     * The clipboard's own outcomes (34.9, #412).
     *
     * A refusal used to borrow `creative.link.cycleRefused`, so pasting a
     * raster selection into a vector environment said *"that would place a
     * document inside itself"* — a sentence about link cycles, in a sequence
     * with no link, no document and no cycle. There was no right key to use:
     * the catalogue had no paste string at all in either language.
     *
     * One string and not two: which forms were on offer is on the negotiation
     * result as `offered`, for a destination that wants to name them. A second
     * catalogue entry with no render site is what 34.12 (#415) is about.
     */
    paste: {
      refused: 'Nothing this copy is offering can be pasted here',
    },

    /** Links and cross-environment placement (25.6). */
    link: {
      title: 'Links',
      status: 'Link status',
      current: 'Up to date',
      stale: 'Changed at the source',
      missing: 'Source missing',
      forbidden: 'No access to the source',
      flattened: 'Flattened',
      update: 'Update',
      updateAll: 'Update all',
      editOriginal: 'Edit original',
      findUsages: 'Find usages',
      openInGraph: 'Open in graph',
      cycleRefused: 'That would place a document inside itself',
      relink: 'Relink…',
      usedIn: (n: number) => `Used in ${n} place${n === 1 ? '' : 's'}`,
      neverResolved: 'Not loaded yet',
    },

    /** Export (25.5) — the shared pipeline, not the encoders. */
    export: {
      title: 'Export',
      format: 'Format',
      destination: 'Destination',
      run: 'Export',
      cancel: 'Cancel',
      progress: (pct: number) => `${pct}% done`,
      done: 'Export finished',
      failed: 'Export failed',
      cancelled: 'Export cancelled',
      stubJson: 'Object list (JSON)',
    },

    /** Color and typography (25.5). */
    color: {
      title: 'Color',
      space: 'Color space',
      swatches: 'Swatches',
      addSwatch: 'Add to swatches',
      global: 'Global swatch',
      local: 'Document swatch',
      gradient: 'Gradient',
      interpolation: 'Blend in',
      outOfGamut: 'Outside the gamut of this profile',
    },
    type: {
      title: 'Typography',
      family: 'Font',
      missingFont: (name: string) => `${name} is not installed. Nothing has been substituted`,
      styles: 'Text styles',
      sharedStyle: 'Shared across the suite',
    },

    /** History (25.5). */
    /** Bleed — "pagina al vivo" — the Core's, for every environment that prints (2026-11-21). */
    bleed: {
      title: 'Bleed',
      hint: 'How far the artwork runs past the trim, so a cut that is a fraction off leaves no white edge',
      presets: 'Bleed presets',
      preset: { none: 'None', '3mm': '3 mm', eighthInch: '⅛ in (3.175 mm)', '5mm': '5 mm' },
      custom: 'Custom',
      link: 'Same bleed on every side',
      unlink: 'A bleed of its own on each side',
      allSides: 'Every side',
      sides: ['Top', 'Right', 'Bottom', 'Left'],
      include: 'Include the bleed',
      cropMarks: 'Crop marks',
      trim: 'Trim',
    },
    history: {
      title: 'History',
      undo: 'Undo',
      redo: 'Redo',
      nothingToUndo: 'Nothing to undo',
      nothingToRedo: 'Nothing to redo',
      ownActionsOnly: 'Undo only rolls back your own changes',
      versions: 'Versions',
    },
  },
}

export const creativeIt: typeof creativeEn = {
  creative: {
    mode: {
      trace: 'Trace',
      forge: 'Forge',
      folio: 'Folio',
      flux: 'Flux',
      stubGeo: 'Verifica del Core (forme)',
      stubTime: 'Verifica del Core (tempo)',
    },
    modeDomain: {
      trace: 'Vettoriale e illustrazione',
      forge: 'Immagine e pittura',
      folio: 'Impaginazione ed editoria',
      flux: 'Video e motion',
      stubGeo: "Un ambiente stub su cui viene verificato il Creative Core",
      stubTime: 'Un ambiente stub basato sul tempo su cui viene verificato il Creative Core',
    },

    tool: {
      select: 'Selezione',
      hand: 'Mano',
      zoom: 'Zoom',
      eyedropper: 'Contagocce',
      text: 'Testo',
      transform: 'Trasforma',
      align: 'Allinea',
      color: 'Colore',
      assets: 'Risorse',
      history: 'Cronologia',
      comments: 'Commenti',
      export: 'Esporta',
    },
    toolHint: {
      select: 'Clic per selezionare, trascina per il rettangolo, Maiusc per aggiungere',
      hand: 'Trascina per spostare la vista. Tieni premuto Spazio per la Mano da qualsiasi strumento',
      zoom: 'Clic per ingrandire, Alt+clic per ridurre, trascina per un riquadro',
      eyedropper: 'Clic per prelevare un colore, trascina per prelevare in continuo',
      text: 'Clic per inserire testo, trascina per disegnare un riquadro di testo',
      transform:
        'Trascina una maniglia per scalare, Maiusc per vincolare, fuori da un angolo per ruotare',
      align: 'Allinea e distribuisci la selezione',
      color: 'Il colore della selezione e la palette del progetto',
      assets: 'La libreria risorse del progetto',
      history: 'Annulla, ripristina e cronologia versioni',
      comments: 'Commenti ancorati a ciò che è selezionato',
      export: 'Esporta il documento o la selezione',
    },

    panel: {
      layers: 'Livelli',
      properties: 'Proprietà',
      colors: 'Colori',
      swatches: 'Campioni',
      assets: 'Risorse',
      links: 'Collegamenti',
      history: 'Cronologia',
      comments: 'Commenti',
      typography: 'Tipografia',
      align: 'Allinea',
      navigator: 'Progetto',
      catalogue: 'Pannelli',
      addPanel: 'Aggiungi pannello',
      close: 'Chiudi pannello',
      collapse: 'Comprimi pannello',
      expand: 'Espandi pannello',
      float: 'Rendi mobile',
      dock: 'Aggancia',
      group: 'Raggruppa con',
      empty: 'Nessuna selezione',
      core: "Condiviso da tutta la suite",
      modeSpecific: 'Solo in questo ambiente',
      arrange: 'Posizione del pannello',
      dockLeft: 'Aggancia a sinistra',
      dockRight: 'Aggancia a destra',
      dockBottom: 'Aggancia in basso',
      moveGroup: 'Sposta il gruppo di pannelli',
      menu: 'Menu del pannello',
      closeGroup: 'Chiudi il gruppo di schede',
      collapseDock: 'Riduci i pannelli a icone',
      expandDock: 'Espandi i pannelli',
      iconStrip: 'Pannelli, come icone',
      closeFlyout: 'Chiudi il pannello',
      resizeDock: 'Ridimensiona i pannelli',
      resizeGroups: 'Ridimensiona i gruppi di pannelli',
      resizePanel: 'Larghezza del pannello',
      resizePanelHeight: 'Altezza del pannello',
    },

    bar: {
      workspaces: 'Aree di lavoro',
      workspace: 'Workspace',
      entry: (current) => `Workspace: ${current}`,
      panels: 'Pannelli',
      ai: 'Lattice AI',
      export: 'Esporta',
      unsaved: 'Modifiche non salvate a questa area di lavoro',
    },

    workspace: {
      label: 'Area di lavoro',
      // the frames name this workspace in English in the Italian interface too
      essentials: 'Essentials',
      branding: 'Branding',
      illustration: 'Illustrazione',
      typography: 'Tipografia',
      prepress: 'Stampa e prestampa',
      ui: 'UI e icone',
      save: 'Salva area di lavoro…',
      saveAs: 'Salva come nuova area di lavoro',
      rename: 'Rinomina area di lavoro',
      duplicate: 'Duplica area di lavoro',
      remove: 'Elimina area di lavoro',
      reset: 'Ripristina i valori predefiniti',
      dirty: 'Modificata',
      nameLabel: 'Nome dell’area di lavoro',
      perProject: 'I layout sono salvati per ambiente e per progetto',
      saveTitle: 'Salva area di lavoro',
      saveHint: 'I pannelli come sono ora, con un nome tuo — per questo ambiente e questo progetto.',
      nextName: (n) => `Area di lavoro ${n}`,
      nameEmpty: 'Dalle un nome',
      namePreset: 'È il nome di un’area predefinita',
      nameTaken: 'Un’altra area di lavoro salvata ha questo nome',
      replaces: (name) => `Sostituisce l’area di lavoro salvata “${name}”`,
      saveButton: 'Salva',
      replace: 'Sostituisci',
      cancel: 'Annulla',
      manage: 'Gestisci aree di lavoro…',
      manageTitle: 'Gestisci aree di lavoro',
      savedList: 'Aree di lavoro salvate',
      noneSaved: 'Nessuna area di lavoro salvata: disponi i pannelli, poi Salva area di lavoro…',
      presets: 'Predefinite',
      presetsFixed: 'Le predefinite non si rinominano né si eliminano; Ripristina le riporta com’erano.',
      renameField: (name) => `Nome di “${name}”`,
      removeOne: (name) => `Elimina “${name}”`,
      confirmRemove: (name) => `Eliminare l’area di lavoro “${name}”?`,
      confirmRemoveBody: 'Se ne va solo la disposizione dei pannelli; nei documenti non cambia niente.',
      close: 'Chiudi',
      announceSaved: (name) => `Area di lavoro “${name}” salvata`,
      switcher: (name) => `Area di lavoro: ${name}`,
    },

    navigator: {
      search: 'Cerca nel progetto',
      open: (name: string) => `Apri ${name}`,
      place: (name: string) => `Colloca ${name} nel disegno`,
      placeShort: 'Colloca',
      empty: 'Ancora niente in questo progetto',
      noMatch: 'Niente nel progetto corrisponde',
      expand: (name: string) => `Espandi ${name}`,
      collapse: (name: string) => `Comprimi ${name}`,
      dragHint: 'Trascina un’immagine sull’area di disegno per collocarla, collegata',
    },

    workMode: {
      label: 'Modalità di lavoro',
      edit: 'Modifica',
      review: 'Revisione',
      present: 'Presenta',
      editHint: 'Authoring completo. Tutti gli strumenti disponibili',
      reviewHint: 'Leggi e commenta. La modifica è disattivata per scelta, non per permessi',
      presentHint: "Mostra il lavoro. L'interfaccia si ritira e nulla può cambiare",
      readOnlyByIntent:
        'Modalità revisione: la modifica è disattivata. Un clic torna a Modifica',
      readOnlyByRole:
        'Hai accesso in sola lettura a questo progetto, quindi Modifica non è disponibile',
      blocked: 'Non disponibile in questa modalità di lavoro',
      changed: (mode: string) => `Modalità di lavoro: ${mode}`,
    },

    status: {
      label: 'Stato del documento',
      zoom: 'Zoom',
      zoomIn: 'Ingrandisci',
      zoomOut: 'Riduci',
      colorMode: 'Modo colore',
      health: 'Stato di salute del documento',
      healthOk: 'Nessun problema',
      healthWarnings: (n: number) => `${n} avviso${n === 1 ? '' : 'i'}`,
      healthErrors: (n: number) => `${n} error${n === 1 ? 'e' : 'i'}`,
      cursor: 'Puntatore e selezione',
      persistence: 'Salvataggio',
      saved: (version: number) => `Salvato · v${version}`,
      unsaved: 'Esempio · nulla viene salvato',
      saving: 'Salvataggio…',
      saveFailed: 'Non salvato',
      saveFailedHint:
        "L'ultima modifica non è stata scritta. È ancora su questo dispositivo",
      offline: 'Offline',
      offlineHint:
        'Le modifiche sono in coda su questo dispositivo e verranno sincronizzate al ritorno',
      realtimeDown: 'Tempo reale non disponibile',
      realtimeDownHint:
        'Stai lavorando da solo. Gli altri non vedranno le modifiche finché non torna',
      quota: 'Spazio esaurito',
      quotaHint: 'Non c’è più spazio per questo documento su questo dispositivo',
      memory: 'Memoria',
      memoryLow: 'Memoria scarsa',
      memoryLowHint:
        'Questa scheda sta esaurendo la memoria: ciò che si può ridisegnare è stato rilasciato, la tela è disegnata a una risoluzione più bassa e si tengono solo gli ultimi passi da annullare. Chiudi altre schede, oppure salva e ricarica',
      memoryExport: 'La memoria è scarsa: esporta quando se ne sarà liberata un po’ — chiudi altre schede, oppure salva e ricarica',
      timecode: 'Timecode',
      frameRate: 'Frame rate',
      hide: 'Nascondi la barra di stato',
      show: 'Mostra la barra di stato',
    },

    shell: {
      canvas: 'Area di disegno',
      toolRail: 'Strumenti',
      toolGroup: (name: string) => `${name} e gli strumenti del suo gruppo`,
      toolGroupHint: 'Tieni premuto, fai clic destro o premi → per gli altri strumenti del gruppo; Alt+clic li scorre uno a uno.',
      menu: 'Menu dell’area di lavoro',
      contextBar: 'Opzioni dello strumento',
      inspector: 'Proprietà',
      panelsHidden: 'Pannelli nascosti. Premi Tab per mostrarli',
      togglePanels: 'Mostra o nascondi tutti i pannelli',
      fit: 'Adatta alla finestra',
      zoomToSelection: 'Zoom sulla selezione',
      zoomIn: 'Ingrandisci',
      zoomOut: 'Riduci',
      resetView: 'Reimposta la vista',
      tooNarrow: 'Gli ambienti creativi richiedono una finestra larga almeno 768px',
      noRenderer:
        'Questo browser non può eseguire un ambiente creativo: non ha né WebGL2 né WebGPU',
      workbenchFailed:
        'L’ambiente non si è caricato. Ricarica la pagina: il documento è salvato su questo dispositivo',
      plannedPhase: (name: string, domain: string, phase: number) =>
        `${name} — ${domain}. Verrà costruito nella fase ${phase}; dietro questa scheda non c’è ancora nulla`,
      noEngine: (name: string) =>
        `${name} non ha ancora un motore. Questa è la shell del Creative Core in cui girerà`,
      shortcutsTitle: 'Scorciatoie creative',
      shortcutsSearch: 'Cerca tra le scorciatoie',
      shortcutsEmpty: 'Nessuna scorciatoia corrisponde',
    },

    paste: {
      refused: 'Niente di ciò che offre questa copia può essere incollato qui',
    },

    link: {
      title: 'Collegamenti',
      status: 'Stato del collegamento',
      current: 'Aggiornato',
      stale: 'Modificato alla sorgente',
      missing: 'Sorgente mancante',
      forbidden: 'Nessun accesso alla sorgente',
      flattened: 'Appiattito',
      update: 'Aggiorna',
      updateAll: 'Aggiorna tutti',
      editOriginal: 'Modifica originale',
      findUsages: 'Trova utilizzi',
      openInGraph: 'Apri nel grafo',
      cycleRefused: 'Così un documento verrebbe inserito dentro se stesso',
      relink: 'Ricollega…',
      usedIn: (n: number) => `Usato in ${n} pos${n === 1 ? 'to' : 'ti'}`,
      neverResolved: 'Non ancora caricato',
    },

    export: {
      title: 'Esporta',
      format: 'Formato',
      destination: 'Destinazione',
      run: 'Esporta',
      cancel: 'Annulla',
      progress: (pct: number) => `${pct}% completato`,
      done: 'Esportazione completata',
      failed: 'Esportazione non riuscita',
      cancelled: 'Esportazione annullata',
      stubJson: 'Elenco oggetti (JSON)',
    },

    color: {
      title: 'Colore',
      space: 'Spazio colore',
      swatches: 'Campioni',
      addSwatch: 'Aggiungi ai campioni',
      global: 'Campione globale',
      local: 'Campione del documento',
      gradient: 'Sfumatura',
      interpolation: 'Miscela in',
      outOfGamut: 'Fuori dal gamut di questo profilo',
    },
    type: {
      title: 'Tipografia',
      family: 'Carattere',
      missingFont: (name: string) => `${name} non è installato. Non è stato sostituito nulla`,
      styles: 'Stili di testo',
      sharedStyle: 'Condiviso con tutta la suite',
    },

    bleed: {
      title: 'Pagina al vivo',
      hint: 'Quanto la grafica va oltre il rifilo, perché un taglio impreciso non lasci un filo bianco',
      presets: 'Abbondanze predefinite',
      preset: { none: 'Nessuna', '3mm': '3 mm', eighthInch: '⅛ in (3,175 mm)', '5mm': '5 mm' },
      custom: 'Personalizzata',
      link: 'Stessa abbondanza su ogni lato',
      unlink: 'Un’abbondanza diversa per ogni lato',
      allSides: 'Tutti i lati',
      sides: ['Sopra', 'Destra', 'Sotto', 'Sinistra'],
      include: 'Includi l’abbondanza',
      cropMarks: 'Segni di taglio',
      trim: 'Rifilo',
    },
    history: {
      title: 'Cronologia',
      undo: 'Annulla',
      redo: 'Ripristina',
      nothingToUndo: 'Niente da annullare',
      nothingToRedo: 'Niente da ripristinare',
      ownActionsOnly: 'Annulla ripristina solo le tue modifiche',
      versions: 'Versioni',
    },
  },
}
