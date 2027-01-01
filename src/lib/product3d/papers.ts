/**
 * The paper catalogue of the product mockups (28.18): 53 ranges of Fedrigoni
 * Special Papers, with the shades and the weights each is made in, as the
 * maker's own paper selector and technical sheets give them
 * (specialpapers.fedrigoni.com, read on 2026-12-31).
 *
 * What is a fact of theirs: names, shades, weights, the bulk (cm³/g) a caliper
 * comes from, the measured roughness. What is ours: a colour on screen, taken
 * from the photograph of each swatch and levelled for the whites, and how the
 * surface is drawn. It is a simulation: a swatch book is what a job is chosen on.
 *
 * One line a range: id | name | group | grain | bulk of the lightest | of the
 * heaviest (negative: not stated, taken from papers of its kind) | roughness in
 * ml/min (0: not stated) | weights | shades as `name#colour`, with weights of
 * their own after a colon.
 *
 * Shared with the server: relative imports, with `.js`.
 */

export type PaperGroup = 'coated' | 'white' | 'texture' | 'colour' | 'pearl'
export const PAPER_GROUPS: readonly PaperGroup[] = ['coated', 'white', 'texture', 'colour', 'pearl']
export type Grain = 'gloss' | 'smooth' | 'rough' | 'felt' | 'laid' | 'linen' | 'aida' | 'weave' | 'emboss' | 'pinstripe' | 'tweed' | 'soft' | 'pearl' | 'metal'

const LINES = `
symbol-freelife-gloss|Symbol Freelife Gloss|coated|gloss|0.76|0.81|0|90 100 115 130 150 170 200 250 300 350 400|Premium White#e9ecf5
symbol-freelife-satin|Symbol Freelife Satin|coated|smooth|0.88|1.0|25|90 100 115 130 150 170 200 250 300 350 400|Premium White#f8f8fa
symbol-freelife-matt-plus|Symbol Freelife Matt Plus|coated|smooth|0.82|0.98|30|115 130 150 170 200 250 300 350|Premium White#eceff6
symbol-tatami|Symbol Tatami|coated|smooth|1.27|1.3|55|115 135 150 170 200 250|Ivory#f5f7f2;White#f0f4f8
symbol-card|Symbol Card|coated|gloss|-1.15|-1.2|0|210 240 270 300 330 360 400|Premium White#eceff6
splendorlux-1|Splendorlux 1|coated|gloss|1.05|1.15|0|180 215 250 275 300 350|Premium White#fbfbfa
x-per|X-Per|white|smooth|1.1|1.2|0|100 120 140 200 250 320|Premium White#e8eaf5;White#edeff7:100 140 200 250 320
arcoprint-1-ew|Arcoprint 1 EW|white|smooth|-1.2|-1.2|0|140 300 350|Extra White#f4f6fd
arcoset|Arcoset|white|smooth|1.2|1.2|220|70 80 90 100 120|Arcoset#edeff7
arena-bulk|Arena Bulk|white|smooth|1.7|1.7|1050|80 90 100 120 140|Ivory Bulk#f7f6ee;Natural Bulk#f2f4f7:90 100 120 140
arena-smooth|Arena Smooth|white|smooth|-1.2|-1.2|0|90 100 120 140 170 200 250 300 350 400 450 580|White Smooth#eff0f7;Ivory Smooth#f7f5ee:70 80 90 100 120 140 170 200 250 300;Natural Smooth#f4f5f7:90 100 120 140 170 200 250 300 350;Extra White Smooth#edeff7:80 90 100 120 140 170 200 250 300 350 400
arena-rough|Arena Rough|white|rough|-1.4|-1.4|0|90 120 140 170 300|White Rough#f0f1f7;Extra White Rough#ebecf6;Ivory Rough#f7f5ed:90 100 120 140 170 250 300;Natural Rough#f3f4f7:90 100 120 140 200 300
arena-eco-50|Arena Eco 50|white|smooth|1.15|1.22|220|90 120 140 200 300 350|Extra White Smooth#f7f8fa
century-cotton-wove|Century Cotton Wove|white|smooth|1.25|1.3|0|90 120 220 280 350|Premium White#f7f8fa
cotone-100|Cotone 100|white|rough|1.6|1.4|0|120 250 350 500|Premium White#fbfbfb;Ivory#f7f6f1;Black#1a1917:350
freelife-cento|Freelife Cento|white|smooth|1.22|1.22|180|80 100 120 170 210 260 300 350|Premium White#f8f5ef;Black#1b1f1e:120 170 210 260 350
freelife-vellum|Freelife Vellum|white|smooth|1.45|1.35|600|120 260 320|Ivory#f6f7e8;White#fbfbfb:80 100 120 140 170 215 260 320;Premium White#f9f9fa:100 120 140 215 260 320
freelife-kendo|Freelife Kendo|white|smooth|1.35|1.35|600|120 150 200 250 300|White#fafaf7
freelife-oikos|Freelife Oikos|white|smooth|1.2|1.25|210|80 100 115 150 300|Extra White#f9f9fa
life-eco-100|Life Eco 100|white|smooth|1.2|1.2|0|90 115 150 210 250 300 350|White#f5f5f9
sirio-white-white|Sirio White/White|white|smooth|1.27|1.15|300|90 130 170 200 240 280 350 400 700|White White#e3e7f3
splendorgel-avorio|Splendorgel Avorio|white|smooth|1.05|1.05|70|85 100 140 170 230 270 300|Avorio#f6f7e7
splendorgel-extra-white|Splendorgel Extra White|white|smooth|1.05|1.05|70|85 100 115 140 160 190 230 270 300 340|Extra White#f1f3f8
acquerello|Acquerello|texture|felt|1.45|1.45|0|100 120 160 200 240 280 300 350 390|Avorio#f7f6e9;Bianco#f7faf6
old-mill|Old Mill|texture|felt|1.45|1.45|0|100 130 190 250 300 350|Avorio#f6f7e8;Bianco#f7f8fa;Premium White#f0f3f8:100 130 160 190 250 300 350
tintoretto|Tintoretto|texture|felt|1.4|1.43|0|95 140 200 250 300 350|Crema#f3f7d5;Gesso#f2f3f8;Neve#f4f7ed
stucco-acquerello|Stucco Acquerello|texture|felt|1.3|1.3|0|120 160 240 300|Gesso#fafafb
stucco-old-mill|Stucco Old Mill|texture|felt|1.2|1.35|0|120 150 210 320|Gesso#f7f9f3;Premium White#fafbfb
stucco-tintoretto|Stucco Tintoretto|texture|felt|1.2|1.4|0|120 160 220 320|Gesso#fbfbf9
corolla-book|Corolla Book|texture|laid|1.27|1.27|0|80 90 120 140 200|Premium White#faf9f5
brossulin-xt|Brossulin XT|texture|linen|-1.15|-1.2|0|210 250 290 360 410|Bianco#fafbf9
constellation-snow|Constellation Snow|texture|emboss|1.3|1.3|0|280 350|E 08 Tela Fine#f4f3f9:115 130 170 200 240 280 350;E 33 Raster#f6f6f9:130 240;E R55 Aida#f6f6f9:115 240 280 350;E07 Martellata#f6f6f9:240 280 350 400;E11 Lime#f6f6f9:240 280 350;E21 Silk#f7f6f9;E33 Raster#f6f6f9:115 280 350;E34 Fiandra#f7f6fa:115 200 240 280 350;E39 Mosaico#f6f6f9;E48 Intreccio#f6f6f9:115 240 280 350;E49 Country#f6f6f9;E50 Arpa#f6f6f9:280 350 400
savile-row-plain|Savile Row Plain|texture|felt|1.55|1.45|1300|100 200 300|Blue#1f2533;Camel#9c8c6a;Dark Grey#2e2f30;White#fafaf8:100 200 250 300
savile-row-pinstripe|Savile Row Pinstripe|texture|pinstripe|1.65|1.45|1300|100 200 300|Blue#282f3e
savile-row-tweed|Savile Row Tweed|texture|tweed|1.2|1.1|0|100 200 300|Camel#b2a081;Dark Grey#313233;White#f8f6ed
nettuno|Nettuno|colour|felt|1.5|1.5|0|100 140 215 280 360|Bianco Artico#f8faf7;Blu Navy#1f2e4c;Carruba#412a1f:140 215 280;Nero#181918;Perla#a8a798:100 140 215 280;Pesca#b9b4a7:140 215 280;Polvere#6e7470:140 215 280;Rosso Fuoco#ab2225
freelife-merida|Freelife Merida|colour|felt|1.43|1.43|0|100 140 215 280 320|Burgundy#a0311e;Cream#f2e4c6;Graphite#44473c;Kraft#96795a;White#f6f2e6
tintoretto-ceylon|Tintoretto Ceylon|colour|felt|1.4|1.4|0|95 140 250 350|Black Pepper#222023;Crystal Salt#f8f8fa;Cumino#8b9089;Sesamo#bfc2ad;Wasabi#525435
marina|Marina|colour|rough|1.35|1.35|0|90 175 240|Conchiglia#c2bb9f;Sabbia#d4be99
sirio-color|Sirio Color|colour|smooth|1.2|1.2|250|115 210 350|Agave#c7c5a9;Antracite#575653:115 140 170 210 290 350;Arancio#f36225:115 140 170 210 290;Black#1a1a1d:80 115 140 170 210 290 350 480 700;Blu#14314a:115 140 170 210 290;Bruno#bd935b:115 140 170 210 290;Cacao#30221d:115 140 170 210 290 350;Caffè#3c372f:115 140 170 210 290 350 480 700;Cashmere#877871:115 140 170 210 290 350;Celeste#95cad0:115 140 170 210 290;Cherry#792627:80 115 140 170 210 290 350;Dark Blue#21212d:80 115 140 170 210 290 350 480 700;Duck Egg#c1d9d0;Flamingo#d76553:115 140 170 210 290 350;Foglia#0e4a2e:115 140 170 210 290 350;Gialloro#ffb914:115 140 170 210 290;Guava#a8696a;Iris#20468d:115 140 170 210 290 350;Lampone#b7232a:115 140 170 210 290 350 480 700;Lavanda#776098;Lime#b5d535:115 140 170 210 290;Limone#fdeb00:80 115 140 170 210 290;Menta#62caac;Milkshake#d8d6ca:115 140 170 210 290 350;Mirtillo#52619f;Moonrise Blue#5257a1;Nude#fce7e9:115 140 170 210 290 350;Oasis Green#029786;Oliva#636a36;Paglierino#fdebb9:115 140 170 210 290;Perla#c8cbca:80 115 140 170 210 290 350;Pietra#756d67:80 115 140 170 210 290 350;Royal Green#2a383c:115 140 170 210 290 350;Ruby Wine#8f4955;Sabbia#ccc1ad:115 140 170 210 290 350 480 700;Sale Rosa#c6a3a9;Sangria#cd4076;Senape#a3892c;Teal#008580;Turchese#00a1cc:115 140 170 210 290;Vermiglione#c72d30:115 140 170 210 290;Vivid Red#e9374a
sirio-color-rough|Sirio Color Rough|colour|rough|1.3|1.3|0|115 210 350|Arancio#fb8348;Black#222222;Cacao#302823;Cherry#78333f;Dark Blue#3d404f;Flamingo#ce6253;Gialloro#f9bb4f;Jasmine#f9faf5;Milkshake#dbd5c5;Moonrise Blue#6167c2;Oasis Green#22b9a6;Perla#a6a5a0;Pietra#706f6c;Royal Green#222c2c;Sale Rosa#dab4be;Sangria#c14785;Teal#05bbce;Vivid Red#fb4c5e;White White#f8f8fa
sirio-ultra-black|Sirio Ultra Black|colour|smooth|-1.2|-1.2|0|115 185 280 370 460 680|Ultra Black#121214
materica|Materica|colour|rough|1.8|1.7|1800|120 180 250 360|Acqua#627f8e;Ardesia#303038;Clay#97938c;Cobalt#252d45;Gesso#f3f4f8;Kraft#c0a073;Limestone#f1f1e1;Pitch#403b36;Terra Rossa#a24233;Verdigris#7e8762;Quarz#ead4b9;Terra Gialla#f5c710;Terracotta#603b27;Rust#533e2f
woodstock|Woodstock|colour|smooth|1.25|1.25|220|80 110 140 170 225 260 285|Arancio#fe9a5b:140 170 225 260 285;Azzurro#76b3c7;Betulla#e5ddc2:80 110 140 170 225 260 285 350;Bianco#faf7f7:110 140 170 225 260 285;Camoscio#ebd5a5:80 110 140 170 225 260 285 350;Cipria#e2b9a4;Giallo#f8d268:80 110 140 170 225 260 285 350;Grigio#ddd6b6;Nero#3f413e:140 170 225 260 285;Noce#9d8466:140 170 225 260 285 350;Rosa#feb6ba;Rosso#f34b41:140 170 225 260 285;Verde#aed1a1:80 110 140 170 225 260 285 350
imitlin-r05-tela|Imitlin R05 Tela|colour|linen|-1.2|-1.2|0|120|Arancio#e4651d;Bianco#f8f7ed;Blu Notte#303c54;Bordeaux#7c3137;Castano#453731;Ginger Brown#ae4c1b;Grey stone#716b66;Grigio Chiaro#b6b19d;Jade Green#899ca0;Kraft#a0856a;Nero#2b2c2d;Neve#f9f7f3;Pink Sand#cab8b1;Rosso#b0262f;Teal Green#08475b;Verde Edera#165758;Vibrant Ochre#e39902
imitlin-r55-aida|Imitlin R55 Aida|colour|aida|-1.2|-1.2|0|120|Arancio#ef621b;Bianco#f4f1da;Blu Notte#202d36;Bordeaux#5f282d;Castano#49413e;Ginger brown#963e17;Gray stone#665d5a;Grigio Chiaro#939274:125;Jade green#81959a;Kraft#7f6b52;Nero#1b1c1e;Neve#fbfbfb;Pink sand#c8ada4;Rosso#9d242d;Teal green#093c4e;Verde edera#12484a;Vibrant ochre#d88801
imitlin-r65-fiandra|Imitlin R65 Fiandra|colour|weave|-1.2|-1.2|0|120|Arancio#e55a21;Bianco#f2eed5;Blu Notte#1f2c35;Bordeaux#551f23;Castano#271e17;Ginger brown#a54a22;Gray stone#6f6664;Grigio Chiaro#949479;Jade Green#7d9296;Kraft#70644e:125;Nero#191b1a:125;Neve#fafaf9:125;Pink sand#ccb2a8;Rosso#6c1c1d;Teal green#0c4255;Verde Edera#1c362b;Vibrant Ochre#d98801
ispira|Ispira|colour|soft|1.08|1.08|0|120 150 250 360|Arancio Yoga#ba5e1e;Bianco Purezza#faf8f7;Blu saggezza#323b51;Grigio Londra#888179;Nero Mistero#3a393a;Rosa Fucsia#a55071;Rosso Passione#a42627
sirio-pearl|Sirio Pearl|pearl|pearl|1.2|1.15|0|110 125 230 300 350|Aurum#cb9632;Coal Mine#2f312e;Copperplate#ab533e:125 300;Fusion Bronze#7c5232;Gold#c19c6a:125 230 300 350;Ice White#f8f8fa:110 125 230 300 350 480 700;Misty rose#f0c0b2:125 300;Oyster Shell#ede4d1;Platinum#a7aea7;Polar Dawn#f6f4ea:125 230 300 350;Red Fever#ce1b23:125 300;Rose Gold#f3dbce;Shiny Blue#1f2837:350
cocktail|Cocktail|pearl|pearl|1.2|1.25|0|120 290|Black Russian#1a1b1f;Blue Moon#2c3c53;Curacao#13a4ab;Mai Tai#fdb702;White Lady#f7f7fa
constellation-jade|Constellation Jade|pearl|pearl|1.2|1.3|0|115 215 350|E33 Raster#cecdcd;E21 Silk#9a948e;E36 Riccio#cecccc;E48 Intreccio#b3afad:115 215;E52 Metal#dbdada:300 350;E58 Moon#d4d3d7:115 350
symbol-freelife-pearl|Symbol Freelife Pearl|pearl|pearl|0.83|0.95|0|150 170 200 250 300|Ice#fbfafb
splendorlux-metal|Splendorlux Metal|pearl|metal|1.15|1.18|0|250 350|Argento#949599;Bronzo#9f937e;Oro#937617
`

export interface Shade {
  name: string
  color: string
  /** Grams per square metre. */
  weights: readonly number[]
}

export interface PaperRange {
  id: string
  name: string
  group: PaperGroup
  grain: Grain
  bulk: readonly [lightest: number, heaviest: number]
  /** The bulk is the maker's own figure. */
  stated: boolean
  /** Bendtsen, ml/min. 0: not stated. */
  roughness: number
  weights: readonly number[]
  shades: readonly Shade[]
}

const numbers = (s: string) => s.split(' ').map(Number)

export const PAPERS: readonly PaperRange[] = LINES.trim()
  .split('\n')
  .map((line) => {
    const [id, name, group, grain, low, high, roughness, all, shades] = line.split('|')
    const weights = numbers(all)
    return {
      id,
      name,
      group: group as PaperGroup,
      grain: grain as Grain,
      bulk: [Math.abs(Number(low)), Math.abs(Number(high))],
      stated: !low.startsWith('-'),
      roughness: Number(roughness),
      weights,
      shades: shades.split(';').map((s) => {
        const [, shade, color, own] = /^(.*)#([0-9a-f]{6})(?::(.*))?$/.exec(s)!
        return { name: shade, color: `#${color}`, weights: own ? numbers(own) : weights }
      }),
    }
  })

const BY_ID = new Map(PAPERS.map((p) => [p.id, p]))
export const paperRange = (id: string): PaperRange | undefined => BY_ID.get(id)

/** A paper of the catalogue, as a product keeps it: by name, so that a shade no longer made is still said. */
export interface PaperChoice {
  range: string
  shade: string
  grams: number
}

export const shadeOf = (p: PaperChoice | null | undefined): Shade | undefined => (p ? paperRange(p.range)?.shades.find((s) => s.name === p.shade) : undefined)

/** The paper as it can be bought: a shade the range has, at the weight nearest the one asked for. Null for a range that is not here. */
export function choosePaper(range: string, shade?: string | null, grams?: number | null): PaperChoice | null {
  const r = paperRange(range)
  if (!r) return null
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const s = r.shades.find((x) => shade && same(x.name, shade)) ?? r.shades[0]
  const want = grams ?? s.weights[Math.floor(s.weights.length / 2)]
  return { range, shade: s.name, grams: s.weights.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) }
}

/** Micrometres of a sheet: its weight by its bulk, which changes a little from the lightest to the heaviest. */
export function caliperOf(p: PaperChoice): number {
  const r = paperRange(p.range)
  if (!r) return 0
  const [from, to] = [r.weights[0], r.weights[r.weights.length - 1]]
  const t = to > from ? Math.min(1, Math.max(0, (p.grams - from) / (to - from))) : 0
  return Math.round(p.grams * (r.bulk[0] + (r.bulk[1] - r.bulk[0]) * t))
}

export interface PaperLook {
  color: string
  /** 0–1, as light meets it. */
  roughness: number
  grain: Grain
  /** Ink stays on top of it: colours are full, and black is black. */
  coated: boolean
}

const ROUGH: Record<Grain, number> = { gloss: 0.16, smooth: 0.8, rough: 0.96, felt: 0.93, laid: 0.9, linen: 0.88, aida: 0.88, weave: 0.88, emboss: 0.86, pinstripe: 0.92, tweed: 0.92, soft: 0.97, pearl: 0.4, metal: 0.2 }

export function lookOf(p: PaperChoice): PaperLook | null {
  const [r, shade] = [paperRange(p.range), shadeOf(p)]
  if (!r) return null
  // the embossings of one range are its shades
  const named = /tela/i.test(p.shade) ? 'linen' : /aida/i.test(p.shade) ? 'aida' : /fiandra|raster/i.test(p.shade) ? 'weave' : /arpa|lime\b/i.test(p.shade) ? 'laid' : null
  const grain = r.id === 'constellation-snow' ? (named ?? 'emboss') : r.grain
  const measured = r.roughness ? Math.min(0.97, 0.22 + 0.24 * Math.log10(r.roughness)) : 0
  return { color: shade?.color ?? r.shades[0].color, roughness: measured || ROUGH[grain], grain, coated: r.group === 'coated' || grain === 'metal' || grain === 'pearl' }
}

/** What a paper is called on an order. */
export const paperName = (p: PaperChoice): string => `${paperRange(p.range)?.name ?? p.range} ${p.shade} ${p.grams} g/m²`

/** The ranges a word finds: by their name, or by a shade of theirs. */
export function findPapers(words: string, group: PaperGroup | null = null): { range: PaperRange; shades: readonly Shade[] }[] {
  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const asked = plain(words).split(/\s+/).filter(Boolean)
  return PAPERS.filter((p) => !group || p.group === group).flatMap((range) => {
    const left = asked.filter((x) => !plain(range.name).includes(x))
    const shades = left.length ? range.shades.filter((s) => left.every((x) => plain(s.name).includes(x) || s.weights.includes(Number(x)))) : range.shades
    return shades.length ? [{ range, shades }] : []
  })
}
