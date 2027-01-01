/**
 * What can be made of a publication (28.18): the products of the owner's
 * frames, in their families, with the size each starts at, what holds it
 * together, what it is printed on, and which of its surfaces take artwork.
 *
 * Ids only: the words are the interface's (`components/creative/product/words.ts`),
 * and the shapes are the stage's.
 */

export type FamilyId = 'editorial' | 'stickers' | 'cards' | 'rollups' | 'posters' | 'displays'
export const FAMILIES: readonly FamilyId[] = ['editorial', 'stickers', 'cards', 'rollups', 'posters', 'displays']

/** How a product stands in space: what the stage builds. */
export type ProductForm = 'book' | 'strip' | 'sticker' | 'stickerSheet' | 'card' | 'foldCard' | 'rollup' | 'sheet' | 'counter' | 'floor' | 'totem'

export type BindingId = 'bind-staple' | 'bind-perfect' | 'bind-spiral' | 'bind-sewn' | 'bind-perfect-foil' | 'bind-staple-foil' | 'bind-spiral-foil' | 'bind-case'
export const SOFT_BINDINGS: readonly BindingId[] = ['bind-staple', 'bind-perfect', 'bind-spiral', 'bind-sewn', 'bind-perfect-foil', 'bind-staple-foil', 'bind-spiral-foil']
export const BINDINGS: readonly BindingId[] = [...SOFT_BINDINGS, 'bind-case']

export type MaterialId = 'coated' | 'uncoated' | 'board' | 'vinyl' | 'banner' | 'structural' | 'kraft'
export type FinishId = 'none' | 'matte' | 'gloss' | 'foilGold' | 'foilSilver' | 'spotVarnish' | 'emboss'
export const FINISHES: readonly FinishId[] = ['none', 'matte', 'gloss', 'foilGold', 'foilSilver', 'spotVarnish', 'emboss']
/** Finishes that cover the whole face; the others are where the mask is. */
export const coversAll = (finish: FinishId): boolean => finish === 'none' || finish === 'matte' || finish === 'gloss'

/** What a finish drawn in the document itself is made of: a frame called "finishing" is laid on by itself, as one of these. */
export type FinishingId = 'spotVarnish' | 'foilGold' | 'foilSilver' | 'none'
export const FINISHINGS: readonly FinishingId[] = ['spotVarnish', 'foilGold', 'foilSilver', 'none']

/** A surface that takes artwork. `mask` is not printed: it says where a finish goes. */
export type SurfaceRole = 'front' | 'back' | 'inside' | 'cut' | 'mask'

export interface ProductType {
  id: string
  family: FamilyId
  form: ProductForm
  /** Millimetres. */
  size: readonly [width: number, height: number]
  sizes: readonly (readonly [number, number])[]
  material: MaterialId
  bindings: readonly BindingId[]
  finish?: FinishId
  /** Read from right to left. */
  rtl?: true
  /** Printed on both sides from the start. */
  double?: true
}

const A4 = [210, 297] as const
const A5 = [148, 210] as const
const BOOK_SIZES = [A4, A5, [210, 280], [170, 240], [148, 210], [210, 210], [280, 210], [240, 300]] as const

const book = (id: string, size: readonly [number, number], more: Partial<ProductType> = {}): ProductType => ({
  id,
  family: 'editorial',
  form: 'book',
  size,
  sizes: unique([size, ...BOOK_SIZES]),
  material: 'coated',
  bindings: SOFT_BINDINGS,
  ...more,
})

const CASE: Partial<ProductType> = { bindings: ['bind-case'] }

export const PRODUCTS: readonly ProductType[] = [
  book('book-soft', [170, 240], { bindings: ['bind-perfect', ...SOFT_BINDINGS.filter((b) => b !== 'bind-perfect')] }),
  book('book-hard', [170, 240], CASE),
  book('book-hard-foil', [170, 240], { ...CASE, finish: 'foilGold' }),
  book('comic', [170, 260]),
  book('self-publish', [148, 210], { bindings: ['bind-perfect', 'bind-staple', 'bind-spiral', 'bind-sewn'] }),
  book('recipe', [200, 250], { bindings: ['bind-spiral', 'bind-perfect', 'bind-sewn', 'bind-staple'] }),
  book('cookbook', [210, 260], { bindings: ['bind-case', 'bind-sewn', 'bind-perfect'] }),
  book('pocket', [110, 180], { material: 'uncoated', bindings: ['bind-perfect', 'bind-sewn'] }),
  book('lookbook', [210, 280]),
  book('manga', [130, 182], { material: 'uncoated', bindings: ['bind-perfect', 'bind-sewn'], rtl: true }),
  book('artbook', [240, 300], { bindings: ['bind-case', 'bind-sewn', 'bind-perfect'] }),
  book('coloring', [210, 280], { material: 'uncoated', bindings: ['bind-staple', 'bind-spiral', 'bind-perfect'] }),
  book('yearbook', [210, 280], CASE),
  book('photobook', [280, 210], CASE),
  { id: 'bookmark', family: 'editorial', form: 'strip', size: [50, 180], sizes: [[50, 180], [40, 150], [60, 200]], material: 'board', bindings: [], double: true },
  { id: 'sticker-cut', family: 'stickers', form: 'sticker', size: [80, 80], sizes: [[80, 80], [50, 50], [100, 100], [120, 80]], material: 'vinyl', bindings: [] },
  { id: 'sticker-sheet', family: 'stickers', form: 'stickerSheet', size: [148, 210], sizes: [A5, A4, [100, 150]], material: 'vinyl', bindings: [] },
  { id: 'card-flat', family: 'cards', form: 'card', size: [85, 55], sizes: [[85, 55], [55, 85], [90, 50], [65, 65]], material: 'board', bindings: [], double: true },
  { id: 'card-fold', family: 'cards', form: 'foldCard', size: [85, 55], sizes: [[85, 55], [55, 85], [90, 50]], material: 'board', bindings: [], double: true },
  { id: 'rollup-single', family: 'rollups', form: 'rollup', size: [850, 2000], sizes: [[850, 2000], [600, 1600], [1000, 2000], [1200, 2000]], material: 'banner', bindings: [] },
  { id: 'rollup-double', family: 'rollups', form: 'rollup', size: [850, 2000], sizes: [[850, 2000], [600, 1600], [1000, 2000]], material: 'banner', bindings: [], double: true },
  { id: 'poster', family: 'posters', form: 'sheet', size: [500, 700], sizes: [[500, 700], [700, 1000], [420, 594], [594, 841]], material: 'coated', bindings: [] },
  { id: 'flyer', family: 'posters', form: 'sheet', size: [297, 420], sizes: [[297, 420], A4, A5, [330, 700]], material: 'coated', bindings: [] },
  { id: 'display-counter', family: 'displays', form: 'counter', size: [210, 300], sizes: [[210, 300], A4, A5, [300, 400]], material: 'structural', bindings: [] },
  { id: 'display-floor', family: 'displays', form: 'floor', size: [600, 1600], sizes: [[600, 1600], [500, 1500], [800, 1800]], material: 'structural', bindings: [] },
  { id: 'display-totem', family: 'displays', form: 'totem', size: [500, 1800], sizes: [[500, 1800], [400, 1500], [600, 2000]], material: 'structural', bindings: [], double: true },
]

function unique(sizes: readonly (readonly [number, number])[]): (readonly [number, number])[] {
  return [...new Map(sizes.map((s) => [s.join('x'), s])).values()]
}

const BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]))
export const DEFAULT_PRODUCT = 'lookbook'

/** A product by id. One a newer build wrote, unknown here, is shown as the default and kept by its own name. */
export const productType = (id: string): ProductType => BY_ID.get(id) ?? BY_ID.get(DEFAULT_PRODUCT)!
export const productsOf = (family: FamilyId | null): readonly ProductType[] => (family ? PRODUCTS.filter((p) => p.family === family) : PRODUCTS)

export const MATERIALS: Readonly<Record<MaterialId, { roughness: number; color: string }>> = {
  coated: { roughness: 0.42, color: '#ffffff' },
  uncoated: { roughness: 0.92, color: '#f7f2e6' },
  board: { roughness: 0.7, color: '#fbf9f4' },
  vinyl: { roughness: 0.5, color: '#ffffff' },
  banner: { roughness: 0.62, color: '#fafafa' },
  structural: { roughness: 0.8, color: '#efe9dc' },
  kraft: { roughness: 0.95, color: '#c9a77c' },
}
export const MATERIAL_IDS = Object.keys(MATERIALS) as MaterialId[]

/** The artwork a product asks for, first to last. The inside is a run of pages; the cut and the mask are optional. */
export function surfacesOf(type: ProductType): readonly SurfaceRole[] {
  switch (type.form) {
    case 'book':
      return ['front', 'back', 'inside']
    case 'sticker':
      return ['front', 'cut']
    case 'stickerSheet':
      return ['front']
    case 'rollup':
      return type.double ? ['front', 'back'] : ['front']
    default:
      return ['front', 'back']
  }
}

/** Whether a product without this surface is unfinished. */
export function surfaceRequired(type: ProductType, role: SurfaceRole): boolean {
  if (role === 'front') return true
  if (role === 'cut' || role === 'mask') return false
  if (role === 'back') return type.form === 'book' || !!type.double
  return role === 'inside'
}

export const thicknessOf = (type: ProductType): number => {
  switch (type.form) {
    case 'strip':
      return 0.3
    case 'card':
    case 'foldCard':
      return 0.35
    case 'rollup':
      return 0.4
    case 'counter':
    case 'floor':
    case 'totem':
      return 3
    default:
      return 0.15
  }
}
