import { onCatalog } from '@/lib/i18n'
import { catalogueExtension, extendCreativeCatalogue } from '../tools/terminology'
import { BOARD_WORDS } from './construction/boardWords'
import type { ConstructionWords } from './construction/drawing'
import type { Strength } from './construction/rebuild'
import type { PartState, ReviewPart } from './construction/review'
import type { Kept } from './geometrizer/types'

/**
 * The words of Construction (26.17) — the panel that recognises an
 * artwork's geometry, and the board it draws.
 *
 * The panel is the Core's, so its words are too, registered as the
 * `construction` namespace of the creative catalogue from the chunk that
 * draws it — the paint panels' arrangement (`paintMessages.ts`). The board's
 * words — its sublayers, its labels — are here as well: a board is written in
 * the reader's language, as a new document's first layer is named in it.
 * Numbers in x units (`2x`, `27 1/2x`) and ratios (`1 : φ`) are notation.
 */

export const constructionEn = {
  panel: 'Construction',
  intro: 'Finds the geometry the selected artwork is built with and draws it over it. The artwork does not change.',
  profile: 'Profile',
  custom: 'changed by hand',
  presets: { logo: 'Logo', icon: 'Icon', letterform: 'Letter', illustration: 'Illustration' },
  detail: { label: 'Detail', minimal: 'Essential', balanced: 'Balanced', detailed: 'Full' },
  shapes: {
    title: 'Shapes to identify',
    groups: { geometry: 'Geometry', measures: 'Measures', references: 'References' },
    axes: 'Vertical and horizontal axes',
    diagonals: 'Diagonals',
    circles: 'Circles and circular arcs',
    ellipses: 'Ellipses and elliptical arcs, rotated ones included',
    tangents: 'Tangent points',
    intersections: 'Key intersections',
    bbox: 'Bounding box and centre axes',
    modularGrid: 'External x rulers (1x = one square)',
    spacingRuler: 'Local width and spacing labels (x)',
    proportions: 'Ratio labels (1 : 1, 1 : 2 …)',
    handles: 'Bézier handles',
    live: 'The drawing follows these choices. The number says how many there are.',
    stale: 'The artwork changed after this was drawn: draw it again.',
  },
  analyze: 'Draw the construction',
  clear: (n: number): string => (n === 1 ? 'Remove the construction' : `Remove all (${n})`),
  openGeometrize: 'Geometrize…',
  strength: { conservative: 'Conservative', balanced: 'Balanced', geometric: 'Geometric' },
  geometrize: {
    panel: 'Geometrize',
    intro: 'Rebuilds the selected artwork from exact lines and arcs, on a copy. The original stays as it is.',
    grid: {
      label: 'Grid',
      auto: 'Automatic',
      found: 'The module the artwork is built with: the one that measures the most of it.',
      laid: 'This many squares over its larger side.',
    },
    radii: { label: 'Radii', module: 'Modules', golden: 'Golden ratio', hint: 'Each radius is the largest one divided by φ, once or more.' },
    strength: { label: 'Correction', hint: 'How far an outline may move to keep a rule.' },
    symmetry: 'Make symmetry exact',
    keep: 'Keep the earlier copies',
    run: 'Geometrize',
    clear: (n: number): string => (n === 1 ? 'Remove the copy' : `Remove the ${n} copies`),
    openConstruction: 'Choose what to show…',
  },
  review: {
    hint: 'The lines and arcs the copy will be made of. Free a part, or type its radius or angle: the rest is solved again around it.',
    start: 'Review the parts first',
    parts: 'Lines and arcs',
    none: 'There is nothing to review: the artwork stays as it is.',
    names: { line: (n: number) => `Line ${n}`, arc: (n: number) => `Arc ${n}`, circle: (n: number) => `Circle ${n}`, ellipse: (n: number) => `Ellipse ${n}` },
    states: { ruled: 'on rules', free: 'no rule found', released: 'free', decided: 'decided' },
    kept: { tangent: 'tangent', symmetric: 'symmetric', angle: 'angle', parallel: 'parallel', radius: 'radius', equal: 'equal radius', centre: 'centre on grid', position: 'on grid', node: 'on a node', width: 'a width in modules', decided: 'decided' },
    times: (n: number) => `× ${n}`,
    decision: (name: string) => `Rules for ${name}`,
    rules: 'With rules',
    release: 'Free',
    radius: (name: string) => `Radius of ${name}, in grid squares`,
    angle: (name: string) => `Angle of ${name}, in degrees`,
    reset: (name: string) => `Undo the decision on ${name}`,
    anchorsTitle: 'Anchors',
    anchorsHint: 'Select some of the artwork’s anchors with the Direct Selection tool, then:',
    protect: 'Keep them still',
    force: 'Put them on the grid',
    anchors: (protectedCount: number, forced: number) => `${protectedCount} protected · ${forced} forced to grid`,
    legend: { decided: 'Green: decided by you, or a protected anchor', forced: 'Orange: an anchor forced to the grid', free: 'Dashed: no rule holds it' },
    apply: 'Make the copy',
    cancel: 'Cancel the review',
  },
  presentation: {
    title: 'Appearance',
    strokeWidth: 'Stroke width',
    opacity: 'Opacity',
    colors: 'Construction colors',
    primary: 'Lines',
    grid: 'Grid',
    curves: 'Curves',
    lock: 'Lock the construction',
  },
  status: {
    analyzing: (points: string) => `Analyzing ${points} points…`,
    geometrizing: 'Building the geometrized copy…',
    preparing: 'Preparing the lines and arcs…',
    applying: 'Applying the confirmed construction decisions…',
    heavy: (points: string) => `This selection has ${points} anchor points: the analysis may take a while.`,
    runAnyway: 'Analyze anyway',
    cancel: 'Cancel',
    errors: {
      NO_SELECTION: 'Nothing is selected. Select the artwork first.',
      NO_GEOMETRY: 'The selected objects have no readable geometry.',
      NO_VECTOR_POINTS: 'The selection contains no editable vector points.',
      NO_REVIEW: 'Open the review first.',
      NO_ANCHOR_SELECTION: 'Select one or more anchors of the reviewed artwork with the Direct Selection tool first.',
      REVIEW_GONE: 'The reviewed artwork was changed, or is no longer in the drawing. Cancel the review and prepare it again.',
      REFUSED: 'Nothing was changed: the drawing refused the edit — a locked layer or object is in the way.',
      READ_ONLY: 'The drawing cannot be changed here: finish editing a symbol first, or ask for edit access.',
    },
    skipped: {
      text: (n: number) => `${n} text object(s) — convert to outlines first (Type ▸ Create Outlines).`,
      symbol: (n: number) => `${n} symbol instance(s) — break the link first.`,
      raster: (n: number) => `${n} image(s) — images can’t be analyzed.`,
      other: (n: number) => `${n} object(s) that are not paths.`,
      hidden: (n: number) => `${n} hidden object(s).`,
      title: 'Skipped:',
    },
    analyzed: (points: string, paths: string) => `Construction built from ${points} points / ${paths} ${paths === '1' ? 'path' : 'paths'}.`,
    symmetry: { vertical: 'symmetry: vertical', horizontal: 'symmetry: horizontal', both: 'symmetry: both' },
    truncated: 'The selection exceeded the point limit — the analysis was truncated.',
    geometrized: (layer: string) => `Geometrized copy created on layer “${layer}”.`,
    geometrizedParts: {
      made: (lines: number, arcs: number, rounds: number) => `${lines} lines, ${arcs} arcs${rounds ? `, ${rounds} ${rounds === 1 ? 'circle or ellipse' : 'circles or ellipses'}` : ''}`,
      anchors: (before: number, after: number) => `${before} → ${after} anchors`,
      grid: (cols: number, rows: number, size: string, found: boolean) => `${cols} × ${rows} grid of ${size}${found ? ', the artwork’s own module' : ''}`,
      modules: (whole: number, half: number) => `${Math.round(whole * 100)}% in whole modules${half >= 0.005 ? `, ${Math.round(half * 100)}% in halves` : ''}`,
      ruled: (percent: number) => `${percent}% of the measures on a rule`,
      off: (farthest: string) => `at most ${farthest} from the original`,
      symmetry: (axes: number, turns: number) => [axes ? `${axes} ${axes === 1 ? 'axis' : 'axes'} of symmetry` : '', turns > 1 ? `repeats ${turns} times round` : ''].filter(Boolean).join(', '),
      rebuilt: (n: number) => `${n} outline(s) rebuilt without rules`,
      kept: (n: number) => `${n} outline(s) left as they were`,
      eased: 'made more gently than asked, or outlines would have crossed',
    },
    reviewReady: 'The parts are on the canvas.',
    reviewCounts: (parts: number, free: number) => `${parts} lines and arcs · ${free} that no rule holds`,
    decided: (name: string, decision: string) => `${name}: ${decision}.`,
    anchorsAdded: (n: number) => `${n} anchor decision(s) added.`,
    reviewed: (layer: string) => `Reviewed geometrized copy created on layer “${layer}”.`,
    reviewedParts: (decided: number, protectedCount: number, forced: number) => `${decided} decided by you · ${protectedCount} protected · ${forced} forced to grid`,
    reviewCancelled: 'Review cancelled. Nothing was changed.',
    cleared: (n: number): string => (n > 0 ? (n === 1 ? 'The construction was removed.' : `Removed ${n} constructions.`) : 'There is no construction to remove.'),
    clearedCopies: (n: number) => (n > 0 ? `Removed ${n} geometrized ${n === 1 ? 'copy' : 'copies'}.` : 'There is no copy to remove.'),
  },
  history: {
    analyze: 'Draw the construction',
    geometrize: 'Geometrize copy',
    review: 'Apply reviewed construction',
    clear: 'Remove the construction',
    clearCopies: 'Remove geometrized copies',
  },
  /** The geometrized copy's layer, by the strength it was made at. */
  geometrizedLayer: (strength: string) => `Geometrized (${strength})`,
  board: BOARD_WORDS,
}

export type ConstructionCatalog = typeof constructionEn

export const constructionIt: ConstructionCatalog = {
  panel: 'Costruzione',
  intro: 'Trova la geometria con cui è costruito l’artwork selezionato e la disegna sopra. L’artwork non cambia.',
  profile: 'Profilo',
  custom: 'cambiato a mano',
  presets: { logo: 'Logo', icon: 'Icona', letterform: 'Lettera', illustration: 'Illustrazione' },
  detail: { label: 'Dettaglio', minimal: 'Essenziale', balanced: 'Bilanciato', detailed: 'Completo' },
  shapes: {
    title: 'Forme da riconoscere',
    groups: { geometry: 'Geometria', measures: 'Misure', references: 'Riferimenti' },
    axes: 'Assi verticali e orizzontali',
    diagonals: 'Diagonali',
    circles: 'Cerchi e archi di cerchio',
    ellipses: 'Ellissi e archi ellittici, anche ruotati',
    tangents: 'Punti di tangenza',
    intersections: 'Intersezioni chiave',
    bbox: 'Riquadro di delimitazione e assi centrali',
    modularGrid: 'Righelli x esterni (1x = un quadrato)',
    spacingRuler: 'Quote locali di larghezza e spaziatura (x)',
    proportions: 'Rapporti (1 : 1, 1 : 2 …)',
    handles: 'Maniglie di Bézier',
    live: 'Il disegno segue queste scelte. Il numero dice quante ce ne sono.',
    stale: 'L’artwork è cambiato dopo questo disegno: disegnalo di nuovo.',
  },
  analyze: 'Disegna la costruzione',
  clear: (n: number) => (n === 1 ? 'Togli la costruzione' : `Togli le ${n} costruzioni`),
  openGeometrize: 'Geometrizza…',
  strength: { conservative: 'Conservativa', balanced: 'Bilanciata', geometric: 'Geometrica' },
  geometrize: {
    panel: 'Geometrizza',
    intro: 'Ricostruisce l’artwork selezionato con linee e archi esatti, su una copia. L’originale resta com’è.',
    grid: {
      label: 'Griglia',
      auto: 'Automatica',
      found: 'Il modulo con cui è costruito l’artwork: quello che ne misura di più.',
      laid: 'Altrettanti quadrati sul suo lato maggiore.',
    },
    radii: { label: 'Raggi', module: 'Moduli', golden: 'Sezione aurea', hint: 'Ogni raggio è il più grande diviso per φ, una o più volte.' },
    strength: { label: 'Correzione', hint: 'Quanto può spostarsi un contorno per rispettare una regola.' },
    symmetry: 'Rendi esatta la simmetria',
    keep: 'Tieni le copie precedenti',
    run: 'Geometrizza',
    clear: (n: number) => (n === 1 ? 'Togli la copia' : `Togli le ${n} copie`),
    openConstruction: 'Scegli cosa mostrare…',
  },
  review: {
    hint: 'Le linee e gli archi di cui sarà fatta la copia. Libera una parte, o scrivine il raggio o l’angolo: il resto si risolve di nuovo attorno.',
    start: 'Rivedi prima le parti',
    parts: 'Linee e archi',
    none: 'Non c’è nulla da revisionare: l’artwork resta com’è.',
    names: { line: (n: number) => `Linea ${n}`, arc: (n: number) => `Arco ${n}`, circle: (n: number) => `Cerchio ${n}`, ellipse: (n: number) => `Ellisse ${n}` },
    states: { ruled: 'con regole', free: 'nessuna regola trovata', released: 'libera', decided: 'decisa' },
    kept: { tangent: 'tangente', symmetric: 'simmetrica', angle: 'angolo', parallel: 'parallela', radius: 'raggio', equal: 'raggio uguale', centre: 'centro in griglia', position: 'in griglia', node: 'su un nodo', width: 'spessore in moduli', decided: 'decisa' },
    times: (n: number) => `× ${n}`,
    decision: (name: string) => `Regole per ${name}`,
    rules: 'Con regole',
    release: 'Libera',
    radius: (name: string) => `Raggio di ${name}, in quadrati della griglia`,
    angle: (name: string) => `Angolo di ${name}, in gradi`,
    reset: (name: string) => `Annulla la decisione su ${name}`,
    anchorsTitle: 'Ancore',
    anchorsHint: 'Seleziona alcune ancore dell’artwork con lo strumento Selezione diretta, poi:',
    protect: 'Tienile ferme',
    force: 'Portale in griglia',
    anchors: (protectedCount: number, forced: number) => `${protectedCount} protette · ${forced} forzate sulla griglia`,
    legend: { decided: 'Verde: decisa da te, o ancora protetta', forced: 'Arancione: ancora forzata sulla griglia', free: 'Tratteggio: nessuna regola la tiene' },
    apply: 'Crea la copia',
    cancel: 'Annulla la revisione',
  },
  presentation: {
    title: 'Aspetto',
    strokeWidth: 'Spessore della traccia',
    opacity: 'Opacità',
    colors: 'Colori della costruzione',
    primary: 'Linee',
    grid: 'Griglia',
    curves: 'Curve',
    lock: 'Blocca la costruzione',
  },
  status: {
    analyzing: (points: string) => `Analisi di ${points} punti…`,
    geometrizing: 'Creazione della copia geometrizzata…',
    preparing: 'Preparazione di linee e archi…',
    applying: 'Applicazione delle decisioni confermate…',
    heavy: (points: string) => `Questa selezione ha ${points} punti di ancoraggio: l’analisi può richiedere un po’ di tempo.`,
    runAnyway: 'Analizza comunque',
    cancel: 'Annulla',
    errors: {
      NO_SELECTION: 'Non è selezionato nulla. Seleziona prima l’artwork.',
      NO_GEOMETRY: 'Gli oggetti selezionati non hanno una geometria leggibile.',
      NO_VECTOR_POINTS: 'La selezione non contiene punti vettoriali modificabili.',
      NO_REVIEW: 'Apri prima la revisione.',
      NO_ANCHOR_SELECTION: 'Seleziona prima una o più ancore dell’artwork revisionato con lo strumento Selezione diretta.',
      REVIEW_GONE: 'L’artwork revisionato è stato modificato, o non è più nel disegno. Annulla la revisione e preparala di nuovo.',
      REFUSED: 'Nulla è stato modificato: il disegno ha rifiutato la modifica — c’è di mezzo un livello o un oggetto bloccato.',
      READ_ONLY: 'Il disegno non si può modificare qui: termina prima la modifica del simbolo, oppure chiedi l’accesso in modifica.',
    },
    skipped: {
      text: (n: number) => `${n} oggetti di testo — prima convertili in contorni (Testo ▸ Crea contorni).`,
      symbol: (n: number) => `${n} istanze di simboli — prima scollegale.`,
      raster: (n: number) => `${n} immagini — le immagini non si possono analizzare.`,
      other: (n: number) => `${n} oggetti che non sono tracciati.`,
      hidden: (n: number) => `${n} oggetti nascosti.`,
      title: 'Saltati:',
    },
    analyzed: (points: string, paths: string) => `Costruzione ricavata da ${points} punti / ${paths} ${paths === '1' ? 'tracciato' : 'tracciati'}.`,
    symmetry: { vertical: 'simmetria: verticale', horizontal: 'simmetria: orizzontale', both: 'simmetria: entrambe' },
    truncated: 'La selezione ha superato il limite di punti — l’analisi è stata troncata.',
    geometrized: (layer: string) => `Copia geometrizzata creata sul livello “${layer}”.`,
    geometrizedParts: {
      made: (lines: number, arcs: number, rounds: number) => `${lines} linee, ${arcs} archi${rounds ? `, ${rounds} ${rounds === 1 ? 'cerchio o ellisse' : 'cerchi o ellissi'}` : ''}`,
      anchors: (before: number, after: number) => `${before} → ${after} ancore`,
      grid: (cols: number, rows: number, size: string, found: boolean) => `griglia ${cols} × ${rows} da ${size}${found ? ', il modulo dell’artwork' : ''}`,
      modules: (whole: number, half: number) => `${Math.round(whole * 100)}% in moduli interi${half >= 0.005 ? `, ${Math.round(half * 100)}% in mezzi moduli` : ''}`,
      ruled: (percent: number) => `${percent}% delle misure su una regola`,
      off: (farthest: string) => `al massimo ${farthest} dall’originale`,
      symmetry: (axes: number, turns: number) => [axes ? `${axes} ${axes === 1 ? 'asse' : 'assi'} di simmetria` : '', turns > 1 ? `si ripete ${turns} volte in giro` : ''].filter(Boolean).join(', '),
      rebuilt: (n: number) => `${n} contorni ricostruiti senza regole`,
      kept: (n: number) => `${n} contorni lasciati com’erano`,
      eased: 'fatta con più delicatezza di quanto chiesto, o i contorni si sarebbero incrociati',
    },
    reviewReady: 'Le parti sono sul canvas.',
    reviewCounts: (parts: number, free: number) => `${parts} linee e archi · ${free} senza una regola che li tenga`,
    decided: (name: string, decision: string) => `${name}: ${decision}.`,
    anchorsAdded: (n: number) => `${n} decisioni sulle ancore aggiunte.`,
    reviewed: (layer: string) => `Copia geometrizzata revisionata creata sul livello “${layer}”.`,
    reviewedParts: (decided: number, protectedCount: number, forced: number) => `${decided} decise da te · ${protectedCount} protette · ${forced} forzate sulla griglia`,
    reviewCancelled: 'Revisione annullata. Nulla è stato modificato.',
    cleared: (n: number) => (n > 0 ? (n === 1 ? 'Costruzione rimossa.' : `Rimosse ${n} costruzioni.`) : 'Non c’è nessuna costruzione da togliere.'),
    clearedCopies: (n: number) => (n > 0 ? (n === 1 ? 'Rimossa una copia geometrizzata.' : `Rimosse ${n} copie geometrizzate.`) : 'Non c’è nessuna copia da togliere.'),
  },
  history: {
    analyze: 'Disegna la costruzione',
    geometrize: 'Geometrizza una copia',
    review: 'Applica la costruzione revisionata',
    clear: 'Togli la costruzione',
    clearCopies: 'Togli le copie geometrizzate',
  },
  geometrizedLayer: (strength: string) => `Geometrizzato (correzione ${strength})`,
  board: {
    layers: {
      root: 'Costruzione',
      handles: 'Maniglie di Bézier',
      squares: (cols: number, rows: number) => `Griglia di quadrati ${cols} × ${rows}`,
      boundary: 'Confine della costruzione',
      secondary: 'Griglia secondaria',
      primary: 'Griglia primaria',
      diagonals: 'Diagonali',
      circles: 'Cerchi e archi',
      ellipses: 'Ellissi e archi ellittici',
      points: 'Punti chiave',
      module: 'Quadrati in unità x e quote',
      notes: 'Annotazioni',
    },
    cells: (cols: number, rows: number) => `Celle quadrate ${cols} × ${rows}`,
    row: (n: number) => `Riga ${n}`,
    cell: (col: number, row: number) => `Cella ${col}, ${row}`,
    names: {
      axis: 'Asse',
      gridLine: 'Linea di griglia',
      diagonal: 'Diagonale',
      circle: 'Cerchio',
      centre: 'Segno del centro',
      ellipse: 'Ellisse',
      keyPoint: 'Punto chiave',
      tangent: 'Punto di tangenza',
      handle: 'Maniglia',
      ruler: 'Righello',
      tick: 'Tacca',
      moduleSquare: 'Quadrato x',
      sample: 'Modulo 1x × 1x',
      dimension: 'Quota',
      box: 'Riquadro di delimitazione',
      cell: 'Cella',
    },
    labels: {
      widthTotal: (v: string) => `L totale ${v}`,
      heightTotal: (v: string) => `A totale ${v}`,
      moduleSample: '1x × 1x = modulo',
      asc: 'Asc',
      desc: 'Disc',
      body: 'Corpo',
      symmetry: 'sim',
      family: (code: string, label: string, count: number, kind: 'width' | 'gap') => `${code} = ${label} (${count} ${kind === 'gap' ? 'spazi' : 'larghezze'})`,
    },
  },
}

let registered = false

/** Register the construction words with the creative catalogue, once, from the panel's chunk. */
export function registerConstructionCatalogue(): void {
  if (registered) return
  registered = true
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'construction', constructionEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'construction', constructionIt))
}

/** The construction words for the catalogue in use; English before registration. */
export function constructionText(catalog: object): ConstructionCatalog {
  return catalogueExtension<ConstructionCatalog>(catalog, 'construction') ?? constructionEn
}

/** The board's words, as the drawing asks for them. */
export function constructionWords(c: ConstructionCatalog): ConstructionWords {
  return { layers: c.board.layers, cells: c.board.cells, row: c.board.row, cell: c.board.cell, names: c.board.names, labels: c.board.labels }
}

/** A strength's word, for a layer's name and a status line. */
export function strengthWord(c: ConstructionCatalog, s: Strength): string {
  return c.strength[s].toLowerCase()
}

/** A part of a guided review by name: "Arc 3". */
export function partName(c: ConstructionCatalog, p: Pick<ReviewPart, 'kind' | 'n'>): string {
  return c.review.names[p.kind](p.n)
}

/** Its radius in squares or its angle, as the board writes them: `r 2.5x`, `45°`. */
export function partMeasure(p: Pick<ReviewPart, 'radius' | 'angle'>): string {
  if (p.radius !== undefined) return `r ${Math.round(p.radius * 100) / 100}x`
  return p.angle === undefined ? '' : `${Math.round(p.angle * 100) / 100}°`
}

/** The rules a part keeps, in words. */
export function partRules(c: ConstructionCatalog, p: { kept: readonly Kept[]; state: PartState; released?: boolean }): string {
  return p.kept.length ? p.kept.map((k) => c.review.kept[k]).join(', ') : c.review.states[p.released ? 'released' : p.state]
}
