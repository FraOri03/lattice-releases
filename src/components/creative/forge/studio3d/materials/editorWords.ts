import { useLocale } from '@/lib/i18n'
import type { EditorLinkError, NodeType, PortKind } from '@/lib/studio3d/material'
import type { CompileIssue } from '@/lib/studio3d/materialIssues'
import type { Family } from './library'

/**
 * The material node editor's own words (28.16.13), English and Italian: the
 * screen's chrome, the dialogs, and the labels the Figma cards give their rows
 * where they differ from the socket's name across the catalogue — an image's
 * coordinate input reads "Coordinate", a mapping's reads "UV", though both are
 * the socket `vector`. Node, socket and option names stay in
 * `materialWords.ts`; this file is what only the editor says.
 */

type Labels = Partial<Record<NodeType, Record<string, string>>>

export interface EditorWords {
  title: string
  back: string
  backLabel: string
  openEditor: string
  activeMaterial: string
  noMaterial: string
  newMaterial: string
  assignedTo(names: string[]): string
  unassigned: string
  undo: string
  redo: string
  addNode: string
  library: string
  search: string
  categories: string
  common: string
  portTypes: string
  families: Record<Family, string>
  familyHints: Record<Family, string>
  kinds: Record<PortKind, string>
  /** "accetta …": what an input of the kind takes. */
  takes: Record<PortKind, string>
  /** "converti … in": the kind as a thing you hold. */
  the: Record<PortKind, string>
  insert(name: string): string
  /** Node group: listed by the frames, not built yet. */
  groupNode: string
  soon: string
  groupSoon: string
  noResults: string
  otherNodes: string
  graphTitle: string
  graph: string
  preview: string
  /** The graph under the 3D view. */
  split: string
  splitHandle: string
  tryLink: string
  minimap: string
  zoomIn: string
  zoomOut: string
  fit: string
  fitLabel: string
  previewTitle: string
  previewNote: string
  studio: string
  sphere: string
  cube: string
  nodeProps: string
  noSelection: string
  surface: string
  inputs: string
  settings: string
  advanced: string
  linkedInputs(count: number): string
  openPbr: string
  model: string
  inherited: string
  portType: string
  uvMapDefault: string
  attributeDefault: string
  chooseImage: string
  noImage: string
  channel: string
  points: string
  channelAll: string
  stop(n: number): string
  position: string
  opacity: string
  addStop: string
  removeStop: string
  rampHint: string
  channels: Record<'c' | 'r' | 'g' | 'b', string>
  point(n: number): string
  addPoint: string
  curveHint: string
  mute: string
  unmute: string
  muted: string
  collapse: string
  expand: string
  valid: string
  noOutput: string
  emptySurface: string
  /** What the viewport could not compile. */
  issues: Record<CompileIssue['code'], string>
  issueCount(count: number): string
  counts(nodes: number, links: number): string
  breadcrumb: string
  readOnly: string
  emptyGraph: string
  noMaterials: string
  nodeMenu: string
  rename: string
  duplicate: string
  remove: string
  dissolve: string
  disconnect: string
  showAll: string
  showEssential: string
  frameSelection: string
  leaveFrame: string
  refused: string
  refusedInput(input: string, kind: PortKind): string
  convertHint(from: PortKind, to: PortKind, node: string): string
  linkErrors: Record<EditorLinkError, string>
  addConverter(node: string): string
  compatible(kind: string): string
  /** The drop menu's title when Lattice has picks for the port. */
  suggested(kind: string): string
  moreCompatible: string
  close: string
  add: {
    title: string
    available(count: number): string
    guided: string
    tryImage: string
    back: string
  }
  tryDialog: {
    title: string
    crumb: string
    pickOutput(output: string, node: string): string
    pickInput(input: string, node: string): string
    linked: string
    output(name: string): string
    input(name: string): string
    startHint: string
    takesKind(kind: string): string
    active: string
    route(from: string, to: string): string
    incompatible: string
    retry: string
    restart: string
  }
  /** The cards' labels, by node and socket; `in.`/`out.` when one id is both. */
  labels: Labels
  /** Where the inspector has room for a longer name than the card's ("IOR" on a card). */
  inspectorLabels: Record<string, string>
}

const enLabels: Labels = {
  uvMap: { uv: 'UV', map: 'Map' },
  textureCoordinate: { object: 'Object', generated: 'Generated', world: 'World', camera: 'Camera' },
  geometry: { backfacing: 'Backfacing' },
  attribute: { value: 'Value', attributeName: 'Name' },
  imageTexture: { vector: 'Coordinates', image: 'File' },
  noiseTexture: { fac: 'Factor', vector: 'Coordinates' },
  voronoiTexture: { vector: 'Coordinates', feature: 'Function' },
  waveTexture: { fac: 'Factor', vector: 'Coordinates', waveType: 'Type' },
  checkerTexture: { fac: 'Factor', vector: 'Coordinates', color1: 'Colour A', color2: 'Colour B' },
  gradientTexture: { fac: 'Factor', vector: 'Coordinates', gradient: 'Profile' },
  brickTexture: { fac: 'Factor', vector: 'Coordinates', color1: 'Brick A', color2: 'Brick B' },
  triplanarTexture: { vector: 'Position', image: 'File' },
  mapping: { 'out.vector': 'Coordinates', 'in.vector': 'UV', location: 'Position' },
  vectorTransform: { from: 'From', to: 'To' },
  colorRamp: { fac: 'Factor' },
  mixColor: { result: 'Colour', fac: 'Factor', a: 'Colour A', b: 'Colour B', blend: 'Operation' },
  hueSaturation: { value: 'Brightness', fac: 'Factor' },
  rgbCurves: { fac: 'Factor' },
  invert: { fac: 'Factor' },
  mapRange: { result: 'Value', fromMin: 'From min', fromMax: 'From max', toMin: 'To min', toMax: 'To max', interpolation: 'Curve' },
  clamp: { result: 'Value' },
  compare: { result: 'Result', operation: 'Operator' },
  rgbToBw: { value: 'Luminance' },
  pbr: { bsdf: 'Shader', ior: 'IOR' },
  glass: { ior: 'IOR' },
  emission: { emission: 'Shader' },
  mixShader: { fac: 'Factor', a: 'Shader A', b: 'Shader B' },
  addShader: { a: 'Shader A', b: 'Shader B' },
  bump: { height: 'Height' },
  normalMap: { space: 'Space' },
  displacement: { midlevel: 'Midlevel' },
  reroute: { output: 'Output', input: 'Input' },
}

const itLabels: Labels = {
  uvMap: { uv: 'UV', map: 'Mappa' },
  textureCoordinate: { object: 'Oggetto', generated: 'Generate', world: 'Mondo', camera: 'Camera' },
  geometry: { backfacing: 'Lato posteriore' },
  attribute: { value: 'Valore', attributeName: 'Nome' },
  imageTexture: { vector: 'Coordinate', image: 'File' },
  noiseTexture: { vector: 'Coordinate' },
  voronoiTexture: { vector: 'Coordinate', feature: 'Funzione' },
  waveTexture: { vector: 'Coordinate', waveType: 'Tipo' },
  checkerTexture: { vector: 'Coordinate', color1: 'Colore A', color2: 'Colore B' },
  gradientTexture: { vector: 'Coordinate', gradient: 'Profilo' },
  brickTexture: { vector: 'Coordinate', color1: 'Mattone A', color2: 'Mattone B' },
  triplanarTexture: { vector: 'Posizione', blend: 'Blend', image: 'File' },
  mapping: { 'out.vector': 'Coordinate', 'in.vector': 'UV' },
  vectorTransform: { from: 'Da', to: 'A' },
  mixColor: { result: 'Colore', a: 'Colore A', b: 'Colore B', blend: 'Operazione' },
  hueSaturation: { value: 'Luminosità' },
  mapRange: { result: 'Valore', fromMin: 'Da min', fromMax: 'Da max', toMin: 'A min', toMax: 'A max', interpolation: 'Curva' },
  clamp: { result: 'Valore', min: 'Min', max: 'Max' },
  compare: { result: 'Risultato', operation: 'Operatore' },
  rgbToBw: { value: 'Luminanza' },
  pbr: { bsdf: 'Shader', ior: 'IOR' },
  glass: { ior: 'IOR' },
  emission: { emission: 'Shader' },
  mixShader: { a: 'Shader A', b: 'Shader B' },
  addShader: { a: 'Shader A', b: 'Shader B' },
  displacement: { midlevel: 'Punto medio' },
  reroute: { output: 'Uscita', input: 'Ingresso' },
}

const en: EditorWords = {
  title: 'Materials',
  back: '3D Studio',
  backLabel: 'Back to the 3D Studio',
  openEditor: 'Material editor',
  activeMaterial: 'Active material',
  noMaterial: 'No material',
  newMaterial: 'New material',
  assignedTo: (names) => (names.length > 2 ? `Assigned to ${names.slice(0, 2).join(', ')} +${names.length - 2}` : `Assigned to ${names.join(', ')}`),
  unassigned: 'Not assigned to any object',
  undo: 'Undo',
  redo: 'Redo',
  addNode: 'Add node',
  library: 'Node library',
  search: 'Search for a node…',
  categories: 'Categories',
  common: 'Common nodes',
  portTypes: 'Port types',
  families: { input: 'Input', texture: 'Texture', vector: 'Vectors', color: 'Colour', math: 'Math', shader: 'Shader', relief: 'Relief and output', groups: 'Groups' },
  familyHints: {
    input: 'Coordinates, attributes and constant values',
    texture: 'Images, procedural patterns and projections',
    vector: 'Transforms, mapping and XYZ channels',
    color: 'Corrections, ramps and channel composition',
    math: 'Conversions, factors and remapping',
    shader: 'Physical surfaces, composition and volumes',
    relief: 'Normals, displacement and the material output',
    groups: 'Encapsulating and routing the graph',
  },
  kinds: { color: 'Colour', value: 'Value', vector: 'Vector / UV', normal: 'Normal', shader: 'Shader', volume: 'Volume', displacement: 'Displacement', boolean: 'Boolean' },
  takes: { color: 'a colour', value: 'a number', vector: 'a vector', normal: 'a normal', shader: 'a shader', volume: 'a Volume shader', displacement: 'a displacement', boolean: 'a yes or no' },
  the: { color: 'the colour', value: 'the number', vector: 'the vector', normal: 'the normal', shader: 'the shader', volume: 'the volume', displacement: 'the displacement', boolean: 'the yes or no' },
  insert: (name) => `Add ${name}`,
  groupNode: 'Node group',
  soon: 'Coming soon',
  groupSoon: 'Node groups arrive in a later version.',
  noResults: 'No node matches.',
  otherNodes: 'More nodes',
  graphTitle: 'Material graph',
  graph: 'Graph',
  preview: 'Preview',
  split: 'Graph and 3D',
  splitHandle: 'Resize the 3D view and the graph',
  tryLink: 'Try a link',
  minimap: 'Minimap',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fit: 'Fit',
  fitLabel: 'Fit the whole graph in view',
  previewTitle: 'Material preview',
  previewNote: 'Drawn from the material’s PBR reduction; the viewport’s Material preview shows it on the object.',
  studio: 'Studio',
  sphere: 'Sphere',
  cube: 'Cube',
  nodeProps: 'Node properties',
  noSelection: 'Select a node to see its properties.',
  surface: 'Surface',
  inputs: 'Inputs',
  settings: 'Settings',
  advanced: 'Advanced',
  linkedInputs: (count) => (count === 1 ? '1 linked input' : `${count} linked inputs`),
  openPbr: 'OpenPBR',
  model: 'Model',
  inherited: 'Inherited',
  portType: 'Port type',
  uvMapDefault: 'UVMap',
  attributeDefault: 'Vertex colours',
  chooseImage: 'Choose image',
  noImage: 'No image',
  channel: 'Channel',
  points: 'Points',
  channelAll: 'RGB',
  stop: (n) => `Stop ${n}`,
  position: 'position',
  opacity: 'opacity',
  addStop: 'Add a stop',
  removeStop: 'Remove the stop',
  rampHint: 'Click to add a stop',
  channels: { c: 'RGB', r: 'Red', g: 'Green', b: 'Blue' },
  point: (n) => `Point ${n}`,
  addPoint: 'Add a point',
  curveHint: 'Click to add a point, double-click one to remove it',
  mute: 'Mute',
  unmute: 'Unmute',
  muted: 'Muted',
  collapse: 'Collapse',
  expand: 'Expand',
  valid: 'Valid graph',
  noOutput: 'No material output',
  emptySurface: 'Nothing on the surface',
  issues: { image: 'The image of this node is missing', failed: 'This node could not be drawn' },
  issueCount: (count) => (count === 1 ? '1 node has a problem' : `${count} nodes have a problem`),
  counts: (nodes, links) => `${nodes} ${nodes === 1 ? 'node' : 'nodes'} · ${links} ${links === 1 ? 'link' : 'links'}`,
  breadcrumb: 'Forge / 3D Studio / Materials',
  readOnly: 'Read only',
  emptyGraph: 'This material has no nodes yet. Add one from the library, or press Shift+A.',
  noMaterials: 'The scene has no materials yet.',
  nodeMenu: 'Node actions',
  rename: 'Rename',
  duplicate: 'Duplicate',
  remove: 'Delete',
  dissolve: 'Delete and reconnect',
  disconnect: 'Disconnect all',
  showAll: 'Show all ports',
  showEssential: 'Show the essential ports',
  frameSelection: 'Frame the selection',
  leaveFrame: 'Take out of the frame',
  refused: 'Incompatible ports',
  refusedInput: (input, kind) => `The ${input} input takes ${en.takes[kind]}.`,
  convertHint: (from, to, node) => `To link them, turn ${en.the[from]} into ${en.takes[to]} with ${node}.`,
  linkErrors: {
    missing: 'That port is not on this node.',
    self: 'A node cannot be linked to itself.',
    type: 'These ports carry different kinds of data.',
    cycle: 'This link would loop back into a node it comes from.',
    kind: 'These ports carry different kinds of data.',
  },
  addConverter: (node) => `Add ${node}`,
  compatible: (kind) => `Nodes that fit · ${kind}`,
  suggested: (kind) => `Suggested for · ${kind}`,
  moreCompatible: 'More nodes that fit',
  close: 'Close',
  add: {
    title: 'Add node',
    available: (count) => `${count} nodes available`,
    guided: 'Guided example',
    tryImage: 'Try Image texture',
    back: 'All categories',
  },
  tryDialog: {
    title: 'Link a texture',
    crumb: 'Texture → Shader',
    pickOutput: (output, node) => `Select the ${output} output of the ${node} node.`,
    pickInput: (input, node) => `Select the ${input} input of the ${node} node.`,
    linked: 'The texture now drives the surface’s base colour.',
    output: (name) => `${name} output`,
    input: (name) => `${name} input`,
    startHint: 'Select an output port to begin.',
    takesKind: (kind) => `The link takes a port of type ${kind}.`,
    active: 'Link active',
    route: (from, to) => `${from} → ${to}`,
    incompatible: 'Incompatible ports',
    retry: 'Retry',
    restart: 'Start again',
  },
  labels: enLabels,
  inspectorLabels: { ior: 'Index of refraction' },
}

const it: EditorWords = {
  title: 'Materiali',
  back: '3D Studio',
  backLabel: 'Torna a 3D Studio',
  openEditor: 'Editor dei materiali',
  activeMaterial: 'Materiale attivo',
  noMaterial: 'Nessun materiale',
  newMaterial: 'Nuovo materiale',
  assignedTo: (names) => (names.length > 2 ? `Assegnato a ${names.slice(0, 2).join(', ')} +${names.length - 2}` : `Assegnato a ${names.join(', ')}`),
  unassigned: 'Non assegnato a nessun oggetto',
  undo: 'Annulla',
  redo: 'Ripeti',
  addNode: 'Aggiungi nodo',
  library: 'Libreria nodi',
  search: 'Cerca un nodo…',
  categories: 'Categorie',
  common: 'Nodi comuni',
  portTypes: 'Tipi di porta',
  families: { input: 'Input', texture: 'Texture', vector: 'Vettori', color: 'Colore', math: 'Matematica', shader: 'Shader', relief: 'Rilievo e output', groups: 'Gruppi' },
  familyHints: {
    input: 'Coordinate, attributi e valori costanti',
    texture: 'Immagini, pattern procedurali e proiezioni',
    vector: 'Trasformazioni, mapping e canali XYZ',
    color: 'Correzioni, rampe e composizione dei canali',
    math: 'Conversioni, fattori e rimappatura',
    shader: 'Superfici fisiche, composizione e volumi',
    relief: 'Normali, spostamento e uscita del materiale',
    groups: 'Incapsulamento e instradamento del grafo',
  },
  kinds: { color: 'Colore', value: 'Valore', vector: 'Vettore / UV', normal: 'Normale', shader: 'Shader', volume: 'Volume', displacement: 'Spostamento', boolean: 'Booleano' },
  takes: { color: 'un colore', value: 'un valore numerico', vector: 'un vettore', normal: 'una normale', shader: 'uno shader', volume: 'uno shader Volume', displacement: 'uno spostamento', boolean: 'un sì o no' },
  the: { color: 'il colore', value: 'il valore', vector: 'il vettore', normal: 'la normale', shader: 'lo shader', volume: 'il volume', displacement: 'lo spostamento', boolean: 'il sì o no' },
  insert: (name) => `Aggiungi ${name}`,
  groupNode: 'Gruppo nodi',
  soon: 'In arrivo',
  groupSoon: 'I gruppi di nodi arrivano in una versione successiva.',
  noResults: 'Nessun nodo corrisponde.',
  otherNodes: 'Altri nodi',
  graphTitle: 'Grafo materiale',
  graph: 'Grafo',
  preview: 'Anteprima',
  split: 'Grafo e 3D',
  splitHandle: 'Ridimensiona la vista 3D e il grafo',
  tryLink: 'Prova collegamento',
  minimap: 'Minimappa',
  zoomIn: 'Ingrandisci',
  zoomOut: 'Riduci',
  fit: 'Adatta',
  fitLabel: 'Inquadra tutto il grafo',
  previewTitle: 'Anteprima materiale',
  previewNote: 'Disegnata dalla riduzione PBR del materiale; l’anteprima Materiale della vista lo mostra sull’oggetto.',
  studio: 'Studio',
  sphere: 'Sfera',
  cube: 'Cubo',
  nodeProps: 'Proprietà nodo',
  noSelection: 'Seleziona un nodo per vederne le proprietà.',
  surface: 'Superficie',
  inputs: 'Ingressi',
  settings: 'Impostazioni',
  advanced: 'Avanzate',
  linkedInputs: (count) => (count === 1 ? '1 ingresso collegato' : `${count} ingressi collegati`),
  openPbr: 'OpenPBR',
  model: 'Modello',
  inherited: 'Ereditato',
  portType: 'Tipo porta',
  uvMapDefault: 'UVMap',
  attributeDefault: 'Colore vertici',
  chooseImage: 'Scegli immagine',
  noImage: 'Nessuna immagine',
  channel: 'Canale',
  points: 'Punti',
  channelAll: 'RGB',
  stop: (n) => `Stop ${n}`,
  position: 'posizione',
  opacity: 'opacità',
  addStop: 'Aggiungi uno stop',
  removeStop: 'Togli lo stop',
  rampHint: 'Fai clic per aggiungere uno stop',
  channels: { c: 'RGB', r: 'Rosso', g: 'Verde', b: 'Blu' },
  point: (n) => `Punto ${n}`,
  addPoint: 'Aggiungi un punto',
  curveHint: 'Fai clic per aggiungere un punto, doppio clic su un punto per toglierlo',
  mute: 'Silenzia',
  unmute: 'Riattiva',
  muted: 'Silenziato',
  collapse: 'Comprimi',
  expand: 'Espandi',
  valid: 'Grafo valido',
  noOutput: 'Manca l’output materiale',
  emptySurface: 'Nessuno shader sulla superficie',
  issues: { image: 'L’immagine di questo nodo non c’è', failed: 'Questo nodo non si è potuto disegnare' },
  issueCount: (count) => (count === 1 ? '1 nodo ha un problema' : `${count} nodi hanno un problema`),
  counts: (nodes, links) => `${nodes} ${nodes === 1 ? 'nodo' : 'nodi'} · ${links} ${links === 1 ? 'collegamento' : 'collegamenti'}`,
  breadcrumb: 'Forge / 3D Studio / Materiali',
  readOnly: 'Sola lettura',
  emptyGraph: 'Questo materiale non ha ancora nodi. Aggiungine uno dalla libreria, o premi Maiusc+A.',
  noMaterials: 'La scena non ha ancora materiali.',
  nodeMenu: 'Azioni del nodo',
  rename: 'Rinomina',
  duplicate: 'Duplica',
  remove: 'Elimina',
  dissolve: 'Elimina e ricollega',
  disconnect: 'Scollega tutto',
  showAll: 'Mostra tutte le porte',
  showEssential: 'Mostra solo le porte essenziali',
  frameSelection: 'Incornicia la selezione',
  leaveFrame: 'Togli dalla cornice',
  refused: 'Porte incompatibili',
  refusedInput: (input, kind) => `L’ingresso ${input} accetta ${it.takes[kind]}.`,
  convertHint: (from, to, node) => `Per collegarli, converti ${it.the[from]} in ${it.takes[to]} con ${node}.`,
  linkErrors: {
    missing: 'Questa porta non è su questo nodo.',
    self: 'Un nodo non si collega a se stesso.',
    type: 'Queste porte portano dati di tipo diverso.',
    cycle: 'Questo collegamento tornerebbe a un nodo da cui proviene.',
    kind: 'Queste porte portano dati di tipo diverso.',
  },
  addConverter: (node) => `Aggiungi ${node}`,
  compatible: (kind) => `Nodi compatibili · ${kind}`,
  suggested: (kind) => `Consigliati per · ${kind}`,
  moreCompatible: 'Altri nodi compatibili',
  close: 'Chiudi',
  add: {
    title: 'Aggiungi nodo',
    available: (count) => `${count} nodi disponibili`,
    guided: 'Esempio guidato',
    tryImage: 'Prova Texture immagine',
    back: 'Tutte le categorie',
  },
  tryDialog: {
    title: 'Collega una texture',
    crumb: 'Texture → Shader',
    pickOutput: (output, node) => `Seleziona l’uscita ${output} del nodo ${node}.`,
    pickInput: (input, node) => `Seleziona l’ingresso ${input} del nodo ${node}.`,
    linked: 'La texture controlla ora il colore base della superficie.',
    output: (name) => `Uscita ${name}`,
    input: (name) => `Ingresso ${name}`,
    startHint: 'Seleziona una porta di uscita per iniziare.',
    takesKind: (kind) => `Il collegamento accetta una porta di tipo ${kind}.`,
    active: 'Collegamento attivo',
    route: (from, to) => `${from} → ${to}`,
    incompatible: 'Porte incompatibili',
    retry: 'Riprova',
    restart: 'Ricomincia',
  },
  labels: itLabels,
  inspectorLabels: { ior: 'Indice di rifrazione' },
}

const WORDS: Record<'en' | 'it', EditorWords> = { en, it }

export function useEditorWords(): EditorWords {
  return WORDS[useLocale()]
}

export function editorWords(locale: 'en' | 'it'): EditorWords {
  return WORDS[locale]
}
