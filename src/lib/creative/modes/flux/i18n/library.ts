import type { PresetGroup, PresetName } from '../model/library'

/** The words of the library of presets (30.8), fetched with it. */

interface LibraryWords {
  groups: Record<PresetGroup | 'own', string>
  names: Record<PresetName, string>
  search: string
  all: string
  /** Said over the looks when nothing is chosen. */
  sample: string
  note: string
  current: string
  noLook: string
  amount: string
  compare: string
  remove: string
  save: string
  saveName: string
  saveNote: string
  forget: (name: string) => string
  nothing: string
  apply: (name: string) => string
}

const en: LibraryWords = {
  groups: { own: 'Yours', looks: 'Cinema looks', film: 'Film stocks', mono: 'Black and white', correct: 'Corrections', light: 'Light', focus: 'Focus and motion blur', camera: 'Camera', retro: 'Retro and signal', stylise: 'Stylise', reveal: 'Come in and go out', motion: 'Movement', text: 'Titles', sound: 'Sound' },
  names: {
    tealOrange: 'Teal and orange', blockbuster: 'Blockbuster', goldenHour: 'Golden hour', sunset: 'Sunset', moonlight: 'Day for night', coldThriller: 'Cold thriller', nordic: 'Nordic', ice: 'Ice', desert: 'Desert', neonNight: 'Neon night', cyberpunk: 'Cyberpunk', digitalGreen: 'Digital green', forest: 'Forest', autumn: 'Autumn', tropical: 'Tropical', pastel: 'Pastel', romance: 'Romance', wasteland: 'Wasteland', candlelight: 'Candlelight', storm: 'Storm',
    cinemaNegative: 'Cinema negative', warmPrint: 'Warm print', coolPrint: 'Cool print', chrome: 'Slide film', faded: 'Faded', instant: 'Instant photo', highSpeed: 'High speed', crossProcess: 'Cross process', bleachBypass: 'Bleach bypass', threeStrip: 'Three-strip', expired: 'Expired film',
    neutralMono: 'Neutral', contrastMono: 'High contrast', softMono: 'Soft', darkSky: 'Red filter', noir: 'Noir', silver: 'Silver', sepia: 'Sepia', cyanotype: 'Cyanotype', selenium: 'Selenium', infrared: 'Infrared',
    fromLog: 'Log to normal', brighter: 'Brighter', punch: 'More punch', warmer: 'Warmer', cooler: 'Cooler', openShadows: 'Open the shadows', heldHighlights: 'Hold the highlights', neonTubes: 'Fluorescent light', deepSky: 'Deep sky', lushGreens: 'Lush greens', softSkin: 'Soft skin', haze: 'Clear the haze', broadcast: 'Broadcast levels',
    softGlow: 'Soft glow', dream: 'Dream', halo: 'Film halation', anamorphic: 'Anamorphic', sunRays: 'Sun rays', sunFlare: 'Sun flare', warmLeak: 'Warm light leak', violetLeak: 'Violet light leak', neon: 'Neon', spotlight: 'Spotlight',
    miniature: 'Miniature', bokeh: 'Bokeh', backdrop: 'Backdrop', softFocus: 'Soft focus', rush: 'Rush', carousel: 'Carousel', streak: 'Streak', crisp: 'Crisp',
    cinemaBars: 'Cinema bars', handheld: 'Handheld', earthquake: 'Earthquake', fisheye: 'Fisheye', cheapLens: 'Toy lens', underwater: 'Underwater', heatHaze: 'Heat haze', tinyPlanet: 'Tiny planet', leaning: 'Leaning plane', fourWay: 'Four-way mirror', videoWall: 'Video wall',
    videotape: 'Videotape', tube: 'Tube television', badSignal: 'Bad signal', brokenSignal: 'Broken signal', homeMovie: 'Home movie', silentFilm: 'Silent film', securityCam: 'Security camera', pocketConsole: 'Pocket console', arcade: 'Arcade', newspaper: 'Newspaper', colourPrint: 'Colour print',
    comic: 'Comic', oil: 'Oil painting', pencil: 'Pencil', blueprint: 'Blueprint', glowingLines: 'Glowing lines', popArt: 'Pop art', violetDuotone: 'Violet duotone', limeDuotone: 'Lime duotone', thermal: 'Thermal camera', xRay: 'X-ray', stamp: 'Stamp', kaleido: 'Kaleidoscope', sticker: 'Sticker', flatShadow: 'Flat long shadow',
    wipeIn: 'Wipe in', wipeOut: 'Wipe out', clockIn: 'Clock in', blindsIn: 'Blinds in', burnIn: 'Burn in', burnOut: 'Burn away', focusIn: 'Into focus', focusOut: 'Out of focus', glitchIn: 'Glitch in', glitchOut: 'Glitch out', pixelsIn: 'From pixels', warpIn: 'Warp in', twirlIn: 'Twirl in', flashIn: 'Flash in', doorIn: 'Door',
    documentary: 'Documentary zoom', slam: 'Slam', driveBy: 'Drive by', bounceDown: 'Bounce down', spinner: 'Spinner', hover: 'Hover', heartbeat: 'Heartbeat', showcase: 'Showcase', tremble: 'Tremble',
    riseLetters: 'Rising letters', dropWords: 'Dropping words', growWords: 'Growing words', slideLines: 'Sliding lines', blurLetters: 'Out of the blur', waveLetters: 'Wave', typed: 'Typed', trailer: 'Trailer', neonSign: 'Neon sign', goldTitle: 'Gold', outlined: 'Outlined', glitchTitle: 'Glitch', posterTitle: 'Poster', burningTitle: 'Burning',
    clearVoice: 'Clear voice', podcast: 'Podcast', warmVoice: 'Warm voice', telephone: 'Telephone', oldRadio: 'Old radio', megaphone: 'Megaphone', nextRoom: 'From the next room', submerged: 'Under water', smallRoom: 'Small room', concertHall: 'Concert hall', cathedral: 'Cathedral', slapback: 'Slapback', farEcho: 'Far echo', deepBass: 'Deep bass', air: 'Air', hissCut: 'Less hiss', loud: 'Loud and close',
  },
  search: 'Search the library…',
  all: 'All',
  sample: 'Shown on a sample picture: select a clip under the playhead to see them on it.',
  note: 'Press one to put it on the clips selected, or drag it onto the timeline. Everything it adds can be changed under Effects.',
  current: 'Look',
  noLook: 'No look',
  amount: 'Strength of the look',
  compare: 'Use the look',
  remove: 'Remove the look',
  save: 'Save the clip’s effects',
  saveName: 'Name of the preset',
  saveNote: 'Yours are kept in this browser.',
  forget: (name) => `Delete ${name}`,
  nothing: 'Nothing with that name.',
  apply: (name) => `Apply ${name}`,
}

const it: LibraryWords = {
  groups: { own: 'I tuoi', looks: 'Look cinema', film: 'Pellicole', mono: 'Bianco e nero', correct: 'Correzioni', light: 'Luce', focus: 'Fuoco e mosso', camera: 'Camera', retro: 'Retrò e segnale', stylise: 'Stilizzazioni', reveal: 'Entrate e uscite', motion: 'Movimento', text: 'Titoli', sound: 'Suono' },
  names: {
    tealOrange: 'Petrolio e arancio', blockbuster: 'Blockbuster', goldenHour: 'Ora dorata', sunset: 'Tramonto', moonlight: 'Effetto notte', coldThriller: 'Thriller freddo', nordic: 'Nordico', ice: 'Ghiaccio', desert: 'Deserto', neonNight: 'Notte al neon', cyberpunk: 'Cyberpunk', digitalGreen: 'Verde digitale', forest: 'Foresta', autumn: 'Autunno', tropical: 'Tropicale', pastel: 'Pastello', romance: 'Romantico', wasteland: 'Terra desolata', candlelight: 'Lume di candela', storm: 'Tempesta',
    cinemaNegative: 'Negativo cinema', warmPrint: 'Stampa calda', coolPrint: 'Stampa fredda', chrome: 'Diapositiva', faded: 'Sbiadita', instant: 'Foto istantanea', highSpeed: 'Alta sensibilità', crossProcess: 'Sviluppo incrociato', bleachBypass: 'Bleach bypass', threeStrip: 'Tricromia', expired: 'Pellicola scaduta',
    neutralMono: 'Neutro', contrastMono: 'Contrasto alto', softMono: 'Morbido', darkSky: 'Filtro rosso', noir: 'Noir', silver: 'Argento', sepia: 'Seppia', cyanotype: 'Cianotipo', selenium: 'Selenio', infrared: 'Infrarosso',
    fromLog: 'Da log a normale', brighter: 'Più luminoso', punch: 'Più deciso', warmer: 'Più caldo', cooler: 'Più freddo', openShadows: 'Apri le ombre', heldHighlights: 'Recupera le luci', neonTubes: 'Luce fluorescente', deepSky: 'Cielo profondo', lushGreens: 'Verdi intensi', softSkin: 'Pelle morbida', haze: 'Togli la foschia', broadcast: 'Livelli televisivi',
    softGlow: 'Bagliore morbido', dream: 'Sogno', halo: 'Alone da pellicola', anamorphic: 'Anamorfico', sunRays: 'Raggi di sole', sunFlare: 'Sole in camera', warmLeak: 'Infiltrazione calda', violetLeak: 'Infiltrazione viola', neon: 'Neon', spotlight: 'Occhio di bue',
    miniature: 'Miniatura', bokeh: 'Bokeh', backdrop: 'Sfondo', softFocus: 'Fuoco morbido', rush: 'Corsa', carousel: 'Giostra', streak: 'Scia', crisp: 'Nitido',
    cinemaBars: 'Bande cinema', handheld: 'Camera a mano', earthquake: 'Terremoto', fisheye: 'Fisheye', cheapLens: 'Obiettivo giocattolo', underwater: 'Sott’acqua', heatHaze: 'Aria calda', tinyPlanet: 'Piccolo pianeta', leaning: 'Piano inclinato', fourWay: 'Specchio a quattro', videoWall: 'Parete di schermi',
    videotape: 'Videocassetta', tube: 'Televisore a tubo', badSignal: 'Segnale disturbato', brokenSignal: 'Segnale rotto', homeMovie: 'Filmino di famiglia', silentFilm: 'Film muto', securityCam: 'Videosorveglianza', pocketConsole: 'Console tascabile', arcade: 'Sala giochi', newspaper: 'Giornale', colourPrint: 'Stampa a colori',
    comic: 'Fumetto', oil: 'Olio su tela', pencil: 'Matita', blueprint: 'Cianografia', glowingLines: 'Linee luminose', popArt: 'Pop art', violetDuotone: 'Duotono viola', limeDuotone: 'Duotono lime', thermal: 'Termocamera', xRay: 'Radiografia', stamp: 'Timbro', kaleido: 'Caleidoscopio', sticker: 'Adesivo', flatShadow: 'Ombra lunga piatta',
    wipeIn: 'Tendina in entrata', wipeOut: 'Tendina in uscita', clockIn: 'Orologio in entrata', blindsIn: 'Veneziane in entrata', burnIn: 'Appare bruciando', burnOut: 'Brucia via', focusIn: 'Va a fuoco', focusOut: 'Va fuori fuoco', glitchIn: 'Glitch in entrata', glitchOut: 'Glitch in uscita', pixelsIn: 'Dai pixel', warpIn: 'Iperspazio', twirlIn: 'Vortice in entrata', flashIn: 'Flash in entrata', doorIn: 'Porta',
    documentary: 'Zoom da documentario', slam: 'Impatto', driveBy: 'Di passaggio', bounceDown: 'Cade e rimbalza', spinner: 'Trottola', hover: 'Sospeso', heartbeat: 'Battito', showcase: 'Vetrina', tremble: 'Tremore',
    riseLetters: 'Lettere che salgono', dropWords: 'Parole che cadono', growWords: 'Parole che crescono', slideLines: 'Righe che scorrono', blurLetters: 'Dalla sfocatura', waveLetters: 'Onda', typed: 'A macchina', trailer: 'Trailer', neonSign: 'Insegna al neon', goldTitle: 'Oro', outlined: 'Contornato', glitchTitle: 'Glitch', posterTitle: 'Manifesto', burningTitle: 'In fiamme',
    clearVoice: 'Voce chiara', podcast: 'Podcast', warmVoice: 'Voce calda', telephone: 'Telefono', oldRadio: 'Vecchia radio', megaphone: 'Megafono', nextRoom: 'Dalla stanza accanto', submerged: 'Sommerso', smallRoom: 'Stanza piccola', concertHall: 'Sala da concerto', cathedral: 'Cattedrale', slapback: 'Slapback', farEcho: 'Eco lontana', deepBass: 'Bassi profondi', air: 'Aria', hissCut: 'Meno fruscio', loud: 'Forte e vicino',
  },
  search: 'Cerca nella libreria…',
  all: 'Tutti',
  sample: 'Mostrati su un’immagine di prova: seleziona una clip sotto la testina per vederli su quella.',
  note: 'Premine uno per metterlo sulle clip selezionate, o trascinalo sulla timeline. Tutto quello che aggiunge si cambia in Effetti.',
  current: 'Look',
  noLook: 'Nessun look',
  amount: 'Intensità del look',
  compare: 'Usa il look',
  remove: 'Togli il look',
  save: 'Salva gli effetti della clip',
  saveName: 'Nome del preset',
  saveNote: 'I tuoi restano in questo browser.',
  forget: (name) => `Elimina ${name}`,
  nothing: 'Niente con quel nome.',
  apply: (name) => `Applica ${name}`,
}

export const libraryWords = { en, it }
