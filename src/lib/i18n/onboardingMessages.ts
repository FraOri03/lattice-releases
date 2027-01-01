/**
 * Phase 23 — the strings of the portal, sign-in, first run and the tour.
 *
 * Its own module rather than nine more groups inside `messages.ts`, for one
 * reason 23.9 makes non-negotiable: **the portal is the largest body of prose
 * in the product**, and prose that lives beside the component that renders it
 * is prose that gets edited in English and translated never. Everything here
 * is spread into both catalogues, so `it` is type-checked against `en` exactly
 * as the rest of the app is — a missing Italian key is a compile error, not a
 * paragraph that quietly reverts to English on an Italian screen.
 *
 * Two rules the copy in this file follows, and the tests enforce:
 *
 *  - **Every capability sentence is traceable.** What the portal and the tour
 *    say Lattice does is registered in `lib/onboarding/portalClaims`, and each
 *    claim names the document that carries its evidence.
 *  - **Italian runs 15–25 % longer than English.** The layouts are built
 *    against the Italian string rather than adapted to it afterwards, so
 *    nothing here is written to a width.
 */

export const onboardingEn = {
  /**
   * The public entry surface (23.1) — the first thing a visitor with no
   * account sees, and the only surface in the product written for somebody
   * who does not yet know what Lattice is.
   */
  portal: {
    skipToContent: 'Skip to the content',
    signIn: 'Sign in',
    signInAria: 'Go to the sign-in options',
    tryIt: 'Open Lattice',
    tryItAria: 'Open Lattice without an account, on this device only',
    openShort: 'Open Lattice',
    openNavAria: 'Open Lattice from the top bar, without an account',
    openFinalAria: 'Open Lattice from the bottom of the page, without an account',
    signInCardAria: 'Sign in and make an account',
    language: 'Language',

    nav: {
      label: 'Sections of this page',
      surfaces: 'Tools',
      ai: 'AI',
      concept: 'How it works',
      localFirst: 'Your work',
      status: 'Status',
      source: 'Open source',
    },
    alphaBadge: 'Alpha',
    alphaTitle: 'Lattice is alpha software.',
    alphaBody: 'Some parts break, and there is no version for a phone yet.',
    alphaLimits: 'What is missing',

    heroTitle: 'From moodboard to handoff, in\u00a0one project',
    heroLead: 'Lattice is a free, open source creative workspace: boards, briefs, pitch decks, images, layouts and vector drawings live together and point at each other.',
    heroFoot: 'No account needed. It opens in your browser.',

    surfacesTitle: 'Eleven tools, one project',
    surfacesPick: 'Choose a tool',
    surfaceLimitLabel: 'What it does not do yet',
    pauseTour: 'Pause the tour',
    playTour: 'Resume the tour',
    surfacesShots: 'Real screenshots of Lattice, filled with an invented demo project.',
    surfaces: {
      board: {
        name: 'Board',
        tag: 'Put everything on the table',
        shot: 'Lattice board: posters, a brief, a sponsor deck and a budget laid out as cards on an infinite canvas',
        body: 'An infinite canvas for references, drafts and files. A card points at the real thing, so it is never an old copy.',
        limit: 'Two gestures still need a pointer — resizing a card, and dropping one into a section. Adding, moving, opening and linking are all on the keyboard.',
      },
      doc: {
        name: 'Doc',
        tag: 'Write the brief next to the work',
        shot: 'Lattice document editor: a creative brief with headings, a checklist of deliverables and links to other notes',
        body: 'Headings, lists, tables, images and export. Link one thing to another from inside a sentence.',
        limit: 'Comments attach to the document, not to an exact range of text.',
      },
      present: {
        name: 'Pitch',
        tag: 'Pitch without leaving',
        shot: 'Lattice presentation editor: a four-slide sponsor deck with slide list, stage, animation steps and speaker notes',
        body: 'Slides that move: entrances, emphasis and transitions on a timeline, with charts, speaker notes and a presenter view. Out as HTML, PDF or PPTX.',
        limit: 'PDF and PPTX show each slide standing still, and an imported PowerPoint deck keeps only its text and pictures.',
      },
      sheet: {
        name: 'Calc',
        tag: 'Keep the budget in sight',
        shot: 'Lattice spreadsheet: a production budget with quantities, unit prices and a calculated total',
        body: (functions: number) =>
          `A real formula grid: A1 references, ranges, absolute addresses and ${functions} functions, with a cycle guard.`,
        limit: 'It is not Excel, and when two people change the same cell at once, one of the two is kept.',
      },
      trace: {
        name: 'Trace',
        tag: 'Draw in vectors',
        shot: 'Trace, the vector editor in Lattice: a mountain illustration selected on an artboard, with layer, colour and symbol panels',
        body: 'Pen and Bézier editing, booleans, gradients, masks, symbols and artboards. SVG and PDF in; PDF, SVG, PNG, JPEG and WebP out.',
        limit: 'A beta. It needs WebGL2 and a window at least 768px wide, a 50,000-path drawing takes three to five seconds to open, and it has not been tried with a screen reader or a live realtime backend.',
      },
      forge: {
        name: 'Forge',
        tag: 'Retouch and paint on layers',
        shot: 'Forge, the image editor in Lattice: a festival poster built from four layers with blend modes and a clone stamp',
        body: 'Layers, masks, selections, brushes, retouching, adjustments and filters, on the GPU. Opens JPEG, PNG, TIFF and PSD; exports PNG, TIFF and PDF. Its Photo studio plans a shoot from above, with cameras, lights and people to scale.',
        limit: 'It does not save PSD, painting needs a pointer, two people painting the same spot at once keep one of the two, very large pictures make some operations freeze the page, and a Photo studio scene stays in this browser.',
      },
      folio: {
        name: 'Folio',
        tag: 'Lay out the programme',
        shot: 'Folio, the page layout editor in Lattice: a magazine spread with a poster, columns of threaded text and two images',
        body: 'Pages, spreads, masters and grids, with threaded text, styles, tables, footnotes and linked images. Out as PDF, for reading or as PDF/X for print.',
        limit: 'Its print PDFs pass its own checks and nobody else’s yet, no real book has been laid out in it, and it has not been tried with a screen reader.',
      },
      code: {
        name: 'Code',
        tag: 'The event site, next to the rest',
        shot: 'Lattice code editor: a TypeScript countdown for the event site, with syntax highlighting',
        body: 'The editor from VS Code, with syntax highlighting and two-way GitHub sync for text files.',
        limit: 'There is no Run button and no terminal. Lattice edits code; it does not execute it.',
      },
      graph: {
        name: 'Graph',
        tag: 'See how it all connects',
        shot: 'Lattice project graph in 3D: notes, posters, a brief, a budget and a deck as one body made of connected cells',
        body: 'Every item in the project and every link between them: a flat map, or an organism, a galaxy and a timeline to turn around in 3D.',
        limit: 'It draws links and references. Comment, version and author connections are not filled in yet.',
      },
      flux: {
        name: 'Flux',
        tag: 'Cut the teaser',
        shot: 'Flux, the video editor in Lattice: a festival teaser on a timeline, with its clips, a title and the picture above',
        body: 'Cutting on tracks, motion with keyframes and curves, transitions, effects, titles, captions and a sound mix. Out as MP4 or WebM.',
        limit: 'It has no multicam, stabilisation or HDR, a film stays on the device it was imported on, and it has not been tried with a screen reader.',
      },
      ai: {
        name: 'AI',
        tag: 'Ask from where you are',
        shot: 'The AI panel open beside a Lattice board, with its actions for pictures and text',
        body: 'Make a picture from a sentence, vary it, retouch it, enlarge it; summarise, rewrite or translate a text. The result stays in the project, marked as made with AI.',
        limit: 'It needs an engine: a ComfyUI on your computer, a key of yours, or a deployment that hosts one. Nobody checks what a model produces.',
      },
    },

    ai: {
      title: 'AI that works inside the project',
      lead: 'Make a picture from a sentence, vary it, retouch it, enlarge it. Summarise, rewrite or translate a text. A generated picture is saved as a file of the project, marked as made with AI.',
      points: [
        { title: 'On your computer', body: 'Connect your own ComfyUI. Pictures are made on your graphics card, with no bill, and its workflows open in an editor inside Lattice.' },
        { title: 'With your keys', body: 'Google, OpenAI, Anthropic or RunPod: you pay them directly. Where a cost can be estimated, you see it before you start.' },
        { title: 'From your assistant', body: 'Over MCP, an AI client can read your presentations, make new ones and edit them, with a token you can revoke.' },
      ],
      limit: 'Nothing here runs out of the box: it takes a ComfyUI on your computer, a key of yours, or a deployment that hosts the AI. Hosted pictures have not been tried on a real graphics card yet, and nobody checks what a model produces.',
      workflowShot: 'The ComfyUI editor in Lattice: a text-to-image workflow as connected nodes, with the sampler’s settings beside it',
      workflowCaption: 'A text-to-image workflow, open in Lattice',
      panelShot: 'The AI panel in Lattice: each action with its estimated cost and what it still needs',
      panelCaption: 'Every action, what it may cost and what it needs',
    },
    entity: {
      title: 'Rename it once, it changes everywhere',
      lead: 'A card on a board is not a copy of a document: it is the document. Type a new title and watch.',
      inputLabel: 'Document title',
      initial: 'Creative brief',
      fallback: 'Untitled',
      sidebar: 'In the sidebar',
      board: 'On the board',
      doc: 'In the editor',
      graph: 'In the graph',
    },
    localFirstTitle: 'Your work stays yours',
    localFirstBody: 'Your vault lives in this browser, on this device. Google Drive is a backup you can switch on, not somewhere the work has to go.',
    localFirstPoints: [
      {
        title: 'Opens immediately',
        body: 'Nothing is fetched from a server before you can read or type.',
      },
      {
        title: 'Works offline',
        body: 'The network is never required for the work you already have.',
      },
      {
        title: 'You can take it out',
        body: 'A project exports to one readable file. That copy is yours.',
      },
    ],
    localFirstCaveat: 'In a browser tab, “on this device” means that browser’s storage; in the program, storage of its own. Neither is a folder in your file manager, and by themselves they do not see each other’s work. Save a project as an .ocs file to keep it where you like, or to take it from one to the other.',
    program: {
      windows: 'Download for Windows',
      mac: 'Download for macOS',
      title: 'Lattice for Windows and macOS',
      lead: 'The same tools in a program of their own.',
      points: [
        { title: 'It needs no network', body: 'Every tool comes with the download. On a train or on a plane, all of them open.' },
        { title: 'It keeps up by itself', body: 'When a new version is out it asks before installing it. You can also have it done when you close.' },
        { title: 'It shows how your computer is doing', body: 'Processor and memory, live, while you work. On Windows the graphics card too. The readings never leave it.' },
      ],
      needs: 'Windows 11, 64-bit, or macOS 14 and later. No administrator needed. Your system may ask you to confirm the first time.',
      limit: 'Hosted AI, live collaboration and calls need an account. Your profile comes with you when you sign in; projects do through Google Drive, once it is connected on the site, or with Export and Import. Converting some videos still needs the network.',
    },
    privacyQuestion: 'What leaves this device?',
    privacyAnswer: 'Nothing you did not send',
    privacyNos: [
      {
        title: 'No analytics',
        body: 'No usage telemetry, nothing reported anywhere.',
      },
      {
        title: 'No advertising',
        body: 'No advertising identifiers and no advertising system.',
      },
      {
        title: 'No third-party scripts',
        body: 'This page loads no external script and no external font.',
      },
    ],
    privacyBody: 'If you connect Google Drive, Google’s sign-in script is loaded and Lattice asks for the narrowest scope there is: it sees only the files it created itself, in a folder you can open.',

    collabTitle: 'Solo or together, on the same table',
    collabBody: 'Realtime editing, comments, version history, roles and audio or video calls, inside the project.',
    collabNeeds: 'These need an account and a configured backend. Without one, Lattice is a complete workspace for one person.',
    collabDetails: 'If you host it yourself',
    collabVarsLead: 'Realtime needs these set on the deployment:',
    collabVars: {
      client: 'Google sign-in, and Drive when you connect it',
      backend: 'The service realtime editing talks to',
      livekit: 'Audio and video calls inside a project',
    },
    peers: [
      'Maria',
      'Luca',
      'Sofia',
    ],

    statusTitle: 'Where we are, plainly',
    honestTitle: 'What it does not do',
    honestItems: [
      'It is an alpha. Treat it as experimental.',
      'No version for a phone: the shell adapts, the editors do not.',
      'Two board gestures have no keyboard route: resizing a card, and dropping one into a section.',
      'Deleting is undoable for 30 days and then it is not: the purge runs when the app opens and takes whatever has expired.',
      'The program does not see what a browser holds.',
    ],
    honestMore: 'The full list is in the repository',
    statusAll: 'Everything that works, feature by feature',
    statusShipped: 'Working today',
    statusNeedsBackend: 'Built, needs a backend',
    limitsTitle: 'Still alpha',

    priceTitle: 'What it costs',
    priceAnswer: 'Nothing',
    priceBody: 'Lattice is not sold and nothing waits behind a payment. A deployment that offers hosted AI pays its own GPU and model bills and may cap what each account spends.',
    sourceTitle: 'Open source',
    sourceBody: 'The code of the newest version is public, tool by tool, with the list of what is missing.',
    sourceCta: 'Open the repository',
    finalTitle: 'Your next project fits in here',
    finalLead: 'No account, no install. If you sign in later, the work comes with you.',
    docsTitle: 'Documentation',
    docsFeatures: 'What is built',
    docsLimits: 'What is missing',
    docsRepo: 'Source code',
    footerTag: 'Local-first and open source',
    footerVersion: (version: string, stage: string) => `v${version} · ${stage}`,
    claimLabels: {
      'one-project-eleven-tools': 'One project, eleven tools',
      'entities-are-referenced-not-copied': 'Entities are referenced, never copied',
      'local-first-vault': 'A vault on this device',
      'works-offline': 'Once opened, works with the network off',
      'rich-document-editor': 'Rich document editor',
      wikilinks: 'Wikilinks between entities',
      'board-canvas': 'Infinite board canvas',
      'board-keyboard-operable': 'The board, on the keyboard',
      'spreadsheet-formulas': 'Spreadsheet formulas',
      'code-monaco': 'Code editing in Monaco',
      'presentation-editor': 'Slide editor with motion on a timeline',
      'graph-view': 'A graph of the whole project',
      'photo-studio': 'A set planner for photo and film',
      'trace-vector-editor': 'Vector drawing in Trace',
      'no-analytics': 'No analytics, no tracking',
      'free-today': 'Free, with nothing behind a payment',
      'drive-file-scope': 'Drive backup, at the narrowest scope',
      'realtime-collaboration': 'Realtime multiplayer editing',
      'deployment-storage': 'Files kept on the deployment, within quotas',
      'server-enforced-roles': 'Roles the server enforces',
      'comments-and-versions': 'Comments and version history',
      'project-calls': 'Audio and video calls',
      'ai-actions': 'AI for pictures and text, on your engine or your keys',
      'comfyui-editor': 'An editor for ComfyUI workflows',
      'mcp-server': 'An MCP server for AI clients',
      'github-sync': 'Two-way GitHub sync',
      'alpha-status': 'No release has been cut',
      'no-mobile': 'No version for a phone',
      'board-resize-and-sections-need-a-pointer': 'Two board gestures need a pointer',
      'purge-after-30-days': 'Deleting is undoable for 30 days',
      'no-run-no-terminal': 'No Run button and no terminal',
      'sheet-not-excel': 'The spreadsheet is not Excel',
      'graph-edges-partial': 'Some graph edges are not populated',
      'comments-not-anchored': 'Comments are not anchored to a text range',
      'presentation-static-exports': 'Slide motion stops at PDF and PPTX',
      'windows-program': 'A Windows program with every tool inside, no network needed',
      'windows-program-alone': 'The Windows program does not see what a browser holds',
      'photo-scene-local-only': 'A photo scene does not sync anywhere',
      'trace-beta': 'Trace is a beta',
      'ai-unproven': 'Hosted AI is unproven, and its output unchecked',
      'forge-raster-editor': 'Image editing in Forge',
      'folio-layout': 'Page layout in Folio',
      'flux-video-editor': 'Video editing in Flux',
    } as Record<string, string>,
  },

  /**
   * The sign-in surface (23.2) — only sign-in, now that the portal carries
   * the explanation, and the one place the identity/storage distinction is
   * made where the decision is taken rather than in a document.
   */
  signIn: {
    backToPortal: 'What is Lattice?',
    title: 'Sign in to Lattice',
    lead: 'Three ways in. Each gets you something different, and this says which before you pick.',
    routesLabel: 'Ways to sign in',

    googleTitle: 'Continue with Google',
    googleGets: 'An account that works on any device. No access to your Drive is requested here.',
    googleWorking: 'Signing in…',

    mockTitle: 'Create a local account',
    mockGets:
      'This build has no Google client id, so the account exists in this browser only. Nothing syncs, and nothing pretends to.',
    mockWorking: 'Creating…',

    emailTitle: 'Get a code by e-mail',
    emailGets: 'An account, with no Google and no storage connection. Sync stays available later.',
    emailOpen: 'Use an e-mail code',
    emailAddress: 'E-mail address',
    emailCode: (digits: number) => `${digits}-digit code`,
    emailSend: 'Send me a code',
    emailVerify: 'Sign in',
    emailWorking: 'Working…',
    emailOther: 'Use a different address',
    emailNotConfigured: 'E-mail sign-in is not configured on this server.',
    emailUnreachable: 'Could not reach the server. Try again.',
    emailBadCode: 'That code is not valid.',
    emailSent: (address: string, digits: number, minutes: number) =>
      `If ${address} can receive mail, a ${digits}-digit code is on its way. It expires in ${minutes} minutes.`,

    guestTitle: 'Continue without an account',
    guestGets: 'The whole workspace, on this device.',
    guestCost:
      'No sync, no realtime collaboration, no invitations — those need an account and a backend.',
    guestSupported: 'This is a supported way to use Lattice, not a trial of it.',

    identityTitle: 'Signing in is not connecting storage',
    identityBody:
      'Google sign-in tells Lattice who you are, and asks for nothing in your Drive. Connecting Drive is a separate step, taken later and explicitly — and since phase 22 it is asked once, not every time the app opens.',
    driveScopeTitle: 'What connecting Drive would mean',
    driveScopeBody:
      'Lattice asks Google for drive.file: it can see and change only the files it created itself, inside a visible /Lattice folder you can open, move or delete. It cannot read the rest of your Drive, and there is no wider scope hiding behind this one.',
    driveLater: 'You can do it later from Settings, or never.',

    invitedTitle: (who: string, project: string) => `${who} invited you to ${project}`,
    invitedLead:
      'Sign in with the address the invitation was sent to and it is accepted for you. Any other address signs you in without it.',
    invitedSomeone: 'Someone',
    invitedProject: 'a project',
  },

  /**
   * Guest → account (23.3). The mechanism has always worked; what did not
   * exist was any sentence telling the person it was about to.
   */
  adoption: {
    carryTitle: 'This work comes with you',
    carryBody: (summary: string) =>
      `Signing in from this browser hands it to the account: ${summary}. Nothing is copied and nothing is uploaded — the same files, owned by you instead of by this browser.`,
    carryNothing:
      'Nothing has been made in this browser yet, so there is nothing to carry across.',
    carryPrivacy:
      'Leaving guest mode does not erase the guest vault. It stays on this machine until “Forget this device” in Settings removes it — worth knowing once, on a computer other people use.',

    adoptedTitle: 'Your guest work is now yours',
    adoptedBody: (summary: string) => `${summary} came across with the sign-in.`,

    refusedTitle: 'The guest work stayed where it was',
    refusedBody:
      'This account already has a vault in this browser, and Lattice will not guess at merging two. Nothing was deleted: the guest work is exactly where you left it.',
    refusedHow:
      'Sign out, choose “Continue without an account”, and it is all there. Exporting a project from there is how it moves between the two.',

    dismiss: 'Got it',
    /** A census, not a total: the sign-in surface says what, by kind. */
    counts: {
      projects: (n: number) => (n === 1 ? '1 project' : `${n} projects`),
      boards: (n: number) => (n === 1 ? '1 board' : `${n} boards`),
      docs: (n: number) => (n === 1 ? '1 document' : `${n} documents`),
      notes: (n: number) => (n === 1 ? '1 note' : `${n} notes`),
      sheets: (n: number) => (n === 1 ? '1 spreadsheet' : `${n} spreadsheets`),
      presentations: (n: number) => (n === 1 ? '1 presentation' : `${n} presentations`),
      code: (n: number) => (n === 1 ? '1 code file' : `${n} code files`),
      assets: (n: number) => (n === 1 ? '1 file' : `${n} files`),
    },
    /** “a, b and c” — joined here so Italian can use its own conjunction. */
    join: (parts: string[]) =>
      parts.length <= 1
        ? (parts[0] ?? '')
        : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`,
  },
}

export const onboardingIt: typeof onboardingEn = {
  portal: {
    skipToContent: 'Vai al contenuto',
    signIn: 'Accedi',
    signInAria: 'Vai alle opzioni di accesso',
    tryIt: 'Apri Lattice',
    tryItAria: 'Apri Lattice senza account, solo su questo dispositivo',
    openShort: 'Apri Lattice',
    openNavAria: 'Apri Lattice dalla barra in alto, senza account',
    openFinalAria: 'Apri Lattice dal fondo della pagina, senza account',
    signInCardAria: 'Accedi e crea un account',
    language: 'Lingua',

    nav: {
      label: 'Sezioni di questa pagina',
      surfaces: 'Strumenti',
      ai: 'AI',
      concept: 'Come funziona',
      localFirst: 'Il tuo lavoro',
      status: 'A che punto è',
      source: 'Open source',
    },
    alphaBadge: 'Alpha',
    alphaTitle: 'Lattice è software alpha.',
    alphaBody: 'Alcune parti si rompono e non c’è ancora una versione per telefono.',
    alphaLimits: 'Cosa manca',

    heroTitle: 'Dal moodboard alla consegna, in\u00a0un solo progetto',
    heroLead: 'Lattice è uno spazio di lavoro creativo, gratuito e open source: board, brief, presentazioni, immagini, impaginati e disegni vettoriali stanno insieme e si richiamano a vicenda.',
    heroFoot: 'Non serve un account. Si apre nel browser.',

    surfacesTitle: 'Undici strumenti, un solo progetto',
    surfacesPick: 'Scegli uno strumento',
    surfaceLimitLabel: 'Cosa non fa ancora',
    pauseTour: 'Ferma lo scorrimento',
    playTour: 'Riprendi lo scorrimento',
    surfacesShots: 'Schermate vere di Lattice, riempite con un progetto dimostrativo inventato.',
    surfaces: {
      board: {
        name: 'Board',
        tag: 'Metti tutto sul tavolo',
        shot: 'La board di Lattice: poster, brief, presentazione per gli sponsor e budget disposti come card su una tela infinita',
        body: 'Una tela infinita per riferimenti, bozze e file. Ogni card punta all’originale, quindi non è mai una copia vecchia.',
        limit: 'Due gesti richiedono ancora un puntatore: ridimensionare una card e trascinarne una dentro una sezione. Aggiungere, spostare, aprire e collegare si fanno tutti da tastiera.',
      },
      doc: {
        name: 'Doc',
        tag: 'Scrivi il brief accanto al lavoro',
        shot: 'L’editor di documenti di Lattice: un brief creativo con titoli, elenco delle consegne e collegamenti ad altre note',
        body: 'Titoli, elenchi, tabelle, immagini ed esportazione. Colleghi una cosa all’altra da dentro una frase.',
        limit: 'I commenti si attaccano al documento, non a un punto preciso del testo.',
      },
      present: {
        name: 'Pitch',
        tag: 'Presenta senza cambiare app',
        shot: 'L’editor di presentazioni di Lattice: quattro slide per gli sponsor, con elenco delle slide, area di lavoro, passi dell’animazione e note del relatore',
        body: 'Slide in movimento: entrate, enfasi e transizioni su una timeline, con grafici, note e vista relatore. Esporti in HTML, PDF o PPTX.',
        limit: 'In PDF e PPTX ogni slide è ferma, e una presentazione PowerPoint importata conserva solo testi e immagini.',
      },
      sheet: {
        name: 'Calc',
        tag: 'Tieni d’occhio il budget',
        shot: 'Il foglio di calcolo di Lattice: un budget di produzione con quantità, prezzi unitari e totale calcolato',
        body: (functions: number) =>
          `Una vera griglia di formule: riferimenti A1, intervalli, indirizzi assoluti e ${functions} funzioni, con controllo dei cicli.`,
        limit: 'Non è Excel, e se due persone cambiano la stessa cella insieme ne resta una sola.',
      },
      trace: {
        name: 'Trace',
        tag: 'Disegna in vettoriale',
        shot: 'Trace, l’editor vettoriale di Lattice: l’illustrazione di una montagna su una tavola, con i pannelli di livelli, colori e simboli',
        body: 'Penna e curve di Bézier, booleane, sfumature, maschere, simboli e tavole. Importi SVG e PDF; esporti PDF, SVG, PNG, JPEG e WebP.',
        limit: 'È una beta. Richiede WebGL2 e una finestra larga almeno 768px, un disegno da 50.000 tracciati impiega da tre a cinque secondi ad aprirsi, e non è stato provato con uno screen reader o un backend realtime vero.',
      },
      forge: {
        name: 'Forge',
        tag: 'Ritocca e dipingi a livelli',
        shot: 'Forge, l’editor di immagini di Lattice: il poster di un festival su quattro livelli, con metodi di fusione e timbro clone',
        body: 'Livelli, maschere, selezioni, pennelli, ritocco, regolazioni e filtri, sulla GPU. Apre JPEG, PNG, TIFF e PSD; esporta PNG, TIFF e PDF. Il suo Photo studio progetta un set dall’alto, con camere, luci e persone in scala.',
        limit: 'Non salva in PSD, per dipingere serve un puntatore, se due persone dipingono nello stesso punto insieme ne resta una sola, con immagini molto grandi alcune operazioni bloccano la pagina, e una scena di Photo studio resta in questo browser.',
      },
      folio: {
        name: 'Folio',
        tag: 'Impagina il programma',
        shot: 'Folio, l’impaginazione di Lattice: una doppia pagina con un poster, colonne di testo concatenato e due immagini',
        body: 'Pagine, doppie pagine, pagine mastro e griglie, con testo concatenato, stili, tabelle, note a piè di pagina e immagini collegate. Esporti in PDF, da leggere o PDF/X per la stampa.',
        limit: 'I suoi PDF per la stampa passano solo i controlli di Lattice, non ancora quelli di altri, nessun libro vero è stato impaginato qui, e non è stato provato con uno screen reader.',
      },
      code: {
        name: 'Code',
        tag: 'Il sito dell’evento, accanto al resto',
        shot: 'L’editor di codice di Lattice: un conto alla rovescia in TypeScript per il sito dell’evento, con sintassi colorata',
        body: 'L’editor di VS Code, con sintassi colorata e sincronizzazione GitHub nei due sensi per i file di testo.',
        limit: 'Non c’è un pulsante Esegui né un terminale. Lattice modifica il codice, non lo esegue.',
      },
      graph: {
        name: 'Grafo',
        tag: 'Guarda come si collega tutto',
        shot: 'Il grafo del progetto di Lattice in 3D: note, poster, brief, budget e presentazione come un corpo unico di cellule collegate',
        body: 'Ogni elemento del progetto e ogni collegamento: una mappa piana, oppure un organismo, una galassia e una linea del tempo da girare in 3D.',
        limit: 'Disegna collegamenti e riferimenti. Quelli di commenti, versioni e autori non ci sono ancora.',
      },
      flux: {
        name: 'Flux',
        tag: 'Monta il teaser',
        shot: 'Flux, l’editor video di Lattice: il teaser di un festival su una timeline, con le clip, un titolo e l’immagine in alto',
        body: 'Montaggio su tracce, movimento con keyframe e curve, transizioni, effetti, titoli, sottotitoli e mix audio. Esporti in MP4 o WebM.',
        limit: 'Non ha multicamera, stabilizzazione né HDR, un filmato resta sul dispositivo dove è stato importato, e non è stato provato con uno screen reader.',
      },
      ai: {
        name: 'AI',
        tag: 'Chiedi da dove sei',
        shot: 'Il pannello AI aperto accanto a una board di Lattice, con le azioni per immagini e testi',
        body: 'Crea un’immagine da una frase, variala, ritoccala, ingrandiscila; riassumi, riscrivi o traduci un testo. Il risultato resta nel progetto, segnato come fatto con l’AI.',
        limit: 'Serve un motore: un ComfyUI sul tuo computer, una tua chiave o un deployment che ne ospita uno. Nessuno controlla cosa produce un modello.',
      },
    },

    ai: {
      title: 'L’AI lavora dentro il progetto',
      lead: 'Crea un’immagine da una frase, variala, ritoccala, ingrandiscila. Riassumi, riscrivi o traduci un testo. Un’immagine generata resta tra i file del progetto, segnata come fatta con l’AI.',
      points: [
        { title: 'Sul tuo computer', body: 'Colleghi il tuo ComfyUI. Le immagini nascono sulla tua scheda grafica, senza costi, e i suoi workflow si aprono in un editor dentro Lattice.' },
        { title: 'Con le tue chiavi', body: 'Google, OpenAI, Anthropic o RunPod: paghi direttamente loro. Quando il costo si può stimare, lo vedi prima di partire.' },
        { title: 'Dal tuo assistente', body: 'Con MCP un client AI legge le tue presentazioni, ne crea di nuove e le modifica, con un token che puoi revocare.' },
      ],
      limit: 'Niente di tutto questo funziona da subito: serve un ComfyUI sul tuo computer, una tua chiave o un deployment che ospita l’AI. Le immagini generate sul server non sono ancora state provate su una scheda grafica vera, e nessuno controlla cosa produce un modello.',
      workflowShot: 'L’editor ComfyUI di Lattice: un workflow da testo a immagine come nodi collegati, con le impostazioni del campionatore accanto',
      workflowCaption: 'Un workflow da testo a immagine, aperto in Lattice',
      panelShot: 'Il pannello AI di Lattice: ogni azione con il costo stimato e cosa le serve',
      panelCaption: 'Ogni azione, quanto può costare e cosa le serve',
    },
    entity: {
      title: 'Cambi il nome una volta, cambia ovunque',
      lead: 'Una card sulla board non è la copia di un documento: è il documento. Scrivi un titolo nuovo e guarda.',
      inputLabel: 'Titolo del documento',
      initial: 'Brief creativo',
      fallback: 'Senza titolo',
      sidebar: 'Nella barra laterale',
      board: 'Sulla board',
      doc: 'Nell’editor',
      graph: 'Nel grafo',
    },
    localFirstTitle: 'Il lavoro resta tuo',
    localFirstBody: 'Il tuo vault vive in questo browser, su questo dispositivo. Google Drive è un backup che puoi attivare, non un posto dove il lavoro deve finire.',
    localFirstPoints: [
      {
        title: 'Si apre subito',
        body: 'Non serve scaricare niente da un server prima di leggere o scrivere.',
      },
      {
        title: 'Funziona offline',
        body: 'Per il lavoro che hai già, la rete non serve.',
      },
      {
        title: 'Te lo porti via',
        body: 'Un progetto si esporta in un unico file leggibile. Quella copia è tua.',
      },
    ],
    localFirstCaveat: 'In una scheda del browser, «su questo dispositivo» vuol dire nell’archivio di quel browser; nel programma, in un archivio suo. Nessuno dei due è una cartella del computer, e da soli l’uno non vede il lavoro dell’altro. Salva un progetto come file .ocs per tenerlo dove vuoi, o per portarlo dall’uno all’altro.',
    program: {
      windows: 'Scarica per Windows',
      mac: 'Scarica per macOS',
      title: 'Lattice per Windows e macOS',
      lead: 'Gli stessi strumenti in un programma tutto loro.',
      points: [
        { title: 'Non gli serve la rete', body: 'Ogni strumento arriva con il download. In treno o in aereo si aprono tutti.' },
        { title: 'Si tiene aggiornato', body: 'Quando esce una nuova versione chiede prima di installarla. Puoi anche lasciarglielo fare quando chiudi.' },
        { title: 'Mostra come sta il computer', body: 'Processore e memoria, dal vivo, mentre lavori. Su Windows anche la scheda grafica. Le letture non escono mai da lì.' },
      ],
      needs: 'Windows 11 a 64 bit, oppure macOS 14 o successivo. Senza permessi di amministratore. Il sistema può chiederti conferma la prima volta.',
      limit: 'AI ospitata, collaborazione dal vivo e chiamate vogliono un account. Il profilo arriva quando accedi; i progetti con Google Drive, se lo hai collegato sul sito, oppure con Esporta e Importa. Per convertire alcuni video serve ancora la rete.',
    },
    privacyQuestion: 'Cosa esce da questo dispositivo?',
    privacyAnswer: 'Niente che tu non abbia mandato',
    privacyNos: [
      {
        title: 'Nessun analytics',
        body: 'Nessuna telemetria d’uso, niente inviato a nessuno.',
      },
      {
        title: 'Nessuna pubblicità',
        body: 'Nessun identificatore e nessun sistema pubblicitario.',
      },
      {
        title: 'Nessuno script esterno',
        body: 'Questa pagina non carica script né font esterni.',
      },
    ],
    privacyBody: 'Se colleghi Google Drive viene caricato lo script di accesso di Google, e Lattice chiede il permesso più stretto possibile: vede solo i file creati da lui, in una cartella che puoi aprire.',

    collabTitle: 'Da soli o in squadra, sullo stesso tavolo',
    collabBody: 'Modifica in tempo reale, commenti, cronologia delle versioni, ruoli e chiamate audio o video, dentro il progetto.',
    collabNeeds: 'Servono un account e un backend configurato. Senza, Lattice è uno spazio di lavoro completo per una persona.',
    collabDetails: 'Se lo ospiti tu',
    collabVarsLead: 'Per il tempo reale il deployment deve impostare:',
    collabVars: {
      client: 'Accesso con Google, e Drive quando lo colleghi',
      backend: 'Il servizio con cui parla la modifica in tempo reale',
      livekit: 'Chiamate audio e video dentro un progetto',
    },
    peers: [
      'Maria',
      'Luca',
      'Sofia',
    ],

    statusTitle: 'A che punto siamo, senza giri',
    honestTitle: 'Cosa non fa',
    honestItems: [
      'È un’alpha. Trattalo come sperimentale.',
      'Nessuna versione per telefono: l’interfaccia si adatta, gli editor no.',
      'Due gesti della board non hanno una via da tastiera: ridimensionare una card e trascinarne una dentro una sezione.',
      'Eliminare si annulla per 30 giorni, poi no: la pulizia parte all’apertura e porta via quello che è scaduto.',
      'Il programma non vede quello che tiene un browser.',
    ],
    honestMore: 'L’elenco completo è nel repository',
    statusAll: 'Tutto quello che funziona, voce per voce',
    statusShipped: 'Funziona oggi',
    statusNeedsBackend: 'Pronto, serve un backend',
    limitsTitle: 'Ancora alpha',

    priceTitle: 'Quanto costa',
    priceAnswer: 'Niente',
    priceBody: 'Lattice non è in vendita e niente è dietro un pagamento. Chi lo ospita con l’AI inclusa paga i propri costi di GPU e modelli e può limitare quanto spende ogni account.',
    sourceTitle: 'Open source',
    sourceBody: 'Il codice dell’ultima versione è pubblico, strumento per strumento, con l’elenco di cosa manca.',
    sourceCta: 'Apri il repository',
    finalTitle: 'Il prossimo progetto sta tutto qui',
    finalLead: 'Niente account, niente installazione. Se accedi più avanti, il lavoro ti segue.',
    docsTitle: 'Documentazione',
    docsFeatures: 'Cosa è costruito',
    docsLimits: 'Cosa manca',
    docsRepo: 'Codice sorgente',
    footerTag: 'Local-first e open source',
    footerVersion: (version: string, stage: string) => `v${version} · ${stage}`,
    claimLabels: {
      'one-project-eleven-tools': 'Un progetto, undici strumenti',
      'entities-are-referenced-not-copied': 'Le entità si richiamano, non si copiano',
      'local-first-vault': 'Un vault su questo dispositivo',
      'works-offline': 'Una volta aperto, funziona con la rete spenta',
      'rich-document-editor': 'Editor di documenti ricco',
      wikilinks: 'Wikilink fra entità',
      'board-canvas': 'Tela infinita della board',
      'board-keyboard-operable': 'La board, da tastiera',
      'spreadsheet-formulas': 'Formule del foglio di calcolo',
      'code-monaco': 'Modifica del codice in Monaco',
      'presentation-editor': 'Editor di diapositive con movimento su timeline',
      'graph-view': 'Un grafo dell’intero progetto',
      'photo-studio': 'Un pianificatore di set per foto e video',
      'trace-vector-editor': 'Disegno vettoriale in Trace',
      'no-analytics': 'Nessun analytics, nessun tracciamento',
      'free-today': 'Gratis, senza niente dietro a un pagamento',
      'drive-file-scope': 'Backup su Drive, con l’ambito più stretto',
      'realtime-collaboration': 'Modifica multiutente in tempo reale',
      'deployment-storage': 'File conservati sul deployment, entro le quote',
      'server-enforced-roles': 'Ruoli applicati dal server',
      'comments-and-versions': 'Commenti e cronologia delle versioni',
      'project-calls': 'Chiamate audio e video',
      'ai-actions': 'AI per immagini e testi, sul tuo motore o con le tue chiavi',
      'comfyui-editor': 'Un editor per i workflow di ComfyUI',
      'mcp-server': 'Un server MCP per i client AI',
      'github-sync': 'Sincronizzazione GitHub bidirezionale',
      'alpha-status': 'Non è stata pubblicata nessuna release',
      'no-mobile': 'Nessuna versione per telefono',
      'board-resize-and-sections-need-a-pointer':
        'Due gesti della board richiedono un puntatore',
      'purge-after-30-days': 'Eliminare si annulla per 30 giorni',
      'no-run-no-terminal': 'Nessun pulsante Esegui e nessun terminale',
      'sheet-not-excel': 'Il foglio di calcolo non è Excel',
      'graph-edges-partial': 'Alcuni archi del grafo non sono popolati',
      'comments-not-anchored': 'I commenti non sono ancorati a un intervallo di testo',
      'presentation-static-exports': 'Il movimento delle diapositive non passa in PDF e PPTX',
      'windows-program': 'Un programma per Windows con dentro tutti gli strumenti, senza bisogno della rete',
      'windows-program-alone': 'Il programma per Windows non vede quello che tiene un browser',
      'photo-scene-local-only': 'Una scena Photo non si sincronizza da nessuna parte',
      'trace-beta': 'Trace è una beta',
      'ai-unproven': 'L’AI ospitata non è ancora provata, e nessuno ne controlla i risultati',
      'forge-raster-editor': 'Ritocco immagini in Forge',
      'folio-layout': 'Impaginazione in Folio',
      'flux-video-editor': 'Montaggio video in Flux',
    } as Record<string, string>,
  },

  signIn: {
    backToPortal: 'Cos’è Lattice?',
    title: 'Accedi a Lattice',
    lead: 'Tre modi per entrare. Ognuno ti dà qualcosa di diverso, e qui c’è scritto quale prima che tu scelga.',
    routesLabel: 'Modi per accedere',

    googleTitle: 'Continua con Google',
    googleGets: 'Un account che funziona su qualsiasi dispositivo. Qui non viene chiesto nessun accesso al tuo Drive.',
    googleWorking: 'Accesso in corso…',

    mockTitle: 'Crea un account locale',
    mockGets:
      'Questa build non ha un client id Google, quindi l’account esiste solo in questo browser. Niente si sincronizza, e niente finge di farlo.',
    mockWorking: 'Creazione…',

    emailTitle: 'Ricevi un codice via e-mail',
    emailGets: 'Un account, senza Google e senza collegamento allo spazio di archiviazione. La sincronizzazione resta disponibile in seguito.',
    emailOpen: 'Usa un codice via e-mail',
    emailAddress: 'Indirizzo e-mail',
    emailCode: (digits: number) => `Codice di ${digits} cifre`,
    emailSend: 'Mandami un codice',
    emailVerify: 'Accedi',
    emailWorking: 'Un attimo…',
    emailOther: 'Usa un altro indirizzo',
    emailNotConfigured: 'L’accesso via e-mail non è configurato su questo server.',
    emailUnreachable: 'Non è stato possibile raggiungere il server. Riprova.',
    emailBadCode: 'Quel codice non è valido.',
    emailSent: (address: string, digits: number, minutes: number) =>
      `Se ${address} può ricevere posta, un codice di ${digits} cifre è in arrivo. Scade fra ${minutes} minuti.`,

    guestTitle: 'Continua senza account',
    guestGets: 'Tutto lo spazio di lavoro, su questo dispositivo.',
    guestCost:
      'Niente sincronizzazione, niente collaborazione in tempo reale, niente inviti — servono un account e un backend.',
    guestSupported: 'È un modo supportato di usare Lattice, non una prova.',

    identityTitle: 'Accedere non è collegare lo spazio di archiviazione',
    identityBody:
      'L’accesso con Google dice a Lattice chi sei, e non chiede niente nel tuo Drive. Collegare Drive è un passaggio separato, fatto dopo ed esplicitamente — e dalla fase 22 viene chiesto una volta sola, non a ogni apertura.',
    driveScopeTitle: 'Cosa significherebbe collegare Drive',
    driveScopeBody:
      'Lattice chiede a Google drive.file: può vedere e modificare solo i file che ha creato lui, dentro una cartella /Lattice visibile che puoi aprire, spostare o cancellare. Non può leggere il resto del tuo Drive, e dietro questo non si nasconde nessun ambito più ampio.',
    driveLater: 'Puoi farlo dopo dalle Impostazioni, o mai.',

    invitedTitle: (who: string, project: string) => `${who} ti ha invitato a ${project}`,
    invitedLead:
      'Accedi con l’indirizzo a cui è stato mandato l’invito e viene accettato per te. Qualsiasi altro indirizzo ti fa accedere senza.',
    invitedSomeone: 'Qualcuno',
    invitedProject: 'un progetto',
  },

  adoption: {
    carryTitle: 'Questo lavoro ti segue',
    carryBody: (summary: string) =>
      `Accedere da questo browser lo consegna all’account: ${summary}. Niente viene copiato e niente viene caricato — gli stessi file, di proprietà tua invece che di questo browser.`,
    carryNothing:
      'In questo browser non è ancora stato creato niente, quindi non c’è niente da portare con sé.',
    carryPrivacy:
      'Uscire dalla modalità ospite non cancella il vault ospite. Resta su questa macchina finché “Dimentica questo dispositivo” nelle Impostazioni non lo rimuove — vale la pena saperlo una volta, su un computer usato anche da altri.',

    adoptedTitle: 'Il lavoro fatto da ospite ora è tuo',
    adoptedBody: (summary: string) => `${summary}: tutto arrivato con l’accesso.`,

    refusedTitle: 'Il lavoro da ospite è rimasto dov’era',
    refusedBody:
      'Questo account ha già un vault in questo browser, e Lattice non tira a indovinare su come unirne due. Non è stato cancellato niente: il lavoro da ospite è esattamente dove l’hai lasciato.',
    refusedHow:
      'Esci, scegli “Continua senza account”, ed è tutto lì. Esportare un progetto da lì è il modo in cui si sposta fra i due.',

    dismiss: 'Ho capito',
    counts: {
      projects: (n: number) => (n === 1 ? '1 progetto' : `${n} progetti`),
      boards: (n: number) => (n === 1 ? '1 board' : `${n} board`),
      docs: (n: number) => (n === 1 ? '1 documento' : `${n} documenti`),
      notes: (n: number) => (n === 1 ? '1 nota' : `${n} note`),
      sheets: (n: number) => (n === 1 ? '1 foglio di calcolo' : `${n} fogli di calcolo`),
      presentations: (n: number) => (n === 1 ? '1 presentazione' : `${n} presentazioni`),
      code: (n: number) => (n === 1 ? '1 file di codice' : `${n} file di codice`),
      assets: (n: number) => (n === 1 ? '1 file' : `${n} file`),
    },
    join: (parts: string[]) =>
      parts.length <= 1
        ? (parts[0] ?? '')
        : `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`,
  },
}

